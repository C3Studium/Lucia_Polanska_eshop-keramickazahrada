import { test } from "node:test"
import assert from "node:assert/strict"
import { rankBySearch, wordScore } from "../search-rank"

/* Pohyblivé e (11. 12. 2026): „zvonek“ našel 1 výrobek, „zvonky“ 62 —
   v tvarech zvonku / zvonky / zvonkové e mizí. */
test("pohyblivé e: zvonek ~ zvonky, zvonkové; hrnek ~ hrnky; věnec ~ věnce", () => {
  assert.ok(wordScore("zvonek", "zvonky") >= 7)
  assert.ok(wordScore("zvonek", "zvonkove") >= 7)
  assert.ok(wordScore("zvonek", "zvonku") >= 7)
  assert.ok(wordScore("hrnek", "hrnky") >= 7)
  assert.ok(wordScore("domecek", "domecku") >= 7)
  assert.ok(wordScore("venec", "vence") >= 7)
})

test("pohyblivé e neroztahuje shodu na cizí slova", () => {
  assert.equal(wordScore("zvonek", "zvon"), 0)
  assert.equal(wordScore("zvonek", "zvonice"), 0)
  assert.equal(wordScore("venec", "venku"), 0)
})

test("hledání „zvonek“ najde zvonková tlačítka", () => {
  const items = [
    { title: "Zvonkové tlačítko Retro, Smetana" },
    { title: "Bezdrátové zvonky" },
    { title: "Pomněnka - různé barvy" },
  ]
  const found = rankBySearch(items, "zvonek", (i) => ({ title: i.title })).map((i) => i.title)
  assert.deepEqual(found.sort(), ["Bezdrátové zvonky", "Zvonkové tlačítko Retro, Smetana"])
})

test("dosavadní chování drží", () => {
  assert.equal(wordScore("kvetinac", "kvetinac"), 10)
  assert.ok(wordScore("kvetinac", "kvetinace") >= 7)
  assert.equal(wordScore("kvetinac", "kvetiny"), 0)
})
