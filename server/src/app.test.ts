import { describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { loadEnv } from './env';

describe('sunucu', () => {
  it('sayfalar, sağlık ve uzak ayar', async () => {
    const app = await buildApp({ env: loadEnv({ SUPPORT_EMAIL: 'destek@example.com' }) });
    for (const path of ['/', '/privacy', '/support']) {
      const r = await app.inject({ method: 'GET', url: path });
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toContain('text/html');
      expect(r.body).toContain('Baharat Sort');
    }
    const privacy = await app.inject({ method: 'GET', url: '/privacy' });
    expect(privacy.body).toContain('Gizlilik Politikası');
    expect(privacy.body).toContain('Privacy Policy');
    expect(privacy.body).toContain('destek@example.com');
    expect((await app.inject({ method: 'GET', url: '/health' })).json()).toEqual({ ok: true });
    const cfg = (await app.inject({ method: 'GET', url: '/config' })).json();
    expect(cfg.economy.startCoins).toBeGreaterThan(0);
    const ads = await app.inject({ method: 'GET', url: '/app-ads.txt' });
    expect(ads.statusCode).toBe(200);
    expect(ads.headers['content-type']).toContain('text/plain');
    expect(ads.body).toContain('google.com, pub-7675764460364294, DIRECT, f08c47fec0942fa0');
    expect((await app.inject({ method: 'GET', url: '/yok' })).statusCode).toBe(404);
    await app.close();
  });

  it('app-ads.txt ortam değişkeninden değiştirilebilir', async () => {
    const app = await buildApp({
      env: loadEnv({
        APP_ADS_TXT: 'google.com, pub-1, DIRECT, f08c47fec0942fa0\\nexample.com, 2, RESELLER',
      }),
    });
    const r = await app.inject({ method: 'GET', url: '/app-ads.txt' });
    expect(r.body).toBe('google.com, pub-1, DIRECT, f08c47fec0942fa0\nexample.com, 2, RESELLER\n');
    await app.close();
  });
});
