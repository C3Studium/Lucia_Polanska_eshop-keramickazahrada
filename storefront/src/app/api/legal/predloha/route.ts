import { NextResponse, type NextRequest } from "next/server"
import { getPublishedLegalRegistry } from "@lib/data/legal-registry"
import { toCmsBody } from "@lib/legal/cms"
import { LEGAL_PATHS } from "@lib/legal/registry"
import type { LegalSlug } from "@lib/legal/types"

export const dynamic = "force-dynamic"

/**
 * Předloha nového znění právního dokumentu pro Studio (Právní věci a texty › Dokumenty).
 *
 * Vrací nejnovější publikované znění ve tvaru typu `pravniDokument`. Platné znění často leží jen
 * v repu, ve Studiu by se kopírovalo z některého staršího. Zápis dělá Studio samo přes
 * `/api/cms` (přihlášení i zámek vydaných znění), tady se jen čte to, co je veřejně na webu.
 */
export async function GET(request: NextRequest) {
  const slug = request.nextUrl.searchParams.get("dokument") ?? ""
  if (!Object.prototype.hasOwnProperty.call(LEGAL_PATHS, slug)) {
    return NextResponse.json({ message: "Takový právní dokument neznám." }, { status: 404 })
  }
  const registry = await getPublishedLegalRegistry()
  const doc = registry.listVersions(slug as LegalSlug).find((version) => !version.archived)
  if (!doc) return NextResponse.json({ message: "Dokument zatím nemá žádné znění." }, { status: 404 })
  return NextResponse.json(
    { version: doc.version, body: toCmsBody(doc) },
    { headers: { "cache-control": "no-store" } }
  )
}
