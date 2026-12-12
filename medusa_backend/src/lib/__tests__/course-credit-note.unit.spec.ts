jest.mock("../test-mode", () => ({ jeZkusebniRezim: jest.fn().mockResolvedValue(false) }))

import { courseCreditItems, issueCourseCreditNote } from "../course-invoice"
import { IDOKLAD_MODULE } from "../../modules/idoklad"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

/**
 * Vrácení peněz u kurzu vystaví dobropis k faktuře (12. 12. 2026, jako e-shop):
 * celé vrácení = položky faktury, částečné = jedna řádka „Vrácení — <kurz>“.
 */
const draft = () => ({
  Items: [{ Name: "Kurz Točení na kruhu 13. 12. 2026", Amount: 2, UnitPrice: 1200, PriceType: 0, VatRateType: 2 }],
})

const makeContainer = () => {
  const idoklad = {
    vatPayer: false,
    createCreditNoteForInvoice: jest.fn(async (_id: number, modify?: (d: any) => any) => {
      const body = modify ? modify(draft()) : draft()
      return { Id: 501, DocumentNumber: "20260300", body }
    }),
  }
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
  const container = {
    resolve: (key: string) =>
      key === IDOKLAD_MODULE
        ? idoklad
        : key === ContainerRegistrationKeys.LOGGER
          ? logger
          : (() => {
              throw new Error(`neznámé ${key}`)
            })(),
  } as any
  return { container, idoklad }
}

describe("dobropis ke kurzu", () => {
  it("celé vrácení zkopíruje položky faktury", () => {
    const items = courseCreditItems(draft(), 2400, "Kurz Točení na kruhu", 2)
    expect(items).toHaveLength(1)
    expect(items[0].Name).toBe("Kurz Točení na kruhu 13. 12. 2026")
    expect(items[0].Amount).toBe(2)
  })

  it("částečné vrácení je jedna řádka pojmenovaná po kurzu", () => {
    const items = courseCreditItems(draft(), 1200, "Kurz Točení na kruhu", 2)
    expect(items).toHaveLength(1)
    expect(items[0].Name).toBe("Vrácení — Kurz Točení na kruhu")
    expect(items[0].UnitPrice).toBe(1200)
    expect(items[0].Amount).toBe(1)
  })

  it("vystaví dobropis k faktuře s důvodem a vrátí jeho číslo", async () => {
    const { container, idoklad } = makeContainer()
    const result = await issueCourseCreditNote(container, 77, 1200, "Kurz Točení na kruhu", "Úprava rezervace")
    expect(result).toEqual({ status: "issued", number: "20260300" })
    expect(idoklad.createCreditNoteForInvoice).toHaveBeenCalledWith(77, expect.any(Function))
    const sent = (await idoklad.createCreditNoteForInvoice.mock.results[0].value) as any
    expect(sent.body.CreditNoteReason).toBe("Úprava rezervace — Kurz Točení na kruhu")
    expect(sent.body.Items[0].Name).toBe("Vrácení — Kurz Točení na kruhu")
  })
})
