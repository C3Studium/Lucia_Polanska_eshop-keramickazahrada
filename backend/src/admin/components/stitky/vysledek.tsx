import { Badge, Button, Skeleton, Text, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ceskaChyba } from "../../lib/ceska-chyba";
import { sdk } from "../../lib/sdk";
import { otevritStitek, sdiletStitek, stahnoutStitek, type StitekZasilky } from "../../lib/stitky";
import { ConfirmDialog } from "../confirm-dialog";
import { EmptyState } from "../empty-state";

export type RadekStitku = {
  id: string;
  kind: "post" | "address";
  state: "sending" | "done" | "failed" | "unknown";
  title: string;
  order_id: string | null;
  parcel_codes: string[];
  parcels: number;
  sizes: string[];
  fragile: boolean;
  error: string | null;
  created_at: string;
  filename: string;
};

export type DetailStitku = RadekStitku & {
  data: any;
  pdf_base64: string | null;
  parts: { index: number; total: number; tracking_number: string | null; pdf_base64: string }[];
};

const proTisk = (pdf: string | null, cislo: string | null = null): StitekZasilky => ({
  url: "",
  tracking_number: cislo,
  pdf_base64: pdf,
});

const sdilej = async (stitek: StitekZasilky, soubor: string) => {
  const vysledek = await sdiletStitek(stitek, soubor);
  if (vysledek === "unsupported") {
    stahnoutStitek(stitek, soubor);
    toast.info("Sdílení na tomhle zařízení nejde — štítek se stáhl.");
  } else if (vysledek === "error") {
    toast.error("Sdílení se nepodařilo.");
  }
};

/** Stáhnout / sdílet / otevřít — stejná tlačítka jako u štítku objednávky. */
export const TlacitkaStitku = ({ detail }: { detail: DetailStitku }) => {
  const stitek = proTisk(detail.pdf_base64, detail.parcel_codes[0] ?? null);
  if (!detail.pdf_base64) return null;
  return (
    <div className="flex flex-col gap-y-2">
      <div className="flex flex-wrap gap-2">
        <Button size="small" variant="primary" onClick={() => stahnoutStitek(stitek, detail.filename) || toast.error("Štítek se nepodařilo stáhnout.")}>
          Stáhnout
        </Button>
        <Button size="small" variant="secondary" onClick={() => void sdilej(stitek, detail.filename)}>
          Sdílet / vytisknout
        </Button>
        <Button size="small" variant="transparent" onClick={() => otevritStitek(stitek) || toast.error("Štítek se nepodařilo otevřít.")}>
          Otevřít
        </Button>
      </div>
      {detail.parts.length > 1 &&
        detail.parts.map((cast) => (
          <div key={cast.index} className="flex flex-wrap items-center justify-between gap-2">
            <Text size="small">
              Balík {cast.index}/{cast.total}
              {cast.tracking_number ? ` · ${cast.tracking_number}` : ""}
            </Text>
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                stahnoutStitek(
                  proTisk(cast.pdf_base64, cast.tracking_number),
                  detail.filename.replace(/\.pdf$/i, `-balik-${cast.index}-z-${cast.total}.pdf`)
                ) || toast.error("Štítek se nepodařilo stáhnout.")
              }
            >
              Stáhnout {cast.index}/{cast.total}
            </Button>
          </div>
        ))}
    </div>
  );
};

export const sledovani = (cislo: string) =>
  `https://www.postaonline.cz/trackandtrace/-/zasilka/cislo?parcelNumbers=${encodeURIComponent(cislo)}`;

const StavBadge = ({ radek }: { radek: RadekStitku }) =>
  radek.kind === "address" ? (
    <Badge size="2xsmall" color="grey">Adresní</Badge>
  ) : radek.state === "done" ? (
    <Badge size="2xsmall" color="green">Česká pošta</Badge>
  ) : radek.state === "failed" ? (
    <Badge size="2xsmall" color="red">Pošta nepřijala</Badge>
  ) : radek.state === "unknown" ? (
    <Badge size="2xsmall" color="orange">Zkontrolujte v portálu</Badge>
  ) : (
    <Badge size="2xsmall" color="orange">Vytváří se</Badge>
  );

export const SeznamStitku = ({
  radky,
  nacita,
  chyba,
  onPouzit,
}: {
  radky: RadekStitku[];
  nacita: boolean;
  chyba: unknown;
  onPouzit: (detail: DetailStitku) => void;
}) => {
  const queryClient = useQueryClient();
  const [otevreny, setOtevreny] = useState<DetailStitku | null>(null);
  const [mazany, setMazany] = useState<RadekStitku | null>(null);

  const nacti = (id: string) =>
    sdk.client.fetch<{ label: DetailStitku }>(`/admin/shipping-labels/${id}`).then((r) => r.label);

  const otevri = useMutation({
    mutationFn: nacti,
    onSuccess: setOtevreny,
    onError: (e) => toast.error(ceskaChyba(e, "Štítek se nepodařilo načíst.")),
  });
  const pouzij = useMutation({
    mutationFn: nacti,
    onSuccess: onPouzit,
    onError: (e) => toast.error(ceskaChyba(e, "Štítek se nepodařilo načíst.")),
  });
  const smaz = useMutation({
    mutationFn: (id: string) => sdk.client.fetch(`/admin/shipping-labels/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setOtevreny(null);
      await queryClient.invalidateQueries({ queryKey: ["shipping-labels"] });
      toast.success("Štítek je smazaný ze seznamu");
    },
    onError: (e) => toast.error(ceskaChyba(e, "Štítek se nepodařilo smazat.")),
  });

  if (chyba) {
    return (
      <div className="px-6 py-6">
        <Text size="small" className="text-ui-fg-error">{ceskaChyba(chyba, "Štítky se nepodařilo načíst.")}</Text>
      </div>
    );
  }
  if (nacita) {
    return (
      <div className="flex flex-col gap-y-2 px-6 py-6">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }
  if (!radky.length) {
    return <EmptyState title="Zatím tu nejsou žádné štítky" description="Štítky, které tu vytvoříte, zůstanou v tomhle seznamu — půjde je kdykoli znovu stáhnout." />;
  }

  return (
    <div className="divide-y">
      {radky.map((radek) => {
        const jeOtevreny = otevreny?.id === radek.id;
        return (
          <article key={radek.id} className="flex flex-col gap-y-3 px-6 py-3" data-testid="radek-stitku">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Text size="small" weight="plus" className="break-words">{radek.title}</Text>
                  <StavBadge radek={radek} />
                  {radek.fragile && <Badge size="2xsmall" color="grey">Křehké</Badge>}
                </div>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  {[
                    new Date(radek.created_at).toLocaleString("cs-CZ", { dateStyle: "medium", timeStyle: "short" }),
                    radek.parcels > 1 ? `${radek.parcels} ${radek.parcels < 5 ? "balíky" : "balíků"}` : null,
                    radek.sizes.length ? radek.sizes.join(" + ") : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {radek.parcel_codes.length > 0 && (
                  <div className="flex flex-wrap gap-x-3">
                    {radek.parcel_codes.map((cislo) => (
                      <a key={cislo} href={sledovani(cislo)} target="_blank" rel="noreferrer" className="text-ui-fg-interactive hover:text-ui-fg-interactive-hover font-mono text-xs">
                        {cislo}
                      </a>
                    ))}
                  </div>
                )}
                {radek.order_id && (
                  <Link to={`/orders/${radek.order_id}`} className="text-ui-fg-interactive hover:text-ui-fg-interactive-hover txt-compact-xsmall">
                    K objednávce
                  </Link>
                )}
                {radek.error && <Text size="xsmall" className="text-ui-fg-error mt-1 max-w-2xl">{radek.error}</Text>}
              </div>
              <div className="flex flex-wrap gap-2">
                {(radek.kind === "address" || radek.state === "done") && (
                  <Button size="small" variant="secondary" isLoading={otevri.isPending && otevri.variables === radek.id} onClick={() => (jeOtevreny ? setOtevreny(null) : otevri.mutate(radek.id))}>
                    {jeOtevreny ? "Zavřít" : "Štítek"}
                  </Button>
                )}
                <Button size="small" variant="transparent" isLoading={pouzij.isPending && pouzij.variables === radek.id} onClick={() => pouzij.mutate(radek.id)}>
                  Použít znovu
                </Button>
                <Button size="small" variant="transparent" onClick={() => setMazany(radek)}>
                  Smazat
                </Button>
              </div>
            </div>
            {jeOtevreny && otevreny && <TlacitkaStitku detail={otevreny} />}
          </article>
        );
      })}
      <ConfirmDialog
        open={Boolean(mazany)}
        onOpenChange={(open) => !open && setMazany(null)}
        title="Smazat štítek ze seznamu?"
        description={mazany?.title}
        consequence={
          mazany?.kind === "post" && mazany.state === "done"
            ? "Štítek už nepůjde znovu stáhnout. U České pošty zásilka zůstane — zrušit ji odsud nejde."
            : "Štítek už nepůjde znovu stáhnout."
        }
        confirmLabel="Smazat"
        onConfirm={() => {
          if (mazany) smaz.mutate(mazany.id);
          setMazany(null);
        }}
      />
    </div>
  );
};
