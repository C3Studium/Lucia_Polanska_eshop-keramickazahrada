// Otevře platební bránu ComGate ve viditelném okně Edge a čeká na ruční zaplacení
// (nejdéle --wait minut). Návrat do obchodu jen zapíše; nic nevyplňuje ani neklikne.
//   node backend/tools/open-gateway.mjs https://pay1.comgate.cz/init?id=XXXX --wait=120
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const url = process.argv[2]
if (!/^https:\/\/[a-z0-9.]*comgate\.cz\//.test(url ?? "")) throw new Error("jen adresa brány ComGate")
const wait = Number(process.argv.find((a) => a.startsWith("--wait="))?.slice(7) ?? 120)
const pw = path.join(repo, "storefront/node_modules/playwright")
const { chromium } = createRequire(path.join(pw, "package.json"))(pw)
const browser = await chromium.launch({ channel: "msedge", headless: false, args: ["--window-size=1000,1250", "--window-position=60,40"] })
const page = await (await browser.newContext({ viewport: { width: 980, height: 1100 }, locale: "cs-CZ" })).newPage()
page.on("close", () => console.log("okno zavřeno"))
await page.goto(url, { waitUntil: "domcontentloaded" })
console.log(`brána otevřená: ${page.url()}`)
const back = await page.waitForURL((u) => /^http:\/\/localhost/.test(u.toString()), { timeout: wait * 60_000 }).then(() => true, () => false)
console.log(back ? `návrat do obchodu: ${page.url()}` : "bez návratu v čase")
await new Promise((r) => setTimeout(r, back ? 60_000 : 0))
await browser.close()
