import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, Modules, QueryContext } from "@medusajs/framework/utils"
import {
  addDays,
  computePriceReference,
  HISTORY_LOOKBACK_DAYS,
  pragueDay,
  toAmount,
  type PriceHistoryPoint,
  type PriceKind,
} from "../../../../../../lib/price-reference"
import { PRICE_HISTORY_MODULE } from "../../../../../../modules/price-history"
import type PriceHistoryModuleService from "../../../../../../modules/price-history/service"

/**
 * `GET /admin/workbench/products/:productId/price-reference`
 *
 * Co obchod ukáže jako přeškrtnutou cenu, když je (nebo bude) výrobek ve
 * slevě — stejný výpočet jako `/store/price-history/reference` (§ 12a ZOS:
 * nejnižší cena za 30 dní před začátkem slevy), jen pro admin: běžící sleva
 * se počítá od svého začátku, nová od dneška.
 *
 * 9. 12. 2026: Lucie zvedla cenu 850 → 1000 a týž den spustila výprodej
 * −20 %. Admin ukazoval „1 000 → 800", obchod správně „850 → 800, −5 %".
 * Admin teď ukazuje totéž co obchod a proč.
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const regionModule = req.scope.resolve(Modules.REGION)
  const history = req.scope.resolve<PriceHistoryModuleService>(PRICE_HISTORY_MODULE)
  const currency = "czk"
  const today = pragueDay()

  const [region] = (await regionModule.listRegions(
    { currency_code: currency },
    { select: ["id"], take: 1 }
  )) as Array<{ id: string }>

  const { data: variants } = await query.graph({
    entity: "product_variant",
    fields: ["id", "calculated_price.*"],
    filters: { product_id: req.params.productId },
    context: {
      calculated_price: QueryContext({
        currency_code: currency,
        ...(region?.id ? { region_id: region.id } : {}),
      }),
    },
  })

  const ids = (variants as any[]).map((variant) => variant.id as string)
  const entries = new Map<string, PriceHistoryPoint[]>()
  if (ids.length) {
    const rows = (await history.listPriceHistoryEntries({
      variant_id: ids,
      currency_code: currency,
      recorded_on: { $gte: addDays(today, -HISTORY_LOOKBACK_DAYS) },
    })) as any[]
    for (const row of rows) {
      const amount = toAmount(row.amount)
      if (amount == null) continue
      const list = entries.get(row.variant_id) ?? []
      list.push({ recorded_on: String(row.recorded_on), kind: row.kind as PriceKind, amount })
      entries.set(row.variant_id, list)
    }
  }

  const references = (variants as any[]).map((variant) => {
    const base = toAmount(variant?.calculated_price?.original_amount)
    return {
      variant_id: variant.id as string,
      base,
      ...computePriceReference({
        entries: entries.get(variant.id) ?? [],
        today,
        onSaleNow: true,
        currentBase: base,
      }),
    }
  })

  res.status(200).json({ references })
}
