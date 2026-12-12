import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { COURSE_MODULE } from "../modules/course"
import type CourseModuleService from "../modules/course/service"
import { toAmount } from "../modules/course/pricing"
import {
  ITEM_TYPE_NORMAL,
  PRICE_TYPE_WITH_VAT,
  type IdokladInvoiceItemPayload,
} from "../modules/idoklad/types"
import {
  pickPaymentOptionId,
  pragueDate,
  vatRateTypeFor,
} from "../modules/idoklad/utils"
import { resolveIdokladService } from "./idoklad-invoice"
import { notifyMerchant } from "./notify"
import { jeZkusebniRezim } from "./test-mode"
import { buildCreditNoteItems, type CreditNoteDraftItem } from "../modules/idoklad/credit-note"

/**
 * Invoicing a paid online course reservation, the way orders are invoiced.
 *
 * Reuses the iDoklad module service directly (contact lookup, agenda
 * defaults, invoice + PDF + payment) but not `ensureInvoiceForOrder` — that
 * helper is order-shaped through and through: it loads the order via the order
 * detail workflow and stores its idempotency facts in `order.metadata`. A
 * reservation has no order, so the same facts live on the reservation row
 * (`idoklad_invoice_id` & friends) and the line items are simply the course.
 *
 * Same guarantees as the order path:
 * - **Env-gated**: no iDoklad credentials → logged no-op, nothing depends on it.
 * - **Idempotent**: an existing `idoklad_invoice_id` is never issued again.
 * - **Best-effort tail**: a failed PDF mirror or e-mail never rolls back an
 *   issued invoice; a failure notifies the developer once (D7 pattern).
 * - **Neplátce DPH**: `vatRateTypeFor(idoklad.vatPayer)` — zero VAT unless the
 *   agenda is ever switched to a VAT payer via `IDOKLAD_VAT_PAYER`.
 */

const formatPragueDate = (value: unknown): string =>
  new Intl.DateTimeFormat("cs-CZ", {
    timeZone: "Europe/Prague",
    day: "numeric",
    month: "numeric",
    year: "numeric",
  }).format(new Date(value as string))

const describeError = (error: unknown): string =>
  error instanceof Error && error.message
    ? error.message
    : String(error ?? "Neznámá chyba")

export type CourseInvoiceResult = {
  status: "created" | "exists" | "skipped" | "failed"
  invoice_number?: string | null
  pdf_url?: string | null
  reason?: string
}

/**
 * Issues (and immediately marks paid) the iDoklad invoice for a paid online
 * reservation, exactly once. Returns what happened so callers can log
 * honestly and the confirmation e-mail can include the PDF link when it
 * already exists.
 */
export const ensureInvoiceForCourseReservation = async (
  container: MedusaContainer,
  reservation: any,
  term: any
): Promise<CourseInvoiceResult> => {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const idoklad = resolveIdokladService(container)
  if (!idoklad) {
    logger.info(
      `[idoklad] Přeskakuji fakturu k rezervaci kurzu ${reservation.id} — IDOKLAD_CLIENT_ID/SECRET nejsou nastavené.`
    )
    return { status: "skipped", reason: "iDoklad není nakonfigurován." }
  }

  if (reservation.idoklad_invoice_id) {
    return {
      status: "exists",
      invoice_number: reservation.idoklad_invoice_number ?? null,
      pdf_url: reservation.idoklad_pdf_url ?? null,
    }
  }

  const courseService = container.resolve<CourseModuleService>(COURSE_MODULE)

  try {
    // 1) The customer as a contact — reused by e-mail, created when new.
    const email = String(reservation.email ?? "").trim()
    let contact = email ? await idoklad.findContactByEmail(email) : null
    if (!contact) {
      const countryId = await idoklad
        .findCountryIdByCode("cz")
        .catch(() => undefined)
      contact = await idoklad.createContact({
        CompanyName: String(reservation.name || "Zákazník kurzu").slice(0, 200),
        ...(email ? { Email: email.slice(0, 254) } : {}),
        ...(reservation.phone
          ? { Mobile: String(reservation.phone).slice(0, 20) }
          : {}),
        ...(countryId ? { CountryId: countryId } : {}),
      })
    }

    // 2) Agenda defaults + the card payment option (an online payment).
    const defaults = await idoklad.getInvoiceDefault()
    const paymentOptions = await idoklad.listPaymentOptions().catch(() => [])
    const paymentOptionId = pickPaymentOptionId(paymentOptions, {
      cod: false,
      defaultId: defaults.PaymentOptionId,
    })

    // One line, Amount 1 — it always sums to exactly what the customer paid,
    // with no per-person rounding drift to absorb.
    const total = toAmount(reservation.total_price)
    const item: IdokladInvoiceItemPayload = {
      Name: `${term.title} — ${formatPragueDate(term.starts_at)}, ${reservation.party_size} os.`.slice(
        0,
        200
      ),
      Amount: 1,
      UnitPrice: total,
      PriceType: PRICE_TYPE_WITH_VAT,
      VatRateType: vatRateTypeFor(idoklad.vatPayer),
      IsTaxMovement: false,
      DiscountPercentage: 0,
      ItemType: ITEM_TYPE_NORMAL,
    }

    const today = pragueDate()
    const invoice = await idoklad.createInvoice({
      CurrencyId: defaults.CurrencyId,
      DateOfIssue: today,
      DateOfTaxing: today,
      DateOfMaturity: defaults.DateOfMaturity || today,
      Description: `Rezervace kurzu — ${term.title}`,
      DocumentSerialNumber: defaults.DocumentSerialNumber,
      IsEet: false,
      IsIncomeTax: defaults.IsIncomeTax ?? true,
      Items: [item],
      NumericSequenceId: idoklad.numericSequenceId ?? defaults.NumericSequenceId,
      PartnerId: contact.Id,
      PaymentOptionId: paymentOptionId ?? defaults.PaymentOptionId,
      Note: "Vystaveno automaticky e-shopem Keramická zahrada.",
    })

    // 3) Stamp the idempotency facts immediately — the invoice id must
    //    survive even if the PDF mirror below fails.
    await courseService.updateCourseReservations({
      id: reservation.id,
      idoklad_invoice_id: invoice.Id,
      idoklad_invoice_number: invoice.DocumentNumber ?? null,
    } as never)

    logger.info(
      `[idoklad] Faktura ${invoice.DocumentNumber} (${invoice.Id}) vystavena k rezervaci kurzu ${reservation.id}.`
    )

    // 4) Record the payment — the reservation is only invoiced once paid.
    await idoklad
      .fullyPayInvoice(invoice.Id, pragueDate(reservation.paid_at))
      .catch((error) => {
        logger.warn(
          `[idoklad] Úhradu faktury ${invoice.DocumentNumber} k rezervaci ${reservation.id} se nepodařilo zapsat: ${describeError(error)}`
        )
      })

    // 5) Best-effort: mirror the PDF into our own storage so the customer
    //    link keeps working without iDoklad credentials.
    let pdfUrl: string | null = null
    try {
      const pdf = await idoklad.getInvoicePdf(invoice.Id)
      const fileModule = container.resolve(Modules.FILE)
      const [uploaded] = await fileModule.createFiles([
        {
          filename: `faktura-${invoice.DocumentNumber || invoice.Id}.pdf`,
          mimeType: "application/pdf",
          content: pdf.toString("base64"),
          access: "private" as const,
        },
      ])
      pdfUrl = uploaded?.url ?? null
      if (pdfUrl) {
        await courseService.updateCourseReservations({
          id: reservation.id,
          idoklad_pdf_url: pdfUrl,
        } as never)
      }
    } catch (error) {
      logger.warn(
        `[idoklad] PDF faktury ${invoice.DocumentNumber} k rezervaci ${reservation.id} se nepodařilo uložit: ${describeError(error)}`
      )
    }

    return {
      status: "created",
      invoice_number: invoice.DocumentNumber ?? null,
      pdf_url: pdfUrl,
    }
  } catch (error) {
    const message = describeError(error)
    logger.error(
      `[idoklad] Fakturu k rezervaci kurzu ${reservation.id} se nepodařilo vystavit: ${message}`
    )
    // Once per reservation — a retry that fails again reuses the key.
    await notifyMerchant(container, {
      key: `idoklad-course:${reservation.id}`,
      title: "iDoklad: fakturu k rezervaci kurzu se nepodařilo vystavit",
      description: `${reservation.name} — ${term.title}: ${message}`,
      audience: "dev",
      email: true,
    }).catch(() => undefined)
    return { status: "failed", reason: message }
  }
}

/**
 * Faktura na zaplacený DOPLATEK po přidání osob (`course_payment_request`).
 *
 * iDoklad vystavenou fakturu měnit neumí a nová cena by měnila uzavřený
 * doklad — doplatek proto dostane vlastní fakturu na rozdíl („doplatek za
 * N os."). Idempotentní podle `idoklad_invoice_id` na záznamu doplatku.
 */
export const ensureInvoiceForCourseSupplement = async (
  container: MedusaContainer,
  request: any,
  reservation: any,
  term: any
): Promise<CourseInvoiceResult> => {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const idoklad = resolveIdokladService(container)
  if (!idoklad) {
    return { status: "skipped", reason: "iDoklad není nakonfigurován." }
  }
  if (request.idoklad_invoice_id) {
    return { status: "exists", invoice_number: request.idoklad_invoice_number ?? null, pdf_url: request.idoklad_pdf_url ?? null }
  }
  const courseService = container.resolve<CourseModuleService>(COURSE_MODULE)
  try {
    const email = String(reservation.email ?? "").trim()
    let contact = email ? await idoklad.findContactByEmail(email) : null
    if (!contact) {
      const countryId = await idoklad.findCountryIdByCode("cz").catch(() => undefined)
      contact = await idoklad.createContact({
        CompanyName: String(reservation.name || "Zákazník kurzu").slice(0, 200),
        ...(email ? { Email: email.slice(0, 254) } : {}),
        ...(reservation.phone ? { Mobile: String(reservation.phone).slice(0, 20) } : {}),
        ...(countryId ? { CountryId: countryId } : {}),
      })
    }
    const defaults = await idoklad.getInvoiceDefault()
    const paymentOptions = await idoklad.listPaymentOptions().catch(() => [])
    const paymentOptionId = pickPaymentOptionId(paymentOptions, { cod: false, defaultId: defaults.PaymentOptionId })
    const amount = toAmount(request.amount)
    const item: IdokladInvoiceItemPayload = {
      Name: `Doplatek — ${term.title}, ${formatPragueDate(term.starts_at)}: navýšení na ${Math.trunc(toAmount(request.party_size))} os.`.slice(0, 200),
      Amount: 1,
      UnitPrice: amount,
      PriceType: PRICE_TYPE_WITH_VAT,
      VatRateType: vatRateTypeFor(idoklad.vatPayer),
      IsTaxMovement: false,
      DiscountPercentage: 0,
      ItemType: ITEM_TYPE_NORMAL,
    }
    const today = pragueDate()
    const invoice = await idoklad.createInvoice({
      CurrencyId: defaults.CurrencyId,
      DateOfIssue: today,
      DateOfTaxing: today,
      DateOfMaturity: defaults.DateOfMaturity || today,
      Description: `Doplatek kurzu ${term.title}`.slice(0, 200),
      DocumentSerialNumber: defaults.DocumentSerialNumber,
      IsEet: false,
      IsIncomeTax: defaults.IsIncomeTax ?? true,
      Items: [item],
      NumericSequenceId: idoklad.numericSequenceId ?? defaults.NumericSequenceId,
      PartnerId: contact.Id,
      PaymentOptionId: paymentOptionId ?? defaults.PaymentOptionId,
      Note: `Doplatek k rezervaci kurzu. Původní faktura: ${reservation.idoklad_invoice_number ?? "—"}. Vystaveno automaticky e-shopem Keramická zahrada.`,
    } as never)
    await courseService.updateCoursePaymentRequests({
      id: request.id,
      idoklad_invoice_id: invoice.Id,
      idoklad_invoice_number: invoice.DocumentNumber ?? null,
    } as never)
    logger.info(`[idoklad] Faktura ${invoice.DocumentNumber} vystavena k doplatku rezervace kurzu ${reservation.id}.`)
    await idoklad.fullyPayInvoice(invoice.Id, pragueDate(request.paid_at)).catch((error) => {
      logger.warn(`[idoklad] Úhradu faktury ${invoice.DocumentNumber} (doplatek) se nepodařilo zapsat: ${describeError(error)}`)
    })
    let pdfUrl: string | null = null
    try {
      const pdf = await idoklad.getInvoicePdf(invoice.Id)
      const fileModule = container.resolve(Modules.FILE)
      const [uploaded] = await fileModule.createFiles([
        {
          filename: `faktura-${invoice.DocumentNumber || invoice.Id}.pdf`,
          mimeType: "application/pdf",
          content: pdf.toString("base64"),
          access: "private" as const,
        },
      ])
      pdfUrl = uploaded?.url ?? null
      if (pdfUrl) await courseService.updateCoursePaymentRequests({ id: request.id, idoklad_pdf_url: pdfUrl } as never)
    } catch (error) {
      logger.warn(`[idoklad] PDF faktury ${invoice.DocumentNumber} (doplatek) se nepodařilo uložit: ${describeError(error)}`)
    }
    return { status: "created", invoice_number: invoice.DocumentNumber ?? null, pdf_url: pdfUrl }
  } catch (error) {
    const message = describeError(error)
    logger.error(`[idoklad] Fakturu k doplatku rezervace ${reservation.id} se nepodařilo vystavit: ${message}`)
    await notifyMerchant(container, {
      key: `idoklad-course-supplement:${request.id}`,
      title: "iDoklad: fakturu k doplatku kurzu se nepodařilo vystavit",
      description: `${reservation.name} — ${term.title}, doplatek ${toAmount(request.amount)} Kč: ${message}`,
      audience: "dev",
      email: true,
    }).catch(() => undefined)
    return { status: "failed", reason: message }
  }
}

/**
 * Položky dobropisu kurzu (12. 12. 2026): celé vrácení = položky faktury,
 * částečné = jedna řádka „Vrácení — <kurz>“.
 */
export const courseCreditItems = (
  draft: Record<string, unknown>,
  amount: number,
  label: string,
  vatRateTypeFallback: number
): CreditNoteDraftItem[] => {
  const { items, strategy } = buildCreditNoteItems(draft, {
    amount,
    lines: [],
    orderDisplayId: label,
    vatRateTypeFallback,
  })
  if (strategy === "single" && items[0]) {
    items[0] = { ...items[0], Name: `Vrácení — ${label}`.slice(0, 200) }
  }
  return items
}

/**
 * Dobropis k faktuře kurzu (rezervace nebo doplatku) na vrácenou částku — jako
 * u e-shopu. Nikdy nevyhodí: peníze už odešly, chyba = upozornění vývojáři.
 * Bez iDokladu / ve zkušebním režimu nic.
 */
export const issueCourseCreditNote = async (
  container: MedusaContainer,
  invoiceId: number,
  amount: number,
  label: string,
  reason: string
): Promise<{ status: "issued"; number: string } | { status: "skipped" | "failed"; reason: string }> => {
  if (await jeZkusebniRezim(container)) {
    return { status: "skipped", reason: "Zkušební režim — dobropis se nevystavuje." }
  }
  const idoklad = resolveIdokladService(container)
  if (!idoklad) return { status: "skipped", reason: "iDoklad není nakonfigurován." }
  const rounded = Math.round(amount * 100) / 100
  if (!(rounded > 0)) return { status: "skipped", reason: "Nulová částka — není co dobropisovat." }
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const reasonText = `${reason.trim() || "Vrácení peněz"} — ${label}`.slice(0, 200)
  try {
    const created = await idoklad.createCreditNoteForInvoice(invoiceId, (draft) => ({
      ...draft,
      Items: courseCreditItems(draft, rounded, label, vatRateTypeFor(idoklad.vatPayer)),
      CreditNoteReason: reasonText,
    }))
    const number = String((created as any)?.DocumentNumber ?? (created as any)?.Id ?? "")
    logger.info(`[idoklad] Dobropis ${number} na ${rounded} k faktuře kurzu ${invoiceId} (${label}) vystaven.`)
    return { status: "issued", number }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error(`[idoklad] Dobropis k faktuře kurzu ${invoiceId} (${label}) se nepodařilo vystavit: ${message}`)
    await notifyMerchant(container, {
      key: `idoklad-course-credit:${invoiceId}:${Math.round(rounded * 100)}`,
      title: `iDoklad: dobropis ke kurzu se nepodařilo vystavit (${label})`,
      description: `${message} Vrácená částka: ${rounded}. Opravný doklad prosím vystavte ručně.`,
      audience: "dev",
      email: true,
    }).catch(() => undefined)
    return { status: "failed", reason: message }
  }
}
