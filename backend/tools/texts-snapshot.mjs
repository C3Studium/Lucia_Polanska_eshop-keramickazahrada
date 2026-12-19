// Právní údaje pro Rust — jediný zdroj pravdy zůstává v TS. Věty obchodu ve stejném souboru
// píše `pnpm texty` ve storefrontu (zdroj `storefront/src/lib/texts.ts`); tady se nemění.
//
//   node backend-rs/tools/texts-snapshot.mjs           # zapíše backend-rs/assets/vychozi-texty.json
//   node backend-rs/tools/texts-snapshot.mjs --check   # jen ověří, že snímek sedí se zdrojem (kód 1 = zastaralý)
//
// Čte `medusa_backend/src/lib/legal-facts.ts` (`LEGAL_FACT_KEYS`, `LEGAL_FACT_DEFAULTS`) — soubor
// je bez importů, Node 22.6+ ho načte přímo (odstranění typů). Rust snímek vkládá
// `include_str!` (`src/store/texty.rs`), takže texty se v Rustu nikde nepřepisují.
// Pořadí klíčů = pořadí objektu výchozích hodnot (tak je vrací i Medusa).

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, "..")
const lib = path.resolve(root, "../medusa_backend/src/lib")
const out = path.join(root, "assets/vychozi-texty.json")

const pravni = await import(pathToFileURL(path.join(lib, "legal-facts.ts")).href)

const snapshot = {
  ...JSON.parse(fs.readFileSync(out, "utf8")),
  legal_fact_keys: [...pravni.LEGAL_FACT_KEYS],
  legal_fact_defaults: Object.entries(pravni.LEGAL_FACT_DEFAULTS),
}
const text = JSON.stringify(snapshot, null, 1) + "\n"

if (process.argv.includes("--check")) {
  const current = fs.existsSync(out) ? fs.readFileSync(out, "utf8").replace(/\r\n/g, "\n") : ""
  if (current !== text) {
    console.error(`${path.relative(process.cwd(), out)} je zastaralý — pusť node backend-rs/tools/texts-snapshot.mjs`)
    process.exit(1)
  }
  console.log("výchozí texty sedí se zdrojem")
} else {
  fs.writeFileSync(out, text)
  console.log(`${path.relative(process.cwd(), out)}: ${snapshot.shop_text_defaults.length} textů, ${snapshot.legal_fact_defaults.length} právních údajů`)
}
