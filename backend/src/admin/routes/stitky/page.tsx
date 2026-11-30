import { defineRouteConfig } from "@medusajs/admin-sdk";
import { TruckFast } from "@medusajs/icons";
import { Button, Container, Heading, Text, toast } from "@medusajs/ui";
import { QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { NavodTip } from "../../components/navod-tip";
import { FormularStitku, NahledAdresniho } from "../../components/stitky/formular";
import {
  coChybi,
  novyKlic,
  pozadavek,
  PRAZDNY_STAV,
  stavZDat,
  stavZObjednavky,
  velikostNaStitku,
  type Druh,
  type StavStitku,
} from "../../components/stitky/stav";
import { SeznamStitku, TlacitkaStitku, sledovani, type DetailStitku, type RadekStitku } from "../../components/stitky/vysledek";
import { SubTabs } from "../../components/work-tabs";
import { ceskaChyba } from "../../lib/ceska-chyba";
import { adminQueryClient } from "../../lib/query-client";
import { sdk } from "../../lib/sdk";
import { useUrlPatch, useUrlState } from "../../lib/url-state";

/**
 * Štítky (30. 11. 2026, přání Lucie) — balík, který není z objednávky
 * v obchodě: po telefonu, náhradní kus, dárek.
 *
 * - **Zásilka České pošty** — stejný štítek jako u objednávky (čárový kód,
 *   velikost, váha, Křehké). Vytvořením se zásilka u pošty zaregistruje,
 *   zrušit nejde — proto potvrzení.
 * - **Adresní štítek** — jen vytištěná adresa; poště se nic neposílá.
 * - **Vytvořené** — znovu stáhnout, použít znovu, smazat.
 *
 * Z objednávky sem vede „Další štítek" (`?objednavka=…`) s vyplněnou adresou.
 */

type Zalozka = "posta" | "adresni" | "vytvorene";

type Seznam = {
  labels: RadekStitku[];
  credentials_ready: boolean;
  test_environment: boolean;
  sender: { name: string; address: string; phone: string; email: string };
};

const Vysledek = ({ detail, onNovy, onZnovu }: { detail: DetailStitku; onNovy: () => void; onZnovu: () => void }) => {
  const hotovo = detail.state === "done";
  return (
    <div className="flex flex-col gap-y-3" data-testid="vysledek-stitku">
      <Text size="small" weight="plus" className={hotovo ? "" : "text-ui-fg-error"}>
        {hotovo
          ? detail.kind === "post"
            ? "Štítek je hotový"
            : "Adresní štítek je hotový"
          : detail.state === "failed"
            ? "Pošta zásilku nepřijala"
            : "Zkontrolujte zásilku v portálu pošty"}
      </Text>
      <Text size="small" className="text-ui-fg-subtle break-words">{detail.title}</Text>
      {detail.parcel_codes.map((cislo) => (
        <a key={cislo} href={sledovani(cislo)} target="_blank" rel="noreferrer" className="text-ui-fg-interactive hover:text-ui-fg-interactive-hover font-mono text-sm">
          {cislo}
        </a>
      ))}
      {detail.error && <Text size="small" className="text-ui-fg-error">{detail.error}</Text>}
      <TlacitkaStitku detail={detail} />
      {hotovo ? (
        <Button size="small" variant="secondary" onClick={onNovy}>Nový štítek</Button>
      ) : (
        <Button size="small" variant="secondary" onClick={onZnovu}>
          {detail.state === "failed" ? "Opravit a zkusit znovu" : "V portálu zásilka není — zkusit znovu"}
        </Button>
      )}
    </div>
  );
};

const StitkyInner = () => {
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const zapis = useUrlPatch();
  const [zalozka, setZalozka] = useUrlState<Zalozka>("zalozka", "posta");
  const objednavka = params.get("objednavka");
  const [stav, setStav] = useState<StavStitku>(PRAZDNY_STAV);
  const [vysledek, setVysledek] = useState<DetailStitku | null>(null);
  const [potvrdit, setPotvrdit] = useState(false);
  /* Jeden klíč = jedno vyplnění: dvojklik ani výpadek spojení nepodá dvakrát. */
  const klic = useRef(novyKlic());

  const druh: Druh = zalozka === "adresni" ? "address" : "post";
  const zmen = (cast: Partial<StavStitku>) => setStav((s) => ({ ...s, ...cast }));

  const seznam = useQuery<Seznam>({
    queryKey: ["shipping-labels"],
    queryFn: () => sdk.client.fetch("/admin/shipping-labels"),
  });

  const predvyplneni = useQuery<{ order: { id: string; display_id: number }; prefill: any }>({
    queryKey: ["shipping-label-prefill", objednavka],
    queryFn: () => sdk.client.fetch("/admin/shipping-labels/prefill", { query: { order_id: objednavka } }),
    enabled: Boolean(objednavka),
    retry: false,
    staleTime: Infinity,
  });
  const naplneno = useRef<string | null>(null);
  useEffect(() => {
    if (!objednavka || !predvyplneni.data || naplneno.current === objednavka) return;
    naplneno.current = objednavka;
    setStav(stavZObjednavky(predvyplneni.data.prefill));
    setVysledek(null);
    klic.current = novyKlic();
  }, [objednavka, predvyplneni.data]);

  const vytvor = useMutation({
    mutationFn: () =>
      sdk.client
        .fetch<{ label: DetailStitku }>("/admin/shipping-labels", {
          method: "POST",
          body: pozadavek(druh, stav, klic.current, objednavka),
        })
        .then((r) => r.label),
    onSuccess: async (label) => {
      setVysledek(label);
      await queryClient.invalidateQueries({ queryKey: ["shipping-labels"] });
      if (label.state === "done") toast.success(label.kind === "post" ? "Štítek České pošty je hotový" : "Adresní štítek je hotový");
      else toast.error(label.state === "failed" ? "Pošta zásilku nepřijala" : "Není jisté, jestli zásilka vznikla");
    },
    onError: (error) => toast.error(ceskaChyba(error, "Štítek se nepodařilo vytvořit.")),
  });

  const novy = () => {
    setStav(PRAZDNY_STAV);
    setVysledek(null);
    klic.current = novyKlic();
    naplneno.current = null;
    if (objednavka) zapis({ objednavka: null });
  };
  const znovu = () => {
    setVysledek(null);
    klic.current = novyKlic();
  };

  const chybi = coChybi(druh, stav);
  const bezPristupu = druh === "post" && seznam.data?.credentials_ready === false;
  const prijemce = stav.firma || stav.jmeno;

  return (
    <Container className="divide-y p-0">
      <header className="px-6 py-5">
        <span className="inline-flex items-center gap-1">
          <Heading>Štítky</Heading>
          <NavodTip tema="stitky.novy" />
        </span>
        <Text size="small" className="text-ui-fg-subtle mt-1 max-w-2xl">
          Štítek na balík, který není z objednávky v obchodě — třeba po telefonu.
          Štítek České pošty je stejný jako u objednávek: s váhou, velikostí i Křehkým.
        </Text>
      </header>

      <SubTabs
        tabs={[
          { key: "posta", label: "Zásilka České pošty" },
          { key: "adresni", label: "Adresní štítek" },
          { key: "vytvorene", label: "Vytvořené", count: seznam.data?.labels.length },
        ]}
        active={zalozka}
        onSelect={(key) => {
          setZalozka(key as Zalozka);
          /* Výsledek patří k záložce, kde vznikl. */
          if (vysledek && key !== "vytvorene" && (key === "adresni" ? "address" : "post") !== vysledek.kind) setVysledek(null);
        }}
      />

      {zalozka === "vytvorene" ? (
        <SeznamStitku
          radky={seznam.data?.labels ?? []}
          nacita={seznam.isLoading}
          chyba={seznam.isError ? seznam.error : null}
          onPouzit={(detail) => {
            setStav(stavZDat(detail.data));
            setVysledek(null);
            klic.current = novyKlic();
            setZalozka(detail.kind === "address" ? "adresni" : "posta");
          }}
        />
      ) : (
        <div className="grid gap-6 px-6 py-5 min-[1100px]:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-y-5">
            {objednavka && (
              <div className="bg-ui-bg-subtle flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2">
                <Text size="small">
                  {predvyplneni.isError
                    ? ceskaChyba(predvyplneni.error, "Objednávku se nepodařilo načíst.")
                    : predvyplneni.data
                      ? `Vyplněno podle objednávky #${predvyplneni.data.order.display_id}. Objednávka se tím nemění.`
                      : "Načítám objednávku…"}
                </Text>
                <Link to={`/orders/${objednavka}`} className="text-ui-fg-interactive hover:text-ui-fg-interactive-hover txt-compact-small">
                  Zpět na objednávku
                </Link>
              </div>
            )}
            <FormularStitku druh={druh} stav={stav} zmen={zmen} />
          </div>

          <aside className="min-w-0">
            <div className="flex flex-col gap-y-4 min-[1100px]:sticky min-[1100px]:top-4">
              {druh === "address" && !vysledek && <NahledAdresniho stav={stav} odesilatel={seznam.data?.sender} />}
              <div className="bg-ui-bg-subtle flex flex-col gap-y-3 rounded-lg p-4">
                {vysledek ? (
                  <Vysledek detail={vysledek} onNovy={novy} onZnovu={znovu} />
                ) : (
                  <>
                    <Text size="small" weight="plus">
                      {druh === "post" ? "Štítek České pošty" : "Adresní štítek"}
                    </Text>
                    <Text size="small" className="text-ui-fg-subtle">
                      {druh === "post"
                        ? "S čárovým kódem, jako u objednávek. Zásilka se zároveň zapíše u České pošty — v jejich aplikaci už nic nevyplňujete."
                        : "Jen adresa k nalepení. České poště se nic neposílá, balík podáte u přepážky."}
                    </Text>
                    {seznam.data?.test_environment && druh === "post" && (
                      <Text size="small" className="text-ui-fg-error">
                        Pošta běží ve zkušebním režimu — štítek není platný.
                      </Text>
                    )}
                    {bezPristupu ? (
                      <Text size="small" className="text-ui-fg-error">
                        Chybí přístupy k České poště, štítek teď nejde vytvořit.
                      </Text>
                    ) : chybi.length > 0 ? (
                      <Text size="small" className="text-ui-fg-subtle" data-testid="co-chybi">
                        Ještě doplňte: {chybi.join(", ")}.
                      </Text>
                    ) : null}
                    <Button
                      variant="primary"
                      isLoading={vytvor.isPending}
                      disabled={vytvor.isPending || bezPristupu || chybi.length > 0}
                      onClick={() => (druh === "post" ? setPotvrdit(true) : vytvor.mutate())}
                    >
                      {druh === "post"
                        ? stav.baliky.length > 1
                          ? `Vytvořit ${stav.baliky.length} ${stav.baliky.length < 5 ? "štítky" : "štítků"}`
                          : "Vytvořit štítek"
                        : "Vytvořit adresní štítek"}
                    </Button>
                    {(stav !== PRAZDNY_STAV || objednavka) && (
                      <Button size="small" variant="transparent" onClick={novy}>
                        Vymazat formulář
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          </aside>
        </div>
      )}

      <ConfirmDialog
        open={potvrdit}
        onOpenChange={setPotvrdit}
        destructive={false}
        title="Vytvořit štítek České pošty?"
        description={
          stav.sluzba === "NB"
            ? `${prijemce} — Balíkovna ${stav.vydejna?.name ?? ""}`
            : `${prijemce}, ${stav.ulice}, ${stav.psc} ${stav.mesto}`
        }
        items={stav.baliky.map((balik, index) =>
          [
            stav.baliky.length > 1 ? `Balík ${index + 1}` : "Balík",
            `${balik.vaha} kg`,
            `velikost ${velikostNaStitku(balik) ?? "?"}`,
            stav.krehke && stav.sluzba === "DR" && index === 0 ? "Křehké" : null,
          ]
            .filter(Boolean)
            .join(" · ")
        )}
        consequence="Zásilka se zapíše u České pošty a zrušit ji odsud nejde. Když balík nakonec nepošlete, jen ho neodevzdáte."
        confirmLabel="Vytvořit štítek"
        cancelLabel="Zpět"
        isPending={vytvor.isPending}
        onConfirm={() => {
          setPotvrdit(false);
          vytvor.mutate();
        }}
      />
    </Container>
  );
};

const StitkyPage = () => (
  <QueryClientProvider client={adminQueryClient}>
    <StitkyInner />
  </QueryClientProvider>
);

export const config = defineRouteConfig({
  label: "Štítky",
  icon: TruckFast,
  // Hned za Reklamacemi (15), před Produkty (20).
  rank: 17,
});

export default StitkyPage;
