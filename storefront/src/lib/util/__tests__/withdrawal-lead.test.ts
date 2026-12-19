import { test } from "node:test"
import assert from "node:assert/strict"
import { withdrawalLead } from "../withdrawal-lead"

test("s datem lhůty naváže na větu z Textů obchodu", () => {
  assert.deepEqual(withdrawalLead({ kind: "available", deadlineText: "27. 11. 2026" }, "delivered"), {
    id: "order.withdrawal_2",
    text: " 27. 11. 2026 (14 dnů od převzetí zboží).",
  })
})

test("před odesláním věta 1", () => {
  assert.deepEqual(withdrawalLead({ kind: "available" }, "not_shipped"), { id: "order.withdrawal_1", text: "" })
})

test("bez data obecná věta, nedostupné vlastní text", () => {
  assert.match(withdrawalLead({ kind: "available" }, "delivered").text, /do 14 dnů od převzetí/)
  assert.equal(withdrawalLead({ kind: "blocked", text: "Lhůta uplynula." }, "delivered").text, "Lhůta uplynula.")
})
