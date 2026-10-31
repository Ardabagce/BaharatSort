// İncelemedeki gönderimi geri çeker (App Store iş akışı › `cancel`). Yalnızca Arda istediğinde çalıştırılır;
// sürüm silinmez, "Developer Rejected" olur ve yeniden düzenlenip gönderilebilir.
import { readFileSync } from 'node:fs';
import { asc, findApp } from './asc.mjs';

const meta = JSON.parse(readFileSync(new URL('metadata.json', import.meta.url), 'utf8'));
const app = await findApp(meta.bundleId);
console.log(`Uygulama ${app.attributes.name} (${app.id})`);

const OPEN = ['READY_FOR_REVIEW', 'WAITING_FOR_REVIEW', 'IN_REVIEW', 'UNRESOLVED_ISSUES'];
const subs =
  (
    await asc(
      'GET',
      `/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=IOS&filter[state]=${OPEN.join(',')}`,
    )
  ).json?.data ?? [];
if (!subs.length) console.log('  · açık gönderim yok');
let failed = 0;
for (const s of subs) {
  const r = await asc('PATCH', `/v1/reviewSubmissions/${s.id}`, {
    data: { type: 'reviewSubmissions', id: s.id, attributes: { canceled: true } },
  });
  if (r.ok)
    console.log(
      `  ✓ ${s.id} (${s.attributes.state}) geri çekildi → ${r.json?.data?.attributes?.state}`,
    );
  else failed++;
}
if (failed) process.exitCode = 1;
