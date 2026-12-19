"use client"

import { useEffect, useRef } from "react"

import { TEXTY_DEFAULTS, type ShopTextKey, type ShopTexty } from "@lib/constants/texty"
import { mistoVety, type MistoVety } from "@lib/studio-preview/vety"

/**
 * Náhled Texty obchodu ve Studiu: věta z `#veta=<klíč>` se na stránce najde,
 * a když se zrovna neukazuje, postaví se na místo, kde ji zákazník vidí.
 *
 * Načítá to jen `TextyProvider` uvnitř rámu Studia; zákazník z toho nestáhne nic.
 * Smlouva se Studiem:
 *   - `data-copy-key="<klíč>"` nese prvek s větou (i všechny další poznané věty),
 *   - `data-copy-ukazka` má prvek, který sem byl vložen jen pro náhled.
 * Posun, zvýraznění a psaní dělá Studio.
 *
 * Kde která věta stojí, drží `@lib/studio-preview/vety`.
 */

/** Pod tuhle délku se prvek neznačí — krátký popisek by se trefil i jinam. */
const MIN_DELKA = 8
/** Jak dlouho čekat, jestli se věta neukáže sama, než se klepne / vloží. */
const CEKANI_MS = 1400
const PO_KLIKU_MS = 900
const KROK_MS = 250

const srovnat = (text: string) => text.replace(/[\s\u00a0]+/g, " ").trim()

/** Věta jako vzor: zástupka `{{castka}}` = cokoli krátkého. */
const vzorVety = (text: string): RegExp =>
  new RegExp(
    `^${srovnat(text)
      .split(/\{\{[^}]*\}\}/)
      .map((cast) => cast.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".{0,90}?")}$`
  )

const jeVidet = (prvek: Element): boolean => {
  const ram = prvek.getBoundingClientRect()
  if (ram.width < 2 || ram.height < 2) return false
  if (getComputedStyle(prvek).visibility === "hidden") return false
  // Zavřený rozbalovací panel: předek s nulovou výškou a `overflow: hidden`.
  for (let predek = prvek.parentElement; predek && predek !== document.body; predek = predek.parentElement) {
    if (predek.getAttribute("aria-hidden") === "true" || predek.hasAttribute("inert")) return false
    const { width, height } = predek.getBoundingClientRect()
    if ((width < 2 || height < 2) && getComputedStyle(predek).overflow !== "visible") return false
  }
  return true
}

const prvkyStranky = (): Element[] =>
  Array.from(document.body.querySelectorAll("p,span,h1,h2,h3,h4,li,small,strong,em,b,a,button,label,div,dd,dt,td,legend,figcaption,summary"))

/** Nejmenší viditelný prvek, který nese právě tuhle větu. */
const najit = (vzor: RegExp, prvky: Element[]): HTMLElement | null => {
  let nalez: Element | null = null
  for (const prvek of prvky) {
    if (prvek.hasAttribute("data-copy-ukazka")) continue
    const text = prvek.textContent ?? ""
    if (text.length > 900 || !vzor.test(srovnat(text))) continue
    if (nalez && !nalez.contains(prvek)) continue
    if (jeVidet(prvek)) nalez = prvek
  }
  return nalez as HTMLElement | null
}

const znacka = (klic: string) => document.querySelector<HTMLElement>(`[data-copy-key="${CSS.escape(klic)}"]`)
const pise = (prvek: Element) => (prvek as HTMLElement).isContentEditable || prvek.contains(document.activeElement)

const klicZAdresy = (): string | null => {
  const shoda = /^#veta=(.+)$/.exec(window.location.hash)
  if (!shoda) return null
  try {
    return decodeURIComponent(shoda[1])
  } catch {
    return null
  }
}

const prvniViditelny = (selektory: string[]): HTMLElement | null => {
  const obsah = document.querySelector("main") ?? document.body
  for (const selektor of selektory) {
    for (const koren of [obsah, document.body]) {
      const nalez = Array.from(koren.querySelectorAll<HTMLElement>(selektor)).find(jeVidet)
      if (nalez) return nalez
    }
  }
  return null
}

/** Řádek vedle sebe (flex bez zalomení): věta vložená dovnitř by zmáčkla sousedy. */
const jeRadek = (prvek: Element | null): boolean => {
  if (!prvek) return false
  const styl = getComputedStyle(prvek)
  return styl.display.endsWith("flex") && styl.flexDirection.startsWith("row") && styl.flexWrap === "nowrap"
}

/** Postaví větu na její místo. Vrací false, když místo na stránce (ještě) není. */
const vlozit = (klic: string, text: string, misto: MistoVety, vypnuta: boolean, nouzove: boolean): boolean => {
  const veta = document.createElement("p")
  veta.dataset.copyKey = klic
  veta.dataset.copyUkazka = ""
  veta.textContent = text
  // Studio dovolí psát až do prvku, který React převzal (klíč `__react…`). Tenhle React nekreslí, je hotový hned.
  Object.assign(veta, { __reactUkazka: true })
  const vzhled: Partial<CSSStyleDeclaration> = { opacity: vypnuta ? "0.45" : "1" }

  if (misto.jak === "hlaska") {
    Object.assign(vzhled, {
      position: "fixed", right: "24px", bottom: "24px", zIndex: "2147483000", maxWidth: "min(420px, calc(100vw - 48px))",
      margin: "0", padding: "16px 20px", borderRadius: "12px", background: "#fff", color: "#2b2622",
      font: "500 16px/1.45 inherit", fontSize: "16px", lineHeight: "1.45", boxShadow: "0 12px 40px rgba(0,0,0,.22)",
    })
    Object.assign(veta.style, vzhled)
    document.body.append(veta)
    return true
  }

  const nalezena = prvniViditelny([...(misto.kde ?? []), ...(nouzove ? ["h1", "h2"] : [])])
  if (!nalezena) return false
  let kotva: HTMLElement = nalezena
  const dovnitr = misto.jak === "do" && !jeRadek(kotva)
  while (!dovnitr && jeRadek(kotva.parentElement) && kotva.parentElement!.tagName !== "MAIN") kotva = kotva.parentElement!
  // Vedle obyčejného odstavce vypadá věta jako on; jinde má velikost běžného textu stránky.
  const jakoSoused = !dovnitr && kotva.tagName === "P" && typeof kotva.className === "string" && kotva.className
  if (jakoSoused) veta.className = kotva.className
  else {
    const odstavec = Array.from(document.querySelectorAll("main p")).find(jeVidet)
    const velikost = odstavec ? parseFloat(getComputedStyle(odstavec).fontSize) : 16
    Object.assign(vzhled, { fontSize: `${Math.min(20, Math.max(14, velikost || 16))}px`, lineHeight: "1.5", fontWeight: "400", letterSpacing: "0", textTransform: "none" })
  }
  Object.assign(vzhled, { margin: "12px 0", flex: "0 0 auto", gridColumn: "1 / -1", maxWidth: "100%", whiteSpace: "normal" })
  Object.assign(veta.style, vzhled)

  if (dovnitr) kotva.append(veta)
  else if (misto.jak === "pred") kotva.before(veta)
  else kotva.after(veta)
  if (jeVidet(veta)) return true
  // Místo větu ořízlo (pevná výška, překrytí) — zkusit další, než zákazníkovo místo vzdát.
  veta.remove()
  const dalsi = (misto.kde ?? []).slice(1)
  return dalsi.length ? vlozit(klic, text, { ...misto, kde: dalsi }, vypnuta, nouzove) : false
}

/* Kroky pokladny mění adresu bez `?ukazka=1`; middleware by pak podstrčil
   redaktorův vlastní košík. Hlavička mu řekne, že je to pořád ukázka. */
const oznacitPozadavky = () => {
  const okno = window as typeof window & { __ukazkaFetch?: true }
  if (okno.__ukazkaFetch || !new URLSearchParams(window.location.search).has("ukazka")) return
  okno.__ukazkaFetch = true
  const puvodni = window.fetch
  window.fetch = (vstup, nastaveni) => {
    const adresa = new URL(vstup instanceof Request ? vstup.url : String(vstup), window.location.href)
    if (adresa.origin !== window.location.origin || vstup instanceof Request) return puvodni(vstup, nastaveni)
    const headers = new Headers(nastaveni?.headers)
    headers.set("x-studio-ukazka", "1")
    return puvodni(vstup, { ...nastaveni, headers })
  }
}

export default function UkazkaVety({ texty }: { texty: ShopTexty }) {
  const aktualni = useRef(texty)
  aktualni.current = texty

  useEffect(() => {
    oznacitPozadavky()

    const zneni = (klic: string) => {
      const text = aktualni.current[klic as ShopTextKey] ?? ""
      return { text: text || TEXTY_DEFAULTS[klic as ShopTextKey] || "", vypnuta: !text }
    }
    let klic: string | null = null
    let zacatek = 0
    let kliknuto = 0
    let posledniZnaceni = 0

    const nastavit = () => {
      document.querySelectorAll("[data-copy-ukazka]").forEach((prvek) => prvek.remove())
      // Okno otevřené pro minulou větu by tu novou zakrylo.
      if (kliknuto) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
      klic = klicZAdresy()
      zacatek = Date.now()
      kliknuto = 0
      krok()
    }

    const oznacitOstatni = (prvky: Element[]) => {
      for (const dalsi of Object.keys(TEXTY_DEFAULTS)) {
        const { text, vypnuta } = zneni(dalsi)
        if (vypnuta || text.length < MIN_DELKA || znacka(dalsi)) continue
        const nalez = najit(vzorVety(text), prvky)
        if (nalez && !nalez.hasAttribute("data-copy-key")) nalez.dataset.copyKey = dalsi
      }
    }

    const krok = () => {
      if (document.visibilityState === "hidden") return
      if (klic) {
        const hotova = znacka(klic)
        if (!hotova || (!jeVidet(hotova) && !pise(hotova))) {
          const { text, vypnuta } = zneni(klic)
          if (!text) return
          const nalez = vypnuta ? null : najit(vzorVety(text), prvkyStranky())
          if (nalez) {
            hotova?.removeAttribute("data-copy-key")
            nalez.dataset.copyKey = klic
          } else {
            const misto = mistoVety(klic)?.misto ?? {}
            const uplynulo = Date.now() - zacatek
            if (misto.klik && !kliknuto && uplynulo > CEKANI_MS / 2) {
              const tlacitko = prvniViditelny([misto.klik])
              if (tlacitko) {
                kliknuto = Date.now()
                tlacitko.click()
              }
            }
            const cekaNaOkno = kliknuto && Date.now() - kliknuto < PO_KLIKU_MS
            if (uplynulo > CEKANI_MS && !cekaNaOkno) {
              hotova?.removeAttribute("data-copy-key")
              // Nadpis stránky až nakonec: správné místo se může teprve vykreslovat.
              vlozit(klic, text, misto, vypnuta, uplynulo > CEKANI_MS * 3)
            }
          }
        }
      }
      if (Date.now() - posledniZnaceni > 2000 && Date.now() - zacatek > 1000) {
        posledniZnaceni = Date.now()
        oznacitOstatni(prvkyStranky())
      }
    }

    nastavit()
    window.addEventListener("hashchange", nastavit)
    const casovac = window.setInterval(krok, KROK_MS)
    return () => {
      window.removeEventListener("hashchange", nastavit)
      window.clearInterval(casovac)
      document.querySelectorAll("[data-copy-ukazka]").forEach((prvek) => prvek.remove())
    }
  }, [])

  return null
}
