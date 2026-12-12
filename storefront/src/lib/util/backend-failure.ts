/**
 * Proč se nepodařilo načíst data z backendu (12. 12. 2026).
 *
 * Pokladna dřív při jakékoli chybě ukázala 404 — i když košík existoval a jen
 * neodpovídala databáze. Teď se rozliší „košík není" (404) od výpadku
 * (síť, 5xx, databáze) a výpadek se ukáže s celou chybou.
 */

export type BackendFailure =
  | { kind: "not_found" }
  | { kind: "down"; title: string; detail: string; status: number | null }

const statusOf = (error: any): number | null => {
  const status = Number(error?.status ?? error?.response?.status ?? error?.statusCode)
  return Number.isFinite(status) && status > 0 ? status : null
}

const DB_HINT = /datab|postgres|sqlx|pool timed out|knex|mikro-?orm|ECONNREFUSED|ECONNRESET|ETIMEDOUT|connection terminated/i

export const describeBackendFailure = (error: unknown): BackendFailure => {
  const e = error as any
  const status = statusOf(e)
  if (status === 404) return { kind: "not_found" }

  const parts = [
    e?.message,
    e?.cause?.code,
    e?.cause?.message && e.cause.message !== e?.message ? e.cause.message : null,
  ]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .map((part) => part.trim())
  const detail =
    [status ? `HTTP ${status}` : null, ...parts].filter(Boolean).join(" — ") ||
    String(error ?? "neznámá chyba")

  const title =
    status === 503 || DB_HINT.test(detail)
      ? "Nepodařilo se připojit k databázi obchodu."
      : status === null
        ? "Obchod se nepodařilo spojit se serverem."
        : "Server obchodu vrátil chybu."

  return { kind: "down", title, detail, status }
}
