import type { MedusaContainer } from "@medusajs/framework/types"

import { labelPerParcel } from "../cp-label-parcels"
import { getLegalFacts } from "../merchant-settings"
import { generateAddressLabelPdf, type AddressSender } from "./address-pdf"
import { nazevSouboru, velikostBaliku, type ShippingLabelInput } from "./input"

/** Odesílatel na adresním štítku = Právní údaje v administraci. */
export const senderOf = async (container: MedusaContainer): Promise<AddressSender> => {
  const { facts } = await getLegalFacts(container)
  return {
    name: facts["seller.name"] ?? "",
    address: facts["seller.address"] ?? "",
    phone: facts["seller.phone"] ?? "",
    email: facts["seller.email"] ?? "",
  }
}

const codesOf = (label: any): string[] =>
  Array.isArray(label?.parcel_codes) ? label.parcel_codes.map(String) : []

/** Řádek seznamu — bez PDF. */
export const labelRow = (label: any) => {
  const input = (label?.data ?? {}) as ShippingLabelInput
  const codes = codesOf(label)
  return {
    id: label.id as string,
    kind: label.kind as "post" | "address",
    state: label.state as "sending" | "done" | "failed" | "unknown",
    title: label.title as string,
    order_id: (label.order_id as string | null) || null,
    parcel_codes: codes,
    parcels: input.parcels?.length ?? 0,
    sizes: (input.parcels ?? []).map((parcel) => velikostBaliku(parcel)).filter(Boolean),
    fragile: Boolean(input.fragile),
    error: (label.error as string | null) ?? null,
    created_at: label.created_at,
    filename: nazevSouboru(
      { recipient: input.recipient ?? ({} as any), kind: label.kind },
      codes[0] ?? String(label.id).slice(-6)
    ),
  }
}

/** Štítek i s PDF (a s PDF po balících, když jich je víc). */
export const labelDetail = async (container: MedusaContainer, label: any) => {
  const row = labelRow(label)
  let pdf: string | null = null
  if (label.kind === "address") {
    const bytes = await generateAddressLabelPdf(label.data as ShippingLabelInput, await senderOf(container))
    pdf = Buffer.from(bytes).toString("base64")
  } else {
    pdf = label.label_pdf_base64 ?? null
  }
  const parts = pdf && label.kind === "post" && row.parcel_codes.length > 1 ? await labelPerParcel(pdf, row.parcel_codes) : []
  return { ...row, data: label.data as ShippingLabelInput, pdf_base64: pdf, parts }
}
