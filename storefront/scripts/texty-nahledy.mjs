// Seznam „věta → stránka" pro backend (GET /admin/texty) z jediného zdroje
// src/lib/studio-preview/vety.ts. `--check` jen ověří, že soubor nezastaral.
import fs from "node:fs"
import { STRANKY_VET, VETY_MIMO_STUDIO } from "../src/lib/studio-preview/vety.ts"

const cil = new URL("../../backend/src/admin/write/texty_nahledy.json", import.meta.url)
const { shop_text_keys: klice } = JSON.parse(fs.readFileSync(new URL("../../backend/assets/vychozi-texty.json", import.meta.url), "utf8"))
const nahledy = {}
for (const { adresa, vety } of STRANKY_VET) for (const klic of Object.keys(vety)) {
  if (nahledy[klic]) throw new Error(`Věta ${klic} je na dvou stránkách.`)
  nahledy[klic] = adresa
}
const bezMista = klice.filter((klic) => !nahledy[klic] && !VETY_MIMO_STUDIO.includes(klic))
const navic = [...Object.keys(nahledy), ...VETY_MIMO_STUDIO].filter((klic) => !klice.includes(klic))
const dvakrat = VETY_MIMO_STUDIO.filter((klic) => nahledy[klic])
if (bezMista.length || navic.length || dvakrat.length) {
  console.error("Bez místa:", bezMista, "\nNeexistují:", navic, "\nMají místo i jsou vynechané:", dvakrat)
  process.exit(1)
}
const vystup = JSON.stringify({ nahledy, nazvy: Object.fromEntries(STRANKY_VET.map(({ adresa, nazev }) => [adresa, nazev])), vynechat: VETY_MIMO_STUDIO }, null, 1) + "\n"
const dnes = fs.existsSync(cil) ? fs.readFileSync(cil, "utf8").replace(/\r\n/g, "\n") : ""
if (process.argv.includes("--check")) {
  if (dnes !== vystup) { console.error("texty_nahledy.json zastaral — node scripts/texty-nahledy.mjs"); process.exit(1) }
} else fs.writeFileSync(cil, vystup)
console.log(`${Object.keys(nahledy).length} vět na ${STRANKY_VET.length} stránkách, ${VETY_MIMO_STUDIO.length} vynechaných`)
