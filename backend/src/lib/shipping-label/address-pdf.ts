import fontkit from "@pdf-lib/fontkit"
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib"

import { SANSATION_BOLD_BASE64, SANSATION_REGULAR_BASE64 } from "../assets/protokol-fonts"
import { makeSanitizer } from "../workshop-sheet/pdf"
import { velikostBaliku, type ShippingLabelInput } from "./input"
import { popisRozmeru, popisVahy } from "./sizes"

/**
 * Adresní štítek bez České pošty (stránka Štítky, 30. 11. 2026).
 *
 * Obyčejná adresa k nalepení — **bez čárového kódu**: ten vydává pošta a kód,
 * který jen vypadá jako její, by balík u přepážky zastavil. Na každý balík
 * jeden štítek velikosti A6 (stejné jako štítek pošty); ve formátu A4 jsou
 * čtyři na listu.
 *
 * Co se vytiskne, volí majitelka (`show`). Údaj, který není vyplněný, se
 * nevykreslí, i když je zapnutý.
 */
const A6 = { w: 297.64, h: 419.53 }
const A4 = { w: 595.28, h: 841.89 }
const M = 16

const INK = rgb(0, 0, 0)
const MUTED = rgb(0.4, 0.4, 0.4)
const WHITE = rgb(1, 1, 1)

export type AddressSender = { name: string; address: string; phone: string; email: string }

const toBytes = (base64: string) => new Uint8Array(Buffer.from(base64, "base64"))

export const pscSMezerou = (psc: string): string => {
  const cislice = psc.replace(/\s+/g, "")
  return /^\d{5}$/.test(cislice) ? `${cislice.slice(0, 3)} ${cislice.slice(3)}` : psc.trim()
}

export const generateAddressLabelPdf = async (
  input: ShippingLabelInput,
  sender: AddressSender
): Promise<Uint8Array> => {
  const doc = await PDFDocument.create({ updateMetadata: false })
  doc.registerFontkit(fontkit)
  const regular = await doc.embedFont(toBytes(SANSATION_REGULAR_BASE64), { subset: true })
  const bold = await doc.embedFont(toBytes(SANSATION_BOLD_BASE64), { subset: true })
  const clean = makeSanitizer(regular)
  doc.setTitle(clean(`Adresní štítek — ${input.recipient.company || input.recipient.name}`))
  doc.setAuthor("Keramická zahrada")
  doc.setLanguage("cs-CZ")

  /** Písmo se zmenší, až se text vejde; pod `min` se zalomí na dva řádky. */
  const fit = (value: string, font: PDFFont, size: number, min: number, width: number): { lines: string[]; size: number } => {
    const t = clean(value).trim()
    for (let s = size; s >= min; s -= 0.5) {
      if (font.widthOfTextAtSize(t, s) <= width) return { lines: [t], size: s }
    }
    const words = t.split(/ +/)
    const lines: string[] = []
    let line = ""
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (!line || font.widthOfTextAtSize(next, min) <= width) line = next
      else {
        lines.push(line)
        line = word
      }
    }
    if (line) lines.push(line)
    return { lines: lines.slice(0, 3), size: min }
  }

  const drawLabel = (page: PDFPage, ox: number, oy: number, index: number) => {
    const total = input.parcels.length
    const parcel = input.parcels[index]
    const { show, recipient } = input
    const width = A6.w - M * 2
    let y = oy + A6.h - M

    const write = (value: string, opts: { bold?: boolean; size: number; min?: number; color?: ReturnType<typeof rgb>; gap?: number }) => {
      if (!value.trim()) return
      const font = opts.bold ? bold : regular
      const { lines, size } = fit(value, font, opts.size, opts.min ?? opts.size * 0.65, width)
      for (const line of lines) {
        y -= size
        page.drawText(line, { x: ox + M, y, size, font, color: opts.color ?? INK })
        y -= size * 0.28 + (opts.gap ?? 0)
      }
    }
    const rule = (gap = 8) => {
      y -= gap
      page.drawLine({ start: { x: ox + M, y }, end: { x: ox + A6.w - M, y }, thickness: 0.8, color: INK })
      y -= gap
    }

    if (show.sender) {
      write("ODESÍLATEL", { size: 7, color: MUTED })
      write(sender.name, { size: 10, bold: true })
      write(sender.address, { size: 9.5 })
      write(sender.phone, { size: 9.5 })
      rule()
    }

    write("PŘÍJEMCE", { size: 7, color: MUTED, gap: 3 })
    if (recipient.company) write(recipient.company, { size: 21, min: 14, bold: true })
    if (recipient.name) write(recipient.name, { size: recipient.company ? 15 : 22, min: 13, bold: !recipient.company })
    write(recipient.street, { size: 18, min: 12 })
    write([pscSMezerou(recipient.postal_code), recipient.city].filter(Boolean).join("  "), { size: 22, min: 14, bold: true, gap: 2 })
    if (show.phone) write(recipient.phone ? `tel. ${recipient.phone}` : "", { size: 12 })
    if (show.email) write(recipient.email, { size: 11 })

    /* Údaje o balíku: buňky vedle sebe, jen ty zapnuté a vyplněné. */
    const cells = [
      show.count && total > 0 ? ["Balík", `${index + 1} / ${total}`] : null,
      show.size && velikostBaliku(parcel) ? ["Velikost", String(velikostBaliku(parcel))] : null,
      show.weight && parcel.weight_kg ? ["Váha", popisVahy(parcel.weight_kg)] : null,
      show.dimensions && popisRozmeru([parcel.length, parcel.width, parcel.height])
        ? ["Rozměry", popisRozmeru([parcel.length, parcel.width, parcel.height])]
        : null,
    ].filter((c): c is string[] => Boolean(c))

    /* Dole se skládá odspodu, ať je na každém štítku na stejném místě. */
    let bottom = oy + M
    const bands = [
      input.fragile ? "KŘEHKÉ" : null,
      show.this_side_up ? "TOUTO STRANOU NAHORU" : null,
    ].filter((b): b is string => Boolean(b))
    for (const band of [...bands].reverse()) {
      const big = band === "KŘEHKÉ"
      const h = big ? 46 : 28
      const size = big ? 27 : 14
      page.drawRectangle({ x: ox + M, y: bottom, width, height: h, color: big ? INK : WHITE, borderColor: INK, borderWidth: 1.2 })
      const label = clean(band)
      const w = bold.widthOfTextAtSize(label, size)
      const icon = big ? 30 : 0
      const x = ox + M + (width - w - icon) / 2
      if (big) drawGlass(page, x, bottom + 8, 30)
      page.drawText(label, { x: x + icon, y: bottom + (h - size * 0.72) / 2, size, font: bold, color: big ? WHITE : INK })
      bottom += h + 6
    }
    if (input.note) {
      const { lines, size } = fit(`Pozn.: ${input.note}`, regular, 11, 9, width)
      for (const line of [...lines].reverse()) {
        page.drawText(line, { x: ox + M, y: bottom + 2, size, font: regular, color: INK })
        bottom += size * 1.3
      }
      bottom += 4
    }
    if (cells.length) {
      const h = 36
      /* Rozměry potřebují víc místa než zbytek. */
      const weights = cells.map(([name]) => (name === "Rozměry" ? 1.9 : 1))
      const unit = width / weights.reduce((a, b) => a + b, 0)
      let x = ox + M
      page.drawRectangle({ x, y: bottom, width, height: h, borderColor: INK, borderWidth: 0.8 })
      cells.forEach(([name, value], i) => {
        const w = unit * weights[i]
        if (i) page.drawLine({ start: { x, y: bottom }, end: { x, y: bottom + h }, thickness: 0.8, color: INK })
        page.drawText(clean(name), { x: x + 5, y: bottom + h - 11, size: 7, font: regular, color: MUTED })
        const { lines, size } = fit(value, bold, 14, 8, w - 10)
        page.drawText(lines[0], { x: x + 5, y: bottom + 8, size, font: bold, color: INK })
        x += w
      })
    }
  }

  const total = input.parcels.length
  if (input.format === "A6") {
    for (let i = 0; i < total; i++) drawLabel(doc.addPage([A6.w, A6.h]), 0, 0, i)
  } else {
    for (let i = 0; i < total; i += 4) {
      const page = doc.addPage([A4.w, A4.h])
      for (let slot = 0; slot < 4 && i + slot < total; slot++) {
        const ox = (slot % 2) * A6.w
        const oy = slot < 2 ? A4.h - A6.h : A4.h - A6.h * 2
        drawLabel(page, ox, oy, i + slot)
      }
      /* Čáry k rozstříhání. */
      const dash = { thickness: 0.4, color: MUTED, dashArray: [4, 4] }
      page.drawLine({ start: { x: A4.w / 2, y: 0 }, end: { x: A4.w / 2, y: A4.h }, ...dash })
      page.drawLine({ start: { x: 0, y: A4.h - A6.h }, end: { x: A4.w, y: A4.h - A6.h }, ...dash })
    }
  }
  return doc.save()
}

/** Sklenka = mezinárodní znak pro křehké zboží. Bíle do černého pruhu. */
const drawGlass = (page: PDFPage, x: number, y: number, h: number) => {
  // Souřadnice SVG: [0,0] vlevo nahoře, výška 30.
  page.drawSvgPath("M 3 0 L 19 0 L 19 8 C 19 14 15 17 12.5 18 L 12.5 27 L 18 27 L 18 30 L 4 30 L 4 27 L 9.5 27 L 9.5 18 C 7 17 3 14 3 8 Z", {
    x,
    y: y + h,
    scale: h / 30,
    color: WHITE,
  })
  page.drawSvgPath("M 12 0 L 8.5 6 L 12 7.5 L 9.5 13 L 15 6.5 L 11.5 5 L 14.5 0 Z", {
    x,
    y: y + h,
    scale: h / 30,
    color: INK,
  })
}
