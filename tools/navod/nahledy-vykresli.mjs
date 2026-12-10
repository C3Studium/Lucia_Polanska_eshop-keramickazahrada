/**
 * Vykreslí šablony obrázku pro sdílení (1200×630) do PNG a JPG:
 *   node tools/navod/nahledy-vykresli.mjs [šablona.html …]
 *
 * Bez argumentů vykreslí všechny šablony z nahledy/. Výstup jde do
 * .vystup/nahledy/ (necommituje se). Na webu je 1-portret jako
 * storefront/public/og-default.jpg — po změně šablony sem zkopírovat její JPG.
 * Šablona 2-web potřebuje nejdřív nahledy-snimek-webu.mjs.
 *
 * Potřebuje prohlížeč s --remote-debugging-port (výchozí 9333, jiný přes NAVOD_CDP).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Nahravka, otevritProhlizec } from './lib/rekorder.mjs';

const require = createRequire(import.meta.url);
const sharp = require(path.resolve(import.meta.dirname, '../../medusa_backend/node_modules/.pnpm/sharp@0.34.5/node_modules/sharp'));
const slozka = path.join(import.meta.dirname, 'nahledy');
const cil = path.join(import.meta.dirname, '.vystup/nahledy');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let soubory = process.argv.slice(2).map((s) => path.basename(s));
if (!soubory.length) soubory = fs.readdirSync(slozka).filter((s) => s.endsWith('.html'));
if (soubory.includes('2-web.html') && !fs.existsSync(path.join(slozka, 'web.png'))) {
  console.log('2-web.html přeskočena: chybí nahledy/web.png (nejdřív nahledy-snimek-webu.mjs)');
  soubory = soubory.filter((s) => s !== '2-web.html');
}
fs.mkdirSync(cil, { recursive: true });
const p = await otevritProhlizec({ izolovane: true, width: 1200, height: 630 });
await p.S('Emulation.setDeviceMetricsOverride', { width: 1200, height: 630, deviceScaleFactor: 2, mobile: false });
const n = new Nahravka(p, { celeOkno: true });
try {
  for (const soubor of soubory) {
    if (!fs.existsSync(path.join(slozka, soubor))) throw new Error('šablona není v nahledy/: ' + soubor);
    await n.jdi(pathToFileURL(path.join(slozka, soubor)).href, { pauza: 1500 });
    await n.ev('document.fonts.ready.then(() => true)');
    await sleep(600);
    const r = await p.S('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1200, height: 630, scale: 1 } });
    if (!r.result?.data) throw new Error('snímek selhal: ' + JSON.stringify(r.error ?? {}));
    const obrazek = sharp(Buffer.from(r.result.data, 'base64')).resize(1200, 630);
    const jmeno = path.join(cil, soubor.replace(/\.html$/, ''));
    await obrazek.clone().png({ compressionLevel: 9 }).toFile(jmeno + '.png');
    await obrazek.clone().jpeg({ quality: 86, mozjpeg: true }).toFile(jmeno + '.jpg');
    console.log('→', jmeno + '.png, .jpg');
  }
} finally {
  await p.zavrit();
}
/* Rekordér drží 45s časovače odpovědí — bez tohohle by se po hotové práci čekalo. */
process.exit(0);
