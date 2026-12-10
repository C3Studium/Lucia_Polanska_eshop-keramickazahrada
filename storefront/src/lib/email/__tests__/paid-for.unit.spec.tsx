import { renderToStaticMarkup } from "react-dom/server"
import { PaymentReceivedEmail } from "../templates/payment-received"
import { PaymentFailedEmail } from "../templates/payment-failed"
import { OrderRefundedEmail } from "../templates/order-refunded"
import type { EmailLineItem } from "../shared/types"

/**
 * „Za co ta platba byla" (24. 10. 2026).
 *
 * E-mail o platbě uváděl číslo objednávky, způsob platby a částku — a nic
 * o tom, co si zákazník koupil. Tady se hlídá, že šablony řádky opravdu
 * vykreslí, s fotkou u zboží a bez fotky tam, kde žádná není. Řádky skládá
 * backend (`emailLineItems`, test `backend/src/lib/__tests__/email-items.unit.spec.ts`);
 * `items` níž je přesně jeho výstup pro jednu mísu.
 */

describe("za co ta platba byla — ve vykreslených e-mailech", () => {
  const items: EmailLineItem[] = [
    {
      title: "Ukázkový výrobek",
      subtitle: "Ø 32 cm",
      quantity: 1,
      amount: "1 450,00 Kč",
      thumbnail: "https://media.eshop.example/misa.jpg",
    },
  ]

  it("platba přijata řekne za co, i s fotkou", () => {
    const html = renderToStaticMarkup(
      <PaymentReceivedEmail
        orderNumber="#42"
        paymentAmount="1 450,00 Kč"
        paymentMethod="Online platba"
        paidFor={items}
      />
    )
    expect(html).toContain("Za co jste zaplatili")
    expect(html).toContain("Zahradní mísa z pálené hlíny")
    expect(html).toContain("https://img.matejforejt.com/misa.jpg")
  })

  it("u doplatku zakázky se výpis jmenuje doplatek", () => {
    const html = renderToStaticMarkup(
      <PaymentReceivedEmail
        orderNumber="#42"
        paidFor={items}
        commissionPayments={{
          deposit: "1 000,00 Kč",
          balance: "1 450,00 Kč",
          surcharge: null,
          totalPaid: "2 450,00 Kč",
          depositInvoiceNumber: null,
        } as any}
      />
    )
    expect(html).toContain("Za co je doplatek")
  })

  it("bez položek žádnou sekci nepřidá", () => {
    const html = renderToStaticMarkup(
      <PaymentReceivedEmail orderNumber="#42" paymentAmount="1 450,00 Kč" />
    )
    expect(html).not.toContain("Za co jste zaplatili")
  })

  it("platba neprošla z pokladny mluví o košíku", () => {
    const html = renderToStaticMarkup(
      <PaymentFailedEmail checkout paymentAmount="1 450,00 Kč" paidFor={items} />
    )
    expect(html).toContain("Co máte v košíku")
    expect(html).toContain("Zahradní mísa z pálené hlíny")
  })

  it("platba neprošla u objednávky mluví o platbě", () => {
    const html = renderToStaticMarkup(
      <PaymentFailedEmail orderNumber="#42" paidFor={items} />
    )
    expect(html).toContain("Za co platba byla")
  })

  /* S fotkami by textový řádek „Vrácené položky" stál v e-mailu podruhé. */
  it("vracíme peníze s fotkami vynechá textový výpis položek", () => {
    const sFotkami = renderToStaticMarkup(
      <OrderRefundedEmail
        orderNumber="#42"
        refundAmount="1 450,00 Kč"
        refundLines={"Zahradní mísa · 1 ks · 1 450,00 Kč"}
        paidFor={items}
      />
    )
    expect(sFotkami).toContain("Za co vracíme peníze")
    expect(sFotkami).not.toContain("Vrácené položky")

    const bezFotek = renderToStaticMarkup(
      <OrderRefundedEmail
        orderNumber="#42"
        refundAmount="1 450,00 Kč"
        refundLines={"Zahradní mísa · 1 ks · 1 450,00 Kč"}
      />
    )
    expect(bezFotek).toContain("Vrácené položky")
  })
})
