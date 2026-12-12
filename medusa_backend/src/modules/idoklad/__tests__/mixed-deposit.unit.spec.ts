import { buildMixedDepositItems } from "../utils"

/**
 * Míchaný košík (12. 12. 2026): faktura za první platbu = zboží po řádcích +
 * poštovné + jeden řádek zálohy; čistá zakázka zůstává jednořádková.
 */
describe("buildMixedDepositItems", () => {
  const order: any = {
    total: 4672,
    shipping_total: 122,
    shipping_methods: [{ name: "Česká pošta" }],
    items: [
      { id: "a", product_title: "Miska", quantity: 2, total: 500 },
      { id: "z", product_title: "Pán lesa", quantity: 1, total: 4300 },
    ],
  }

  it("zboží, poštovné a jeden řádek zálohy", () => {
    const out = buildMixedDepositItems(order, ["z"], 1697, "Záloha k zakázce č. 114", true)
    expect(out?.deposit).toBe(1075)
    expect(out?.items.map((i) => i.Name)).toEqual([
      "Miska",
      "Poštovné — Česká pošta",
      "Záloha k zakázce č. 114",
    ])
    expect(out?.items[0]).toMatchObject({ Amount: 2, UnitPrice: 250 })
    const sum = out!.items.reduce((s, i) => s + i.Amount * i.UnitPrice, 0)
    expect(sum).toBe(1697)
  })

  it("čistá zakázka nebo neznámé řádky zakázky → null", () => {
    expect(
      buildMixedDepositItems({ ...order, items: [order.items[1]] }, ["z"], 1075, "Záloha", true)
    ).toBeNull()
    expect(buildMixedDepositItems(order, [], 1697, "Záloha", true)).toBeNull()
  })
})
