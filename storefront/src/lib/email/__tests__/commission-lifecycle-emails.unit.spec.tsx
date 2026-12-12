import { renderToStaticMarkup } from "react-dom/server"
import { CommissionConfirmedEmail } from "../templates/commission-confirmed"
import { OrderProcessingEmail } from "../templates/order-processing"
import { PaymentReceivedEmail } from "../templates/payment-received"
import { InvoiceIssuedEmail } from "../templates/invoice-issued"
import { CommissionPriceAgreedEmail } from "../templates/commission-price-agreed"

const payments = {
  deposit: "1 125 Kč",
  depositInvoiceNumber: "20260036",
  balance: "3 375 Kč",
  surcharge: "400 Kč",
  totalPaid: "4 900 Kč",
}

/**
 * E-maily zakázky po jednotlivých tlačítkách (14. 10. 2026): „Zadání je
 * potvrzené" při potvrzení zadání, „Výroba začíná" až při Začít výrobu.
 * Dřív šel „Výroba začíná" už při potvrzení a začátek výroby mlčel.
 */
describe("e-maily zakázky", () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

  it("Zadání je potvrzené — cena, záloha, doplatek a termín", () => {
    const out = text(
      renderToStaticMarkup(
        <CommissionConfirmedEmail
          customerName="Jana"
          orderNumber="#50"
          productTitle="Pán lesa Dub"
          totalPrice="4 500 Kč"
          depositPaid="1 125 Kč"
          balanceDue="3 375 Kč"
          estimatedCompletion="5. 11. 2026"
        />
      )
    )
    expect(out).toContain("Zadání je")
    expect(out).toContain("potvrzené.")
    expect(out).toContain("Pán lesa Dub")
    expect(out).toContain("Zaplaceno zálohou")
    expect(out).toContain("1 125 Kč")
    expect(out).toContain("Doplatíte po dokončení")
    expect(out).toContain("3 375 Kč")
    expect(out).toContain("5. 11. 2026")
    expect(out).not.toContain("Výroba právě začala")
  })

  it("Zadání je potvrzené — zaplacená zakázka a bez čísel", () => {
    const out = text(renderToStaticMarkup(<CommissionConfirmedEmail orderNumber="#51" />))
    expect(out).toContain("Zakázka je zaplacená")
    expect(out).not.toContain("Doplatíte")
  })

  it("Doplatek přijat — záloha, doplatek, příplatek a celkem", () => {
    const out = text(
      renderToStaticMarkup(
        <PaymentReceivedEmail
          orderNumber="#50"
          paymentAmount="3 775 Kč"
          paymentMethod="Doplatek"
          commissionPayments={payments}
        />
      )
    )
    expect(out).toContain("Záloha (faktura 20260036)")
    expect(out).toContain("1 125 Kč")
    expect(out).toContain("Doplatek 3 375 Kč")
    expect(out).toContain("Příplatek")
    expect(out).toContain("400 Kč")
    expect(out).toContain("Celkem zaplaceno")
    expect(out).toContain("4 900 Kč")
    expect(out).not.toContain("Částka")
  })

  it("Faktura za míchaný košík — celá objednávka a věta o záloze na zakázku", () => {
    const out = text(
      renderToStaticMarkup(
        <InvoiceIssuedEmail
          orderNumber="#114"
          invoiceNumber="20260224"
          totalAmount="1 447 Kč"
          invoiceKind="mixed"
          depositAmount="1 075 Kč"
          balanceRemaining="3 225 Kč"
          order={
            {
              currency_code: "czk",
              total: 4672,
              items: [
                { id: "a", product_title: "Miska", quantity: 1, total: 250, variant_id: "v1", product_id: "p1" },
                { id: "z", product_title: "Pán lesa Dub", quantity: 1, total: 4300, variant_id: "v2", product_id: "p2" },
              ],
              shipping_methods: [{ id: "s", name: "Česká Pošta", total: 122 }],
            } as any
          }
        />
      )
    )
    expect(out).toContain("Je na ní zboží, které jste zaplatili celé, a záloha na vaši zakázku")
    expect(out).toContain("Součástí platby je záloha na zakázku 1 075 Kč. Zbývá doplatit 3 225 Kč")
    expect(out).toMatch(/Zaplaceno\s+1 447 Kč/)
    expect(out).not.toContain("Tato faktura je za zaplacenou zálohu")
  })

  it("Faktura k doplatku — platby zakázky, mezisoučet a celkem s příplatkem", () => {
    const out = text(
      renderToStaticMarkup(
        <InvoiceIssuedEmail
          orderNumber="#50"
          invoiceNumber="20260037"
          totalAmount="3 775 Kč"
          invoiceKind="balance"
          commissionPayments={payments}
          order={
            {
              currency_code: "czk",
              total: 4500,
              items: [
                { id: "z", product_title: "Pán lesa Dub", quantity: 1, total: 4300, variant_id: "v", product_id: "p" },
              ],
              shipping_methods: [{ id: "s", name: "Česká Pošta - Křehké", total: 150 }],
            } as any
          }
        />
      )
    )
    expect(out).toContain("Platby zakázky")
    expect(out).toContain("Záloha (faktura 20260036)")
    expect(out).toMatch(/Mezisoučet\s+4\s300/)
    expect(out).toContain("Příplatek")
    expect(out).toMatch(/Celkem\s+4 900 Kč/)
  })

  it("Výroba začíná — s termínem dokončení", () => {
    const out = text(
      renderToStaticMarkup(
        <OrderProcessingEmail orderNumber="#50" estimatedCompletion="5. 11. 2026" />
      )
    )
    expect(out).toContain("Výroba")
    expect(out).toContain("začíná.")
    expect(out).toContain("pouštím do výroby vaší zakázky #50")
    expect(out).toContain("Předpokládané dokončení")
    expect(out).toContain("5. 11. 2026")
  })

  /*
   * Potvrzení zakázky k domluvené ceně jde v příloze (lib/made-to-order/
   * agreed-price.ts ho vyrábí znovu, už s čísly). Věta o příloze se smí
   * ukázat jen tehdy, když příloha opravdu odešla — PDF se nemusí povést
   * a Resend ho může odmítnout, a e-mail pak odejde bez něj.
   */
  it("domluvená cena jmenuje potvrzení v příloze, jen když opravdu jde s e-mailem", () => {
    const sVetou = text(
      renderToStaticMarkup(
        <CommissionPriceAgreedEmail orderNumber="#68" contractAttached />
      )
    )
    expect(sVetou).toContain("V příloze posílám potvrzení zakázky s domluvenou cenou")

    const bezPotvrzeni = text(
      renderToStaticMarkup(
        <CommissionPriceAgreedEmail orderNumber="#68" contractAttached={false} />
      )
    )
    expect(bezPotvrzeni).not.toContain("V příloze")

    const prilohaOdmitnuta = text(
      renderToStaticMarkup(
        <CommissionPriceAgreedEmail orderNumber="#68" contractAttached attachments_failed />
      )
    )
    expect(prilohaOdmitnuta).not.toContain("V příloze")
  })
})
