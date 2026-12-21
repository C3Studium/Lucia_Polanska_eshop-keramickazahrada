import { OwnerButton, OwnerEnd, OwnerField, OwnerHeading, OwnerLayout, OwnerLead, OwnerTitle } from "../components/owner-ui"
import { studioShopLink } from "../shared/storefront-url"

/**
 * The 07:05 daily summary (WorkflowPlan.md D7).
 *
 * Deliberately lean, and that leanness is the decision: yesterday's takings,
 * how many purchases were left unfinished, and a link into the admin. It is
 * explicitly **not** an order report — a list of orders in an inbox competes
 * with Denní práce, which is where the work actually gets done.
 */
interface MerchantDailySummaryEmailProps {
  date?: string;
  revenue?: string;
  paid_orders?: number;
  unfinished?: { drafts?: number; abandoned_carts?: number; total?: number };
  admin_url?: string;
}

function MerchantDailySummaryEmailComponent({
  date,
  revenue,
  paid_orders,
  unfinished,
  admin_url,
}: MerchantDailySummaryEmailProps) {
  const unfinishedTotal = unfinished?.total ?? 0;

  return (
    <OwnerLayout preview={`Souhrn za ${date ?? "včerejšek"}: ${revenue ?? "—"}`}>
      <OwnerTitle>Ranní souhrn</OwnerTitle>
      <OwnerHeading>Včerejšek{date ? ` · ${date}` : ""}</OwnerHeading>
      <OwnerField label="Tržba" value={revenue ?? "—"} strong tone="olive" />
      <OwnerField label="Zaplacené objednávky" value={String(paid_orders ?? 0)} />
      <OwnerField label="Nedokončené nákupy" value={String(unfinishedTotal)} tone={unfinishedTotal > 0 ? "clay" : undefined} />
      {unfinishedTotal > 0 ? (
        <>
          <OwnerField label="Rozepsané objednávky" value={String(unfinished?.drafts ?? 0)} />
          <OwnerField label="Opuštěné košíky" value={String(unfinished?.abandoned_carts ?? 0)} />
        </>
      ) : null}
      <OwnerEnd />

      {unfinishedTotal === 0 ? <OwnerLead>Žádné nedokončené nákupy.</OwnerLead> : null}

      {/* `admin_url` jen říká, že se má tlačítko ukázat; vede do Studia. */}
      {admin_url && studioShopLink() ? <OwnerButton href={studioShopLink()}>Otevřít přehled</OwnerButton> : null}
    </OwnerLayout>
  );
}

export const merchantDailySummaryEmail = (
  props: MerchantDailySummaryEmailProps
) => <MerchantDailySummaryEmailComponent {...props} />;

// Mock data for preview/development
const mockDailySummary: MerchantDailySummaryEmailProps = {
  date: "4. 8. 2026",
  revenue: "4 780 Kč",
  paid_orders: 3,
  unfinished: { drafts: 1, abandoned_carts: 2, total: 3 },
  admin_url: "https://example.com",
};

const Preview = () => (
  <MerchantDailySummaryEmailComponent {...mockDailySummary} />
);
Preview.displayName = "Preview"
export default Preview
