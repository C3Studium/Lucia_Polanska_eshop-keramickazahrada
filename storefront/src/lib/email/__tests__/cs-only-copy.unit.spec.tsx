import { EMAIL_COPY } from "../copy"
import { fill } from "../components/email-i18n"
import { renderEmail } from "../render"

/** Kurzy, kampaň se slevou a nový balíček: věty jdou upravit ve Studiu → E-maily (19. 12. 2026). */
const TEMPLATES = [
  "course-message", "course-payment-expired", "course-reminder", "course-request", "course-reservation-cancelled",
  "course-reservation-confirmed", "course-term-cancelled", "course-waitlist-spot", "promotional", "bundle-published",
]

describe("texty e-mailů, které se posílají jen česky", () => {
  it.each(TEMPLATES)("%s: vlastní znění přepíše výchozí, v náhledu nezůstane {značka}", (template) => {
    expect(Object.keys(EMAIL_COPY[template].cs).length).toBeGreaterThan(8)
    const own = renderEmail({ template, preview: true, texts: { eyebrow: "Moje znění", eyebrowPaid: "Moje znění", eyebrowApproved: "Moje znění" } })
    expect(own.html).toContain("Moje znění")
    expect(own.text).not.toMatch(/\{[a-z]+\}/)
    expect(renderEmail({ template, preview: true }).html).not.toContain("Moje znění")
  })

  it("značka se ve vlastní větě nahradí skutečnou hodnotou", () => {
    const { html } = renderEmail({
      template: "course-term-cancelled",
      data: { paidOnline: true, refundedAutomatically: true, totalAmount: "2 200 Kč" },
      texts: { moneyBack: "Posílám zpět {castka}." },
    })
    expect(html).toContain("Posílám zpět 2 200 Kč.")
    expect(fill("{a} a {a}, cena $& {b}", { a: 1, b: "$1" })).toBe("1 a 1, cena $& $1")
  })
})
