// Ruční srovnání Medusa ↔ Rust přes skutečný obchod (11. 12. 2026, Keramická zahrada).
//
//   node backend/tools/side-by-side.mjs --phase=pickup     # osobní odběr + platba při vyzvednutí → objednávka
//   node backend/tools/side-by-side.mjs --phase=comgate    # Česká pošta na adresu + ComGate → STOP před bránou
//   node backend/tools/side-by-side.mjs --phase=compare    # jen porovná objednávky obou stran v DB
//
// Tentýž průchod v Playwrightu nad obchodem s Medusou (:8000 → :9418, kz_medusa) a s Rustem
// (:8100 → :9410, kz_rust); obě strany mají SKUTEČNÉ testovací služby (ComGate COMGATE_TEST=1,
// ČP b2b-test, iDoklad). Prohlížeč smí jen na localhost. U ComGate se klik na „Objednat“
// zachytí na odchodu na platební bránu: platba je u ComGate založená (test), ale nezaplacená —
// adresa brány se vypíše a uloží do backend/.logs/side-by-side.json; platí se ručně.
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, "../..")
const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=") ?? d
const PHASE = arg("phase", "pickup")
const ONLY = arg("only", "")
const PRODUCT = arg("product", "mala-kyticka-ruzne-druhy")
// Výchozí: viditelné okno Edge (majitel sleduje, co se testuje). `--headless` = bez okna.
const HEADLESS = process.argv.includes("--headless")
// Jak dlouho nechat bránu ComGate otevřenou a čekat na ruční zaplacení (minuty).
const PAY_WAIT_MIN = Number(arg("pay-wait", 45))
const outFile = path.join(repo, "backend/.logs/side-by-side.json")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const envOf = (f) => fs.readFileSync(path.join(repo, f), "utf8").match(/^DATABASE_URL=(.+)$/m)[1].trim()
const SIDES = [
  { name: "MEDUSA", sf: "http://localhost:8000", be: "9418", db: envOf("medusa_backend/.env") },
  { name: "RUST", sf: "http://localhost:8100", be: "9410", db: envOf("backend/.env") },
].filter((s) => !ONLY || s.name.toLowerCase() === ONLY.toLowerCase())
for (const s of SIDES) if (!/\/kz_(medusa|rust)$/.test(new URL(s.db).pathname)) throw new Error(`${s.name}: databáze není testovací kopie`)

const pgDir = path.join(repo, "medusa_backend/node_modules/.pnpm", fs.readdirSync(path.join(repo, "medusa_backend/node_modules/.pnpm")).filter((d) => /^pg@\d/.test(d)).sort().pop(), "node_modules/pg")
const { Client } = createRequire(path.join(pgDir, "package.json"))(pgDir)
const pwDir = path.join(repo, "storefront/node_modules/playwright")
const { chromium } = createRequire(path.join(pwDir, "package.json"))(pwDir)

const state = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, "utf8")) : {}
const save = () => fs.writeFileSync(outFile, JSON.stringify(state, null, 2))
const emailFor = (side, phase) => `test-${side.name.toLowerCase()}-${phase}@kz.test`

async function walk(side, phase) {
  const log = (ok, name, note = "") => console.log(`${side.name} ${ok ? "✔" : "✘"} ${name}${note ? ` — ${note}` : ""}`)
  const browser = await chromium.launch(
    HEADLESS ? { headless: true } : { channel: "msedge", headless: false, slowMo: 120, args: ["--window-size=1440,1250", "--window-position=40,40"] }
  )
  const ctx = await browser.newContext({ viewport: HEADLESS ? { width: 1400, height: 2400 } : { width: 1420, height: 1100 }, locale: "cs-CZ" })
  const gateway = { url: null, open: false }
  const blocked = {}
  // Ven jen platební brána ComGate (a po jejím otevření vše, co brána potřebuje); obchod
  // jinak nesmí volat analytiku ani mapy s testovacími daty.
  await ctx.route("**/*", (route) => {
    const u = new URL(route.request().url())
    if (["localhost", "127.0.0.1"].includes(u.hostname)) return route.continue()
    if (phase === "comgate" && u.hostname.endsWith("comgate.cz") && route.request().isNavigationRequest() && !gateway.url) {
      gateway.url = u.toString()
      gateway.open = true
    }
    if (gateway.open) return route.continue()
    blocked[u.hostname] = (blocked[u.hostname] ?? 0) + 1
    return route.abort()
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(180_000)
  page.setDefaultNavigationTimeout(240_000)
  const backendErrors = []
  page.on("response", (r) => {
    const u = new URL(r.url())
    if (u.port === side.be && r.status() >= 400 && r.status() !== 401) backendErrors.push(`${r.request().method()} ${u.pathname} → ${r.status()}`)
  })
  const settle = () => page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {})
  const jsClick = async (loc) => {
    await loc.waitFor({ state: "attached" })
    await loc.evaluate((e) => e.click())
  }
  const step = async (name, fn) => {
    const t0 = Date.now()
    try {
      const note = await fn()
      log(true, name, `${note ?? ""} (${Math.round((Date.now() - t0) / 100) / 10} s)`)
    } catch (e) {
      const shot = path.join(repo, `backend/.logs/sbs-${side.name.toLowerCase()}-${phase}.png`)
      await page.screenshot({ path: shot }).catch(() => {})
      log(false, name, `${String(e?.message ?? e).split("\n")[0].slice(0, 300)} — ${page.url()} (snímek ${path.relative(repo, shot)})`)
      throw e
    }
  }
  const result = { email: emailFor(side, phase), at: new Date().toISOString() }
  try {
    await step("domovská stránka", async () => {
      const r = await page.goto(`${side.sf}/cz`, { waitUntil: "domcontentloaded" })
      if (!r || r.status() >= 400) throw new Error(`HTTP ${r?.status()}`)
      await page.getByRole("button", { name: /Odmítnout vše/ }).first().click({ timeout: 10_000 }).catch(() => {})
      await settle()
      return await page.title()
    })
    await step(`výrobek ${PRODUCT} → do košíku`, async () => {
      const r = await page.goto(`${side.sf}/cz/products/${PRODUCT}`, { waitUntil: "domcontentloaded" })
      if (!r || r.status() >= 400) throw new Error(`HTTP ${r?.status()}`)
      await settle()
      const btn = page.locator("[data-testid=add-product-button]").first()
      await btn.waitFor({ state: "visible" })
      const added = page.waitForResponse((x) => x.request().method() === "POST" && (Boolean(x.request().headers()["next-action"]) || /\/store\/carts\/[^/]+\/line-items/.test(x.url())), { timeout: 120_000 })
      await btn.click()
      const x = await added
      if (x.status() >= 400) throw new Error(`přidání do košíku: ${x.status()}`)
      await settle()
      return `přidáno (${x.status()})`
    })
    const stepOf = (u = page.url()) => new URL(u).searchParams.get("step") ?? "address"
    const delivery = phase === "pickup" ? /Osobní odběr/i : /Česká pošta.*adres|na adresu/i
    const payment = phase === "pickup" ? /při (vyzvednutí|převzetí)|na místě|v provozovně/i : "comgate"
    await step("pokladna až na přehled", async () => {
      await page.goto(`${side.sf}/cz/checkout`, { waitUntil: "domcontentloaded" })
      await settle()
      await page.getByRole("button", { name: /Odmítnout vše/ }).first().click({ timeout: 5000 }).catch(() => {})
      const fill = async (id, v) => {
        const f = page.locator(`[data-testid=${id}]`).first()
        if (await f.count()) await f.fill(v)
      }
      const done = []
      for (let i = 0; i < 10; i++) {
        const st = stepOf()
        done.push(st)
        if (st === "review") break
        for (let attempt = 0; attempt < 3 && stepOf() === st; attempt++) {
          if (attempt > 0) {
            await page.reload({ waitUntil: "domcontentloaded" })
            await settle()
          }
          if (st === "address") {
            await fill("shipping-email-input", result.email)
            await fill("shipping-first-name-input", "TEST")
            await fill("shipping-last-name-input", `${side.name} Nováková`)
            await fill("shipping-address-input", "Na Příkopě 1")
            await fill("shipping-city-input", "Praha")
            await fill("shipping-postal-code-input", "11000")
            await fill("shipping-phone-input", "+420777000111")
            await jsClick(page.locator("[data-testid=submit-address-button]").first())
          } else if (st === "delivery") {
            const opt = page.locator("[data-testid=delivery-option-radio]").filter({ hasText: delivery }).first()
            if ((await opt.getAttribute("aria-checked")) !== "true") {
              await opt.focus()
              await page.keyboard.press("Space")
              await page.waitForFunction((el) => el?.getAttribute("aria-checked") === "true", await opt.elementHandle(), { timeout: 60_000 })
            }
            const submit = page.locator("[data-testid=submit-delivery-option-button]").first()
            const enabled = await page.waitForFunction((el) => el && !el.disabled, await submit.elementHandle(), { timeout: 30_000 }).then(() => true, () => false)
            if (!enabled) continue
            await jsClick(submit)
          } else if (st === "note") {
            await jsClick(page.locator("[data-testid=checkout-note-continue]").first())
          } else if (st === "payment") {
            if (payment === "comgate") {
              await jsClick(page.locator("button[data-group]:not([data-group=extra])").first())
              const confirm = page.locator("[data-testid=confirm-comgate-payment-button]").first()
              if (!(await confirm.isVisible().catch(() => false))) {
                const method = page.locator("button[data-active]:not([data-group])").first()
                await method.waitFor({ state: "attached", timeout: 10_000 }).catch(() => {})
                if (await method.count()) await jsClick(method)
              }
              await jsClick(confirm)
            } else {
              const tile = page.locator("button[data-group=extra]").filter({ hasText: payment }).first()
              if ((await tile.getAttribute("aria-pressed")) !== "true") await jsClick(tile)
              const submit = page.locator("[data-testid=submit-payment-button]").first()
              await submit.waitFor({ state: "attached", timeout: 30_000 })
              const enabled = await page.waitForFunction((el) => el && !el.disabled, await submit.elementHandle(), { timeout: 30_000 }).then(() => true, () => false)
              if (!enabled) continue
              await jsClick(submit)
            }
          } else throw new Error(`neznámý krok pokladny ${st}`)
          await page.waitForURL((u) => stepOf(u.toString()) !== st, { timeout: 60_000 }).catch(() => {})
        }
        await settle()
        if (stepOf() === st) {
          const errs = (await page.locator("[data-testid$=error-message]").allInnerTexts().catch(() => [])).map((t) => t.trim()).filter(Boolean)
          throw new Error(`pokladna nepostoupila z kroku „${st}“${errs.length ? ` — ${errs.join(" · ")}` : ""}`)
        }
      }
      if (stepOf() !== "review") throw new Error(`nedošla na přehled (${done.join(" → ")})`)
      const terms = page.locator("[data-testid=terms-checkbox]").first()
      if (await terms.count()) await terms.check({ force: true }).catch(() => terms.click({ force: true }))
      result.total = (await page.locator("[data-testid=cart-total]").first().innerText().catch(() => "")).trim()
      return `${done.join(" → ")}; celkem ${result.total || "?"}`
    })
    if (phase === "pickup") {
      await step("objednat → potvrzení", async () => {
        await jsClick(page.locator("[data-testid=submit-order-button]").first())
        await page.waitForURL(/\/order\/[^/]+\/confirmed|\/cart\/[^/]+\/confirmed/, { timeout: 120_000 })
        await settle()
        result.confirmed = new URL(page.url()).pathname
        await sleep(4000)
        return result.confirmed
      })
    } else {
      await step("objednat → STOP na platební bráně ComGate", async () => {
        result.cartUrl = page.url()
        await jsClick(page.locator("[data-testid=submit-order-button]").first())
        for (let i = 0; i < 240 && !gateway.url; i++) await sleep(500)
        if (!gateway.url) throw new Error("platební brána se neotevřela")
        result.gateway = gateway.url
        state[`${side.name}-${phase}`] = result
        save()
        return "platba založená u ComGate, NEZAPLACENO — skript na bráně nic nevyplňuje ani neklikne"
      })
      console.log(`${side.name} BRÁNA OTEVŘENÁ V EDGE (nezaplaceno): ${gateway.url}`)
      console.log(`${side.name} čekám na ruční zaplacení a návrat do obchodu (nejdéle ${PAY_WAIT_MIN} min)…`)
      // Nejdřív musí okno opravdu stát na bráně (adresa se zapíše až po odchodu z obchodu —
      // dřív podmínka „jsme v obchodě“ platila hned a okno se zavřelo uprostřed placení).
      await page.waitForURL((u) => !u.toString().startsWith(side.sf), { timeout: 120_000 }).catch(() => {})
      const back = await page
        .waitForURL((u) => u.toString().startsWith(side.sf), { timeout: PAY_WAIT_MIN * 60_000 })
        .then(() => true, () => false)
      if (back) {
        await page.waitForURL(/confirmed/, { timeout: 180_000 }).catch(() => {})
        await settle()
        result.returnedTo = new URL(page.url()).pathname
        console.log(`${side.name} návrat z brány → ${result.returnedTo}`)
        await sleep(5000)
      } else console.log(`${side.name} nezaplaceno v čase — okno zavírám, platba u ComGate zůstane nezaplacená`)
    }
  } catch {
    result.failed = true
  } finally {
    result.backendErrors = backendErrors
    result.blocked = blocked
    await browser.close()
  }
  return result
}

async function compare() {
  const rows = {}
  for (const s of SIDES) {
    const c = new Client({ connectionString: s.db })
    await c.connect()
    rows[s.name] = (await c.query(`
      select o.display_id, o.email, o.status, o.currency_code,
        (select json_agg(json_build_object('title', li.title, 'qty', oi.quantity, 'unit', li.unit_price) order by li.title)
           from order_item oi join order_line_item li on li.id = oi.item_id where oi.order_id = o.id and oi.deleted_at is null) items,
        (select json_agg(json_build_object('name', sm.name, 'amount', sm.amount)) from order_shipping os join order_shipping_method sm on sm.id = os.shipping_method_id where os.order_id = o.id and os.deleted_at is null) shipping,
        (select json_agg(json_build_object('provider', p.provider_id, 'amount', p.amount, 'captured', p.captured_at is not null))
           from order_payment_collection opc join payment p on p.payment_collection_id = opc.payment_collection_id where opc.order_id = o.id) payments,
        (select array_agg(k order by k) from jsonb_object_keys(coalesce(o.metadata, '{}'::jsonb)) k) meta_keys,
        o.metadata->>'idoklad_invoice_number' invoice
      from "order" o where o.email like 'test-%@kz.test' order by o.created_at`)).rows
    await c.end()
  }
  for (const [name, list] of Object.entries(rows)) {
    console.log(`\n== ${name}: ${list.length} testovacích objednávek`)
    for (const o of list) console.log(JSON.stringify(o))
  }
}

if (PHASE === "compare") await compare()
else {
  for (const side of SIDES) {
    console.log(`\n── ${side.name} (${side.sf}) — ${PHASE}`)
    const r = await walk(side, PHASE)
    state[`${side.name}-${PHASE}`] = r
    save()
    if (r.gateway) console.log(`${side.name} BRÁNA (nezaplaceno): ${r.gateway}`)
    if (r.backendErrors.length) console.log(`${side.name} chyby backendu: ${r.backendErrors.join(" | ")}`)
  }
  await compare()
}
