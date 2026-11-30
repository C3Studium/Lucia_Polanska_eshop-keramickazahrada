/**
 * Snímek hlavní stránky obchodu (1440×900, bez cookie lišty) pro šablonu
 * nahledy/2-web.html:  node tools/navod/nahledy-snimek-webu.mjs [výstup.png] [adresa]
 *
 * Potřebuje prohlížeč s --remote-debugging-port (výchozí 9333, jiný přes NAVOD_CDP).
 */
import fs from 'node:fs';
import path from 'node:path';
import { Nahravka, otevritProhlizec } from './lib/rekorder.mjs';

const [out = path.join(import.meta.dirname, 'nahledy/web.png'), url = 'https://keramickazahrada.cz/cz'] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p = await otevritProhlizec({ izolovane: true, width: 1440, height: 900 });
await p.S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
const n = new Nahravka(p, { celeOkno: true });
try {
  await n.jdi(url, { pauza: 9000 });
  /* Cookie lišta: přijmout, ať je snímek čistý. */
  await n.ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => /Přijmout vše/.test(x.textContent)); if (b) b.click(); return !!b; })()`);
  await sleep(2500);
  const r = await p.S('Page.captureScreenshot', { format: 'png' });
  if (!r.result?.data) throw new Error('snímek selhal: ' + JSON.stringify(r.error ?? {}));
  fs.writeFileSync(out, Buffer.from(r.result.data, 'base64'));
  console.log('snímek:', out);
} finally {
  await p.zavrit();
}
/* Rekordér drží 45s časovače odpovědí — bez tohohle by se po hotové práci čekalo. */
process.exit(0);
