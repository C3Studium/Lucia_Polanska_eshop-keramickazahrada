import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"

import { popisPrijemce, ShippingLabelSchema } from "../../../lib/shipping-label/input"
import { cpSettings, jeZkusebniPosta, submitShippingLabel } from "../../../lib/shipping-label/submit"
import { labelDetail, labelRow, senderOf } from "../../../lib/shipping-label/view"
import { SHIPPING_LABEL_MODULE } from "../../../modules/shipping-label"
import type ShippingLabelModuleService from "../../../modules/shipping-label/service"

/**
 * Stránka Štítky (30. 11. 2026, přání Lucie) — štítek pro balík, který není
 * z objednávky v obchodě.
 *
 * `kind: "post"` podá zásilku České poště (nevratné), `kind: "address"` jen
 * uloží údaje pro adresní štítek a poště nic neposílá. Viz `lib/shipping-label`.
 */
const LIST_FIELDS = [
  "id", "kind", "state", "title", "order_id", "data", "parcel_codes", "error", "created_at",
] as const

export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const service = req.scope.resolve<ShippingLabelModuleService>(SHIPPING_LABEL_MODULE)
  const labels = await service.listShippingLabels(
    {},
    { select: [...LIST_FIELDS] as any, order: { created_at: "DESC" }, take: 200 }
  )
  res.json({
    labels: (labels as any[]).map(labelRow),
    credentials_ready: Boolean(cpSettings()),
    test_environment: jeZkusebniPosta(),
    sender: await senderOf(req.scope),
  })
}

export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const parsed = ShippingLabelSchema.safeParse(req.body ?? {})
  if (parsed.success === false) {
    const messages = [...new Set(parsed.error.issues.map((issue) => issue.message))]
    throw new MedusaError(MedusaError.Types.INVALID_DATA, messages.join(" "))
  }
  const input = parsed.data
  const service = req.scope.resolve<ShippingLabelModuleService>(SHIPPING_LABEL_MODULE)
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER)

  const settings = cpSettings()
  if (input.kind === "post" && !settings) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Štítek České pošty teď nejde vytvořit — chybí přístupy k České poště. Adresní štítek jde vytisknout i tak."
    )
  }

  /* Dvojklik nebo znovu odeslaný požadavek: totéž vyplnění už jednou prošlo. */
  const findExisting = async () =>
    ((await service.listShippingLabels({ request_key: input.request_key } as any, { take: 1 })) as any[])[0]
  const answerExisting = async (existing: any) => {
    if (existing.state === "sending") {
      throw new MedusaError(MedusaError.Types.CONFLICT, "Tenhle štítek se právě vytváří — počkejte prosím chvilku.")
    }
    res.json({ label: await labelDetail(req.scope, existing) })
  }
  const existing = await findExisting()
  if (existing) return answerExisting(existing)

  let label: any
  try {
    /* Řádek vzniká PŘED voláním pošty: jedinečný klíč zastaví souběžné druhé podání. */
    label = await service.createShippingLabels({
      kind: input.kind,
      state: input.kind === "post" ? "sending" : "done",
      request_key: input.request_key,
      order_id: input.order_id || null,
      title: popisPrijemce(input),
      data: input as unknown as Record<string, unknown>,
      created_by: req.auth_context?.actor_id ?? null,
    } as any)
  } catch (error) {
    const raced = await findExisting()
    if (raced) return answerExisting(raced)
    throw error
  }

  if (input.kind === "post" && settings) {
    const result = await submitShippingLabel(input, settings)
    if (result.state === "done") {
      logger.info(`[štítky] podána zásilka ${result.codes.join(", ")} (${input.service}, bez objednávky)`)
    } else {
      logger.error(`[štítky] ${label.id}: ${result.error}`)
    }
    const update = {
      id: label.id,
      state: result.state,
      error: result.error,
      ...(result.state === "done"
        ? { parcel_codes: result.codes as unknown as Record<string, unknown>, label_pdf_base64: result.pdf }
        : {}),
    }
    label = { ...label, ...update }
    await service.updateShippingLabels(update as any)
  }

  res.json({ label: await labelDetail(req.scope, label) })
}
