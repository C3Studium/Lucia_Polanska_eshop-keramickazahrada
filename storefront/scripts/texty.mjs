// Věty obchodu z jediného zdroje `src/lib/texts.ts` do míst, která je čtou mimo React:
//   backend/src/admin/write/texty_katalog.json   popisky, skupiny, výchozí znění a stránky pro Studio
//   backend/assets/vychozi-texty.json            výchozí znění a kontrola zápisu (právní část se nemění)
//   src/lib/constants/texty.ts                   záloha pro chvíli, kdy backend neodpovídá
// `--check` jen ověří, že nic nezastaralo.
import fs from "node:fs"
import { textsCatalogue } from "@c3studium/valecms/texts/define"
import { texts } from "../src/lib/texts.ts"

/** Značky, které majitelka smí z věty vypustit. Ostatní jsou povinné. */
const NEPOVINNE = { "zakazka.panel_zaloha": ["castka"], "zakazka.stitek": ["zaloha", "vyroba"] }

const cesta = (kde) => new URL(`../${kde}`, import.meta.url)
const cist = (kde) => (fs.existsSync(cesta(kde)) ? fs.readFileSync(cesta(kde), "utf8").replace(/\r\n/g, "\n") : "")
const klice = Object.keys(texts.items)
const vynechat = klice.filter((klic) => !texts.items[klic].page)
const katalog = textsCatalogue(texts)
for (const klic of vynechat) {
  delete katalog.meta[klic]
  delete katalog.vychozi[klic]
}
const skupiny = new Set(Object.values(katalog.meta).map((meta) => meta.group))
katalog.skupiny = katalog.skupiny.filter(({ nazev }) => skupiny.has(nazev))

const VYCHOZI = "../backend/assets/vychozi-texty.json"
const snimek = {
  ...JSON.parse(cist(VYCHOZI)),
  _zdroj: "storefront/src/lib/texts.ts (pnpm texty) + medusa_backend/src/lib/legal-facts.ts (backend/tools/texts-snapshot.mjs) — needitovat",
  shop_text_keys: klice,
  shop_text_defaults: klice.map((klic) => [klic, texts.items[klic].default]),
  shop_text_meta: klice.map((klic) => {
    const { maxLength, label, marks = {} } = texts.items[klic]
    const povinne = Object.entries(marks).filter(([znacka]) => !NEPOVINNE[klic]?.includes(znacka))
    return [klic, maxLength, label, povinne.map(([znacka, popis]) => [`{{${znacka}}}`, popis])]
  }),
}

const ZALOHA = "src/lib/constants/texty.ts"
const blok = `export const TEXTY_DEFAULTS = {\n${klice.map((klic) => `  ${JSON.stringify(klic)}:\n    ${JSON.stringify(texts.items[klic].default)},\n`).join("")}}`

const vystupy = {
  "../backend/src/admin/write/texty_katalog.json": JSON.stringify({ ...katalog, vynechat }, null, 1) + "\n",
  [VYCHOZI]: JSON.stringify(snimek, null, 1) + "\n",
  [ZALOHA]: cist(ZALOHA).replace(/export const TEXTY_DEFAULTS = [\s\S]*?(?=\n\nexport )/, () => blok),
}
const stare = Object.keys(vystupy).filter((kde) => cist(kde) !== vystupy[kde])
if (process.argv.includes("--check")) {
  if (stare.length) {
    console.error(`Zastaralo, spusťte pnpm texty: ${stare.join(", ")}`)
    process.exit(1)
  }
} else for (const kde of stare) fs.writeFileSync(cesta(kde), vystupy[kde])
console.log(`${klice.length} vět, ${vynechat.length} se ve Studiu nenabízí, ${stare.length} souborů změněno`)
