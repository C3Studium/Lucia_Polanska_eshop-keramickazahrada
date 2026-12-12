import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import * as render from "../render"

jest.mock("../render", () => {
  const actual = jest.requireActual("../render")
  return { ...actual, renderEmail: jest.fn(actual.renderEmail) }
})

import {
  _resetIdempotency,
  attachmentsFromData,
  describeResendError,
  EmailProviderError,
  MAX_EMAIL_ATTACHMENTS,
  sendEmail,
  shouldRetryWithoutAttachments,
} from "../send"
import { templateDataOf } from "../render"

/**
 * Odeslání e-mailu (dřív `send()` Resend provideru v backendu, od 5. 12. 2026
 * `src/lib/email/send.ts`). Testy přešly s ním — stejná pravidla, jen místo
 * provideru se volá `sendEmail` a Resend je podvržený.
 */

describe("describeResendError", () => {
  it("keeps the Resend error name, which is what says whose fault it is", () => {
    // `validation_error` and `missing_api_key` are our configuration; a
    // `rate_limit_exceeded` or `application_error` is Resend's side.
    expect(
      describeResendError({
        name: "validation_error",
        message: "The `from` address is not a verified domain",
        statusCode: 403,
      })
    ).toBe(
      "validation_error: The `from` address is not a verified domain: HTTP 403"
    )
  })

  it("reads a thrown transport error, not just a returned one", () => {
    const thrown = new Error("connect ETIMEDOUT")
    thrown.name = "FetchError"

    expect(describeResendError(thrown)).toBe("FetchError: connect ETIMEDOUT")
  })

  it("says something useful when Resend returns neither an id nor an error", () => {
    expect(describeResendError(null)).toContain("nevrátil")
    expect(describeResendError(undefined)).toContain("nevrátil")
  })

  it("never degrades to [object Object]", () => {
    const described = describeResendError({ unexpected: "shape" })

    expect(described).not.toContain("[object Object]")
    expect(described).toContain("unexpected")
  })

  it("passes a plain string through", () => {
    expect(describeResendError("Domain not found")).toBe("Domain not found")
  })
})

describe("e-mail attachments (data.__attachments)", () => {
  const pdf = (name: string) => ({
    filename: `${name}.pdf`,
    url: `https://img.example.cz/legal/${name}.pdf`,
  })

  it("accepts only https URLs and plain .pdf file names", () => {
    expect(
      attachmentsFromData({
        __attachments: [
          pdf("obchodni-podminky-2026-10-15"),
          { filename: "x.pdf", url: "http://img.example.cz/x.pdf" },
          { filename: "../etc/passwd.pdf", url: "https://img.example.cz/a.pdf" },
          { filename: "faktura.exe", url: "https://img.example.cz/a.exe" },
          { filename: "bez-url.pdf" },
          null,
          "nesmysl",
        ],
      })
    ).toEqual([pdf("obchodni-podminky-2026-10-15")])
  })

  it("caps the number of attachments", () => {
    const many = Array.from({ length: 9 }, (_, index) => pdf(`dokument-${index}`))
    expect(attachmentsFromData({ __attachments: many })).toHaveLength(MAX_EMAIL_ATTACHMENTS)
  })

  it("ignores data without attachments", () => {
    expect(attachmentsFromData(undefined)).toEqual([])
    expect(attachmentsFromData({ __attachments: "a.pdf" })).toEqual([])
  })

  it("strips transport keys from the template data, and only then", () => {
    const data = { order: { id: "o" }, __attachments: [pdf("a")], __resendTags: [] }
    expect(templateDataOf(data)).toEqual({ order: { id: "o" } })
    // Bez přepravních klíčů jde do šablony tentýž objekt.
    const plain = { order: { id: "o" } }
    expect(templateDataOf(plain)).toBe(plain)
  })

  it("retries without attachments only after an API rejection that is not a quota or key problem", () => {
    expect(shouldRetryWithoutAttachments({ name: "validation_error", message: "x" })).toBe(true)
    expect(shouldRetryWithoutAttachments({ name: "application_error" })).toBe(true)
    expect(shouldRetryWithoutAttachments({ name: "rate_limit_exceeded" })).toBe(false)
    expect(shouldRetryWithoutAttachments({ name: "daily_quota_exceeded" })).toBe(false)
    expect(shouldRetryWithoutAttachments(new Error("ETIMEDOUT"))).toBe(false)
    expect(shouldRetryWithoutAttachments(null)).toBe(false)
  })

  describe("sendEmail()", () => {
    const env = {
      RESEND_API_KEY: "re_test",
      RESEND_FROM_EMAIL: "Demo Shop <obchod@example.cz>",
      STOREFRONT_PUBLIC_URL: "https://eshop.example",
    } as unknown as NodeJS.ProcessEnv

    const request = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      template: "order-placed",
      to: "jana@example.cz",
      data,
      ...extra,
    })

    const order = { id: "order_1", display_id: 42, currency_code: "czk", items: [] }

    /* Vstupy vykreslení — co šablona dostala (data, jazyk, údaje). */
    const vykresleni = render.renderEmail as unknown as jest.Mock
    const vstup = (n: number) => vykresleni.mock.calls[n][0] as render.RenderEmailInput

    beforeEach(() => {
      jest.clearAllMocks()
      _resetIdempotency()
    })

    const resendWith = (send: jest.Mock) => ({ emails: { send } })

    it("passes attachments to Resend as hosted paths and keeps them out of the template", async () => {
      const send = jest.fn().mockResolvedValue({ data: { id: "email_1" }, error: null })

      await expect(
        sendEmail(request({ order, __attachments: [pdf("obchodni-podminky-2026-10-15")] }), {
          env,
          resend: resendWith(send),
        })
      ).resolves.toEqual({ id: "email_1", status: "sent", subject: "Objednávku mám, děkuji" })

      const options = send.mock.calls[0][0]
      expect(options.attachments).toEqual([
        {
          filename: "obchodni-podminky-2026-10-15.pdf",
          path: "https://img.example.cz/legal/obchodni-podminky-2026-10-15.pdf",
        },
      ])
      expect(templateDataOf(vstup(0).data)).not.toHaveProperty("__attachments")
      // Do Resendu jde hotové HTML se skrytými značkami a jedinečnou hlavičkou.
      expect(options).not.toHaveProperty("react")
      expect(options.html).toContain("display:none!important")
      expect(options.headers["X-Entity-Ref-ID"]).toBeTruthy()
      expect(options.from).toBe("Demo Shop <obchod@example.cz>")
      expect(options.replyTo).toBe("info@eshop.example")
    })

    it("sends inline base64 attachments (the Rust backend's way)", async () => {
      const send = jest.fn().mockResolvedValue({ data: { id: "email_b64" }, error: null })
      await sendEmail(
        request({ order }, {
          attachments: [{ filename: "faktura.pdf", content_base64: "JVBERi0xLjQK", content_type: "application/pdf" }],
        }),
        { env, resend: resendWith(send) }
      )
      expect(send.mock.calls[0][0].attachments).toEqual([
        { filename: "faktura.pdf", content: "JVBERi0xLjQK", contentType: "application/pdf" },
      ])
    })

    it("EMAIL_REDIRECT_TO sends every e-mail only to the test address, with the original recipient in the subject", async () => {
      const send = jest.fn().mockResolvedValue({ data: { id: "email_r" }, error: null })
      await sendEmail(request({ order }), {
        env: { ...env, EMAIL_REDIRECT_TO: "tester@example.com" } as unknown as NodeJS.ProcessEnv,
        resend: resendWith(send),
      })
      const options = send.mock.calls[0][0]
      expect(options.to).toEqual(["tester@example.com"])
      expect(options.subject).toBe("[TEST → jana@example.cz] Objednávku mám, děkuji")
    })

    it("sends without an attachments field when there are none", async () => {
      const send = jest.fn().mockResolvedValue({ data: { id: "email_2" }, error: null })
      await sendEmail(request({ order }), { env, resend: resendWith(send) })
      expect(send.mock.calls[0][0]).not.toHaveProperty("attachments")
    })

    it("re-sends without attachments when Resend rejects the mail with them", async () => {
      const send = jest
        .fn()
        .mockResolvedValueOnce({
          data: null,
          error: { name: "validation_error", message: "Unable to fetch attachment" },
        })
        .mockResolvedValueOnce({ data: { id: "email_3" }, error: null })
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined)

      await expect(
        sendEmail(request({ order, __attachments: [pdf("obchodni-podminky-2026-10-15")] }), {
          env,
          resend: resendWith(send),
        })
      ).resolves.toMatchObject({ id: "email_3", status: "sent" })

      expect(send).toHaveBeenCalledTimes(2)
      const retry = send.mock.calls[1][0]
      expect(retry).not.toHaveProperty("attachments")
      // Šablona se dozví, že „v příloze" už neplatí.
      expect(vstup(1).data?.attachments_failed).toBe(true)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("bez příloh"))
      warn.mockRestore()
    })

    it("does not retry on a rate limit — the e-mail fails as before", async () => {
      const send = jest.fn().mockResolvedValue({
        data: null,
        error: { name: "rate_limit_exceeded", message: "Too many requests" },
      })
      const error = jest.spyOn(console, "error").mockImplementation(() => undefined)

      await expect(
        sendEmail(request({ order, __attachments: [pdf("a")] }), { env, resend: resendWith(send) })
      ).rejects.toThrow(EmailProviderError)
      await expect(
        sendEmail(request({ order, __attachments: [pdf("a")] }), { env, resend: resendWith(send) })
      ).rejects.toThrow(/rate_limit_exceeded/)
      expect(send).toHaveBeenCalledTimes(2)
      error.mockRestore()
    })

    it("puts the live legal facts into the footer of the rendered e-mail", async () => {
      const send = jest.fn().mockResolvedValue({ data: { id: "email_4" }, error: null })

      await sendEmail(request({ order }), {
        env,
        resend: resendWith(send),
        loadLegalFacts: async () => ({
          "seller.name": "Alex Novak",
          "seller.address": "Nová 1, 100 00 Praha",
          "seller.ico": "12345678",
          "seller.email": "info@eshop.example",
          "seller.phone": null,
        }),
      })

      const html = send.mock.calls[0][0].html
      expect(html).toContain("Prodávající: Alex Novak · Nová 1, 100 00 Praha · IČO 12345678")
      expect(html).toContain("mailto:info@eshop.example")
      // Telefon výslovně nevyplněný → v patičce není (ani záložní).
      expect(html).not.toContain("000 000 000")
    })

    it("uses the facts the caller sent and does not load them", async () => {
      const send = jest.fn().mockResolvedValue({ data: { id: "email_4b" }, error: null })
      const loadLegalFacts = jest.fn()
      await sendEmail(request({ order }, { legal_facts: { "seller.name": "Jiná Prodejna" } }), {
        env,
        resend: resendWith(send),
        loadLegalFacts,
      })
      expect(loadLegalFacts).not.toHaveBeenCalled()
      expect(send.mock.calls[0][0].html).toContain("Jiná Prodejna")
    })

    it("falls back to the manifest identity when the facts cannot be read", async () => {
      const send = jest.fn().mockResolvedValue({ data: { id: "email_5" }, error: null })

      await expect(
        sendEmail(request({ order }), {
          env,
          resend: resendWith(send),
          loadLegalFacts: async () => {
            throw new Error("databáze spí")
          },
        })
      ).resolves.toMatchObject({ id: "email_5" })

      const html = send.mock.calls[0][0].html
      expect(html).toContain("Prodávající: Alex Novak · Ulice 1, 100 00 Praha · IČO 12345678")
      expect(html).toContain("+420 000 000 000")
    })

    it("own texts from the admin win over the code, but data.subject wins over both", async () => {
      const send = jest.fn().mockResolvedValue({ data: { id: "email_6" }, error: null })
      await sendEmail(
        request({ order }, { texts: { subject: "Děkuji za nákup!", intro: "Vlastní úvod od majitelky." } }),
        { env, resend: resendWith(send) }
      )
      expect(send.mock.calls[0][0].subject).toBe("Děkuji za nákup!")
      expect(send.mock.calls[0][0].html).toContain("Vlastní úvod od majitelky.")

      await sendEmail(request({ order, subject: "Objednávka #42" }, { texts: { subject: "Děkuji!" } }), {
        env,
        resend: resendWith(send),
      })
      expect(send.mock.calls[1][0].subject).toBe("Objednávka #42")
    })

    it("own texts never reach a foreign-language e-mail", async () => {
      const send = jest.fn().mockResolvedValue({ data: { id: "email_7" }, error: null })
      await sendEmail(request({ order, locale: "en" }, { texts: { subject: "Děkuji za nákup!" } }), {
        env,
        resend: resendWith(send),
      })
      expect(send.mock.calls[0][0].subject).toBe("Order received — thank you")
    })

    it("adds one-click unsubscribe headers when the data carry an unsubscribe link", async () => {
      const send = jest.fn().mockResolvedValue({ data: { id: "email_8" }, error: null })
      await sendEmail(
        {
          template: "promotional",
          to: "jana@example.cz",
          data: {
            unsubscribeLink: "https://eshop.example/newsletter/unsubscribe?t=x",
            __resendTags: [{ name: "kampan", value: "k1" }],
          },
        },
        { env, resend: resendWith(send) }
      )
      const options = send.mock.calls[0][0]
      expect(options.headers["List-Unsubscribe"]).toBe("<https://eshop.example/newsletter/unsubscribe?t=x>")
      expect(options.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")
      expect(options.tags).toEqual([{ name: "kampan", value: "k1" }])
    })

    it("the same idempotency key twice sends once — the second answer is `skipped`", async () => {
      const send = jest.fn().mockResolvedValue({ data: { id: "email_9" }, error: null })
      const first = await sendEmail(request({ order }, { idempotency_key: "noti_1" }), {
        env,
        resend: resendWith(send),
      })
      const second = await sendEmail(request({ order }, { idempotency_key: "noti_1" }), {
        env,
        resend: resendWith(send),
      })
      expect(first.status).toBe("sent")
      expect(second).toEqual({ id: "email_9", status: "skipped", subject: first.subject })
      expect(send).toHaveBeenCalledTimes(1)
      expect(send.mock.calls[0][1]).toEqual({ idempotencyKey: "noti_1" })
    })

    describe("nanečisto", () => {
      let dir: string
      beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), "outbox-"))
      })
      afterEach(() => {
        rmSync(dir, { recursive: true, force: true })
      })

      it("bez RESEND_API_KEY nic neposílá a e-mail zapíše do outboxu", async () => {
        const send = jest.fn()
        const result = await sendEmail(
          request({ order, __attachments: [pdf("op")] }, {
            attachments: [{ filename: "faktura.pdf", content_base64: "JVBERi0xLjQK" }],
          }),
          {
            env: { ...env, RESEND_API_KEY: "", EMAIL_OUTBOX_DIR: dir } as NodeJS.ProcessEnv,
            resend: resendWith(send),
            now: () => new Date("2026-12-05T10:11:12.345Z"),
          }
        )
        expect(result).toEqual({ id: null, status: "dry_run", subject: "Objednávku mám, děkuji" })
        expect(send).not.toHaveBeenCalled()
        const files = readdirSync(dir)
        expect(files).toEqual(["2026-12-05T10-11-12-345Z-order-placed.json"])
        const saved = JSON.parse(readFileSync(path.join(dir, files[0]), "utf8"))
        expect(saved).toMatchObject({
          status: "dry_run",
          template: "order-placed",
          to: "jana@example.cz",
          subject: "Objednávku mám, děkuji",
          attachments: [
            { filename: "op.pdf", url: "https://img.example.cz/legal/op.pdf" },
            { filename: "faktura.pdf", content_type: null, bytes: 9 },
          ],
        })
        expect(saved.html).toContain("<!DOCTYPE html")
        expect(saved.text).toContain("děkuji za vaši objednávku")
      })

      it("EMAIL_DRY_RUN=1 platí i s klíčem", async () => {
        const send = jest.fn()
        const result = await sendEmail(request({ order }), {
          env: { ...env, EMAIL_DRY_RUN: "1", EMAIL_OUTBOX_DIR: dir } as NodeJS.ProcessEnv,
          resend: resendWith(send),
        })
        expect(result.status).toBe("dry_run")
        expect(send).not.toHaveBeenCalled()
        expect(readdirSync(dir)).toHaveLength(1)
      })
    })
  })
})
