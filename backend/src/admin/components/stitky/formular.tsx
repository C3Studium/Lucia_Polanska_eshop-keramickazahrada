import { Button, FocusModal, Input, Label, Switch, Text } from "@medusajs/ui";
import { useEffect, useState, type ReactNode } from "react";
import { popisRozmeru, popisVahy, cisloZPole, velikostZRozmeru } from "../../../lib/shipping-label/sizes";
import { Radek, Skupina, Volby } from "../nastaveni-kousky";
import {
  MAX_BALIKU,
  PRAZDNY_BALIK,
  rozmeryBaliku,
  velikostNaStitku,
  type Balik,
  type Druh,
  type StavStitku,
  type Ukaz,
  type Vydejna,
} from "./stav";

/**
 * Formulář stránky Štítky. Obě záložky mají společného příjemce a balíky —
 * přepnutí nic nesmaže; liší se jen tím, co pošta potřebuje navíc a co má být
 * na adresním štítku vidět.
 */

type Zmena = (cast: Partial<StavStitku>) => void;

const Pole = ({
  id,
  popisek,
  hodnota,
  onZmena,
  sirka = "",
  napoveda,
  ...rest
}: {
  id: string;
  popisek: string;
  hodnota: string;
  onZmena: (v: string) => void;
  sirka?: string;
  napoveda?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "id" | "size">) => (
  <div className={`flex min-w-0 flex-col gap-y-1 ${sirka}`}>
    <Label htmlFor={id} size="small">
      {popisek}
    </Label>
    <Input id={id} value={hodnota} onChange={(e) => onZmena(e.target.value)} {...rest} />
    {napoveda && (
      <Text size="xsmall" className="text-ui-fg-muted">
        {napoveda}
      </Text>
    )}
  </div>
);

const VELIKOSTI = [
  { value: "S", label: "S" },
  { value: "M", label: "M" },
  { value: "L", label: "L" },
  { value: "XL", label: "XL" },
];

const BalikRadky = ({
  balik,
  index,
  celkem,
  onZmena,
  onOdebrat,
  druh,
}: {
  balik: Balik;
  index: number;
  celkem: number;
  onZmena: (b: Balik) => void;
  onOdebrat: () => void;
  druh: Druh;
}) => {
  const set = (cast: Partial<Balik>) => onZmena({ ...balik, ...cast });
  const rozmery = rozmeryBaliku(balik);
  const auto = velikostZRozmeru(rozmery);
  const prilis = rozmery.some((n) => (n ?? 0) > 240);
  const id = (pole: string) => `balik-${index}-${pole}`;
  return (
    <div className="flex flex-col gap-y-3 px-3 py-3" data-testid={`balik-${index + 1}`}>
      <div className="flex items-center justify-between gap-2">
        <Text size="small" weight="plus">
          {celkem > 1 ? `Balík ${index + 1} z ${celkem}` : "Balík"}
        </Text>
        {celkem > 1 && (
          <Button size="small" variant="transparent" onClick={onOdebrat}>
            Odebrat
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Pole id={id("vaha")} popisek="Váha (kg)" hodnota={balik.vaha} onZmena={(vaha) => set({ vaha })} inputMode="decimal" placeholder="4,2" />
        <Pole id={id("delka")} popisek="Délka (cm)" hodnota={balik.delka} onZmena={(delka) => set({ delka })} inputMode="decimal" placeholder="45" />
        <Pole id={id("sirka")} popisek="Šířka (cm)" hodnota={balik.sirka} onZmena={(sirka) => set({ sirka })} inputMode="decimal" placeholder="30" />
        <Pole id={id("vyska")} popisek="Výška (cm)" hodnota={balik.vyska} onZmena={(vyska) => set({ vyska })} inputMode="decimal" placeholder="25" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0">
          <Text size="small" weight="plus">
            Velikost
          </Text>
          <Text size="xsmall" className={prilis ? "text-ui-fg-error" : "text-ui-fg-subtle"}>
            {prilis
              ? "Nejdelší strana smí mít 240 cm — větší balík pošta nevezme."
              : balik.velikost
                ? "Vybráno ručně"
                : auto
                  ? `Podle nejdelší strany: ${auto}`
                  : druh === "post"
                    ? "Doplňte rozměry, nebo vyberte"
                    : "Nepovinné"}
          </Text>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {balik.velikost && (
            <Button size="small" variant="transparent" onClick={() => set({ velikost: "" })}>
              {auto ? `Podle rozměrů (${auto})` : "Zrušit výběr"}
            </Button>
          )}
          <Volby
            popisek={`Velikost balíku ${index + 1}`}
            hodnota={(velikostNaStitku(balik) ?? "") as string}
            moznosti={VELIKOSTI}
            onVyber={(v) => set({ velikost: v as Balik["velikost"] })}
          />
        </div>
      </div>
    </div>
  );
};

/** Oficiální výběr výdejního místa Balíkovny (stejný jako v pokladně). */
const WIDGET = "https://b2c.cpost.cz/locations/?type=BALIKOVNY";
const WIDGET_ORIGIN = "https://b2c.cpost.cz";

const VyberVydejny = ({ open, onOpenChange, onVyber }: { open: boolean; onOpenChange: (o: boolean) => void; onVyber: (v: Vydejna) => void }) => {
  useEffect(() => {
    if (!open) return;
    const listener = (event: MessageEvent) => {
      if (event.origin !== WIDGET_ORIGIN) return;
      const data = event.data as { message?: string; point?: Record<string, unknown> } | null;
      if (data?.message !== "pickerResult" || !data.point?.zip || !data.point?.name) return;
      onVyber({ zip: String(data.point.zip), name: String(data.point.name), address: String(data.point.address ?? "") });
      onOpenChange(false);
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [open, onOpenChange, onVyber]);

  return (
    <FocusModal open={open} onOpenChange={onOpenChange}>
      <FocusModal.Content>
        <FocusModal.Header>
          <FocusModal.Title className="txt-compact-medium-plus">Výdejní místo Balíkovny</FocusModal.Title>
        </FocusModal.Header>
        <FocusModal.Body className="min-h-0 flex-1 p-0">
          {open && <iframe title="Výběr výdejního místa Balíkovny" src={WIDGET} allow="geolocation" className="h-full w-full border-0" />}
        </FocusModal.Body>
      </FocusModal.Content>
    </FocusModal>
  );
};

const PREPINACE: { klic: keyof Ukaz; nazev: string; popis?: string }[] = [
  { klic: "sender", nazev: "Odesílatel", popis: "Jméno, adresa a telefon z Právních údajů" },
  { klic: "phone", nazev: "Telefon příjemce" },
  { klic: "email", nazev: "E-mail příjemce" },
  { klic: "count", nazev: "Číslo balíku", popis: "Například 1 / 2" },
  { klic: "size", nazev: "Velikost" },
  { klic: "weight", nazev: "Váha" },
  { klic: "dimensions", nazev: "Rozměry" },
  { klic: "this_side_up", nazev: "Touto stranou nahoru" },
];

export const FormularStitku = ({ druh, stav, zmen }: { druh: Druh; stav: StavStitku; zmen: Zmena }) => {
  const [vyberOpen, setVyberOpen] = useState(false);
  const doBalikovny = druh === "post" && stav.sluzba === "NB";
  const maxBaliku = doBalikovny ? 1 : MAX_BALIKU[druh];
  const nastavPocet = (pocet: number) => {
    const n = Math.max(1, Math.min(maxBaliku, pocet));
    const dalsi = stav.baliky.slice(0, n);
    while (dalsi.length < n) dalsi.push({ ...PRAZDNY_BALIK });
    zmen({ baliky: dalsi });
  };

  const prepinac = (id: string, zapnuto: boolean, onZmena: (z: boolean) => void, popisek: string, vypnuto = false): ReactNode => (
    <Switch id={id} checked={zapnuto} onCheckedChange={onZmena} disabled={vypnuto} aria-label={popisek} />
  );

  return (
    <div className="flex min-w-0 flex-col gap-y-5">
      {druh === "post" && (
        <Skupina nazev="Kam zásilka jede">
          <Radek
            nazev={stav.sluzba === "NB" ? "Balíkovna" : "Na adresu"}
            popis={stav.sluzba === "NB" ? "Příjemce si balík vyzvedne na výdejním místě" : "Pošta doručí až domů"}
            pod={
              doBalikovny ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="small" variant="secondary" onClick={() => setVyberOpen(true)}>
                    {stav.vydejna ? "Změnit výdejní místo" : "Vybrat výdejní místo"}
                  </Button>
                  <Text size="small" className={stav.vydejna ? "" : "text-ui-fg-subtle"}>
                    {stav.vydejna ? `${stav.vydejna.zip} ${stav.vydejna.name}` : "Zatím nevybráno"}
                  </Text>
                </div>
              ) : undefined
            }
          >
            <Volby
              popisek="Kam zásilka jede"
              hodnota={stav.sluzba}
              moznosti={[
                { value: "DR", label: "Na adresu" },
                { value: "NB", label: "Balíkovna" },
              ]}
              onVyber={(v) => zmen({ sluzba: v as "DR" | "NB", ...(v === "NB" ? { baliky: stav.baliky.slice(0, 1) } : {}) })}
            />
          </Radek>
        </Skupina>
      )}

      <Skupina nazev="Příjemce">
        <div className="grid gap-3 px-3 py-3 sm:grid-cols-6">
          <Pole id="stitek-jmeno" popisek="Jméno a příjmení" hodnota={stav.jmeno} onZmena={(jmeno) => zmen({ jmeno })} sirka="sm:col-span-3" autoComplete="off" />
          <Pole id="stitek-firma" popisek="Firma (nepovinné)" hodnota={stav.firma} onZmena={(firma) => zmen({ firma })} sirka="sm:col-span-3" autoComplete="off" />
          {!doBalikovny && (
            <>
              <Pole id="stitek-ulice" popisek="Ulice a číslo" hodnota={stav.ulice} onZmena={(ulice) => zmen({ ulice })} sirka="sm:col-span-3" autoComplete="off" />
              <Pole id="stitek-mesto" popisek="Město" hodnota={stav.mesto} onZmena={(mesto) => zmen({ mesto })} sirka="sm:col-span-2" autoComplete="off" />
              <Pole id="stitek-psc" popisek="PSČ" hodnota={stav.psc} onZmena={(psc) => zmen({ psc })} sirka="sm:col-span-1" inputMode="numeric" autoComplete="off" />
            </>
          )}
          <Pole id="stitek-telefon" popisek="Telefon" hodnota={stav.telefon} onZmena={(telefon) => zmen({ telefon })} sirka="sm:col-span-3" inputMode="tel" autoComplete="off" />
          <Pole
            id="stitek-email"
            popisek={doBalikovny ? "E-mail" : "E-mail (nepovinné)"}
            hodnota={stav.email}
            onZmena={(email) => zmen({ email })}
            sirka="sm:col-span-3"
            inputMode="email"
            autoComplete="off"
            napoveda={druh === "post" ? (doBalikovny ? "Balíkovna e-mail vyžaduje." : "Stačí telefon nebo e-mail — pošta na něj pošle zprávu.") : undefined}
          />
        </div>
      </Skupina>

      <Skupina
        nazev="Balíky"
        poznamka={
          druh === "post" && stav.krehke && !doBalikovny && stav.baliky.length > 1
            ? "Znak Křehké vytiskne pošta jen na první balík zásilky. Na ostatní nalepte nálepku, nebo každý balík vytvořte jako samostatný štítek."
            : undefined
        }
      >
        <Radek
          nazev="Počet balíků"
          popis={doBalikovny ? "Do Balíkovny jde jen jeden balík." : `Každý balík má svůj štítek 1/2, 2/2… (nejvýš ${maxBaliku})`}
        >
          <div className="flex items-center gap-1" role="group" aria-label="Počet balíků">
            <Button size="small" variant="secondary" className="min-h-[36px] min-w-[36px]" aria-label="Ubrat balík" disabled={stav.baliky.length <= 1} onClick={() => nastavPocet(stav.baliky.length - 1)}>
              −
            </Button>
            <Text size="base" weight="plus" className="min-w-[2ch] text-center" aria-live="polite">
              {stav.baliky.length}
            </Text>
            <Button size="small" variant="secondary" className="min-h-[36px] min-w-[36px]" aria-label="Přidat balík" disabled={stav.baliky.length >= maxBaliku} onClick={() => nastavPocet(stav.baliky.length + 1)}>
              +
            </Button>
          </div>
        </Radek>
        {stav.baliky.map((balik, index) => (
          <BalikRadky
            key={index}
            balik={balik}
            index={index}
            celkem={stav.baliky.length}
            druh={druh}
            onZmena={(novy) => zmen({ baliky: stav.baliky.map((b, i) => (i === index ? novy : b)) })}
            onOdebrat={() => zmen({ baliky: stav.baliky.filter((_, i) => i !== index) })}
          />
        ))}
        <Radek nazev="Křehké" popis={doBalikovny ? "Do Balíkovny křehké nejde, pošta ho nevezme." : druh === "post" ? "Pošta zásilku veze jako křehkou (příplatek podle ceníku)" : "Velký pruh se sklenkou dole na štítku"}>
          {prepinac("stitek-krehke", stav.krehke && !doBalikovny, (krehke) => zmen({ krehke }), "Křehké", doBalikovny)}
        </Radek>
        {druh === "post" && (
          <Radek nazev="Udaná cena" popis="Na kolik je zásilka pojištěná. Prázdné = 1 Kč.">
            <div className="flex items-center gap-2">
              <Input id="stitek-cena" aria-label="Udaná cena v Kč" className="w-28 text-right" inputMode="decimal" value={stav.cena} onChange={(e) => zmen({ cena: e.target.value })} placeholder="1" />
              <Text size="small" className="text-ui-fg-subtle">
                Kč
              </Text>
            </div>
          </Radek>
        )}
        <div className="px-3 py-3">
          <Pole id="stitek-poznamka" popisek="Poznámka na štítek (nepovinné)" hodnota={stav.poznamka} onZmena={(poznamka) => zmen({ poznamka })} maxLength={160} placeholder="Zvonit u Novákových" />
        </div>
      </Skupina>

      {druh === "address" && (
        <Skupina nazev="Co bude na štítku" popis="Údaj, který není vyplněný, se nevytiskne.">
          {PREPINACE.map(({ klic, nazev, popis }) => (
            <Radek key={klic} nazev={nazev} popis={popis}>
              {prepinac(`ukaz-${klic}`, stav.ukaz[klic], (z) => zmen({ ukaz: { ...stav.ukaz, [klic]: z } }), nazev)}
            </Radek>
          ))}
          <Radek nazev="Papír" popis={stav.format === "A6" ? "Jeden štítek na stránku A6" : "Čtyři štítky na list A4, k rozstříhání"}>
            <Volby
              popisek="Papír"
              hodnota={stav.format}
              moznosti={[
                { value: "A6", label: "A6" },
                { value: "A4", label: "A4" },
              ]}
              onVyber={(v) => zmen({ format: v as "A4" | "A6" })}
            />
          </Radek>
        </Skupina>
      )}

      <VyberVydejny open={vyberOpen} onOpenChange={setVyberOpen} onVyber={(vydejna) => zmen({ vydejna })} />
    </div>
  );
};

/** Náhled adresního štítku — živě, jak se přepíná „Co bude na štítku". */
export const NahledAdresniho = ({ stav, odesilatel }: { stav: StavStitku; odesilatel: { name: string; address: string; phone: string } | undefined }) => {
  const balik = stav.baliky[0] ?? PRAZDNY_BALIK;
  const psc = stav.psc.replace(/\s+/g, "");
  const udaje = [
    stav.ukaz.count ? ["Balík", `1 / ${stav.baliky.length}`] : null,
    stav.ukaz.size && velikostNaStitku(balik) ? ["Velikost", velikostNaStitku(balik) as string] : null,
    stav.ukaz.weight && cisloZPole(balik.vaha) ? ["Váha", popisVahy(cisloZPole(balik.vaha))] : null,
    stav.ukaz.dimensions && popisRozmeru(rozmeryBaliku(balik)) ? ["Rozměry", popisRozmeru(rozmeryBaliku(balik))] : null,
  ].filter((u): u is string[] => Boolean(u));
  return (
    /* Papír je bílý i v tmavém vzhledu — náhled ukazuje, co vyjede z tiskárny. */
    <div
      aria-label="Náhled štítku"
      data-testid="nahled-stitku"
      className="shadow-elevation-card-rest mx-auto flex w-full max-w-[260px] flex-col overflow-hidden rounded-md bg-white p-4 text-black"
      style={{ aspectRatio: "105 / 148" }}
    >
      {stav.ukaz.sender && odesilatel && (
        <div className="mb-2 border-b border-black pb-2 text-[9px] leading-tight">
          <div className="text-[7px] tracking-wide text-neutral-500">ODESÍLATEL</div>
          <div className="font-semibold">{odesilatel.name}</div>
          <div>{odesilatel.address}</div>
          <div>{odesilatel.phone}</div>
        </div>
      )}
      <div className="text-[7px] tracking-wide text-neutral-500">PŘÍJEMCE</div>
      <div className="min-w-0 break-words text-[15px] font-semibold leading-tight">{stav.firma || stav.jmeno || "Jméno příjemce"}</div>
      {stav.firma && stav.jmeno && <div className="text-[12px] leading-tight">{stav.jmeno}</div>}
      <div className="break-words text-[13px] leading-tight">{stav.ulice || "Ulice a číslo"}</div>
      <div className="break-words text-[15px] font-semibold leading-tight">
        {/^\d{5}$/.test(psc) ? `${psc.slice(0, 3)} ${psc.slice(3)}` : stav.psc || "PSČ"} {stav.mesto || "Město"}
      </div>
      {stav.ukaz.phone && stav.telefon && <div className="text-[9px]">tel. {stav.telefon}</div>}
      {stav.ukaz.email && stav.email && <div className="break-all text-[9px]">{stav.email}</div>}
      <div className="mt-auto flex flex-col gap-1">
        {udaje.length > 0 && (
          <div className="flex border border-black">
            {udaje.map(([nazev, hodnota], i) => (
              <div key={nazev} className={`min-w-0 px-1 py-0.5 ${nazev === "Rozměry" ? "flex-[1.9]" : "flex-1"} ${i ? "border-l border-black" : ""}`}>
                <div className="text-[6px] text-neutral-500">{nazev}</div>
                <div className="truncate text-[9px] font-semibold">{hodnota}</div>
              </div>
            ))}
          </div>
        )}
        {stav.poznamka && <div className="break-words text-[8px]">Pozn.: {stav.poznamka}</div>}
        {stav.krehke && <div className="bg-black py-1.5 text-center text-[15px] font-semibold tracking-wide text-white">KŘEHKÉ</div>}
        {stav.ukaz.this_side_up && <div className="border border-black py-1 text-center text-[8px] font-semibold">TOUTO STRANOU NAHORU</div>}
      </div>
    </div>
  );
};
