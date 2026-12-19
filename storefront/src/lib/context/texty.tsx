"use client"

import { useText } from "@c3studium/valecms/texts"

import type { ShopTextKey } from "@lib/constants/texty"

/**
 * Věty obchodu jako řetězce: popisek pole, hláška, nadpis okna, text pro pomocnou funkci.
 *
 * Větu, kterou zákazník na stránce čte, vykreslit rovnou `<EditableText>`
 * (`@c3studium/valecms/texts`) — tu jde ve Studiu přepsat přímo na stránce.
 *
 * Texty podává `<TextsProvider>` v layoutech. Prázdná věta znamená „neukazovat".
 * Klíče musí být v každém vykreslení stejné (pevný seznam), volá se za ně hook.
 */
export const useTexts = <K extends ShopTextKey>(...klice: K[]): Record<K, string> =>
  // eslint-disable-next-line react-hooks/rules-of-hooks
  Object.fromEntries(klice.map((klic) => [klic, useText(klic)])) as Record<K, string>
