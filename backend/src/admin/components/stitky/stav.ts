import { cisloZPole, velikostZRozmeru, type VelikostBaliku } from "../../../lib/shipping-label/sizes";

/**
 * Stránka Štítky — co je ve formuláři a jak se z toho pošle požadavek.
 * Pole drží text tak, jak ho majitelka napsala (i s čárkou); na čísla se
 * převádí až při odeslání. Konečnou kontrolu dělá server.
 */

export type Druh = "post" | "address";

export type Vydejna = { zip: string; name: string; address: string };

export type Balik = {
  vaha: string;
  delka: string;
  sirka: string;
  vyska: string;
  /** Ručně zvolená velikost; prázdná = podle rozměrů. */
  velikost: "" | VelikostBaliku;
};

export type Ukaz = {
  sender: boolean;
  phone: boolean;
  email: boolean;
  count: boolean;
  weight: boolean;
  size: boolean;
  dimensions: boolean;
  this_side_up: boolean;
};

export type StavStitku = {
  jmeno: string;
  firma: string;
  ulice: string;
  mesto: string;
  psc: string;
  telefon: string;
  email: string;
  sluzba: "DR" | "NB";
  vydejna: Vydejna | null;
  krehke: boolean;
  cena: string;
  baliky: Balik[];
  ukaz: Ukaz;
  poznamka: string;
  format: "A4" | "A6";
};

export const PRAZDNY_BALIK: Balik = { vaha: "", delka: "", sirka: "", vyska: "", velikost: "" };

export const PRAZDNY_STAV: StavStitku = {
  jmeno: "",
  firma: "",
  ulice: "",
  mesto: "",
  psc: "",
  telefon: "",
  email: "",
  sluzba: "DR",
  vydejna: null,
  krehke: false,
  cena: "",
  baliky: [PRAZDNY_BALIK],
  ukaz: {
    sender: true,
    phone: true,
    email: false,
    count: true,
    weight: true,
    size: true,
    dimensions: true,
    this_side_up: false,
  },
  poznamka: "",
  format: "A6",
};

export const MAX_BALIKU: Record<Druh, number> = { post: 5, address: 20 };

export const rozmeryBaliku = (balik: Balik) =>
  [balik.delka, balik.sirka, balik.vyska].map(cisloZPole);

/** Velikost, se kterou se počítá: ruční volba, jinak podle rozměrů. */
export const velikostNaStitku = (balik: Balik): VelikostBaliku | null =>
  balik.velikost || velikostZRozmeru(rozmeryBaliku(balik));

/** Co ještě chybí — jen jako nápověda u tlačítka; rozhoduje server. */
export const coChybi = (druh: Druh, stav: StavStitku): string[] => {
  const chybi: string[] = [];
  const prazdne = (text: string) => !text.trim();
  if (prazdne(stav.jmeno) && prazdne(stav.firma)) chybi.push("jméno nebo firma");
  if (druh === "post" && stav.sluzba === "NB") {
    if (!stav.vydejna) chybi.push("výdejní místo Balíkovny");
    if (prazdne(stav.email)) chybi.push("e-mail příjemce");
  } else {
    if (prazdne(stav.ulice)) chybi.push("ulice a číslo");
    if (prazdne(stav.mesto)) chybi.push("město");
    if (prazdne(stav.psc)) chybi.push("PSČ");
    if (druh === "post" && prazdne(stav.telefon) && prazdne(stav.email)) chybi.push("telefon nebo e-mail");
  }
  if (druh === "post") {
    stav.baliky.forEach((balik, index) => {
      const kus = stav.baliky.length > 1 ? ` (balík ${index + 1})` : "";
      if (!cisloZPole(balik.vaha)) chybi.push(`váha${kus}`);
      if (!velikostNaStitku(balik)) chybi.push(`rozměry nebo velikost${kus}`);
    });
  }
  return chybi;
};

export const pozadavek = (druh: Druh, stav: StavStitku, klic: string, objednavka: string | null) => {
  const doBalikovny = druh === "post" && stav.sluzba === "NB";
  return {
    kind: druh,
    request_key: klic,
    order_id: objednavka ?? "",
    recipient: {
      name: stav.jmeno,
      company: stav.firma,
      street: stav.ulice,
      city: stav.mesto,
      postal_code: stav.psc,
      phone: stav.telefon,
      email: stav.email,
    },
    service: druh === "post" ? stav.sluzba : "DR",
    point: doBalikovny ? stav.vydejna : null,
    fragile: doBalikovny ? false : stav.krehke,
    declared_value: cisloZPole(stav.cena),
    parcels: stav.baliky.map((balik) => {
      const [length, width, height] = rozmeryBaliku(balik);
      return { weight_kg: cisloZPole(balik.vaha), length, width, height, size: balik.velikost || null };
    }),
    show: stav.ukaz,
    note: stav.poznamka,
    format: stav.format,
  };
};

const text = (hodnota: unknown) => String(hodnota ?? "");
const cislo = (hodnota: unknown) =>
  typeof hodnota === "number" && hodnota > 0 ? String(hodnota).replace(".", ",") : "";

/** Uložený štítek zpátky do formuláře („Použít znovu"). */
export const stavZDat = (data: any): StavStitku => ({
  jmeno: text(data?.recipient?.name),
  firma: text(data?.recipient?.company),
  ulice: text(data?.recipient?.street),
  mesto: text(data?.recipient?.city),
  psc: text(data?.recipient?.postal_code),
  telefon: text(data?.recipient?.phone),
  email: text(data?.recipient?.email),
  sluzba: data?.service === "NB" ? "NB" : "DR",
  vydejna: data?.point?.zip ? { zip: text(data.point.zip), name: text(data.point.name), address: text(data.point.address) } : null,
  krehke: Boolean(data?.fragile),
  cena: cislo(data?.declared_value),
  baliky: (Array.isArray(data?.parcels) && data.parcels.length ? data.parcels : [{}]).map((p: any) => ({
    vaha: cislo(p?.weight_kg),
    delka: cislo(p?.length),
    sirka: cislo(p?.width),
    vyska: cislo(p?.height),
    velikost: p?.size ?? "",
  })),
  ukaz: { ...PRAZDNY_STAV.ukaz, ...(data?.show ?? {}) },
  poznamka: text(data?.note),
  format: data?.format === "A4" ? "A4" : "A6",
});

/** „Další štítek" na objednávce. */
export const stavZObjednavky = (prefill: any): StavStitku => ({
  ...stavZDat({
    ...prefill,
    parcels: [{ weight_kg: prefill?.weight_kg, size: prefill?.size ?? null }],
  }),
});

/** Nový klíč = nové vyplnění formuláře (viz `request_key` na serveru). */
export const novyKlic = (): string =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
