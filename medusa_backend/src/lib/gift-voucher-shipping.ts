import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules, PromotionActions } from "@medusajs/framework/utils"
import { refreshCartItemsWorkflow, updateCartPromotionsWorkflow } from "@medusajs/core-flows"
import { GIFT_VOUCHER_MODULE } from "../modules/gift-voucher"
import {
  isVoucherShippingCode,
  looksLikeVoucherCode,
  normalizeVoucherCode,
  VOUCHER_SHIPPING_SUFFIX,
  voucherShippingCode,
  voucherState,
} from "../modules/gift-voucher/code"

/**
 * Poukaz kryje i poštovné (12. 12. 2026, Matěj).
 *
 * Akce „na objednávku" v Meduse dopadá jen na zboží (compute-actions/line-items),
 * na dopravu nikdy. Proto má každý poukaz skrytý druhý kód `<KÓD>-DOPRAVA`
 * — akci na dopravu (`target_type: shipping_methods`, `across`) ve stejné
 * kampani. Do košíku ho dává server sám, zákazník ho nikdy nevidí (storefront
 * ho ze seznamu kódů vynechá) a uplatnění se počítá k poukazu
 * (`redeemVouchersFromOrder`).
 *
 * Hodnota = zůstatek poukazu po odečtení zboží (a balného) v TOMHLE košíku;
 * Medusa ji sama ořízne na cenu dopravy. Akce je globální, takže hodnota platí
 * pro poslední srovnaný košík — dva košíky s jedním poukazem naráz jsou stejný
 * vzácný případ jako u zboží a hlídá ho „přečerpán" při uplatnění.
 *
 * Zákazník to může vypnout zaškrtávátkem „Použít poukaz i na poštovné
 * a balné" (`cart.metadata.voucher_extras === false`; výchozí zapnuto).
 */

/** Krýt poukazem i poštovné a balné? Výchozí ano; vypnuto jen výslovným `false`. */
export const voucherCoversExtras = (metadata: Record<string, unknown> | null | undefined): boolean =>
  metadata?.voucher_extras !== false

type CartForShipping = {
  id: string
  metadata?: Record<string, unknown> | null
  promotions?: Array<{ code?: string | null } | null> | null
  items?: Array<{ adjustments?: Array<{ code?: string | null; amount?: unknown } | null> | null } | null> | null
  shipping_methods?: Array<{ amount?: unknown; subtotal?: unknown } | null> | null
}

const num = (v: unknown): number => {
  if (v && typeof v === "object" && "numeric" in (v as any)) return Number((v as any).numeric) || 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Čistý plán: které skryté kódy dopravy mají v košíku být a s jakou hodnotou.
 * `balances` = zůstatky platných poukazů uplatněných v košíku (normalizovaný kód → Kč).
 */
export const planVoucherShipping = (
  cart: CartForShipping,
  balances: ReadonlyMap<string, number>
): { desired: Map<string, number>; add: string[]; remove: string[] } => {
  const applied = (cart.promotions ?? [])
    .map((p) => String(p?.code ?? ""))
    .filter((code) => isVoucherShippingCode(code))
  const shipping = (cart.shipping_methods ?? []).reduce((s, m) => s + num(m?.subtotal ?? m?.amount), 0)
  const desired = new Map<string, number>()
  if (voucherCoversExtras(cart.metadata) && shipping > 0.005) {
    for (const [code, balance] of balances) {
      let usedOnItems = 0
      for (const item of cart.items ?? [])
        for (const adj of item?.adjustments ?? [])
          if (normalizeVoucherCode(String(adj?.code ?? "")) === code && !isVoucherShippingCode(String(adj?.code ?? "")))
            usedOnItems += num(adj?.amount)
      const rest = round2(balance - usedOnItems)
      if (rest > 0.005) desired.set(voucherShippingCode(code), rest)
    }
  }
  const add = [...desired.keys()].filter((c) => !applied.includes(c))
  const remove = applied.filter((c) => !desired.has(c))
  return { desired, add, remove }
}

const CART_FIELDS = [
  "id",
  "completed_at",
  "metadata",
  "promotions.code",
  "items.adjustments.code",
  "items.adjustments.amount",
  "shipping_methods.amount",
  "shipping_methods.subtotal",
]

/**
 * Srovná skrytý kód dopravy v košíku. Volá se po srovnání balného (pod týmž
 * zámkem košíku), takže položky už mají slevy poukazu spočítané.
 */
export const syncVoucherShippingForCart = async (
  container: MedusaContainer,
  cartId: string
): Promise<{ changed: boolean }> => {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({ entity: "cart", fields: CART_FIELDS, filters: { id: cartId } })
  const cart = (data as any[])[0] as (CartForShipping & { completed_at?: unknown }) | undefined
  if (!cart || cart.completed_at) return { changed: false }

  const codes = [
    ...new Set(
      (cart.promotions ?? [])
        .map((p) => String(p?.code ?? ""))
        .filter((c) => looksLikeVoucherCode(c))
        .map((c) => normalizeVoucherCode(c))
    ),
  ]
  const hasCompanion = (cart.promotions ?? []).some((p) => isVoucherShippingCode(String(p?.code ?? "")))
  if (!codes.length && !hasCompanion) return { changed: false }

  const balances = new Map<string, number>()
  const vouchers: any[] = codes.length
    ? ((await (container.resolve(GIFT_VOUCHER_MODULE) as any).listGiftVouchers({ code: codes })) as any[])
    : []
  for (const v of vouchers) {
    if (voucherState(v) === "active") balances.set(String(v.code), Math.max(0, Number(v.balance) || 0))
  }

  const plan = planVoucherShipping(cart, balances)
  const promotionModule = container.resolve(Modules.PROMOTION) as any

  // Akce dopravy musí existovat, být aktivní a mít hodnotu zbytku poukazu.
  let valueChanged = false
  for (const [shipCode, value] of plan.desired) {
    const voucherCode = shipCode.slice(0, -VOUCHER_SHIPPING_SUFFIX.length)
    const [existing] = await promotionModule.listPromotions(
      { code: shipCode },
      { relations: ["application_method", "campaign"] }
    )
    if (!existing) {
      const [main] = await promotionModule.listPromotions({ code: voucherCode }, { relations: ["campaign", "application_method"] })
      await promotionModule.createPromotions([
        {
          code: shipCode,
          type: "standard",
          status: "active",
          is_automatic: false,
          is_tax_inclusive: true,
          application_method: {
            type: "fixed",
            target_type: "shipping_methods",
            allocation: "across",
            value,
            currency_code: main?.application_method?.currency_code || "czk",
          },
          ...(main?.campaign?.id ? { campaign_id: main.campaign.id } : {}),
        },
      ])
      valueChanged = true
      continue
    }
    if (existing.status !== "active" || Math.abs(Number(existing.application_method?.value ?? NaN) - value) > 0.005) {
      await promotionModule.updatePromotions([{ id: existing.id, status: "active", application_method: { value } }])
      valueChanged = true
    }
  }

  if (plan.add.length) {
    await updateCartPromotionsWorkflow(container).run({
      input: { cart_id: cartId, promo_codes: plan.add, action: PromotionActions.ADD },
    })
  }
  if (plan.remove.length) {
    await updateCartPromotionsWorkflow(container).run({
      input: { cart_id: cartId, promo_codes: plan.remove, action: PromotionActions.REMOVE },
    })
  }
  if (!plan.add.length && !plan.remove.length && valueChanged) {
    // Kód už v košíku je, jen se změnila jeho hodnota → přepočítat akce.
    await refreshCartItemsWorkflow(container).run({ input: { cart_id: cartId, force_refresh: true } })
  }
  return { changed: plan.add.length > 0 || plan.remove.length > 0 || valueChanged }
}

/** Poukaz přestal platit (vyčerpán, zrušen, propadl) → jeho kód dopravy taky. */
export const deactivateVoucherShipping = async (container: MedusaContainer, voucherCode: string): Promise<void> => {
  const promotionModule = container.resolve(Modules.PROMOTION) as any
  const [existing] = await promotionModule.listPromotions({ code: voucherShippingCode(voucherCode) })
  if (existing && existing.status === "active") {
    await promotionModule.updatePromotions([{ id: existing.id, status: "inactive" }])
  }
}
