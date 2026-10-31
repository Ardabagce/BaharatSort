// Yalnızca uygulama içi satın alımları yazar (App Store iş akışı › `iap`). İncelemedeki bir sürüm varken
// sync'in sürüm sayfasına dokunmadan ürünü hazırlamak için.
import { readFileSync } from 'node:fs';
import { findApp } from './asc.mjs';
import { syncIaps } from './iap.mjs';

const meta = JSON.parse(readFileSync(new URL('metadata.json', import.meta.url), 'utf8'));
const app = await findApp(meta.bundleId);
console.log(`Uygulama ${app.attributes.name} (${app.id})`);
let failures = 0;
await syncIaps(app, meta, { ok: (s) => console.log(`  ✓ ${s}`), fail: () => failures++ });
console.log(failures ? `\n${failures} adım başarısız (yukarıda ✗).` : '\nTümü tamam.');
if (failures) process.exitCode = 1;
