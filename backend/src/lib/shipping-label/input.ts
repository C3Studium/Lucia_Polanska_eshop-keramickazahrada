import { z } from "zod"

import { MAX_KUSU, sestavPodani, sluzbyProZasilku, type NastaveniOdesilatele } from "../../modules/ceskaPostaFulfillment/parcel"
import { NEJDELSI_STRANA_CM, velikostZRozmeru, type VelikostBaliku } from "./sizes"

/**
 * Štítek bez objednávky (stránka Štítky, 30. 11. 2026, přání Lucie) — co se
 * z formuláře bere a jak z toho vznikne podání České poště.
 *
 * Dva druhy:
 * - `post` — zásilka České pošty: stejné podání jako u objednávky, pošta vydá
 *   číslo a štítek s čárovým kódem. **Nevratné** (storno neexistuje).
 * - `address` — jen adresní štítek: PDF z našeho kódu, poště se nic neposílá.
 *
 * Dobírka tu schválně není: páruje se podle čísla objednávky a tady žádná není.
 */

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v ?? "")

const cislo = (max: number, zprava: string) =>
  z.coerce.number().positive({ message: zprava }).max(max, { message: zprava }).optional().nullable().transform((v) => v ?? null)

const ParcelSchema = z.object({
  weight_kg: cislo(50, "Váha balíku musí být mezi 0 a 50 kg."),
  length: cislo(NEJDELSI_STRANA_CM, `Nejdelší strana balíku smí mít ${NEJDELSI_STRANA_CM} cm.`),
  width: cislo(NEJDELSI_STRANA_CM, `Nejdelší strana balíku smí mít ${NEJDELSI_STRANA_CM} cm.`),
  height: cislo(NEJDELSI_STRANA_CM, `Nejdelší strana balíku smí mít ${NEJDELSI_STRANA_CM} cm.`),
  size: z.enum(["S", "M", "L", "XL"]).optional().nullable().transform((v) => v ?? null),
})

/** Co má být na adresním štítku vidět. Zásilka České pošty tohle nečte. */
const ShowSchema = z
  .object({
    sender: z.boolean().default(true),
    phone: z.boolean().default(true),
    email: z.boolean().default(false),
    count: z.boolean().default(true),
    weight: z.boolean().default(true),
    size: z.boolean().default(true),
    dimensions: z.boolean().default(true),
    this_side_up: z.boolean().default(false),
  })
  .prefault({})

export const MAX_ADRESNICH_STITKU = 20

export const ShippingLabelSchema = z
  .object({
    kind: z.enum(["post", "address"]),
    /** Jedno vyplnění formuláře = jeden klíč; druhé odeslání téhož nic nepodá. */
    request_key: z.string().trim().min(8).max(64),
    order_id: text(64),
    recipient: z.object({
      name: text(120),
      company: text(120),
      street: text(120),
      city: text(80),
      postal_code: text(12),
      phone: text(30),
      email: text(160),
    }),
    service: z.enum(["DR", "NB"]).default("DR"),
    point: z
      .object({ zip: text(12), name: text(160), address: text(240) })
      .optional()
      .nullable(),
    fragile: z.boolean().default(false),
    declared_value: cislo(500_000, "Udaná cena musí být kladné číslo v Kč."),
    parcels: z.array(ParcelSchema).min(1).max(MAX_ADRESNICH_STITKU),
    show: ShowSchema,
    note: text(160),
    format: z.enum(["A4", "A6"]).default("A6"),
  })
  .superRefine((body, ctx) => {
    const chyba = (message: string) => ctx.addIssue({ code: "custom", message })
    const r = body.recipient
    if (!r.name && !r.company) chyba("Vyplňte jméno příjemce nebo firmu.")

    if (body.kind === "address") {
      if (!r.street || !r.city || !r.postal_code) chyba("Vyplňte ulici, město a PSČ příjemce.")
      return
    }

    if (body.service === "NB") {
      if (!body.point?.zip) chyba("Vyberte výdejní místo Balíkovny.")
      if (body.parcels.length > 1) chyba("Do Balíkovny jde jen jeden balík — víc kusů pošta zahodí.")
      if (body.fragile) chyba("Křehké jde jen na adresu, do Balíkovny ho pošta nevezme.")
    } else {
      if (!r.street || !r.city) chyba("Vyplňte ulici a město příjemce.")
      if (!/^\d{5}$/.test(r.postal_code.replace(/\s+/g, ""))) chyba("PSČ musí mít pět číslic.")
      if (r.street && !/\d/.test(r.street)) chyba("V ulici chybí číslo domu — bez něj pošta zásilku nepřijme.")
    }
    /* Na adresu stačí telefon (b2b-test 30. 11. 2026); Balíkovna bez e-mailu
       neprojde (250 MISSING_REQUIRED_EMAIL). */
    if (body.service === "NB" && !r.email) chyba("Balíkovna chce e-mail příjemce — pošle mu na něj avízo.")
    if (!r.email && !r.phone) chyba("Vyplňte telefon nebo e-mail příjemce — pošta mu pošle avízo.")
    if (r.email && !z.string().email().safeParse(r.email).success) chyba("Zkontrolujte prosím e-mail příjemce.")
    if (body.parcels.length > MAX_KUSU) chyba(`Na jednu adresu jde nejvýš ${MAX_KUSU} balíků.`)
    body.parcels.forEach((parcel, index) => {
      const kus = body.parcels.length > 1 ? `Balík ${index + 1}: ` : ""
      if (!parcel.weight_kg) chyba(`${kus}doplňte váhu v kg.`)
      if (!velikostBaliku(parcel)) chyba(`${kus}doplňte rozměry, nebo vyberte velikost.`)
    })
  })

export type ShippingLabelInput = z.infer<typeof ShippingLabelSchema>
export type ShippingLabelParcel = ShippingLabelInput["parcels"][number]

/** Ručně zvolená velikost má přednost před velikostí z rozměrů. */
export const velikostBaliku = (parcel: ShippingLabelParcel): VelikostBaliku | null =>
  parcel.size ?? velikostZRozmeru([parcel.length, parcel.width, parcel.height])

/** Pošta chce jméno a příjmení zvlášť; formulář má jedno pole. */
export const rozdelJmeno = (cele: string): { first_name: string; last_name: string } => {
  const slova = cele.trim().split(/\s+/).filter(Boolean)
  if (slova.length < 2) return { first_name: "", last_name: slova[0] ?? "" }
  return { first_name: slova.slice(0, -1).join(" "), last_name: slova[slova.length - 1] }
}

/** Komu štítek patří — do seznamu a do názvu souboru. */
export const popisPrijemce = (input: Pick<ShippingLabelInput, "recipient" | "service" | "point" | "kind">): string => {
  const kdo = input.recipient.company || input.recipient.name
  const kam =
    input.kind === "post" && input.service === "NB"
      ? `Balíkovna ${input.point?.name ?? ""}`.trim()
      : input.recipient.city
  return [kdo, kam].filter(Boolean).join(", ")
}

export const nazevSouboru = (input: Pick<ShippingLabelInput, "recipient" | "kind">, oznaceni: string): string => {
  const slug = (input.recipient.company || input.recipient.name || "prijemce")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
  return `${input.kind === "post" ? "Stitek" : "Adresni-stitek"}-${slug || "prijemce"}-${oznaceni}.pdf`
}

/** Tělo pro `POST /ZSKService/v1/parcelService`. Čistá funkce — bez sítě. */
export const podaniZeStitku = (
  input: ShippingLabelInput,
  odesilatel: NastaveniOdesilatele,
  datum?: string
): Record<string, unknown> => {
  const kusy = input.parcels.map((parcel) => ({
    vaha: Number(parcel.weight_kg),
    velikost: velikostBaliku(parcel) ?? ("M" as VelikostBaliku),
  }))
  const velikost = kusy[0].velikost
  return sestavPodani({
    serviceCode: input.service,
    vaha: kusy[0].vaha,
    velikost,
    kusy,
    prijemce: {
      ...rozdelJmeno(input.recipient.name),
      company: input.recipient.company,
      address_1: input.recipient.street,
      city: input.recipient.city,
      postal_code: input.recipient.postal_code,
      phone: input.recipient.phone,
    },
    email: input.recipient.email,
    vydejna: input.point?.zip ? { zip: input.point.zip, name: input.point.name } : null,
    dobirka: null,
    udanaCena: input.declared_value,
    odesilatel,
    poznamka: input.note,
    sluzby: sluzbyProZasilku({ serviceCode: input.service, krehke: input.fragile, maDobirku: false, velikost }),
    datum,
  })
}
