# Co je potřeba doplnit po právní aktualizaci

Stav ověřený na produkci 30. 11. 2026 večer. Nová znění dokumentů začnou na webu platit sama
1. 12. 2026. Níže je jen to, co chybí. Nic z toho se nesmí vyplnit odhadem.

Odškrtávejte: `[ ]` → `[x]`.

## 1. Než se vydají PDF (v tomhle pořadí)

Bez PDF chodí potvrzení objednávek od 1. 12. jen s odkazem na znění, bez přílohy. Vydáním se
znění zamkne, proto nejdřív první dva body.

- [ ] **Kam se přeposílá info@keramickazahrada.cz** — jméno poskytovatele té schránky
      (Google, Microsoft, Seznam…) a jestli má data mimo EU.
      Kdo: Lucie. Kam: napsat Claudovi, doplní se do Zásad ochrany osobních údajů.
      Teď je tam jen „další pracovní schránka prodávající“.
- [ ] **Přečíst nové odstavce v Zásadách** — řádek „Zásilky objednané mimo e-shop“ a oddíl
      „Údaje po telefonu nebo od někoho jiného“ (přidáno 30. 11.).
      Kdo: Matěj s Lucií. Kam: web, Ochrana osobních údajů (od 1. 12.).
- [ ] **Nahrát znění do Studia** — kdo: Matěj (spouští jen on), ze složky `storefront`:
      `node --import ./scripts/lib/ts-register.mjs scripts/seed-legal.mjs --refresh`
      vypíše plán; zapíše se až s `--write --i-know-this-is-production`.
- [ ] **Vydat PDF** — `pnpm legal:build` (storefront musí běžet), pak v `backend`
      `pnpm legal:upload`, potom commit manifestů. Může udělat Claude na pokyn.

## 2. Lucie

| | Co | Kam | Proč |
| --- | --- | --- | --- |
| [ ] | **Výrobce BZ8-113:** e-mail výrobce (ELEKTROBOCK CZ s.r.o., Blanenská 1763, 664 34 Kuřim je z prohlášení o shodě; potvrdit) | admin › výrobek › Metadata: `vyrobce_nazev`, `vyrobce_adresa`, `vyrobce_email`, `elektrozarizeni` = `true` | u cizího zboží se teď jako výrobce ukazuje Lucie (GPSR) |
| [ ] | **Výrobce montážní krabičky KP 68_KE:** název, adresa, e-mail | tamtéž, bez `elektrozarizeni` | totéž |
| [ ] | **Protokoly ke glazurám** (PDF) | Studio › Certifikáty | na /certifikaty je jen prohlášení o shodě BZ8-113; výrobky s větou „zdravotně nezávadné“ tak píšou „protokol zveřejníme“ |
| [ ] | **Zpětný odběr elektra:** ve kterém kolektivním systému je registrovaná a jestli souhlasí věta u zvonkových tlačítek | admin › Texty obchodu › Bezpečné používání › „Elektrozařízení — zpětný odběr“ | výchozí věta je náš návrh |
| [ ] | **Napětí zvonkových tlačítek:** potvrdit „max. 48 V DC, ne 230 V“ | tamtéž › „Zvonková tlačítka — napětí“ | věta je převzatá z popisů výrobků |
| [ ] | **Věta „Křehkost a střepy“** zapnout, nebo napsat vlastní | tamtéž; teď vypnutá | zápichy, figurky, mýdlenky a tácy nemají žádné bezpečnostní upozornění |
| [ ] | **Plastiky bez kategorie:** Paní Voda, Dívka s dračím zubem, Paní Třešeň; koncept Sluneční žena Červenec | admin › Produkty › kategorie | bez kategorie chybí věta o kotvení na zeď |

## 3. Matěj

| | Co | Kam | Proč |
| --- | --- | --- | --- |
| [ ] | **Ahrefs:** vyplnit a podepsat Annex I smlouvy o zpracování, poslat Ahrefs e-mailem (podepisuje Lucie jako správce) | [smlouva Ahrefs](https://ahrefs.com/legal/data-processing-addendum) | předání údajů mimo EU se opírá o doložky, které platí až po podpisu |
| [ ] | **E-mail pro objednávky ve Studiu** = info@keramickazahrada.cz | Studio › Globální › Kontakty › `email.objednavky` | na stránce Kontakt už je info@; tohle je zbylé pole |
| [ ] | **Google Analytics:** Measurement ID (`G-…`), pokud se má používat | Railway › Storefront › `NEXT_PUBLIC_GA_MEASUREMENT_ID` | bez něj se nenačte nic; se souhlasem je vše připravené |
| [ ] | **Newsletter, až se bude zapínat:** vlastní doména v Resendu, nebo ze Zásad pryč věta o měření otevření | Resend › Domains, DNS u Active24 | měření je na celé doméně, tedy i u potvrzení objednávek. Teď je newsletter vypnutý |

## 4. Objednávky po telefonu — rozhodnout

E-mail ze Štítků plní informační povinnost (čl. 13 a 14 GDPR). **Nenahrazuje potvrzení smlouvy.**

- [ ] **Potvrzení smlouvy (§ 1824a občanského zákoníku).** Kdo si jako spotřebitel objedná po
      telefonu, musí nejpozději při dodání dostat potvrzení v textové podobě s údaji podle
      § 1820: co kupuje, cena s dopravou, kdo prodává, poučení o odstoupení.
      Rozhodnout: přidat do Štítků pole „co je v balíku“ a „cena“ a posílat potvrzení
      s obchodními podmínkami a formulářem odstoupení, nebo ho Lucie posílá sama.
- [ ] **Co má Lucie říct do telefonu** (§ 1824 odst. 2 a čl. 13 GDPR), návrh:
      „Jmenuji se Lucie Polanská, Keramická zahrada. Posílám vám … za … Kč včetně dopravy.
      Do 14 dnů můžete bez udání důvodu odstoupit. Vaše údaje použiju jen k doručení a předám je
      České poště, podrobnosti jsou na webu v Ochraně osobních údajů.“
      U výroby na zakázku větu o odstoupení vynechat a říct, že odstoupit nejde.

## 5. Advokát — potvrdit

- [ ] Balné zvlášť i při osobním odběru.
- [ ] Zvonková tlačítka do 48 V DC: elektrozařízení se zpětným odběrem a značka CE?
- [ ] Zásilky do zahraničí mezi 12. 8. 2026 a vypnutím (podle databáze žádné): stačí to takto doložit?
- [ ] Čl. VII odst. 3 a 4 obchodních podmínek vůči spotřebiteli z jiného státu EU.
- [ ] Pítka popsaná jako „talíř, nebo mísa“: stačí protokoly ke glazurám?
- [ ] Formulář odstoupení bez účtu a § 1830a.
- [ ] Ahrefs bez cookies: jde i bez souhlasu (oprávněný zájem)?
- [ ] Rušení nepoužívaného účtu 30 dní po upozornění: je lhůta přiměřená?
- [ ] Zásilky mimo e-shop: 13 měsíců uchování a potvrzení smlouvy po telefonu (bod 4).

## 6. Než se zapne Slovensko

| | Co | Kdo |
| --- | --- | --- |
| [ ] | Zplnomocněný zástupce a registrace obalů na Slovensku (PPWR) | Matěj |
| [ ] | Registrace elektrozařízení na Slovensku (zvonková tlačítka, BZ8-113) | Lucie s kolektivním systémem |
| [ ] | DPH při prodeji do EU (OSS, limit 10 000 EUR) | účetní |
| [ ] | Stačí obchodní podmínky v češtině? | advokát |
| [ ] | Služba, cena v EUR a doba doručení České pošty na Slovensko | Matěj, admin › Doprava a platba |
| [ ] | Texty košíku pro Slovensko | Matěj, admin › Texty obchodu › Košík |
| [ ] | Nové znění podmínek s datem zapnutí, pak `region-sales.ts on eur apply` a nasadit storefront znovu | Matěj |

Návrhy slovenských znění a podrobnosti: [dokument s otázkami](https://claude.ai/artifact/3n9no2moXVggDPKJQpso2F).
