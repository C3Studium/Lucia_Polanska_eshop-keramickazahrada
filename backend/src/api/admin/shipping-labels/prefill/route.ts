import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"

import { parcelDefaultsFor } from "../../../../lib/cp-label-parcels"
import { LINE_QUANTITY_FIELDS, lineQuantityOf } from "../../../../lib/order-quantity"
import { isBalikovnaPickupMethod } from "../../../../lib/shipping-rates"

/**
 * „Další štítek" na objednávce (30. 11. 2026): formulář Štítků předvyplněný
 * podle objednávky. Jen čte — objednávka ani její zásilka se tím nemění.
 *
 * U Balíkovny je doručovací adresa objednávky VÝDEJNA (lib/balikovna-shipping-
 * address), domácí adresa je fakturační — proto se bere odtud.
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const orderId = String(req.query.order_id ?? "").trim()
  if (!orderId) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Chybí objednávka.")

  const { data } = await query.graph({
    entity: "order",
    fields: [
      "id", "display_id", "email", "total", "metadata",
      "shipping_address.*", "billing_address.*",
      "shipping_methods.name", "shipping_methods.data",
      "items.id", "items.metadata", "items.variant_id", "items.product_id",
      ...LINE_QUANTITY_FIELDS,
    ],
    filters: { id: orderId },
  })
  const order = data[0] as any
  if (!order) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Objednávka nebyla nalezena.")

  const metadata = (order.metadata ?? {}) as Record<string, unknown>
  const methods = (order.shipping_methods ?? []) as any[]
  const viaBalikovna = methods.some((method) => isBalikovnaPickupMethod(method))
  const shipping = order.shipping_address ?? {}
  const billing = order.billing_address ?? {}
  const address = viaBalikovna || !shipping.address_1 ? billing : shipping
  const contact = shipping.last_name || shipping.first_name ? shipping : billing

  const defaults = parcelDefaultsFor({
    items: (order.items ?? []).map((item: any) => ({ ...item, quantity: lineQuantityOf(item) })),
    balikovnaPickup: viaBalikovna,
    fragile: methods.some((method) => method?.data?.fragile === true),
  })

  const text = (value: unknown) => String(value ?? "").trim()
  const point = text(metadata.balikovna_point_zip)
    ? {
        zip: text(metadata.balikovna_point_zip),
        name: text(metadata.balikovna_point_name),
        address: text(metadata.balikovna_point_address),
      }
    : null

  res.json({
    order: { id: order.id, display_id: order.display_id },
    prefill: {
      recipient: {
        name: [contact.first_name, contact.last_name].map(text).filter(Boolean).join(" "),
        company: text(address.company),
        street: text(address.address_1),
        city: text(address.city),
        postal_code: text(address.postal_code),
        phone: text(contact.phone || billing.phone),
        email: text(order.email),
      },
      service: viaBalikovna && point ? "NB" : "DR",
      point: viaBalikovna ? point : null,
      fragile: defaults.fragile,
      declared_value: Math.max(0, Math.round(Number(order.total) || 0)) || null,
      weight_kg: defaults.weight_kg,
      size: defaults.size,
    },
  })
}
