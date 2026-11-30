/**
 * Velikost balíku podle rozměrů — JEDNO pravidlo pro admin (stránka Štítky)
 * i server. Bez importů, aby ho směl číst prohlížeč (test browser-safe-imports).
 *
 * Hranice platí pro NEJDELŠÍ stranu; jsou z kalkulačky České pošty
 * (`docs/cp-kalkulacka/ukazky/sizes.json`: „do 35 cm (velikost S)", 50, 100,
 * „do 200/240 cm (velikost XL)") — větší balík pošta nevezme.
 */
export type VelikostBaliku = "S" | "M" | "L" | "XL"

export const VELIKOSTI_BALIKU: { value: VelikostBaliku; max: number }[] = [
  { value: "S", max: 35 },
  { value: "M", max: 50 },
  { value: "L", max: 100 },
  { value: "XL", max: 240 },
]

export const NEJDELSI_STRANA_CM = 240

/** „12,5" i „12.5" → 12.5; prázdné nebo nečíselné → `null`. */
export const cisloZPole = (value: unknown): number | null => {
  if (value === null || value === undefined) return null
  const text = String(value).replace(/\s/g, "").replace(",", ".")
  if (!text) return null
  const n = Number(text)
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Bez jediného rozměru nebo nad 240 cm = `null` (neví se / neveze se). */
export const velikostZRozmeru = (
  rozmery: Array<number | null | undefined>
): VelikostBaliku | null => {
  const strany = rozmery.filter((n): n is number => typeof n === "number" && n > 0)
  if (!strany.length) return null
  const nejdelsi = Math.max(...strany)
  return VELIKOSTI_BALIKU.find((v) => nejdelsi <= v.max)?.value ?? null
}

/** „45 × 30 × 25 cm" — jen zadané strany. */
export const popisRozmeru = (rozmery: Array<number | null | undefined>): string => {
  const strany = rozmery.filter((n): n is number => typeof n === "number" && n > 0)
  return strany.length ? `${strany.map((n) => String(n).replace(".", ",")).join(" × ")} cm` : ""
}

/** „4,2 kg". */
export const popisVahy = (kg: number | null | undefined): string =>
  typeof kg === "number" && kg > 0 ? `${String(kg).replace(".", ",")} kg` : ""
