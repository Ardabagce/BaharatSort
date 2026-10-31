import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../shared/src/config';
import appConfig from '../app.config';
import { AD_FREE_PRODUCT_ID } from './iapProduct';

describe('reklamsız paket ürün kimliği', () => {
  it('oyun ayarıyla aynı', () => {
    expect(AD_FREE_PRODUCT_ID).toBe(DEFAULT_CONFIG.economy.adFreePack.productId);
    const extra = appConfig({ config: { name: 'x', slug: 'x' } } as never).extra as {
      adFreeProductId?: string;
    };
    expect(extra.adFreeProductId).toBe(AD_FREE_PRODUCT_ID);
  });
});
