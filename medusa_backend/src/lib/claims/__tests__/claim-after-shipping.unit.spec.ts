import { CLAIM_BLOCK_NOT_SHIPPED, canClaim, withdrawalGate } from "../context"
import { checkClaimRules } from "../intake"

/** Reklamace až po odeslání; před odesláním jde jen vrácení peněz (12. 12. 2026). */
describe("reklamace až po odeslání", () => {
  const notShipped: any = { id: "order_1", items: [{ id: "i1", quantity: 1 }], fulfillments: [] }
  const shipped: any = { ...notShipped, fulfillments: [{ shipped_at: "2026-12-01T10:00:00Z" }] }

  it("brána řekne, jestli jde reklamovat", () => {
    expect(canClaim(notShipped)).toBe(false)
    expect(canClaim(shipped)).toBe(true)
    expect(canClaim({ ...notShipped, fulfillments: [{ shipped_at: "2026-12-01T10:00:00Z", canceled_at: "2026-12-01T11:00:00Z" }] })).toBe(false)
    const gate = withdrawalGate(notShipped, [])
    expect(gate.can_claim).toBe(false)
    expect(gate.claim_block_reason).toBe(CLAIM_BLOCK_NOT_SHIPPED)
  })

  it("server reklamaci neodeslané objednávky odmítne", () => {
    const verdict = checkClaimRules(notShipped, [], {
      kind: "reklamace",
      reason: "Prasklina",
      requested_resolution: "replace",
      line_items: [{ line_item_id: "i1", quantity: 1 }],
    } as any)
    expect(verdict).toEqual({ ok: false, message: CLAIM_BLOCK_NOT_SHIPPED })
  })
})
