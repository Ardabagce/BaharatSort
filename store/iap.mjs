// Uygulama içi satın alımlar (metadata.json › iap): ürünü oluşturur ya da günceller; ad/açıklama (TR/EN),
// fiyat (taban ülke + elle verilen ülke fiyatları), tüm ülkelerde satış, inceleme notu ve ekran görüntüsü.
// sync.mjs çağırır. İncelemeye göndermez (submit.mjs, ürünün `submitWithVersion` sürümüyle gönderir).
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { asc } from './asc.mjs';

const here = (p) => new URL(p, import.meta.url);

/** Bir ürünün bir ülkedeki fiyat noktasını bulur (sayfalı liste). */
async function pricePoint(iapId, territory, price) {
  let url = `/v2/inAppPurchases/${iapId}/pricePoints?filter[territory]=${territory}&limit=200`;
  while (url) {
    const r = await asc('GET', url);
    const hit = (r.json?.data ?? []).find(
      (p) => Number(p.attributes.customerPrice) === Number(price),
    );
    if (hit) return hit;
    url = r.json?.links?.next ?? null;
  }
  return null;
}

export async function syncIaps(app, meta, { ok, fail }) {
  for (const p of meta.iap ?? []) {
    const existing = (
      await asc('GET', `/v1/apps/${app.id}/inAppPurchasesV2?filter[productId]=${p.productId}`)
    ).json?.data?.[0];
    let iap = existing;
    const attributes = { name: p.referenceName, reviewNote: p.reviewNote, familySharable: false };
    if (iap) {
      const r = await asc('PATCH', `/v2/inAppPurchases/${iap.id}`, {
        data: { type: 'inAppPurchases', id: iap.id, attributes },
      });
      if (r.ok) ok(`${p.productId}: güncellendi (${iap.attributes.state})`);
      else fail();
    } else {
      const r = await asc('POST', '/v2/inAppPurchases', {
        data: {
          type: 'inAppPurchases',
          attributes: { ...attributes, productId: p.productId, inAppPurchaseType: p.type },
          relationships: { app: { data: { type: 'apps', id: app.id } } },
        },
      });
      iap = r.json?.data;
      if (!iap) {
        fail();
        continue;
      }
      ok(`${p.productId}: oluşturuldu`);
    }

    // Ad ve açıklama
    const locs =
      (await asc('GET', `/v2/inAppPurchases/${iap.id}/inAppPurchaseLocalizations`)).json?.data ??
      [];
    for (const [locale, L] of Object.entries(p.locales)) {
      const have = locs.find((x) => x.attributes.locale === locale);
      const a = { name: L.name, description: L.description };
      // Onaylı üründe metin değiştirilemez (Apple 409 döner); aynıysa hiç dokunma.
      if (
        have &&
        have.attributes.name === a.name &&
        have.attributes.description === a.description
      ) {
        ok(`${locale}: ${L.name} (değişmedi)`);
        continue;
      }
      const r = have
        ? await asc('PATCH', `/v1/inAppPurchaseLocalizations/${have.id}`, {
            data: { type: 'inAppPurchaseLocalizations', id: have.id, attributes: a },
          })
        : await asc('POST', '/v1/inAppPurchaseLocalizations', {
            data: {
              type: 'inAppPurchaseLocalizations',
              attributes: { locale, ...a },
              relationships: { inAppPurchaseV2: { data: { type: 'inAppPurchases', id: iap.id } } },
            },
          });
      if (r.ok) ok(`${locale}: ${L.name}`);
      else fail();
    }

    // Fiyat: taban ülke + elle verilen ülkeler (diğer ülkeler Apple'ın kur eşlemesiyle)
    const manual = [];
    for (const [territory, price] of Object.entries(p.prices)) {
      const pp = await pricePoint(iap.id, territory, price);
      if (!pp) {
        console.log(`  ✗ ${territory} için ${price} fiyat noktası yok`);
        fail();
        continue;
      }
      manual.push(pp);
    }
    if (manual.length === Object.keys(p.prices).length) {
      const r = await asc('POST', '/v1/inAppPurchasePriceSchedules', {
        data: {
          type: 'inAppPurchasePriceSchedules',
          relationships: {
            inAppPurchase: { data: { type: 'inAppPurchases', id: iap.id } },
            baseTerritory: { data: { type: 'territories', id: p.baseTerritory } },
            manualPrices: {
              data: manual.map((_, i) => ({ type: 'inAppPurchasePrices', id: `\${price${i}}` })),
            },
          },
        },
        included: manual.map((pp, i) => ({
          type: 'inAppPurchasePrices',
          id: `\${price${i}}`,
          attributes: { startDate: null },
          relationships: {
            inAppPurchasePricePoint: { data: { type: 'inAppPurchasePricePoints', id: pp.id } },
          },
        })),
      });
      if (r.ok)
        ok(
          `fiyat: ${Object.entries(p.prices)
            .map(([t, v]) => `${t} ${v}`)
            .join(', ')}`,
        );
      else fail();
    }

    // Satış: tüm ülkeler + yeni ülkeler
    const avail = await asc('GET', `/v2/inAppPurchases/${iap.id}/inAppPurchaseAvailability`, null, {
      quiet: true,
    });
    if (avail.ok && avail.json?.data) ok('satış ülkeleri zaten ayarlı');
    else {
      const terr = (await asc('GET', '/v1/territories?limit=200')).json?.data ?? [];
      const r = await asc('POST', '/v1/inAppPurchaseAvailabilities', {
        data: {
          type: 'inAppPurchaseAvailabilities',
          attributes: { availableInNewTerritories: true },
          relationships: {
            inAppPurchase: { data: { type: 'inAppPurchases', id: iap.id } },
            availableTerritories: { data: terr.map((t) => ({ type: 'territories', id: t.id })) },
          },
        },
      });
      if (r.ok) ok(`${terr.length} ülkede satışta`);
      else fail();
    }

    // İnceleme ekran görüntüsü (satın alma ekranı)
    const shot = await asc('GET', `/v2/inAppPurchases/${iap.id}/appStoreReviewScreenshot`, null, {
      quiet: true,
    });
    const file = here(p.reviewScreenshot);
    const buf = readFileSync(file);
    const sum = createHash('md5').update(buf).digest('hex');
    if (shot.json?.data?.attributes?.sourceFileChecksum === sum) ok('inceleme görüntüsü güncel');
    else {
      if (shot.json?.data)
        await asc('DELETE', `/v1/inAppPurchaseAppStoreReviewScreenshots/${shot.json.data.id}`);
      const res = await asc('POST', '/v1/inAppPurchaseAppStoreReviewScreenshots', {
        data: {
          type: 'inAppPurchaseAppStoreReviewScreenshots',
          attributes: {
            fileName: p.reviewScreenshot.split('/').pop(),
            fileSize: statSync(file).size,
          },
          relationships: { inAppPurchaseV2: { data: { type: 'inAppPurchases', id: iap.id } } },
        },
      });
      const s = res.json?.data;
      if (!s) fail();
      else {
        for (const op of s.attributes.uploadOperations) {
          const headers = Object.fromEntries(op.requestHeaders.map((h) => [h.name, h.value]));
          const put = await fetch(op.url, {
            method: op.method,
            headers,
            body: buf.subarray(op.offset, op.offset + op.length),
          });
          if (!put.ok) console.log(`  ✗ yükleme parçası ${put.status}`);
        }
        const r = await asc('PATCH', `/v1/inAppPurchaseAppStoreReviewScreenshots/${s.id}`, {
          data: {
            type: 'inAppPurchaseAppStoreReviewScreenshots',
            id: s.id,
            attributes: { uploaded: true, sourceFileChecksum: sum },
          },
        });
        if (r.ok) ok('inceleme görüntüsü yüklendi');
        else fail();
      }
    }
  }
}

/** submit.mjs: bu sürümle gönderilecek ürünleri incelemeye ekler. */
export async function submitIaps(app, meta, { ok, problems }) {
  for (const p of meta.iap ?? []) {
    if (p.submitWithVersion !== meta.version) continue;
    const iap = (
      await asc('GET', `/v1/apps/${app.id}/inAppPurchasesV2?filter[productId]=${p.productId}`)
    ).json?.data?.[0];
    if (!iap) {
      problems.push(`${p.productId} App Store Connect'te yok (önce sync)`);
      continue;
    }
    const state = iap.attributes.state;
    if (
      state === 'READY_TO_SUBMIT' ||
      state === 'DEVELOPER_ACTION_NEEDED' ||
      state === 'REJECTED'
    ) {
      const r = await asc('POST', '/v1/inAppPurchaseSubmissions', {
        data: {
          type: 'inAppPurchaseSubmissions',
          relationships: { inAppPurchaseV2: { data: { type: 'inAppPurchases', id: iap.id } } },
        },
      });
      if (r.ok) ok(`${p.productId} incelemeye eklendi`);
      else problems.push(`${p.productId} incelemeye eklenemedi`);
    } else if (state === 'MISSING_METADATA') {
      problems.push(`${p.productId}: bilgileri eksik (MISSING_METADATA)`);
    } else ok(`${p.productId}: ${state}`);
  }
}
