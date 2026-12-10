import { useQuery } from "@tanstack/react-query";
import { sdk } from "../lib/sdk";
import { formatCzk } from "../lib/workbench";

type Reference = { variant_id: string; base: number | null; lowest_30d: number | null; complete: boolean };

/** Stejné jako obchod (storefront `discountFromReference`): celé procento dolů, pod 1 % žádná sleva. */
const shownPercent = (sale: number, lowest: number) => {
  const percent = Math.floor(((lowest - sale) / lowest) * 100);
  return percent >= 1 ? percent : null;
};

export const usePriceReference = (productId: string) =>
  useQuery<{ references: Reference[] }>({
    queryKey: ["product-price-reference", productId],
    queryFn: () => sdk.client.fetch(`/admin/workbench/products/${productId}/price-reference`),
  });

/**
 * Věta pod slevou, když obchod ukáže jinou přeškrtnutou cenu než admin:
 * § 12a ZOS — přeškrtnutá je nejnižší cena za 30 dní před začátkem slevy,
 * a procento se počítá z ní. Typicky po zvýšení ceny těsně před slevou.
 */
export const ShopPriceNote = ({ productId, price, sale }: { productId: string; price: number | null; sale: number | null }) => {
  const { data } = usePriceReference(productId);
  if (price === null || sale === null) return null;
  const refs = data?.references ?? [];
  const ref = refs.find((item) => item.base === price) ?? refs[0];
  const lowest = ref?.lowest_30d ?? null;
  if (lowest === null || lowest >= price) return null;
  const percent = shownPercent(sale, lowest);
  return (
    <span className="basis-full text-ui-fg-subtle txt-compact-small" data-testid="shop-price-note">
      <span className="font-medium text-ui-tag-orange-text">
        {percent
          ? `V obchodě: přeškrtnutá ${formatCzk(lowest)} → ${formatCzk(sale)}, sleva −${percent} %.`
          : `V obchodě se sleva neukáže, jen cena ${formatCzk(sale)}.`}
      </span>{" "}
      Za 30 dní před začátkem slevy stál výrobek {formatCzk(lowest)} a zákon (§ 12a) dovoluje slevu počítat jen
      z nejnižší ceny za tu dobu, ne z dnešních {formatCzk(price)}. Plná sleva z {formatCzk(price)} se ukáže, až cena{" "}
      {formatCzk(price)} vydrží 30 dní bez slevy.
    </span>
  );
};
