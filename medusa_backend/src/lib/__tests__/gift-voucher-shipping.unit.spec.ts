/**
 * Poukaz kryje zlevněné výrobky, balné a poštovné (12. 12. 2026, Matěj):
 * „poukaz kryl produkty + zaškrtávátko i na poštovné a balné, výchozí zapnuto".
 */
import { planVoucherShipping, voucherCoversExtras } from "../gift-voucher-shipping"
import { voucherFlipsFor } from "../packaging"
import {
  isVoucherShippingCode,
  voucherCodeOfShippingCode,
  voucherShippingCode,
} from "../../modules/gift-voucher/code"

describe("skrytý kód poukazu na poštovné", () => {
  it("tvar <KÓD>-DOPRAVA a zpět", () => {
    expect(voucherShippingCode("d7rb-bh62")).toBe("D7RBBH62-DOPRAVA")
    expect(voucherCodeOfShippingCode("D7RBBH62-DOPRAVA")).toBe("D7RBBH62")
    expect(isVoucherShippingCode("D7RBBH62")).toBe(false)
    expect(isVoucherShippingCode("SLEVA10-DOPRAVA")).toBe(false) // není kód poukazu
  })

  it("zaškrtávátko: výchozí zapnuto, vypnuto jen výslovným false", () => {
    expect(voucherCoversExtras(undefined)).toBe(true)
    expect(voucherCoversExtras({})).toBe(true)
    expect(voucherCoversExtras({ voucher_extras: true })).toBe(true)
    expect(voucherCoversExtras({ voucher_extras: false })).toBe(false)
  })

  const cart = (over: Record<string, unknown> = {}) => ({
    id: "cart_1",
    metadata: {},
    promotions: [{ code: "D7RBBH62" }],
    items: [
      { adjustments: [{ code: "D7RBBH62", amount: 800 }] }, // výrobek
      { adjustments: [{ code: "D7RBBH62", amount: 10 }] }, // balné
    ],
    shipping_methods: [{ subtotal: 140 }],
    ...over,
  })

  it("zbytek poukazu po zboží jde na poštovné", () => {
    const plan = planVoucherShipping(cart(), new Map([["D7RBBH62", 1000]]))
    expect([...plan.desired]).toEqual([["D7RBBH62-DOPRAVA", 190]])
    expect(plan.add).toEqual(["D7RBBH62-DOPRAVA"])
    expect(plan.remove).toEqual([])
  })

  it("odškrtnuto → kód dopravy pryč", () => {
    const plan = planVoucherShipping(
      cart({ metadata: { voucher_extras: false }, promotions: [{ code: "D7RBBH62" }, { code: "D7RBBH62-DOPRAVA" }] }),
      new Map([["D7RBBH62", 1000]])
    )
    expect(plan.desired.size).toBe(0)
    expect(plan.remove).toEqual(["D7RBBH62-DOPRAVA"])
  })

  it("poukaz spotřebovaný zbožím nebo bez dopravy → nic", () => {
    expect(planVoucherShipping(cart(), new Map([["D7RBBH62", 810]])).desired.size).toBe(0)
    expect(planVoucherShipping(cart({ shipping_methods: [] }), new Map([["D7RBBH62", 1000]])).desired.size).toBe(0)
  })

  it("poukaz zmizel z košíku → kód dopravy pryč", () => {
    const plan = planVoucherShipping(cart({ promotions: [{ code: "D7RBBH62-DOPRAVA" }] }), new Map())
    expect(plan.remove).toEqual(["D7RBBH62-DOPRAVA"])
  })
})

describe("voucherFlipsFor — poukaz kryje i zlevněné kusy", () => {
  const item = (id: string, product: Record<string, unknown> | null, is_discountable: boolean) => ({
    id,
    is_discountable,
    product,
    metadata: {},
  })

  it("s poukazem zapne slevu na zlevněných, výprodeji i Bez slev. kódů; poukaz nikdy", () => {
    const items = [
      item("sale", { id: "p1", discountable: false, metadata: {} }, false),
      item("nopromo", { id: "p2", discountable: false, metadata: { no_promo: true } }, false),
      item("normal", { id: "p3", discountable: true, metadata: {} }, true),
      item("voucher", { id: "p4", discountable: false, metadata: { gift_voucher: true } }, false),
    ]
    expect(voucherFlipsFor(items, true).map((f) => f.id)).toEqual(["sale", "nopromo"])
  })

  it("bez poukazu vrátí zlevněné zpátky na false", () => {
    const items = [item("sale", { id: "p1", discountable: false, metadata: {} }, true)]
    expect(voucherFlipsFor(items, false)).toEqual([{ id: "sale", is_discountable: false }])
  })
})
