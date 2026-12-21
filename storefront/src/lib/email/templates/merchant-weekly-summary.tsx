import { OwnerButton, OwnerEnd, OwnerField, OwnerHeading, OwnerLayout, OwnerLead, OwnerTitle } from "../components/owner-ui"
import { studioShopLink } from "../shared/storefront-url"

/**
 * Pondělní týdenní souhrn pro majitelku (doplněk denního digestu z §15/D7).
 *
 * Denní souhrn je provozní; tenhle je bilanční — jak se minulému týdnu dařilo
 * proti předminulému a co šlo nejvíc na odbyt. Interní e-mail: bez oslovení
 * a bez podpisu, stejně jako merchant-daily-summary.
 */

type TopProduct = {
  title: string
  quantity: number
}

type MerchantWeeklySummaryProps = {
  /** Např. „7. 7. – 13. 7. 2026". */
  date_range?: string
  revenue?: string
  revenue_prev?: string
  paid_orders?: number
  paid_orders_prev?: number
  top_products?: TopProduct[]
  admin_url?: string
}

function MerchantWeeklySummaryComponent({
  date_range = "",
  revenue = "0 Kč",
  revenue_prev = "0 Kč",
  paid_orders = 0,
  paid_orders_prev = 0,
  top_products = [],
  admin_url = "",
}: MerchantWeeklySummaryProps) {
  // `admin_url` jen říká, že se má tlačítko ukázat; vede do Studia.
  const adminHref = admin_url ? studioShopLink() : ""

  return (
    <OwnerLayout preview={`Týdenní souhrn: ${revenue}, ${paid_orders} zaplacených objednávek.`}>
      <OwnerTitle>Týdenní souhrn</OwnerTitle>
      <OwnerHeading>{date_range ? `Minulý týden · ${date_range}` : "Minulý týden"}</OwnerHeading>
      <OwnerField label="Tržba" value={revenue} strong tone="olive" />
      <OwnerField label="Předchozí týden" value={revenue_prev} />
      <OwnerField label="Zaplacené objednávky" value={String(paid_orders)} />
      <OwnerField label="Objednávky předchozí týden" value={String(paid_orders_prev)} />
      <OwnerEnd />

      {top_products.length ? (
        <>
          <OwnerHeading>Nejžádanější výrobky</OwnerHeading>
          {top_products.map((product, i) => (
            <OwnerField key={`${product.title}-${i}`} value={`${i + 1}. ${product.title}\n${product.quantity} ks`} />
          ))}
          <OwnerEnd />
        </>
      ) : (
        <OwnerLead>Minulý týden se nic neprodalo — pec má volno.</OwnerLead>
      )}

      {adminHref ? <OwnerButton href={adminHref}>Otevřít přehled</OwnerButton> : null}
    </OwnerLayout>
  )
}

export const merchantWeeklySummaryEmail = (props: MerchantWeeklySummaryProps) => (
  <MerchantWeeklySummaryComponent {...(props as MerchantWeeklySummaryProps)} />
)

// Mock data for preview/development
const mockWeeklySummary: MerchantWeeklySummaryProps = {
  date_range: "7. 7. – 13. 7. 2026",
  revenue: "18 340 Kč",
  revenue_prev: "12 890 Kč",
  paid_orders: 9,
  paid_orders_prev: 6,
  top_products: [
    { title: "Zahradní mísa z pálené hlíny", quantity: 4 },
    { title: "Keramický hrnek", quantity: 3 },
    { title: "Váza s engobou", quantity: 2 },
  ],
  admin_url: "https://example.com",
}

const Preview = () => <MerchantWeeklySummaryComponent {...mockWeeklySummary} />
Preview.displayName = "Preview"
export default Preview
