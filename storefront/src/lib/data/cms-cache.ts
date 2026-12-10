import "server-only"

import { readerFor } from "@c3studium/valecms/server/site"

import { createReadCache, type ReadCache, type RowsReader } from "@lib/util/read-cache"

/**
 * Čtení Studia pro veřejný web přes mezipaměť (`@lib/util/read-cache`,
 * 10. 12. 2026 — upozornění Supabase na překročený přenos dat).
 *
 * - `cmsReader(false)` = publikované obsahy z paměti. Používá se všude, kde
 *   se dřív psalo `readerFor({ draft: false })` nebo kde čtečka chyběla
 *   (`getSiteCopy`, `getSiteSeo` mají výchozí `readPublished`).
 * - `cmsReader(true)` = koncepty pro náhled Studia, vždy čerstvě z databáze.
 * - `invalidateCmsCache()` volají routy, které do Studia zapisují
 *   (`/api/cms`, `/api/studio/*`), a `/api/revalidate`.
 *
 * Paměť leží na `globalThis`: Next balí každou routu zvlášť, takže proměnná
 * modulu by byla ve stránkách a v `/api/cms` dvakrát a zahození by nikam
 * nedošlo (stejný důvod jako `lib/server/live-bus`). Obchod běží v jedné
 * instanci.
 */

/** Pojistka pro zápisy mimo Studio (seedy, plánované zveřejnění). */
const TTL_MS = 10 * 60 * 1000

const KLIC = "__kzCmsReadCache" as const

const cache = (): ReadCache => {
  const g = globalThis as typeof globalThis & { [KLIC]?: ReadCache }
  if (!g[KLIC]) {
    g[KLIC] = createReadCache(() => readerFor({ draft: false }) as RowsReader, { ttlMs: TTL_MS })
  }
  return g[KLIC]!
}

/** Publikované obsahy z paměti — tvar `readPublished` z ValeCMS. */
export const cachedPublishedRead: RowsReader = (options) => cache().read(options)

/** Čtečka podle režimu: náhled Studia čte koncepty živě, web z paměti. */
export const cmsReader = (draft: boolean): RowsReader =>
  draft ? (readerFor({ draft: true }) as RowsReader) : cachedPublishedRead

export const invalidateCmsCache = (): void => cache().invalidate()
