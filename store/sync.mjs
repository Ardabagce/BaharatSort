// Mağaza bilgilerini App Store Connect'e yazar (store/metadata.json + store/screenshots). Tekrar çalıştırılabilir:
// var olanı günceller, yoksa oluşturur. İncelemeye GÖNDERMEZ (bkz. submit.mjs).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { asc, findApp } from './asc.mjs';
import { syncIaps } from './iap.mjs';

const here = (p) => new URL(p, import.meta.url);
const meta = JSON.parse(readFileSync(here('metadata.json'), 'utf8'));
const step = (s) => console.log(`\n▶ ${s}`);
const ok = (s) => console.log(`  ✓ ${s}`);
let failures = 0;
const must = (r, what) => {
  if (r.ok) ok(what);
  else failures++;
  return r;
};

const app = await findApp(meta.bundleId);
console.log(`Uygulama ${app.attributes.name} (${app.id})`);

// Sürüm önce oluşturulur: yayımlanmış sürümün uygulama bilgileri (ad, alt başlık, kategori) kilitlidir,
// yeni sürümle birlikte düzenlenebilir bir kopyası açılır.
const versions = (await asc('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS`)).json
  .data;
let version = versions.find((v) => v.attributes.versionString === meta.version);
const stateOf = (v) => v.attributes.appVersionState ?? v.attributes.appStoreState;
// Yayımlanmış son sürüm: inceleme iletişim bilgisi oradan kopyalanır, "Yenilikler" yalnızca güncellemede yazılır.
const LIVE = new Set(['READY_FOR_SALE', 'READY_FOR_DISTRIBUTION', 'REPLACED_WITH_NEW_VERSION']);
const previous = versions.find((v) => v !== version && LIVE.has(stateOf(v)));
// Apple aynı anda tek düzenlenebilir sürüme izin verir: yayımlanmamış eski bir sürüm (ör. geri çekilmiş 1.0.1)
// varsa yenisi açılmaz, numarası değiştirilir.
const EDITABLE = new Set([
  'PREPARE_FOR_SUBMISSION',
  'DEVELOPER_REJECTED',
  'REJECTED',
  'METADATA_REJECTED',
  'INVALID_BINARY',
  'READY_FOR_REVIEW',
]);
if (!version) {
  const editable = versions.find((v) => EDITABLE.has(stateOf(v)));
  if (editable) {
    const r = await asc('PATCH', `/v1/appStoreVersions/${editable.id}`, {
      data: {
        type: 'appStoreVersions',
        id: editable.id,
        attributes: { versionString: meta.version },
      },
    });
    if (r.ok) {
      console.log(
        `  ✓ ${editable.attributes.versionString} → ${meta.version} olarak yeniden adlandırıldı`,
      );
      version = r.json.data;
    } else process.exit(1);
  }
}
if (!version) {
  version = (
    await asc('POST', '/v1/appStoreVersions', {
      data: {
        type: 'appStoreVersions',
        attributes: { platform: 'IOS', versionString: meta.version },
        relationships: { app: { data: { type: 'apps', id: app.id } } },
      },
    })
  ).json?.data;
  if (!version) process.exit(1);
}

step('İçerik hakları');
must(
  await asc('PATCH', `/v1/apps/${app.id}`, {
    data: {
      type: 'apps',
      id: app.id,
      attributes: { contentRightsDeclaration: meta.contentRights },
    },
  }),
  meta.contentRights,
);

step('Kategori');
const info =
  (await asc('GET', `/v1/apps/${app.id}/appInfos`)).json.data.find(
    (i) => (i.attributes.appStoreState ?? i.attributes.state) !== 'READY_FOR_SALE',
  ) ?? (await asc('GET', `/v1/apps/${app.id}/appInfos`)).json.data[0];
const cat = (id) => (id ? { data: { type: 'appCategories', id } } : { data: null });
must(
  await asc('PATCH', `/v1/appInfos/${info.id}`, {
    data: {
      type: 'appInfos',
      id: info.id,
      relationships: {
        primaryCategory: cat(meta.category.primary),
        primarySubcategoryOne: cat(meta.category.sub1),
        primarySubcategoryTwo: cat(meta.category.sub2),
      },
    },
  }),
  `${meta.category.primary} › ${meta.category.sub1}, ${meta.category.sub2}`,
);

step('Uygulama bilgileri (ad, alt başlık, gizlilik URL)');
const infoLocs = (await asc('GET', `/v1/appInfos/${info.id}/appInfoLocalizations`)).json.data;
for (const [locale, L] of Object.entries(meta.locales)) {
  const attributes = { name: L.name, subtitle: L.subtitle, privacyPolicyUrl: meta.urls.privacy };
  const have = infoLocs.find((x) => x.attributes.locale === locale);
  must(
    have
      ? await asc('PATCH', `/v1/appInfoLocalizations/${have.id}`, {
          data: { type: 'appInfoLocalizations', id: have.id, attributes },
        })
      : await asc('POST', '/v1/appInfoLocalizations', {
          data: {
            type: 'appInfoLocalizations',
            attributes: { locale, ...attributes },
            relationships: { appInfo: { data: { type: 'appInfos', id: info.id } } },
          },
        }),
    `${locale}: ${L.name} — ${L.subtitle}`,
  );
}

step(`Yaş derecesi (her şey Yok/Hayır; reklam ${meta.hasAds ? 'var' : 'yok'})`);
const ageR = await asc('GET', `/v1/appInfos/${info.id}/ageRatingDeclaration`);
const age = ageR.json?.data;
if (age) {
  const ENUM_NONE = new Set([
    'alcoholTobaccoOrDrugUseOrReferences',
    'contests',
    'gamblingSimulated',
    'gunsOrOtherWeapons',
    'horrorOrFearThemes',
    'matureOrSuggestiveThemes',
    'medicalOrTreatmentInformation',
    'profanityOrCrudeHumor',
    'sexualContentGraphicAndNudity',
    'sexualContentOrNudity',
    'violenceCartoonOrFantasy',
    'violenceRealistic',
    'violenceRealisticProlongedGraphicOrSadistic',
  ]);
  const FALSE = new Set([
    'gambling',
    'unrestrictedWebAccess',
    'lootBox',
    'messagingAndChat',
    'parentalControls',
    'ageAssurance',
    'userGeneratedContent',
    'healthOrWellnessTopics',
    'seventeenPlus',
    'socialMedia',
  ]);
  let attrs = {};
  for (const k of Object.keys(age.attributes)) {
    if (ENUM_NONE.has(k)) attrs[k] = 'NONE';
    else if (FALSE.has(k)) attrs[k] = false;
    else if (k === 'advertising') attrs[k] = !!meta.hasAds;
    else console.log(`  · ${k} = ${JSON.stringify(age.attributes[k])} (dokunulmadı)`);
  }
  for (let tries = 0; tries < 6; tries++) {
    const r = await asc('PATCH', `/v1/ageRatingDeclarations/${age.id}`, {
      data: { type: 'ageRatingDeclarations', id: age.id, attributes: attrs },
    });
    if (r.ok) {
      ok(`${Object.keys(attrs).length} soru cevaplandı`);
      break;
    }
    const bad = (r.json?.errors ?? [])
      .map((e) => e.source?.pointer?.split('/').pop())
      .filter((k) => k && k in attrs);
    if (!bad.length) {
      failures++;
      break;
    }
    for (const k of bad) delete attrs[k];
    attrs = { ...attrs };
  }
}

step(`Sürüm ${meta.version}: telif, yayın şekli, açıklamalar, anahtar kelimeler`);
must(
  await asc('PATCH', `/v1/appStoreVersions/${version.id}`, {
    data: {
      type: 'appStoreVersions',
      id: version.id,
      attributes: {
        copyright: meta.copyright,
        ...(meta.releaseType ? { releaseType: meta.releaseType } : {}),
      },
    },
  }),
  `telif: ${meta.copyright}${meta.releaseType ? `, yayın: ${meta.releaseType}` : ''}`,
);
const vLocs = (await asc('GET', `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`))
  .json.data;
const vLocByLocale = {};
for (const [locale, L] of Object.entries(meta.locales)) {
  const attributes = {
    description: L.description,
    keywords: L.keywords,
    promotionalText: L.promotionalText,
    supportUrl: meta.urls.support,
    ...(meta.urls.marketing ? { marketingUrl: meta.urls.marketing } : {}),
    ...(previous && L.whatsNew ? { whatsNew: L.whatsNew } : {}),
  };
  const have = vLocs.find((x) => x.attributes.locale === locale);
  const r = have
    ? await asc('PATCH', `/v1/appStoreVersionLocalizations/${have.id}`, {
        data: { type: 'appStoreVersionLocalizations', id: have.id, attributes },
      })
    : await asc('POST', '/v1/appStoreVersionLocalizations', {
        data: {
          type: 'appStoreVersionLocalizations',
          attributes: { locale, ...attributes },
          relationships: {
            appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } },
          },
        },
      });
  must(
    r,
    `${locale}: açıklama ${L.description.length} karakter, anahtar kelime ${L.keywords.length}`,
  );
  vLocByLocale[locale] = have?.id ?? r.json?.data?.id;
}

step('İnceleme notları');
const rd = await asc('GET', `/v1/appStoreVersions/${version.id}/appStoreReviewDetail`);
// İletişim bilgisi kişisel veri: repoda durmaz, önceki sürümün inceleme bilgisinden kopyalanır (yazdırılmaz).
const CONTACT = ['contactFirstName', 'contactLastName', 'contactPhone', 'contactEmail'];
const contact = {};
const haveContact = CONTACT.every((k) => rd.json?.data?.attributes?.[k]);
if (!haveContact && previous) {
  const prev = await asc('GET', `/v1/appStoreVersions/${previous.id}/appStoreReviewDetail`);
  for (const k of CONTACT) {
    const val = prev.json?.data?.attributes?.[k];
    if (val) contact[k] = val;
  }
}
const rdAttrs = {
  notes: meta.review.notes,
  demoAccountRequired: false,
  ...contact,
};
must(
  rd.json?.data
    ? await asc('PATCH', `/v1/appStoreReviewDetails/${rd.json.data.id}`, {
        data: { type: 'appStoreReviewDetails', id: rd.json.data.id, attributes: rdAttrs },
      })
    : await asc('POST', '/v1/appStoreReviewDetails', {
        data: {
          type: 'appStoreReviewDetails',
          attributes: rdAttrs,
          relationships: {
            appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } },
          },
        },
      }),
  `notlar yazıldı${haveContact ? ', iletişim bilgisi var' : Object.keys(contact).length === CONTACT.length ? ', iletişim bilgisi önceki sürümden kopyalandı' : ', İLETİŞİM BİLGİSİ EKSİK'}`,
);

step('Fiyat: ücretsiz');
const points =
  (await asc('GET', `/v1/apps/${app.id}/appPricePoints?filter[territory]=USA&limit=200`)).json
    ?.data ?? [];
const free = points.find((p) => Number(p.attributes.customerPrice) === 0);
if (!free) {
  console.log('  ✗ ücretsiz fiyat noktası bulunamadı');
  failures++;
} else {
  must(
    await asc('POST', '/v1/appPriceSchedules', {
      data: {
        type: 'appPriceSchedules',
        relationships: {
          app: { data: { type: 'apps', id: app.id } },
          baseTerritory: { data: { type: 'territories', id: 'USA' } },
          manualPrices: { data: [{ type: 'appPrices', id: '${free}' }] },
        },
      },
      included: [
        {
          type: 'appPrices',
          id: '${free}',
          attributes: { startDate: null },
          relationships: { appPricePoint: { data: { type: 'appPricePoints', id: free.id } } },
        },
      ],
    }),
    'ücretsiz (taban ülke ABD)',
  );
}

step('Dağıtım: tüm ülkeler');
const terr = (await asc('GET', '/v1/territories?limit=200')).json?.data ?? [];
const avail = await asc('GET', `/v1/apps/${app.id}/appAvailabilityV2`, null, { quiet: true });
if (avail.ok) ok('dağıtım zaten ayarlı');
else {
  must(
    await asc('POST', '/v2/appAvailabilities', {
      data: {
        type: 'appAvailabilities',
        attributes: { availableInNewTerritories: true },
        relationships: {
          app: { data: { type: 'apps', id: app.id } },
          territoryAvailabilities: {
            data: terr.map((t) => ({ type: 'territoryAvailabilities', id: `\${${t.id}}` })),
          },
        },
      },
      included: terr.map((t) => ({
        type: 'territoryAvailabilities',
        id: `\${${t.id}}`,
        attributes: { available: true },
        relationships: { territory: { data: { type: 'territories', id: t.id } } },
      })),
    }),
    `${terr.length} ülke`,
  );
}

step('Ekran görüntüleri (iPhone 6,9" APP_IPHONE_67, iPad 13" APP_IPAD_PRO_3GEN_129)');
// Türkçe dışındaki bütün diller İngilizce görüntüleri kullanır (oyunun dili İngilizce ve Türkçe).
const SHOT_LOCALE = Object.fromEntries(
  Object.keys(meta.locales).map((l) => [l, l === 'tr' ? 'tr' : 'en']),
);
const SHOT_SETS = [
  { type: 'APP_IPHONE_67', dir: (l) => l },
  { type: 'APP_IPAD_PRO_3GEN_129', dir: (l) => `ipad-${l}` },
];
// Her biri: { locale, dir: klasör, type: Apple görüntü türü }
const SHOT_JOBS = SHOT_SETS.flatMap((t) =>
  Object.entries(SHOT_LOCALE).map(([locale, l]) => ({ locale, dir: t.dir(l), type: t.type })),
);
for (const job of SHOT_JOBS) {
  const { locale } = job;
  const dir = job;
  const locId = vLocByLocale[locale];
  if (!locId) continue;
  const files = readdirSync(here(`screenshots/${dir.dir}/`))
    .filter((f) => /\.(png|jpe?g)$/.test(f))
    .sort();
  const sets =
    (await asc('GET', `/v1/appStoreVersionLocalizations/${locId}/appScreenshotSets`)).json?.data ??
    [];
  let set = sets.find((s) => s.attributes.screenshotDisplayType === dir.type);
  if (!set) {
    set = (
      await asc('POST', '/v1/appScreenshotSets', {
        data: {
          type: 'appScreenshotSets',
          attributes: { screenshotDisplayType: dir.type },
          relationships: {
            appStoreVersionLocalization: {
              data: { type: 'appStoreVersionLocalizations', id: locId },
            },
          },
        },
      })
    ).json?.data;
  }
  if (!set) {
    failures++;
    continue;
  }
  // Önceki görüntüleri sil, sırayla yeniden yükle (tekrar çalıştırılabilir olsun). Yeni sürüm öncekinin
  // görüntülerini devralır: dosya adları ve sayısı aynıysa dokunulmaz.
  const old = (await asc('GET', `/v1/appScreenshotSets/${set.id}/appScreenshots`)).json?.data ?? [];
  const oldNames = old.map((x) => x.attributes.fileName).sort();
  const same =
    oldNames.length === files.length && files.every((f, k) => oldNames[k] === `${dir.dir}-${f}`);
  if (same) {
    ok(`${locale} ${dir.type}: ${files.length} görüntü zaten yüklü`);
    continue;
  }
  for (const s of old) await asc('DELETE', `/v1/appScreenshots/${s.id}`);
  for (const f of files) {
    const path = here(`screenshots/${dir.dir}/${f}`);
    const buf = readFileSync(path);
    const res = await asc('POST', '/v1/appScreenshots', {
      data: {
        type: 'appScreenshots',
        attributes: { fileName: `${dir.dir}-${f}`, fileSize: statSync(path).size },
        relationships: { appScreenshotSet: { data: { type: 'appScreenshotSets', id: set.id } } },
      },
    });
    const shot = res.json?.data;
    if (!shot) {
      failures++;
      continue;
    }
    for (const op of shot.attributes.uploadOperations) {
      const headers = Object.fromEntries(op.requestHeaders.map((h) => [h.name, h.value]));
      const put = await fetch(op.url, {
        method: op.method,
        headers,
        body: buf.subarray(op.offset, op.offset + op.length),
      });
      if (!put.ok) console.log(`  ✗ yükleme parçası ${put.status}`);
    }
    must(
      await asc('PATCH', `/v1/appScreenshots/${shot.id}`, {
        data: {
          type: 'appScreenshots',
          id: shot.id,
          attributes: {
            uploaded: true,
            sourceFileChecksum: createHash('md5').update(buf).digest('hex'),
          },
        },
      }),
      `${locale} ${dir.dir}/${f}`,
    );
  }
}

step(`Build: TestFlight'taki en yeni geçerli ${meta.version} derlemesini sürüme bağla`);
const builds =
  (
    await asc(
      'GET',
      `/v1/builds?filter[app]=${app.id}&filter[preReleaseVersion.version]=${meta.version}&filter[processingState]=VALID&sort=-uploadedDate&limit=1&fields[builds]=version,uploadedDate`,
    )
  ).json?.data ?? [];
if (!builds[0])
  console.log('  · henüz işlenmiş derleme yok (TestFlight işlemesi bitince tekrar çalıştır)');
else
  must(
    await asc('PATCH', `/v1/appStoreVersions/${version.id}/relationships/build`, {
      data: { type: 'builds', id: builds[0].id },
    }),
    `derleme ${builds[0].attributes.version}`,
  );

if (meta.iap?.length) {
  step('Uygulama içi satın alımlar');
  await syncIaps(app, meta, { ok, fail: () => failures++ });
}

console.log(failures ? `\n${failures} adım başarısız (yukarıda ✗).` : '\nTümü tamam.');
if (failures) process.exitCode = 1;
