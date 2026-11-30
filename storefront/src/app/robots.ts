import type { MetadataRoute } from "next"

/**
 * robots.txt — dřív tuhle cestu spolkla dynamická routa [countryCode] a
 * servírovala místo ní HTML domovské stránky. Roboti smí do katalogu a na
 * obsahové stránky; soukromé a procesní cesty (účet, košík, pokladna,
 * tokenové landingy) indexovat nemají co.
 */
/**
 * Roboti, kteří web jen vysávají pro AI Mety (30. 11. 2026: 54 % požadavků, 80 %
 * odeslaných dat a 86 % přepočtů fotek za noc). Náhledy odkazů na Facebooku
 * a WhatsAppu dělá `facebookexternalhit` — ten sem NEPATŘÍ. Stejný seznam
 * odmítá i middleware (`lib/util/blocked-bots`), robots.txt Meta čte jednou denně.
 */
import { BLOCKED_BOTS } from "@lib/util/blocked-bots"

export default function robots(): MetadataRoute.Robots {
  const base = (process.env.NEXT_PUBLIC_BASE_URL || "https://store.matejforejt.com").replace(/\/$/, "")

  return {
    rules: [
      { userAgent: [...BLOCKED_BOTS], disallow: "/" },
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/*/account",
          "/*/cart",
          "/*/checkout",
          "/*/express-checkout",
          "/*/order/",
          "/*/forgot-password",
          "/*/reset-password",
          "/*/verify-email",
          "/*/newsletter",
          "/*/results",
          "/*/search",
          "/api/",
          "/studio",
        ],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  }
}
