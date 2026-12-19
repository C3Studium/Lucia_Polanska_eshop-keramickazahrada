"use client"

import { FxHud } from "@c3studium/valecms/fx"

import { fxHudEngine } from "@lib/hooks/use-shaders-enabled"

/**
 * Nástroje pro vývoj přímo na webu (snímky, režim efektů, chyby, přetékání).
 * Zapíná je správce ve Studiu → Nastavení → Vývoj; zákazník ani majitelka je
 * nevidí a nic z nich nestahují.
 */
export default function DevTools() {
  return <FxHud engine={fxHudEngine} />
}
