/**
 * Oznámení ComGate o platbě, jejíž relace u nás není (testovací platba jiného
 * prostředí na stejném obchodě ComGate): musí skončit 200 a nic nezapsat.
 * Dřív 500 → ComGate opakoval každých 5 minut, deník hlásil „Nefunguje: Platba".
 */
const runMock = jest.fn()
jest.mock("@medusajs/core-flows", () => ({
  processPaymentWorkflow: () => ({ run: runMock }),
}))
jest.mock("@medusajs/framework/utils", () => ({
  Modules: { PAYMENT: "payment", EVENT_BUS: "event_bus" },
}))
jest.mock("../../../../../modules/made-to-order", () => ({ MADE_TO_ORDER_MODULE: "mto" }))
jest.mock("../../../../../lib/balance-payment", () => ({ stageAfterBalancePaid: () => false }))

import { POST } from "../route"

const makeRes = () => {
  const res: any = {}
  res.status = jest.fn(() => res)
  res.json = jest.fn(() => res)
  return res
}

const makeReq = (sessions: unknown[]) => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
  const paymentModule = {
    getWebhookActionAndData: jest.fn(async () => ({
      action: "captured",
      data: { session_id: "payses_cizi", amount: 100 },
    })),
    listPaymentSessions: jest.fn(async () => sessions),
  }
  const mto = { listProductionPaymentRequests: jest.fn(async () => []) }
  const req: any = {
    body: { transId: "AAAA-BBBB-CCCC", status: "PAID", refId: "payses_cizi" },
    rawBody: Buffer.from(""),
    headers: {},
    scope: {
      resolve: (k: string) =>
        k === "logger" ? logger : k === "payment" ? paymentModule : k === "mto" ? mto : {},
    },
  }
  return { req, logger, paymentModule }
}

describe("ComGate oznámení", () => {
  beforeEach(() => runMock.mockReset())

  it("relace u nás není → 200, ignorováno, nic se nezachytí", async () => {
    const { req, logger } = makeReq([])
    const res = makeRes()
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ received: true, ignored: "unknown_session" })
    )
    expect(runMock).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
  })

  it("známá relace → zachytí a 200", async () => {
    const { req } = makeReq([{ id: "payses_cizi" }])
    const res = makeRes()
    await POST(req, res)
    expect(runMock).toHaveBeenCalledTimes(1)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({ received: true })
  })
})
