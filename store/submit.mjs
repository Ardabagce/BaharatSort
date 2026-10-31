// metadata.json › version sürümünü App Store incelemesine gönderir. Yalnızca Arda onay verdiğinde,
// App Store iş akışından `submit` ile elle çalıştırılır. Önce `sync` çalışmış olmalı (metin, build, notlar).
// Eksik bir şey varsa hiçbir şey göndermez ve neyin eksik olduğunu yazar. Kişisel veri ya da sır yazdırılmaz.
import { readFileSync } from 'node:fs';
import { asc, findApp } from './asc.mjs';
import { submitIaps } from './iap.mjs';

const meta = JSON.parse(readFileSync(new URL('metadata.json', import.meta.url), 'utf8'));
const problems = [];
const ok = (s) => console.log(`  ✓ ${s}`);

const app = await findApp(meta.bundleId);
console.log(`Uygulama ${app.attributes.name} (${app.id}), sürüm ${meta.version}`);

const versions =
  (
    await asc(
      'GET',
      `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&fields[appStoreVersions]=versionString,appStoreState,appVersionState,releaseType`,
    )
  ).json?.data ?? [];
for (const v of versions)
  console.log(
    `  · ${v.attributes.versionString}: ${v.attributes.appVersionState ?? v.attributes.appStoreState}`,
  );
const version = versions.find((v) => v.attributes.versionString === meta.version);
if (!version) {
  console.log(`✗ ${meta.version} sürümü yok: önce sync çalıştır.`);
  process.exit(1);
}
const state = version.attributes.appVersionState ?? version.attributes.appStoreState;
const SUBMITTABLE = new Set([
  'PREPARE_FOR_SUBMISSION',
  'DEVELOPER_REJECTED',
  'REJECTED',
  'METADATA_REJECTED',
  'READY_FOR_REVIEW',
]);
if (!SUBMITTABLE.has(state)) {
  console.log(
    `✗ sürüm durumu ${state}: gönderilecek bir şey yok (zaten incelemede ya da yayında).`,
  );
  process.exit(state === 'WAITING_FOR_REVIEW' || state === 'IN_REVIEW' ? 0 : 1);
}
const isUpdate = versions.some((v) => v.attributes.versionString !== meta.version);

// Build
const build = (
  await asc(
    'GET',
    `/v1/appStoreVersions/${version.id}/build?fields[builds]=version,processingState`,
  )
).json?.data;
if (!build) problems.push('sürüme bağlı build yok (TestFlight işlemesi bitince sync çalıştır)');
else if (build.attributes.processingState !== 'VALID')
  problems.push(`build ${build.attributes.version} durumu ${build.attributes.processingState}`);
else ok(`build ${build.attributes.version}`);

// Metinler
const locs =
  (await asc('GET', `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`)).json
    ?.data ?? [];
for (const l of locs) {
  const a = l.attributes;
  const miss = ['description', 'keywords', 'supportUrl'].filter((k) => !a[k]);
  if (isUpdate && !a.whatsNew) miss.push('whatsNew');
  if (miss.length) problems.push(`${a.locale}: eksik ${miss.join(', ')}`);
  else ok(`${a.locale}: metinler tamam`);
}

// İnceleme bilgisi (değerler yazdırılmaz)
const rd = (await asc('GET', `/v1/appStoreVersions/${version.id}/appStoreReviewDetail`)).json?.data;
const contactMissing = [
  'contactFirstName',
  'contactLastName',
  'contactPhone',
  'contactEmail',
].filter((k) => !rd?.attributes?.[k]);
if (contactMissing.length)
  problems.push(`inceleme iletişim bilgisi eksik (${contactMissing.join(', ')})`);
else ok('inceleme iletişim bilgisi ve notlar var');

if (problems.length) {
  console.log('\n✗ Gönderilmedi:');
  for (const p of problems) console.log(`  - ${p}`);
  process.exit(1);
}

// Açık bir gönderim varsa onu kullan, yoksa oluştur.
const open =
  (
    await asc(
      'GET',
      `/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW&include=items`,
    )
  ).json?.data ?? [];
let submission = open[0];
if (!submission) {
  const r = await asc('POST', '/v1/reviewSubmissions', {
    data: {
      type: 'reviewSubmissions',
      attributes: { platform: 'IOS' },
      relationships: { app: { data: { type: 'apps', id: app.id } } },
    },
  });
  submission = r.json?.data;
  if (!submission) process.exit(1);
}
ok(`gönderim ${submission.id}`);

const items =
  (await asc('GET', `/v1/reviewSubmissions/${submission.id}/items?include=appStoreVersion`)).json
    ?.data ?? [];
const hasVersion = items.some((i) => i.relationships?.appStoreVersion?.data?.id === version.id);
if (!hasVersion) {
  const r = await asc('POST', '/v1/reviewSubmissionItems', {
    data: {
      type: 'reviewSubmissionItems',
      relationships: {
        reviewSubmission: { data: { type: 'reviewSubmissions', id: submission.id } },
        appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } },
      },
    },
  });
  if (!r.ok) process.exit(1);
}
ok(`sürüm ${meta.version} gönderime eklendi`);

// Bu sürümle gidecek uygulama içi satın alımlar. İlk ürün tek başına gönderilemez: sürüm gönderime
// eklendikten sonra, gönderim tamamlanmadan eklenir. Eklenemezse sürüm de gönderilmez (gönderim
// "Ready for Review" taslağı olarak kalır, bir sonraki çalıştırmada yeniden kullanılır).
const iapProblems = [];
await submitIaps(app, meta, { ok, problems: iapProblems });
if (iapProblems.length) {
  console.log('\n✗ Gönderilmedi (satın alma ürünü):');
  for (const p of iapProblems) console.log(`  - ${p}`);
  process.exit(1);
}

const sent = await asc('PATCH', `/v1/reviewSubmissions/${submission.id}`, {
  data: { type: 'reviewSubmissions', id: submission.id, attributes: { submitted: true } },
});
if (!sent.ok) process.exit(1);
console.log(
  `\n✓ ${meta.version} incelemeye gönderildi (durum ${sent.json?.data?.attributes?.state}).`,
);
