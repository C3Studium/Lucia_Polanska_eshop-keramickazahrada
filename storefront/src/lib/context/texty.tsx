"use client"

import dynamic from "next/dynamic"
import { createContext, useContext, useEffect, useState, type ReactNode } from "react"

import {
  TEXTY_DEFAULTS,
  type ShopTextKey,
  type ShopTexty,
} from "@lib/constants/texty"

/**
 * Texty obchodu pro KLIENTSKÉ komponenty — stránka výrobku, košík, pokladna,
 * hotová objednávka.
 *
 * Načte je na serveru layout skupiny (`getTexty()`) a podá sem; komponenta si
 * je vezme `useTexty()`. Layouty jsou tři — hlavní web, pokladna a rychlý
 * nákup —, stejně jako u kontaktních e-mailů, a ze stejného důvodu: kořenový
 * layout tyhle věci nečte.
 *
 * Mimo poskytovatele platí výchozí znění z kódu, aby komponenta nikdy
 * nevykreslila prázdno.
 */
/** Náhled Texty obchodu ve Studiu; stáhne se jen v jeho rámu. */
const UkazkaVety = dynamic(() => import("@modules/studio-preview/ukazka-vety"), { ssr: false })

/** Běží stránka v rámu Studia na stejném webu? Cizí rodič čtení adresy nepustí. */
const vRamuStudia = (): boolean => {
  try {
    return window.parent !== window && window.parent.location.pathname.startsWith("/studio")
  } catch {
    return false
  }
}

const TextyContext = createContext<ShopTexty | null>(null)

export function TextyProvider({
  texty,
  children,
}: {
  texty: ShopTexty
  children: ReactNode
}) {
  const [studio, setStudio] = useState(false)
  useEffect(() => setStudio(vRamuStudia()), [])

  return (
    <TextyContext.Provider value={texty}>
      {children}
      {studio && <UkazkaVety texty={texty} />}
    </TextyContext.Provider>
  )
}

export const useTexty = (): ShopTexty =>
  useContext(TextyContext) ?? TEXTY_DEFAULTS

/** Jedna věta. Prázdná znamená „neukazovat" — volající ji pak vynechá. */
export const useText = (key: ShopTextKey): string => useTexty()[key] ?? ""
