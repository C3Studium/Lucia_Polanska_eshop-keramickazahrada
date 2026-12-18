import { backendUrl } from "@lib/config"
import { getAuthHeaders } from "@lib/data/cookies"

/**
 * Dokument objednávky jako soubor z adresy obchodu (18. 12. 2026).
 *
 * PDF leží v úložišti na cizí doméně, takže prohlížeč ignoroval atribut
 * `download` a soubor ukládal jako „potvrzeni-objednavky.pdf" z klíče úložiště.
 * Tahle trasa ho přepošle z backendu (`/store/orders/:id/documents/:key/file`)
 * i s hlavičkou `Content-Disposition` — český název („Potvrzení objednávky
 * 133.pdf") a `inline` pro náhled, `attachment` pro stažení (`?stahnout=1`).
 *
 * Přístup hlídá backend: přihlášený vlastník (JWT z cookie) nebo token objednávky.
 */
const SAFE = /^[A-Za-z0-9_-]{1,120}$/

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; key: string }> }
) {
  const { id, key } = await params
  if (!SAFE.test(id) || !SAFE.test(key)) {
    return new Response("Dokument nebyl nalezen.", { status: 404 })
  }

  const incoming = new URL(request.url).searchParams
  const query = new URLSearchParams()
  const token = incoming.get("token")
  if (token) query.set("token", token)
  if (incoming.get("stahnout") === "1") query.set("stahnout", "1")

  const upstream = await fetch(
    `${backendUrl}/store/orders/${id}/documents/${key}/file${query.size ? `?${query}` : ""}`,
    {
      headers: {
        ...(await getAuthHeaders()),
        ...(process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY
          ? { "x-publishable-api-key": process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY }
          : {}),
      },
      cache: "no-store",
    }
  ).catch(() => null)

  if (!upstream || !upstream.ok || !upstream.body) {
    const status = upstream?.status === 401 || upstream?.status === 404 ? upstream.status : 502
    return new Response(
      status === 401
        ? "Pro zobrazení dokumentu se prosím přihlaste."
        : status === 404
          ? "Dokument nebyl nalezen."
          : "Dokument se teď nepodařilo načíst. Zkuste to prosím za chvíli.",
      { status, headers: { "content-type": "text/plain; charset=utf-8" } }
    )
  }

  const headers = new Headers({
    "content-type": upstream.headers.get("content-type") ?? "application/pdf",
    "cache-control": "private, no-store",
    "x-robots-tag": "noindex",
  })
  const disposition = upstream.headers.get("content-disposition")
  if (disposition) headers.set("content-disposition", disposition)
  return new Response(upstream.body, { status: 200, headers })
}
