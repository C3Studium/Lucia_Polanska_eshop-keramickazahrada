import { test } from "node:test"
import assert from "node:assert/strict"
import { isCommissionFullyPaid } from "../commission-paid"

test("doplaceno, nic nezbývá → plně zaplaceno", () => {
  assert.equal(isCommissionFullyPaid({ is_commission: true, deposit_paid: 500, balance_paid: 500, outstanding: 0 } as any), true)
})

test("jen záloha → ne", () => {
  assert.equal(isCommissionFullyPaid({ is_commission: true, deposit_paid: 500, balance_paid: 0, outstanding: 500 } as any), false)
})

test("součty z totals mají přednost", () => {
  assert.equal(
    isCommissionFullyPaid({
      is_commission: true,
      commissions: [{ balance_paid: 300, outstanding: 0 }, { balance_paid: 0, outstanding: 200 }],
      totals: { deposit_paid: 400, balance_paid: 300, outstanding: 200 },
    } as any),
    false
  )
})

test("zrušená zakázka ani objednávka bez zakázky → ne", () => {
  assert.equal(isCommissionFullyPaid({ is_commission: true, balance_paid: 500, outstanding: 0, cancelled_at: "2026-12-01" } as any), false)
  assert.equal(isCommissionFullyPaid({ is_commission: false } as any), false)
  assert.equal(isCommissionFullyPaid(null), false)
})
