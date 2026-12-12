import { test } from "node:test"
import assert from "node:assert/strict"
import { describeBackendFailure } from "../backend-failure"

test("404 = košík není, žádný výpadek", () => {
  assert.deepEqual(describeBackendFailure({ status: 404, message: "Cart not found" }), { kind: "not_found" })
})

test("503 z Rustu = databáze, s celou chybou", () => {
  const f = describeBackendFailure({
    status: 503,
    message: "Nepodařilo se připojit k databázi obchodu: pool timed out while waiting for an open connection",
  })
  assert.equal(f.kind, "down")
  if (f.kind !== "down") return
  assert.equal(f.title, "Nepodařilo se připojit k databázi obchodu.")
  assert.match(f.detail, /HTTP 503 — Nepodařilo se připojit k databázi obchodu: pool timed out/)
})

test("backend vůbec neodpovídá (fetch failed, ECONNREFUSED)", () => {
  const error = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED", message: "connect ECONNREFUSED 127.0.0.1:9410" } })
  const f = describeBackendFailure(error)
  assert.equal(f.kind, "down")
  if (f.kind !== "down") return
  assert.equal(f.title, "Nepodařilo se připojit k databázi obchodu.")
  assert.match(f.detail, /fetch failed — ECONNREFUSED — connect ECONNREFUSED 127\.0\.0\.1:9410/)
})

test("jiná chyba serveru", () => {
  const f = describeBackendFailure({ status: 500, message: "An unknown error occurred." })
  assert.equal(f.kind, "down")
  if (f.kind !== "down") return
  assert.equal(f.title, "Server obchodu vrátil chybu.")
  assert.equal(f.detail, "HTTP 500 — An unknown error occurred.")
})
