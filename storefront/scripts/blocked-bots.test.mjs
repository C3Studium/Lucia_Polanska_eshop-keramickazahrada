/**
 * Koho obchod odmítá (`src/lib/util/blocked-bots.ts`).
 *
 *   node --import ./scripts/lib/ts-register.mjs --test scripts/blocked-bots.test.mjs
 *
 * Hlídá hlavně opačnou stranu: náhledy odkazů a vyhledávače se odmítnout nesmí.
 */
import assert from "node:assert/strict"
import { test } from "node:test"

const { isBlockedBot, BLOCKED_BOTS } = await import("../src/lib/util/blocked-bots.ts")

test("sběrači pro AI Mety jsou odmítnutí", () => {
  assert.equal(isBlockedBot("meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)"), true)
  assert.equal(isBlockedBot("Mozilla/5.0 (compatible; meta-webindexer/1.1)"), true)
  assert.equal(isBlockedBot("META-ExternalAgent/1.1"), true)
})

test("náhledy odkazů, vyhledávače a lidé projdou", () => {
  for (const ua of [
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; SeznamBot/4.0; +https://o-seznam.cz/)",
    "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
    "WhatsApp/2.23.20.0",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1 [FBAN/FBIOS;FBAV/1.0]",
    "",
    null,
    undefined,
  ]) assert.equal(isBlockedBot(ua), false, String(ua))
})

test("seznam je krátký a bez facebookexternalhit", () => {
  assert.deepEqual([...BLOCKED_BOTS], ["meta-externalagent", "meta-webindexer"])
})
