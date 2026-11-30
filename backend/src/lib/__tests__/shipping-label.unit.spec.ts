import { PDFDocument } from "pdf-lib"

import { generateAddressLabelPdf, pscSMezerou } from "../shipping-label/address-pdf"
import {
  nazevSouboru,
  podaniZeStitku,
  popisPrijemce,
  rozdelJmeno,
  ShippingLabelSchema,
} from "../shipping-label/input"
import { cisloZPole, popisRozmeru, popisVahy, velikostZRozmeru } from "../shipping-label/sizes"
import { cpSettings, submitShippingLabel } from "../shipping-label/submit"
import { volbaStitkuZMetadat } from "../../modules/ceskaPostaFulfillment/service"
import { parcelDefaultsFor } from "../cp-label-parcels"

/** Štítky bez objednávky (stránka Štítky, 30. 11. 2026). Bez sítě. */

const recipient = {
  name: "Jana Nováková",
  street: "Těšínská 42",
  city: "Opava",
  postal_code: "746 01",
  phone: "603 123 456",
  email: "jana@example.com",
}
const post = (over: Record<string, unknown> = {}) => ({
  kind: "post",
  request_key: "klic-0001",
  recipient,
  parcels: [{ weight_kg: 4.2, length: 45, width: 30, height: 25 }],
  ...over,
})
const parse = (over: Record<string, unknown> = {}) => ShippingLabelSchema.parse(post(over))
const messages = (over: Record<string, unknown>) => {
  const result = ShippingLabelSchema.safeParse(post(over))
  return result.success ? [] : result.error.issues.map((issue) => issue.message)
}
const odesilatel = { customerId: "U124", postCode: "10003", locationNumber: 195 }
const settings = { apiUrl: "https://x.test/", apiToken: "t", apiSecret: "s", ...odesilatel }
const sender = { name: "Lucie Polanská", address: "Putim 229, 397 01 Putim", phone: "+420 775 211 578", email: "info@keramickazahrada.cz" }

describe("velikost z rozměrů", () => {
  it("rozhoduje nejdelší strana", () => {
    expect(velikostZRozmeru([20, 35, 10])).toBe("S")
    expect(velikostZRozmeru([20, 35.5, 10])).toBe("M")
    expect(velikostZRozmeru([51, 20, 20])).toBe("L")
    expect(velikostZRozmeru([101, 20, 20])).toBe("XL")
  })
  it("bez rozměrů a nad 240 cm velikost není", () => {
    expect(velikostZRozmeru([null, undefined, 0])).toBeNull()
    expect(velikostZRozmeru([241, 10, 10])).toBeNull()
  })
  it("čísla z pole i s čárkou", () => {
    expect(cisloZPole("4,25")).toBe(4.25)
    expect(cisloZPole(" 12 ")).toBe(12)
    expect(cisloZPole("")).toBeNull()
    expect(cisloZPole("abc")).toBeNull()
    expect(cisloZPole("-3")).toBeNull()
    expect(popisRozmeru([45, 30.5, null])).toBe("45 × 30,5 cm")
    expect(popisVahy(4.2)).toBe("4,2 kg")
  })
})

describe("kontrola formuláře", () => {
  it("vyplněná zásilka projde", () => {
    expect(messages({})).toEqual([])
  })
  it("pošta: chybí váha, velikost, číslo domu, PSČ", () => {
    expect(messages({ parcels: [{}] })).toEqual([
      "doplňte váhu v kg.",
      "doplňte rozměry, nebo vyberte velikost.",
    ])
    expect(messages({ recipient: { ...recipient, street: "Těšínská" } })[0]).toContain("číslo domu")
    expect(messages({ recipient: { ...recipient, postal_code: "7460" } })[0]).toContain("PSČ")
    expect(messages({ parcels: [{ weight_kg: 1, size: "S" }, {}] })).toEqual([
      "Balík 2: doplňte váhu v kg.",
      "Balík 2: doplňte rozměry, nebo vyberte velikost.",
    ])
  })
  it("na adresu stačí telefon, bez obojího ne", () => {
    expect(messages({ recipient: { ...recipient, email: "" } })).toEqual([])
    expect(messages({ recipient: { ...recipient, email: "", phone: "" } })[0]).toContain("telefon nebo e-mail")
    expect(messages({ recipient: { ...recipient, email: "jana@" } })[0]).toContain("e-mail")
  })
  it("Balíkovna: výdejna, e-mail, jeden balík, bez křehkého", () => {
    const point = { zip: "10000", name: "Praha 10", address: "" }
    expect(messages({ service: "NB", point })).toEqual([])
    expect(messages({ service: "NB" })[0]).toContain("výdejní místo")
    expect(messages({ service: "NB", point, fragile: true })[0]).toContain("Křehké")
    expect(messages({ service: "NB", point, recipient: { ...recipient, email: "" } })[0]).toContain("e-mail")
    expect(messages({ service: "NB", point, parcels: [{ weight_kg: 1, size: "S" }, { weight_kg: 1, size: "S" }] })[0]).toContain("jeden balík")
  })
  it("nejvýš pět balíků na adresu, adresních štítků víc", () => {
    const six = Array.from({ length: 6 }, () => ({ weight_kg: 1, size: "S" }))
    expect(messages({ parcels: six })[0]).toContain("nejvýš 5")
    expect(messages({ kind: "address", parcels: six })).toEqual([])
  })
  it("adresnímu štítku stačí adresa — váha, rozměry ani kontakt být nemusí", () => {
    expect(messages({ kind: "address", parcels: [{}], recipient: { ...recipient, phone: "", email: "" } })).toEqual([])
    expect(messages({ kind: "address", recipient: { ...recipient, city: "" } })[0]).toContain("město")
  })
  it("co na štítku má být, má výchozí hodnoty i bez `show`", () => {
    expect(parse({}).show).toMatchObject({ sender: true, weight: true, email: false, this_side_up: false })
    expect(parse({}).format).toBe("A6")
  })
})

describe("podání České poště", () => {
  it("váha, velikost, Křehké a poznámka jdou do podání", () => {
    const telo = podaniZeStitku(parse({ fragile: true, note: "Zvonit", declared_value: 2500 }), odesilatel, "2026-11-30") as any
    expect(telo.parcelServiceData.parcelParams).toMatchObject({ weight: "4.2", insuredValue: 2500, notePrint: "Zvonit", prefixParcelCode: "DR" })
    expect(telo.parcelServiceData.parcelServices).toEqual(["7", "M", "11"])
    expect(telo.parcelServiceData.parcelAddress).toMatchObject({ firstName: "Jana", surname: "Nováková", mobilNumber: "+420603123456" })
    expect(telo.parcelServiceData.parcelAddress.address).toMatchObject({ street: "Těšínská", houseNumber: "42", zipCode: "74601" })
    expect(telo.multipartParcelData).toBeUndefined()
    expect(telo.parcelServiceData.parcelParams.amount).toBeUndefined()
  })
  it("každý balík má svou váhu a velikost", () => {
    const telo = podaniZeStitku(
      parse({ parcels: [{ weight_kg: 4.2, length: 45, width: 30, height: 25 }, { weight_kg: 1.3, length: 20 }, { weight_kg: 12, size: "XL" }] }),
      odesilatel
    ) as any
    expect(telo.parcelServiceData.parcelParams).toMatchObject({ weight: "4.2", sequenceParcel: 1, quantityParcel: 3 })
    expect(telo.parcelServiceData.parcelServices).toContain("70")
    expect(telo.multipartParcelData.map((p: any) => [p.addParcelData.weight, p.addParcelDataServices])).toEqual([
      ["1.3", ["70", "S"]],
      ["12", ["70", "XL"]],
    ])
  })
  it("ručně zvolená velikost přebije rozměry", () => {
    const telo = podaniZeStitku(parse({ parcels: [{ weight_kg: 1, length: 45, size: "L" }] }), odesilatel) as any
    expect(telo.parcelServiceData.parcelServices).toEqual(["7", "L"])
  })
  it("firma jde do pole `company`, Balíkovna na výdejnu", () => {
    const firma = podaniZeStitku(parse({ recipient: { ...recipient, company: "Firma s.r.o." } }), odesilatel) as any
    expect(firma.parcelServiceData.parcelAddress.company).toBe("Firma s.r.o.")
    const nb = podaniZeStitku(parse({ service: "NB", point: { zip: "100 00", name: "Praha", address: "" } }), odesilatel) as any
    expect(nb.parcelServiceData.parcelAddress.address).toEqual({ street: "Balíkovna", zipCode: "10000" })
  })
  it("jméno a příjmení z jednoho pole, popis a název souboru", () => {
    expect(rozdelJmeno("Anna Marie Dvořáková")).toEqual({ first_name: "Anna Marie", last_name: "Dvořáková" })
    expect(rozdelJmeno("Dvořák")).toEqual({ first_name: "", last_name: "Dvořák" })
    expect(popisPrijemce(parse({}))).toBe("Jana Nováková, Opava")
    expect(nazevSouboru(parse({}), "DR1")).toBe("Stitek-jana-novakova-DR1.pdf")
  })
})

describe("výsledek volání pošty", () => {
  const answer = (status: number, body: unknown) => async () => ({ status, body, raw: JSON.stringify(body) })
  const prijato = { responseHeader: { resultHeader: { responseCode: 1 }, resultParcelData: [{ parcelCode: "DR1U", parcelStateResponse: [] }], responsePrintParams: { file: "UERG" } } }

  it("přijato = číslo a štítek", async () => {
    expect(await submitShippingLabel(parse({}), settings, answer(200, prijato))).toEqual({ state: "done", codes: ["DR1U"], pdf: "UERG", error: null })
  })
  it("HTTP 200 s odmítnutím není přijato", async () => {
    const odmitnuto = { responseHeader: { resultHeader: { responseCode: 19, responseText: "BATCH_INVALID" }, resultParcelData: [{ parcelCode: "", parcelStateResponse: [{ responseCode: 261, responseText: "MISSING_SIZE_CATEGORY" }] }] } }
    const result = await submitShippingLabel(parse({}), settings, answer(200, odmitnuto))
    expect(result).toMatchObject({ state: "failed" })
    expect(result.error).toContain("velikostní kategorie")
  })
  it("výpadek spojení, 500 a odpověď bez čísla = neví se, ne „zkuste znovu“", async () => {
    const pad = await submitShippingLabel(parse({}), settings, async () => { throw new Error("timeout") })
    expect(pad).toMatchObject({ state: "unknown" })
    expect(pad.error).toContain("portálu pošty")
    expect(await submitShippingLabel(parse({}), settings, answer(503, {}))).toMatchObject({ state: "unknown" })
    expect(await submitShippingLabel(parse({}), settings, answer(200, { responseHeader: { resultHeader: { responseCode: 1 }, resultParcelData: [] } }))).toMatchObject({ state: "unknown" })
  })
  it("HTTP 400 = odmítnuto, nic nevzniklo", async () => {
    expect(await submitShippingLabel(parse({}), settings, answer(400, [{ message: "not allowed by the schema" }]))).toMatchObject({ state: "failed" })
  })
  it("volá se jednou a jen na parcelService", async () => {
    const call = jest.fn(answer(200, prijato))
    await submitShippingLabel(parse({}), settings, call as any)
    expect(call).toHaveBeenCalledTimes(1)
    expect((call.mock.calls[0] as unknown[]).slice(1, 3)).toEqual(["/ZSKService/v1/parcelService", "POST"])
  })
  it("přístupy jsou celé, nebo žádné", () => {
    const env = { BALIKOVNA_API_URL: "u", BALIKOVNA_API_TOKEN: "t", BALIKOVNA_API_SECRET: "s", BALIKOVNA_API_CUSTOMER_ID: "c", BALIKOVNA_API_POST_CODE: "p", BALIKOVNA_API_LOCATION_NUMBER: "1" }
    expect(cpSettings(env)).toMatchObject({ locationNumber: 1 })
    expect(cpSettings({ ...env, BALIKOVNA_API_LOCATION_NUMBER: "" })).toBeNull()
  })
})

describe("adresní štítek (PDF)", () => {
  const pages = async (over: Record<string, unknown>) =>
    (await PDFDocument.load(await generateAddressLabelPdf(parse({ kind: "address", ...over }), sender))).getPages()
  const parcels = Array.from({ length: 5 }, () => ({ weight_kg: 1, length: 20 }))

  it("A6: strana na balík, A4: čtyři na list", async () => {
    expect((await pages({ parcels, format: "A6" })).length).toBe(5)
    expect((await pages({ parcels, format: "A4" })).length).toBe(2)
  })
  it("rozměry stránek", async () => {
    const [a6] = await pages({ format: "A6" })
    expect(Math.round(a6.getWidth())).toBe(298)
    const [a4] = await pages({ format: "A4" })
    expect(Math.round(a4.getHeight())).toBe(842)
  })
  it("vykreslí i jen adresu a dlouhé texty s diakritikou", async () => {
    expect((await pages({ parcels: [{}], show: { sender: false, count: false } })).length).toBe(1)
    expect(
      (await pages({ fragile: true, note: "Ťuk ťuk — „zvonek“ 😀 nefunguje, volejte prosím předem na telefon", recipient: { ...recipient, company: "Zahradnictví a květinářství U Zlatého slunce s.r.o.", name: "Bartoloměj Nejedlý-Vysokomýtský" } })).length
    ).toBe(1)
  })
  it("PSČ s mezerou", () => {
    expect(pscSMezerou("74601")).toBe("746 01")
    expect(pscSMezerou("SW1A 1AA")).toBe("SW1A 1AA")
  })
})

describe("štítek objednávky — váha a Křehké z widgetu", () => {
  it("bez volby platí automatika", () => {
    expect(volbaStitkuZMetadat({})).toEqual({ vaha: null, krehke: null })
    expect(volbaStitkuZMetadat({ cp_parcel_weight: "", cp_parcel_fragile: "" })).toEqual({ vaha: null, krehke: null })
  })
  it("zvolená váha a Křehké přebijí automatiku", () => {
    expect(volbaStitkuZMetadat({ cp_parcel_weight: 6.5, cp_parcel_fragile: "1" })).toEqual({ vaha: 6.5, krehke: true })
    expect(volbaStitkuZMetadat({ cp_parcel_fragile: "0" }).krehke).toBe(false)
  })
  it("widget dostane součet vah a příznak křehkého", () => {
    const items = [
      { metadata: { ship_weight_g: 1500, ship_class: "male" }, quantity: 2 },
      { metadata: { packaging_fee: true, ship_weight_g: 9999 }, quantity: 1 },
    ]
    expect(parcelDefaultsFor({ items, balikovnaPickup: false, fragile: true })).toMatchObject({ weight_kg: 3, fragile: true, size: "S" })
    expect(parcelDefaultsFor({ items: [], balikovnaPickup: true, fragile: true })).toMatchObject({ weight_kg: null, fragile: false })
  })
})
