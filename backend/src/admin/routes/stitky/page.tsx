import { defineRouteConfig } from "@medusajs/admin-sdk";
import { TruckFast } from "@medusajs/icons";
import { Button, Container, Heading, Input, Switch, Text, toast } from "@medusajs/ui";
import { QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { cisloZPole, VELIKOSTI_BALIKU, type VelikostBaliku } from "../../../lib/shipping-label/sizes";
import { NahledStitku } from "../../components/nahled-stitku";
import { NavodTip } from "../../components/navod-tip";
import { ceskaChyba } from "../../lib/ceska-chyba";
import { adminQueryClient } from "../../lib/query-client";
import { sdk } from "../../lib/sdk";
import { sdiletStitek, stahnoutStitek } from "../../lib/stitky";

/**
 * Štítky (30. 11. 2026, přání Lucie) — prázdný štítek České pošty.
 *
 * Vlevo skutečný štítek, vpravo co na něm má být: počet balíků, velikost,
 * Křehké. Vytvořit → Uložit / Sdílet. Nic víc tu schválně není: adresa se
 * dopíše rukou, poště se nic neposílá a nic se neukládá.
 */

const MAX_BALIKU = 20;

type Balik = { velikost: VelikostBaliku | null; vaha: string };
type Stav = { sluzba: "DR" | "NB"; baliky: Balik[]; krehke: boolean };
type Hotovy = { filename: string; pdf_base64: string };

const VYCHOZI: Stav = { sluzba: "DR", baliky: [{ velikost: null, vaha: "" }], krehke: false };

/**
 * Velké tlačítko s výběrem — kliknutí na vybranou velikost ji zase zruší.
 * Pevná modrá: modrá z adminu je pod bílým textem málo kontrastní (ve tmavém 2,5 : 1).
 */
const Vyber = ({
  vybrano,
  onClick,
  nazev,
  popis,
  ...rest
}: {
  vybrano: boolean;
  onClick: () => void;
  nazev: string;
  popis?: string;
  "aria-label"?: string;
}) => (
  <button
    type="button"
    aria-pressed={vybrano}
    onClick={onClick}
    className={`flex min-h-[56px] min-w-0 flex-col items-center justify-center rounded-lg px-1 py-1.5 ${
      vybrano ? "bg-[#1d4ed8] text-white" : "bg-ui-bg-base shadow-borders-base text-ui-fg-base hover:bg-ui-bg-base-hover"
    }`}
    {...rest}
  >
    <span className="text-base font-medium leading-tight">{nazev}</span>
    {popis && <span className={`whitespace-nowrap text-xs leading-tight ${vybrano ? "" : "text-ui-fg-subtle"}`}>{popis}</span>}
  </button>
);

const Otazka = ({ nazev, children }: { nazev: string; children: ReactNode }) => (
  <section className="flex flex-col gap-y-2">
    <Text size="large" weight="plus">
      {nazev}
    </Text>
    {children}
  </section>
);

const StitkyInner = () => {
  const [stav, setStav] = useState<Stav>(VYCHOZI);
  const [ukazany, setUkazany] = useState(0);
  const [hotovy, setHotovy] = useState<Hotovy | null>(null);

  const udaje = useQuery<{ sender: { name: string; address: string }; post_code: string }>({
    queryKey: ["shipping-labels"],
    queryFn: () => sdk.client.fetch("/admin/shipping-labels"),
  });

  /* Změna zahodí hotové PDF — nestáhne se štítek s něčím jiným, než je na náhledu. */
  const zmen = (cast: Partial<Stav>) => {
    setStav((s) => ({ ...s, ...cast }));
    setHotovy(null);
  };
  const pocet = stav.baliky.length;
  const doBalikovny = stav.sluzba === "NB";
  const krehke = stav.krehke && !doBalikovny;
  const index = Math.min(ukazany, pocet - 1);

  const nastavPocet = (n: number) => {
    const baliky = stav.baliky.slice(0, n);
    /* Další balík přebírá velikost posledního — nejčastěji jsou stejné. */
    while (baliky.length < n) baliky.push({ velikost: baliky[baliky.length - 1].velikost, vaha: "" });
    zmen({ baliky });
    setUkazany(n - 1);
  };
  const zmenBalik = (i: number, cast: Partial<Balik>) => {
    zmen({ baliky: stav.baliky.map((b, j) => (j === i ? { ...b, ...cast } : b)) });
    setUkazany(i);
  };
  const parcels = stav.baliky.map((b) => ({ size: b.velikost, weight_kg: cisloZPole(b.vaha) }));

  const vytvor = useMutation({
    mutationFn: () =>
      sdk.client.fetch<Hotovy>("/admin/shipping-labels", {
        method: "POST",
        body: { service: stav.sluzba, parcels, fragile: krehke },
      }),
    onSuccess: setHotovy,
    onError: (error) => toast.error(ceskaChyba(error, "Štítek se nepodařilo vytvořit.")),
  });

  const kTisku = { url: "", tracking_number: null, pdf_base64: hotovy?.pdf_base64 ?? null };
  const uloz = () => {
    if (!hotovy || !stahnoutStitek(kTisku, hotovy.filename)) toast.error("Štítek se nepodařilo uložit.");
  };
  const sdilej = async () => {
    if (!hotovy) return;
    const vysledek = await sdiletStitek(kTisku, hotovy.filename);
    if (vysledek === "unsupported") {
      uloz();
      toast.info("Sdílení na tomhle zařízení nejde — štítek se uložil.");
    } else if (vysledek === "error") {
      toast.error("Sdílení se nepodařilo.");
    }
  };

  return (
    <Container className="divide-y p-0">
      <header className="px-6 py-5">
        <span className="inline-flex items-center gap-1">
          <Heading>Štítky</Heading>
          <NavodTip tema="stitky.novy" />
        </span>
        <Text className="text-ui-fg-subtle mt-1 max-w-2xl">
          Prázdný štítek České pošty. Vyberte, co na něm má být — adresu dopíšete rukou.
        </Text>
      </header>

      <div className="grid gap-8 px-6 py-6 min-[1000px]:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="mx-auto flex w-full max-w-[260px] flex-col gap-y-3 min-[1000px]:sticky min-[1000px]:top-4 min-[1000px]:max-w-[400px]">
            <NahledStitku
              stitek={{ service: stav.sluzba, sender: udaje.data?.sender ?? null, postCode: udaje.data?.post_code ?? "", parcels, fragile: krehke }}
              index={index}
            />
            {pocet > 1 && (
              <div className="flex items-center justify-between gap-2">
                <Button size="large" variant="secondary" aria-label="Předchozí štítek" disabled={index === 0} onClick={() => setUkazany(index - 1)}>
                  ←
                </Button>
                <Text weight="plus" aria-live="polite">
                  Štítek {index + 1} z {pocet}
                </Text>
                <Button size="large" variant="secondary" aria-label="Další štítek" disabled={index === pocet - 1} onClick={() => setUkazany(index + 1)}>
                  →
                </Button>
              </div>
            )}
          </div>
        </div>

        <div className="flex min-w-0 max-w-[560px] flex-col gap-y-6">
          <Otazka nazev="Kam balík jede">
            <div className="grid grid-cols-2 gap-2">
              <Vyber vybrano={!doBalikovny} onClick={() => zmen({ sluzba: "DR" })} nazev="Na adresu" />
              <Vyber vybrano={doBalikovny} onClick={() => zmen({ sluzba: "NB" })} nazev="Do Balíkovny" />
            </div>
          </Otazka>

          <Otazka nazev="Počet balíků">
            <div className="flex items-center gap-3" role="group" aria-label="Počet balíků">
              <Button size="xlarge" variant="secondary" className="min-h-[56px] min-w-[64px] text-xl" aria-label="Ubrat balík" disabled={pocet <= 1} onClick={() => nastavPocet(pocet - 1)}>
                −
              </Button>
              <span className="min-w-[2ch] text-center text-2xl font-medium" aria-live="polite">
                {pocet}
              </span>
              <Button size="xlarge" variant="secondary" className="min-h-[56px] min-w-[64px] text-xl" aria-label="Přidat balík" disabled={pocet >= MAX_BALIKU} onClick={() => nastavPocet(pocet + 1)}>
                +
              </Button>
            </div>
          </Otazka>

          {stav.baliky.map((balik, i) => (
            <Otazka key={i} nazev={pocet > 1 ? `Velikost — balík ${i + 1}` : "Velikost"}>
              <div className="grid grid-cols-4 gap-2" data-testid={`velikost-${i + 1}`}>
                {VELIKOSTI_BALIKU.map(({ value, max }) => (
                  <Vyber
                    key={value}
                    vybrano={balik.velikost === value}
                    onClick={() => zmenBalik(i, { velikost: balik.velikost === value ? null : value })}
                    nazev={value}
                    popis={`do ${max} cm`}
                    aria-label={`Velikost ${value}, nejdelší strana do ${max} cm${pocet > 1 ? `, balík ${i + 1}` : ""}`}
                  />
                ))}
              </div>
              <label className="flex items-center gap-2">
                <Text className="text-ui-fg-subtle">Váha (nepovinné)</Text>
                <Input
                  aria-label={pocet > 1 ? `Váha balíku ${i + 1} v kg` : "Váha v kg"}
                  className="w-24 text-right"
                  inputMode="decimal"
                  autoComplete="off"
                  value={balik.vaha}
                  onChange={(e) => zmenBalik(i, { vaha: e.target.value })}
                />
                <Text className="text-ui-fg-subtle">kg</Text>
              </label>
            </Otazka>
          ))}

          <label className="bg-ui-bg-base shadow-borders-base flex min-h-[56px] items-center justify-between gap-4 rounded-lg px-4 py-2">
            <span className="min-w-0">
              <Text size="large" weight="plus">
                Křehké
              </Text>
              {doBalikovny && <Text className="text-ui-fg-subtle">Do Balíkovny křehké nejde, pošta ho nevezme.</Text>}
            </span>
            <Switch checked={krehke} disabled={doBalikovny} onCheckedChange={(zapnuto) => zmen({ krehke: zapnuto })} aria-label="Křehké" />
          </label>

          <div className="flex flex-col gap-y-3">
            {hotovy ? (
              <>
                <Text size="large" weight="plus" role="status">
                  {pocet > 1 ? "Štítky jsou hotové" : "Štítek je hotový"}
                </Text>
                <div className="grid grid-cols-2 gap-2">
                  <Button size="xlarge" variant="primary" className="min-h-[56px] w-full" onClick={uloz}>
                    Uložit
                  </Button>
                  <Button size="xlarge" variant="secondary" className="min-h-[56px] w-full" onClick={() => void sdilej()}>
                    Sdílet
                  </Button>
                </div>
              </>
            ) : (
              <Button size="xlarge" variant="primary" className="min-h-[56px] w-full" isLoading={vytvor.isPending} disabled={vytvor.isPending} onClick={() => vytvor.mutate()}>
                {pocet > 1 ? `Vytvořit ${pocet} ${pocet < 5 ? "štítky" : "štítků"}` : "Vytvořit štítek"}
              </Button>
            )}
            <Text className="text-ui-fg-subtle">České poště se nic neposílá. Čárový kód doplní pošta u přepážky.</Text>
          </div>
        </div>
      </div>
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
