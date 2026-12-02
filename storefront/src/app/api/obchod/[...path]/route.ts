import { NextRequest, NextResponse } from "next/server"

import { backendUrl } from "@lib/config"
import { isProxiedStorePath, shopServerHeaders } from "@lib/shop-server"

/**
 * /api/obchod/<cesta> — pět věcí, které dřív volal prohlížeč přímo na backend
 * (odstoupení od smlouvy, kontaktní formulář, nahlášení recenze, záznam
 * souhlasu s cookies, klipy návodu). Teď jdou přes server webu, který přidá
 * hlavičku `x-shop-server`; backend se zapnutým STORE_API_PRIVATE=1 nic jiného
 * nepustí. Cokoli mimo seznam v `isProxiedStorePath` → 404.
 */
type Context = { params: Promise<{ path?: string[] }> }

const forward = async (req: NextRequest, { params }: Context) => {
  const segments = (await params).path ?? []
  if (!isProxiedStorePath(req.method, segments)) {
    return NextResponse.json({ message: "Nenalezeno." }, { status: 404 })
  }

  const headers: Record<string, string> = {
    accept: "application/json",
    "x-publishable-api-key": process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY ?? "",
    ...shopServerHeaders(),
  }
  const contentType = req.headers.get("content-type")
  if (contentType) headers["content-type"] = contentType
  // Omezovače na backendu počítají podle návštěvníka, ne podle serveru webu.
  const visitor = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip")
  if (visitor) headers["x-forwarded-for"] = visitor
  const language = req.headers.get("accept-language")
  if (language) headers["accept-language"] = language

  const target = `${backendUrl}/${segments.map(encodeURIComponent).join("/")}${req.nextUrl.search}`
  const response = await fetch(target, {
    method: req.method,
    headers,
    body: req.method === "GET" ? undefined : await req.text(),
    cache: "no-store",
  }).catch(() => null)

  if (!response) {
    return NextResponse.json({ message: "Obchod je teď nedostupný, zkuste to prosím za chvíli." }, { status: 502 })
  }
  return new NextResponse(await response.text(), {
    status: response.status,
    headers: {
      "content-type": response.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
    },
  })
}

export const GET = forward
export const POST = forward
