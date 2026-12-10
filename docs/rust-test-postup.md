# Test Rust backendu a nového Studia (větev `rust-migrace`)

Stav k 10. 12. 2026. Větev se **nesmí** mergovat do `main` ani pushovat bez přípravy Railway:
služba Backend má kořen `backend` (teď Rust) — musí přejít na `medusa_backend` a Rust dostane
vlastní službu.

## Co kde je

| Složka | Co | Proměnné |
|---|---|---|
| `backend/` | Rust engine (ValeEcom v2, `SHOP_DATA_NS=kz`) | `backend/.env` — testovací, DB `kz_rust` |
| `medusa_backend/` | Medusa (dřív `backend/`) | `medusa_backend/.env` — testovací, DB `kz_medusa` |
| `storefront/` | obchod + Studio, ValeCMS **2.1.0-alpha.5** | `storefront/.env.rust-test` přebije `.env.local` |

- `medusa_backend/.env.produkce` = původní **produkční** `backend/.env`. Nic ho nenačítá automaticky.
  Rust čte `backend/.env` a pak `medusa_backend/.env` — produkce tam být nesmí.
- Testovací Postgres: Railway, projekt Keramická Zahrada, služba **Postgres** (ne PostgresNew!).
  Databáze `kz_medusa`, `kz_rust` (kopie produkce) a `kz_cms` (kopie Studia ze Supabase, schéma ValeCMS 2.1).
- ComGate, iDoklad, ČP, Zásilkovna → mock `:9419`; e-maily bez Resend klíče neodejdou.

## Spuštění (každé v jiném terminálu, z kořene repa)

```sh
pnpm test:tunnel      # tunel k testovací DB na 127.0.0.1:55450 (musí běžet pořád)
pnpm test:medusa      # mock :9419 + Medusa :9418 nad kz_medusa
pnpm test:rust        # Rust :9410 nad kz_rust
pnpm test:storefront  # obchod + Studio na http://localhost:8100 proti Rustu (build do .next-rust)
pnpm test:compare     # srovnání adminu Medusa (:9418) vs Rust (:9410)
```

Studio: http://localhost:8100/studio — přihlášení stejné jako v ostrém Studiu (účty zkopírované).
Nahrané soubory jdou do lokálních souborů (`CMS_STORAGE_DRIVER=file`), ne do Supabase.

Rust nad databází Medusy (pro srovnávání stejných dat): v `backend/.env` přepnout
`DATABASE_URL` na zakomentovaný řádek s `kz_medusa`.

## Známé

- admin-check 1467/1502 shodných, přihlášení 28/28 (zbytek: časové pásmo jen lokálně,
  pořadí shodných položek, 404 vs 501 u neexistujících cest, newsletter v Rustu záměrně není).
- 7 přenesených testů e-mailů z V2 čeká na sjednocení s šablonami KZ
  (`course-reservation-confirmed`, `paid-for`, `send`).
- Token GitHub Packages v `~/.npmrc` vypršel (401) — instalace jen `pnpm install --offline`.
- Opravy produkce dělat v samostatném stromu z `main` (`git worktree add ../kz-main main`),
  ne přepínáním téhle složky: nesledované soubory (`.env`, `node_modules`) se při přepnutí
  větve nepřesunou a `backend/` znamená v každé větvi něco jiného.
