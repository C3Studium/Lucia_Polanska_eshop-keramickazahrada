/**
 * Mezipaměť pro čtení publikovaného obsahu Studia (10. 12. 2026).
 *
 * ## Proč
 *
 * Každé vykreslení stránky četlo texty Studia znovu z databáze Supabase —
 * patička na každé stránce navíc všechny právní dokumenty (~120 kB). Tabulka
 * má 2,7 MB, ale od 24. 9. z ní odešly miliony řádků a Supabase poslal
 * upozornění na překročený limit přenosu (egress) bezplatného plánu.
 *
 * ## Jak
 *
 * Výsledek jednoho čtení (klíčem jsou jeho volby) platí `ttlMs`, dokud ho
 * nezahodí `invalidate()` — to volá routa Studia po každém zápisu, takže
 * publikované je na webu hned jako dřív. Lhůta je jen pojistka pro zápisy
 * mimo Studio (seedy, plánované zveřejnění).
 *
 * - Souběžné požadavky na totéž sdílí jeden dotaz.
 * - Prázdný výsledek ani chyba se neukládá: čtečky ValeCMS při výpadku vrací
 *   `[]`, a ten se nesmí zapamatovat na celou lhůtu.
 * - Každý volající dostane vlastní kopii, takže úprava výsledku na jednom
 *   místě nezmění, co uvidí další požadavek.
 *
 * Čistý modul bez importů — test v Node bez Next.
 */
export type Rows = Record<string, unknown>[]
export type RowsReader = (options: Record<string, unknown>) => Promise<Rows>

type Entry = { at: number; value: Promise<Rows> }

export type ReadCache = {
  read: RowsReader
  invalidate: () => void
  size: () => number
}

export const createReadCache = (
  source: () => RowsReader,
  { ttlMs, now = Date.now }: { ttlMs: number; now?: () => number }
): ReadCache => {
  const entries = new Map<string, Entry>()
  /* Poslední neprázdný výsledek každého čtení — záloha pro výpadek databáze
     (11. 12.: spadlý tunel/Supabase). Po lhůtě se čte znovu; když čtení
     spadne nebo vrátí `[]` (čtečky ValeCMS chybu polykají a vrací prázdno),
     web dál ukazuje poslední dobré texty místo výchozích. `invalidate()`
     zálohu maže, takže zápis ve Studiu se projeví hned, i smazání. */
  const lastGood = new Map<string, Rows>()

  const forget = (key: string, value: Promise<Rows>) => {
    if (entries.get(key)?.value === value) entries.delete(key)
  }

  const read: RowsReader = async (options) => {
    const key = JSON.stringify(options ?? {})
    const hit = entries.get(key)
    if (hit && now() - hit.at < ttlMs) return structuredClone(await hit.value)

    const value = source()(options)
    entries.set(key, { at: now(), value })
    let rows: Rows
    try {
      rows = await value
    } catch (error) {
      forget(key, value)
      const stale = lastGood.get(key)
      if (stale) return structuredClone(stale)
      throw error
    }
    if (!Array.isArray(rows) || rows.length === 0) {
      forget(key, value)
      const stale = lastGood.get(key)
      return structuredClone(stale ?? rows)
    }
    lastGood.set(key, rows)
    return structuredClone(rows)
  }

  return {
    read,
    invalidate: () => {
      entries.clear()
      lastGood.clear()
    },
    size: () => entries.size,
  }
}
