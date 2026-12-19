"use client"

/**
 * „Použít poukaz i na poštovné a balné" jako okamžitý přepínač (19. 12. 2026).
 *
 * Uložení na serveru a nové načtení pokladny trvá i 5 s — přepínač mezitím
 * vypadal mrtvě. Teď se po kliknutí hned ukážou spočítané součty druhé
 * varianty a server se dopočítá na pozadí; jakmile pokladna přijde s novým
 * košíkem, platí zase jeho čísla (`metadata.voucher_extras` se shoduje s volbou).
 *
 * Náhled se počítá jen v jednoduchém případě, který umíme spočítat přesně:
 * v košíku je jediný dárkový poukaz (pevná částka), žádný jiný kód a žádné
 * doběrečné. Jinak se jen čeká na server jako dřív.
 *
 * Pořadí jako v backendu: poukaz jde nejdřív na zboží, se zaškrtnutím pak
 * na balné a zbytek na poštovné.
 */
import { useSyncExternalStore } from "react"
import { looksLikeVoucherCode, isVoucherShippingCode } from "@lib/util/gift-voucher-code"
import { dobirkaFeeSubtotal, packagingSubtotal } from "@lib/util/packaging"

/* Volba, na kterou se čeká: id košíku → zapnuto/vypnuto. */
let pending: { cartId: string; on: boolean } | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export const setPendingExtras = (value: { cartId: string; on: boolean } | null) => {
  pending = value
  emit()
}

export const usePendingExtras = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => pending,
    () => null
  )

type CartLike = {
  id?: string
  metadata?: Record<string, unknown> | null
  promotions?: Array<{ code?: string | null; is_automatic?: boolean | null; application_method?: { type?: string | null; value?: number | string | null } | null } | null> | null
  items?: any[] | null
  item_subtotal?: number | null
  item_total?: number | null
  shipping_subtotal?: number | null
  shipping_total?: number | null
  shipping_discount_total?: number | null
  total?: number | null
}

export const extrasOnServer = (cart: CartLike | null | undefined) =>
  (cart?.metadata as Record<string, unknown> | null | undefined)?.voucher_extras !== false

/** Součty pro zvolenou variantu, nebo `null` = nepočítat, čekat na server. */
export const previewVoucherExtras = (
  cart: CartLike | null | undefined,
  on: boolean
): { discount: number; shipping: number; total: number } | null => {
  if (!cart) return null
  const promos = (cart.promotions ?? []).filter(Boolean) as NonNullable<CartLike["promotions"]>[number][]
  const visible = promos.filter((p) => !isVoucherShippingCode(p!.code))
  if (visible.length !== 1) return null
  const v = visible[0]!
  if (v.is_automatic || !looksLikeVoucherCode(v.code) || v.application_method?.type !== "fixed") return null
  const balance = Number(v.application_method?.value)
  if (!Number.isFinite(balance) || balance <= 0) return null
  if (dobirkaFeeSubtotal(cart.items) !== null) return null

  const packaging = packagingSubtotal(cart.items) ?? 0
  const itemsAll = Number(cart.item_subtotal ?? cart.item_total ?? NaN)
  if (!Number.isFinite(itemsAll)) return null
  const goods = Math.max(0, itemsAll - packaging)
  /* Plná cena dopravy: před slevou, ať byla sleva z poukazu jakákoli. */
  const shipping = Number(
    cart.shipping_subtotal ??
      Number(cart.shipping_total ?? 0) + Number(cart.shipping_discount_total ?? 0)
  )
  if (!Number.isFinite(shipping)) return null

  const onGoods = Math.min(balance, goods)
  let rest = balance - onGoods
  const onPackaging = on ? Math.min(rest, packaging) : 0
  rest -= onPackaging
  const onShipping = on ? Math.min(rest, shipping) : 0
  const discount = onGoods + onPackaging + onShipping
  return { discount, shipping, total: Math.max(0, goods + packaging + shipping - discount) }
}

/**
 * Součty, které teď ukázat místo serverových: jen když zákazník přepnul a server
 * ještě neodpověděl. `null` = ukaž čísla košíku.
 */
export const useVoucherExtrasPreview = (cart: CartLike | null | undefined) => {
  const p = usePendingExtras()
  if (!p || !cart || p.cartId !== cart.id || p.on === extrasOnServer(cart)) return null
  return previewVoucherExtras(cart, p.on)
}
