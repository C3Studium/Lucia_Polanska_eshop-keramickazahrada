import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { _resetIdempotency } from "../send"
import { handleEmailRequest } from "../http"

/**
 * Kontrakt interního e-mailového API (`app/api/internal/email/*`) — tentýž,
 * podle kterého se píše backend v Rustu. Hlídá stavové kódy, tvar odpovědí
 * a chyb `{ type, message }`.
 */
describe("interní e-mailové API", () => {
  let outbox: string
  let env: NodeJS.ProcessEnv
  const legalFacts = async () => null

  beforeEach(() => {
    _resetIdempotency()
    outbox = mkdtempSync(path.join(tmpdir(), "outbox-"))
    env = { SERVICE_PAIR_SECRET: "tajne", RESEND_API_KEY: "", EMAIL_OUTBOX_DIR: outbox } as unknown as NodeJS.ProcessEnv
  })
  afterEach(() => rmSync(outbox, { recursive: true, force: true }))

  const post = (endpoint: "send" | "render", body: unknown, secret: string | null = "tajne") =>
    handleEmailRequest(
      endpoint,
      new Request(`http://storefront/api/internal/email/${endpoint}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(secret ? { authorization: `Bearer ${secret}` } : {}),
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      { env, loadLegalFacts: legalFacts }
    )

  const reset = { template: "password-reset", data: { reset_url: "https://eshop.example/cz/reset?t=1", email: "jana@example.cz" } }

  it("send nanečisto → 200 { id: null, status: dry_run, subject } a soubor v outboxu", async () => {
    const response = await post("send", { ...reset, to: "jana@example.cz", idempotency_key: "k1" })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: null, status: "dry_run", subject: "Nové heslo — odkaz platí 15 minut" })
    expect(readdirSync(outbox)).toHaveLength(1)

    const again = await post("send", { ...reset, to: "jana@example.cz", idempotency_key: "k1" })
    expect(await again.json()).toMatchObject({ status: "skipped" })
    expect(readdirSync(outbox)).toHaveLength(1)
  })

  it("render → 200 { subject, html, text }, locale z požadavku", async () => {
    const response = await post("render", { ...reset, locale: "en" })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(Object.keys(body).sort()).toEqual(["html", "subject", "text"])
    expect(body.subject).toBe("Your new password — the link is valid for 15 minutes")
    expect(body.html).toContain('lang="en"')
    expect(body.text).toContain("https://eshop.example/cz/reset?t=1")
  })

  it("render s preview: true bere ukázková data šablony", async () => {
    const response = await post("render", { template: "gift-voucher", preview: true })
    expect(response.status).toBe(200)
    expect((await response.json()).html).toContain("<!DOCTYPE html")
  })

  it("401 bez tajemství nebo se špatným", async () => {
    for (const secret of [null, "spatne"]) {
      const response = await post("send", { ...reset, to: "jana@example.cz" }, secret)
      expect(response.status).toBe(401)
      expect(await response.json()).toMatchObject({ type: "unauthorized" })
    }
  })

  it("401, když storefront tajemství nemá vůbec", async () => {
    env = { ...env, SERVICE_PAIR_SECRET: "", REVALIDATE_SECRET: "" }
    expect((await post("send", { ...reset, to: "jana@example.cz" })).status).toBe(401)
  })

  it("400 neznámá šablona a vadné tělo", async () => {
    const unknown = await post("send", { template: "neexistuje", to: "a@example.cz", data: {} })
    expect(unknown.status).toBe(400)
    expect(await unknown.json()).toMatchObject({ type: "unknown_template" })

    for (const body of [
      "{nejson",
      { ...reset },
      { ...reset, to: "neni-email" },
      { ...reset, to: "a@example.cz", data: "x" },
      { ...reset, to: "a@example.cz", attachments: [{ filename: "a.pdf", content_base64: "***" }] },
    ]) {
      const response = await post("send", body)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ type: "invalid_body", message: expect.any(String) })
    }
  })

  it("405 na špatnou metodu", async () => {
    const response = await handleEmailRequest(
      "send",
      new Request("http://storefront/api/internal/email/send", { method: "GET", headers: { authorization: "Bearer tajne" } }),
      { env }
    )
    expect(response.status).toBe(405)
  })

  it("502, když Resend e-mail odmítne", async () => {
    env = { ...env, RESEND_API_KEY: "re_test", RESEND_FROM_EMAIL: "obchod@example.cz" }
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined)
    const response = await handleEmailRequest(
      "send",
      new Request("http://storefront/api/internal/email/send", {
        method: "POST",
        headers: { authorization: "Bearer tajne", "content-type": "application/json" },
        body: JSON.stringify({ ...reset, to: "jana@example.cz" }),
      }),
      {
        env,
        loadLegalFacts: legalFacts,
        sendDeps: {
          resend: { emails: { send: async () => ({ data: null, error: { name: "validation_error", message: "Domain not verified" } }) } },
        },
      }
    )
    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ type: "provider_error", message: expect.stringContaining("Domain not verified") })
    error.mockRestore()
  })

  it("templates → seznam šablon s předmětem a poli", async () => {
    const response = await handleEmailRequest(
      "templates",
      new Request("http://storefront/api/internal/email/templates", { headers: { authorization: "Bearer tajne" } }),
      { env }
    )
    const { templates } = await response.json()
    expect(templates).toHaveLength(64)
    expect(templates.find((item: { id: string }) => item.id === "order-placed")).toMatchObject({
      subject: "Objednávku mám, děkuji",
      fields: expect.objectContaining({ title: expect.any(String) }),
    })
  })
})
