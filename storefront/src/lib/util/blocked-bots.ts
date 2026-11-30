/**
 * Roboti, kterým obchod nedává ZMENŠENÉ FOTKY (`/_next/image`). Stránky číst
 * smějí — Matěj 30. 11. 2026 večer: dohledatelnost v AI se nesmí zabít.
 *
 * Jen sběrači pro AI Mety: za noc 30. 11. udělali 54 % požadavků a 86 % přepočtů
 * fotek (brali každou v největší velikosti). NIKDY sem nepřidávat `facebookexternalhit` (náhledy
 * odkazů), Googlebot, SeznamBot ani Bingbot.
 *
 * Bez importů — čte to middleware (Edge), robots.txt i `node --test`.
 */
export const BLOCKED_BOTS = ["meta-externalagent", "meta-webindexer"] as const

const PATTERN = new RegExp(BLOCKED_BOTS.join("|"), "i")

export const isBlockedBot = (userAgent: string | null | undefined): boolean =>
  Boolean(userAgent) && PATTERN.test(String(userAgent))
