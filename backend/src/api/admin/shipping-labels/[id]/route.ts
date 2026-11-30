import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"

import { labelDetail } from "../../../../lib/shipping-label/view"
import { SHIPPING_LABEL_MODULE } from "../../../../modules/shipping-label"
import type ShippingLabelModuleService from "../../../../modules/shipping-label/service"

/** Jeden štítek i s PDF — stažení, sdílení, otevření a „Použít znovu". */
export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const service = req.scope.resolve<ShippingLabelModuleService>(SHIPPING_LABEL_MODULE)
  const label = await service.retrieveShippingLabel(req.params.id)
  res.json({ label: await labelDetail(req.scope, label) })
}

/**
 * Smazání z našeho seznamu (natrvalo — jsou v něm jméno a adresa).
 * U České pošty zásilka zůstává: její API storno nemá.
 */
export const DELETE = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const service = req.scope.resolve<ShippingLabelModuleService>(SHIPPING_LABEL_MODULE)
  const label = (await service.retrieveShippingLabel(req.params.id)) as any
  /* Běžící podání se nemaže: po smazání by nebylo kam uložit číslo zásilky. */
  const fresh = Date.now() - new Date(label.created_at).getTime() < 2 * 60_000
  if (label.state === "sending" && fresh) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Štítek se právě vytváří — počkejte prosím chvilku.")
  }
  await service.deleteShippingLabels(req.params.id)
  res.json({ id: req.params.id, deleted: true })
}
