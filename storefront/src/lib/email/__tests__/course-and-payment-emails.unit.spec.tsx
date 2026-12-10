import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { CourseMessageEmail } from "../templates/course-message"
import { CourseReservationConfirmedEmail } from "../templates/course-reservation-confirmed"
import { PaymentFailedEmail } from "../templates/payment-failed"

/**
 * Šablonová půlka tří testů z backendu (5. 12. 2026 — šablony jsou tady):
 * `backend/src/lib/__tests__/course-message.unit.spec.ts` (rozeslání zprávy
 * účastníkům), `course-terms-info.unit.spec.ts` (verze OP v potvrzení
 * rezervace) a `payment-failure.unit.spec.tsx` (kdy poslat „platba neprošla").
 * Data, která tam skládá backend, jsou tu napsaná rovnou.
 */

describe("zpráva účastníkům kurzu", () => {
  it("šablona: text zprávy, údaje kurzu a tlačítko na rezervaci", () => {
    const html = renderToStaticMarkup(
      CourseMessageEmail({
        customerName: "Jana Nováková",
        courseTitle: "Kurz točení",
        courseDate: "sobota 7. 11. 2026 10:00",
        courseLocation: "Provozovna Město",
        message: "Zdržím se o 30 minut.",
        reservationLink: "https://eshop.example/cz/kurzy/rezervace/a?token=x",
        canReply: true,
      }) as React.ReactElement
    )
    expect(html).toContain("Zdržím se o 30 minut.")
    expect(html).toContain("Provozovna Město")
    expect(html).toContain("Zobrazit rezervaci")
    expect(html).toContain("stačí na tento e-mail odpovědět")
  })
})

describe("potvrzení rezervace s verzí OP, kterou manifest nezná", () => {
  it("jmenuje tu verzi a odkazuje na její stránku", () => {
    const html = renderToStaticMarkup(
      CourseReservationConfirmedEmail({
        termsVersionLabel: "1. 12. 2026",
        termsVersionUrl: "https://store.example.cz/cz/smluvni-podminky/2026-12-01",
        termsPdfUrl: "",
      })
    )
    expect(html).toContain("ve znění od 1. 12. 2026")
    expect(html).toContain('href="https://store.example.cz/cz/smluvni-podminky/2026-12-01"')
    expect(html).not.toContain("v příloze")
    expect(html).not.toContain("15. 10. 2026")
  })
})

describe("payment-failed e-mail", () => {
  it("z pokladny: bez čísla objednávky, s obnovou košíku", () => {
    const html = renderToStaticMarkup(
      PaymentFailedEmail({
        checkout: true,
        customerName: "Jana",
        paymentAmount: "1 250 Kč",
        failureReason: "na účtu nebyl dostatek prostředků",
        retryLink: "https://eshop.example/cz/cart/recover/cart_01?step=payment",
      })
    )
    expect(html).toContain("objednávka zatím nevznikla")
    expect(html).toContain("Dokončit objednávku")
    expect(html).toContain("na účtu nebyl dostatek prostředků")
    expect(html).toContain("cart/recover/cart_01?step=payment")
    expect(html).not.toContain("objednávku vám podržím")
  })

  it("u objednávky zůstává původní znění a číslo", () => {
    const html = renderToStaticMarkup(
      PaymentFailedEmail({
        orderNumber: "#51",
        paymentAmount: "3 000 Kč",
        retryLink: "https://eshop.example/cz/order/order_01/confirmed",
      })
    )
    expect(html).toContain("#51")
    expect(html).toContain("objednávku vám podržím")
    expect(html).toContain("Zopakovat platbu")
    expect(html).not.toContain("objednávka zatím nevznikla")
  })
})
