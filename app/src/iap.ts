/**
 * Reklamsız paket (tek seferlik, tüketilmeyen App Store ürünü). Asıl kayıt App Store'da: açılışta
 * sahiplik buradan sorulur ve oyuna bildirilir; oyun da kendi kaydına yazar (çevrimdışı açılış için).
 * Modül yoksa (Expo Go) hiçbir şey yapmaz; oyunda satın alma düğmesi de görünmez.
 */
import Constants from 'expo-constants';
import type * as ExpoIap from 'expo-iap';
import { isExpoGo } from './ads';
import { AD_FREE_PRODUCT_ID } from './iapProduct';

const PRODUCT_ID =
  (Constants.expoConfig?.extra as { adFreeProductId?: string } | undefined)?.adFreeProductId ??
  AD_FREE_PRODUCT_ID;

type IapModule = typeof ExpoIap;
let iap: IapModule | null = null;
try {
  // Expo Go'da native modül yok; orada satın alma düğmesi hiç görünmez.
  iap = isExpoGo ? null : (require('expo-iap') as IapModule);
} catch {
  iap = null;
}

export interface IapEvents {
  /** Ürün mağazadan yüklendi: yerel fiyat ("99,99 TL"). */
  price(price: string): void;
  /** App Store'a göre paket oyuncuda. */
  owned(): void;
  purchaseResult(r: { ok: boolean; cancelled: boolean }): void;
}

type Purchase = { productId: string };

export class IapController {
  private ready = false;
  private buying = false;
  private readonly subs: { remove(): void }[] = [];

  constructor(private readonly on: IapEvents) {}

  async start(): Promise<void> {
    const m = iap;
    if (!m) return;
    try {
      await m.initConnection();
      this.ready = true;
    } catch {
      return;
    }
    this.subs.push(
      m.purchaseUpdatedListener((p) => {
        void this.handle(p as Purchase, true);
      }),
      m.purchaseErrorListener((e) => {
        if (!this.buying) return;
        this.buying = false;
        this.on.purchaseResult({ ok: false, cancelled: m.isUserCancelledError(e) });
      }),
    );
    try {
      const products = (await m.fetchProducts({ skus: [PRODUCT_ID], type: 'in-app' })) ?? [];
      const p = products.find((x) => x.id === PRODUCT_ID);
      if (p?.displayPrice) this.on.price(p.displayPrice);
    } catch {
      // ürün yüklenemedi (ağ yok, sözleşme eksik): düğme görünmez
    }
    await this.checkOwned();
  }

  /** Bitmemiş işlemleri kapatır; paket varsa oyuna bildirir. */
  private async checkOwned(): Promise<boolean> {
    const m = iap;
    if (!m || !this.ready) return false;
    try {
      const list = (await m.getAvailablePurchases()) as unknown as Purchase[];
      let found = false;
      for (const p of list) if (await this.handle(p, false)) found = true;
      return found;
    } catch {
      return false;
    }
  }

  private async handle(p: Purchase, fromListener: boolean): Promise<boolean> {
    const m = iap;
    if (!m || p.productId !== PRODUCT_ID) return false;
    // Önce oyuna ver, sonra işlemi kapat: kapatma başarısız olsa da oyuncu paketini alır,
    // App Store işlemi bir sonraki açılışta yeniden verir.
    this.on.owned();
    try {
      await m.finishTransaction({
        purchase: p as Parameters<IapModule['finishTransaction']>[0]['purchase'],
        isConsumable: false,
      });
    } catch {
      // bir sonraki açılışta yeniden denenir
    }
    if (fromListener && this.buying) {
      this.buying = false;
      this.on.purchaseResult({ ok: true, cancelled: false });
    }
    return true;
  }

  async purchase(): Promise<void> {
    const m = iap;
    if (!m || !this.ready) {
      this.on.purchaseResult({ ok: false, cancelled: false });
      return;
    }
    this.buying = true;
    try {
      await m.requestPurchase({ type: 'in-app', request: { apple: { sku: PRODUCT_ID } } });
    } catch (e) {
      if (!this.buying) return;
      this.buying = false;
      this.on.purchaseResult({
        ok: false,
        cancelled: m.isUserCancelledError(e),
      });
    }
  }

  async restore(): Promise<{ found: boolean; ok: boolean }> {
    const m = iap;
    if (!m || !this.ready) return { found: false, ok: false };
    try {
      await m.restorePurchases();
    } catch {
      return { found: false, ok: false };
    }
    return { found: await this.checkOwned(), ok: true };
  }
}

export const iapAvailable = () => iap !== null;
