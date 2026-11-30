/**
 * `POST /admin/shipping-labels` — podání u pošty je nevratné, takže se tu hlídá,
 * že jedno vyplnění formuláře podá zásilku NEJVÝŠ jednou a že se stav po
 * výpadku nezahodí. Pošta i databáze jsou náhrady v paměti.
 */
const submit = jest.fn()
jest.mock("../shipping-label/submit", () => ({
  ...jest.requireActual("../shipping-label/submit"),
  submitShippingLabel: (...args: unknown[]) => submit(...args),
}))
jest.mock("../merchant-settings", () => ({
  getLegalFacts: async () => ({ facts: { "seller.name": "Lucie Polanská", "seller.address": "Putim 229", "seller.phone": "+420", "seller.email": "info@keramickazahrada.cz" } }),
}))

import { DELETE } from "../../api/admin/shipping-labels/[id]/route"
import { GET, POST } from "../../api/admin/shipping-labels/route"

const CP = ["URL", "TOKEN", "SECRET", "CUSTOMER_ID", "POST_CODE", "LOCATION_NUMBER"].map((k) => `BALIKOVNA_API_${k}`)

const makeService = () => {
  const rows: any[] = []
  return {
    rows,
    listShippingLabels: async (filter: any) =>
      rows.filter((r) => !filter.request_key || r.request_key === filter.request_key),
    createShippingLabels: async (data: any) => {
      if (rows.some((r) => r.request_key === data.request_key)) throw new Error("unique violation")
      const row = { id: `sl_${rows.length + 1}`, parcel_codes: null, label_pdf_base64: null, error: null, created_at: new Date(), ...data }
      rows.push(row)
      return { ...row }
    },
    updateShippingLabels: async (data: any) => Object.assign(rows.find((r) => r.id === data.id), data),
    retrieveShippingLabel: async (id: string) => rows.find((r) => r.id === id),
    deleteShippingLabels: async (id: string) => rows.splice(rows.findIndex((r) => r.id === id), 1),
  }
}

const body = (over: Record<string, unknown> = {}) => ({
  kind: "post",
  request_key: "klic-0001",
  recipient: { name: "Jana Nováková", street: "Těšínská 42", city: "Opava", postal_code: "74601", phone: "603123456" },
  parcels: [{ weight_kg: 4.2, length: 45, width: 30, height: 25 }],
  ...over,
})

const run = async (handler: any, service: any, req: Record<string, unknown> = {}) => {
  const res: any = { json: jest.fn((value) => { res.value = value }) }
  await handler(
    {
      auth_context: { actor_id: "user_1" },
      params: {},
      scope: { resolve: (key: string) => (key === "shippingLabel" ? service : { info: () => undefined, error: () => undefined, warn: () => undefined }) },
      ...req,
    },
    res
  )
  return res.value
}

describe("POST /admin/shipping-labels", () => {
  const env = { ...process.env }
  beforeEach(() => {
    submit.mockReset().mockResolvedValue({ state: "done", codes: ["DR1U"], pdf: "UERG", error: null })
    for (const key of CP) process.env[key] = "1"
  })
  afterAll(() => {
    process.env = env
  })

  it("podá, uloží číslo i štítek", async () => {
    const service = makeService()
    const { label } = await run(POST, service, { body: body() })
    expect(label).toMatchObject({ kind: "post", state: "done", parcel_codes: ["DR1U"], pdf_base64: "UERG", title: "Jana Nováková, Opava" })
    expect(service.rows[0]).toMatchObject({ state: "done", label_pdf_base64: "UERG", created_by: "user_1" })
  })

  it("stejný klíč podruhé nic nepodá a vrátí totéž", async () => {
    const service = makeService()
    const first = await run(POST, service, { body: body() })
    const second = await run(POST, service, { body: body() })
    expect(submit).toHaveBeenCalledTimes(1)
    expect(second.label.id).toBe(first.label.id)
    expect(service.rows).toHaveLength(1)
  })

  it("souběžný dvojklik podá jednou", async () => {
    const service = makeService()
    let release: () => void = () => undefined
    submit.mockImplementation(() => new Promise((ok) => { release = () => ok({ state: "done", codes: ["DR1U"], pdf: "UERG", error: null }) }))
    const first = run(POST, service, { body: body() })
    await new Promise((ok) => setTimeout(ok, 5))
    await expect(run(POST, service, { body: body() })).rejects.toThrow("právě vytváří")
    release()
    expect((await first).label.state).toBe("done")
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it("výpadek se uloží jako „neví se“ a stejný klíč znovu nepodá", async () => {
    const service = makeService()
    submit.mockResolvedValue({ state: "unknown", error: "Není jisté" })
    const first = await run(POST, service, { body: body() })
    expect(first.label).toMatchObject({ state: "unknown", error: "Není jisté", pdf_base64: null })
    await run(POST, service, { body: body() })
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it("odmítnutí pošty se uloží a nový klíč smí znovu", async () => {
    const service = makeService()
    submit.mockResolvedValueOnce({ state: "failed", error: "Česká pošta zásilku nepřijala" })
    expect((await run(POST, service, { body: body() })).label.state).toBe("failed")
    expect((await run(POST, service, { body: body({ request_key: "klic-0002" }) })).label.state).toBe("done")
    expect(submit).toHaveBeenCalledTimes(2)
  })

  it("adresní štítek poště nic neposílá a jde i bez přístupů", async () => {
    for (const key of CP) delete process.env[key]
    const service = makeService()
    const { label } = await run(POST, service, { body: body({ kind: "address", parcels: [{}, {}] }) })
    expect(submit).not.toHaveBeenCalled()
    expect(label.state).toBe("done")
    expect(Buffer.from(label.pdf_base64, "base64").subarray(0, 4).toString()).toBe("%PDF")
  })

  it("bez přístupů ani s chybou ve formuláři nic nevznikne", async () => {
    const service = makeService()
    await expect(run(POST, service, { body: body({ parcels: [{}] }) })).rejects.toThrow("váhu")
    for (const key of CP) delete process.env[key]
    await expect(run(POST, service, { body: body() })).rejects.toThrow("přístupy")
    expect(service.rows).toHaveLength(0)
    expect(submit).not.toHaveBeenCalled()
  })

  it("seznam nenese PDF", async () => {
    const service = makeService()
    await run(POST, service, { body: body() })
    const list = await run(GET, service)
    expect(list.labels[0]).not.toHaveProperty("pdf_base64")
    expect(list).toMatchObject({ credentials_ready: true, sender: { name: "Lucie Polanská" } })
  })

  it("běžící podání nejde smazat, hotové ano", async () => {
    const service = makeService()
    await run(POST, service, { body: body() })
    service.rows[0].state = "sending"
    await expect(run(DELETE, service, { params: { id: "sl_1" } })).rejects.toThrow("právě vytváří")
    service.rows[0].state = "done"
    await run(DELETE, service, { params: { id: "sl_1" } })
    expect(service.rows).toHaveLength(0)
  })
})
