/**
 * Uygulama köprüsü. Oyun iOS uygulamasının içinde (react-native-webview) çalışırken kayıt, titreşim
 * ve ileride reklamlar telefonun kendi API'lerine gider; tarayıcıda (prototip) her şey yerinde kalır.
 */
interface NativeBridge {
  postMessage(data: string): void;
}
/** Uygulamanın yetenekleri (sayfa yüklenmeden önce verilir, sonra `hostState` ile güncellenir). */
export interface HostCaps {
  /** Gerçek reklamlar var (AdMob). Expo Go'da yok. */
  ads: boolean;
  /** AB/İngiltere'de "Gizlilik seçenekleri" düğmesi gösterilmeli (UMP). */
  privacyOptions: boolean;
}
export type HostEvent =
  | { type: 'adResult'; id: number; shown: boolean; rewarded: boolean }
  | ({ type: 'hostState'; iapPrice?: string; adFree?: boolean } & Partial<HostCaps>)
  | { type: 'purchaseResult'; ok: boolean; cancelled: boolean }
  | { type: 'restoreResult'; found: boolean; ok: boolean };

interface HostWindow {
  ReactNativeWebView?: NativeBridge;
  /** Uygulama, sayfa yüklenmeden önce telefondaki kaydı buraya koyar. */
  __BS_SAVED?: string | null;
  __BS_HOST?: Partial<HostCaps>;
  /** Uygulama → oyun olayları. */
  __BS_onHost?: (e: HostEvent) => void;
}
const w = window as unknown as HostWindow;

/** Oyun iOS uygulamasının içinde mi? */
export const inApp = !!w.ReactNativeWebView;

export type HostMessage =
  | { type: 'save'; data: string; reset?: boolean }
  | { type: 'haptic'; pattern: number | number[] }
  | { type: 'ready' }
  | { type: 'ad'; id: number; kind: 'rewarded' | 'interstitial' }
  | { type: 'banner'; visible: boolean }
  | { type: 'privacyOptions' }
  | { type: 'review' }
  | { type: 'purchase' }
  | { type: 'restore' }
  | { type: 'event'; name: 'level' | 'tutorial'; level: number };

export function postHost(msg: HostMessage) {
  try {
    w.ReactNativeWebView?.postMessage(JSON.stringify(msg));
  } catch {
    // köprü yoksa sessizce geç
  }
}

/** Uygulamanın verdiği kayıt (yoksa null). */
export function hostSaved(): string | null {
  return inApp ? (w.__BS_SAVED ?? null) : null;
}

export const hostCaps: HostCaps & { iapPrice: string | null } = {
  ads: !!w.__BS_HOST?.ads,
  privacyOptions: !!w.__BS_HOST?.privacyOptions,
  /** Reklamsız paketin mağaza fiyatı; null iken satın alma düğmesi görünmez. */
  iapPrice: null,
};
/** App Store reklamsız paketi bildirdi (oyun kaydına işler, hediyeyi verir). */
let adFreeListener: (() => void) | null = null;
export function onHostAdFree(cb: () => void) {
  adFreeListener = cb;
}
let purchaseWaiter: ((r: { ok: boolean; cancelled: boolean }) => void) | null = null;
let restoreWaiter: ((r: { found: boolean; ok: boolean }) => void) | null = null;
const capListeners: (() => void)[] = [];
export function onHostCaps(cb: () => void) {
  capListeners.push(cb);
}

let nextAdId = 1;
const pendingAds = new Map<number, (r: { shown: boolean; rewarded: boolean }) => void>();

w.__BS_onHost = (e) => {
  if (e.type === 'adResult') {
    pendingAds.get(e.id)?.({ shown: e.shown, rewarded: e.rewarded });
    pendingAds.delete(e.id);
  } else if (e.type === 'purchaseResult') {
    purchaseWaiter?.({ ok: e.ok, cancelled: e.cancelled });
    purchaseWaiter = null;
  } else if (e.type === 'restoreResult') {
    restoreWaiter?.({ found: e.found, ok: e.ok });
    restoreWaiter = null;
  } else if (e.type === 'hostState') {
    if (typeof e.ads === 'boolean') hostCaps.ads = e.ads;
    if (typeof e.privacyOptions === 'boolean') hostCaps.privacyOptions = e.privacyOptions;
    if (typeof e.iapPrice === 'string' && e.iapPrice) hostCaps.iapPrice = e.iapPrice;
    if (e.adFree === true) adFreeListener?.();
    for (const cb of capListeners) cb();
  }
};

/** Uygulamadan tam ekran reklam ister; reklam kapanınca sonuç döner (en fazla 90 sn beklenir). */
export function hostAd(
  kind: 'rewarded' | 'interstitial',
): Promise<{ shown: boolean; rewarded: boolean }> {
  const id = nextAdId++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingAds.delete(id);
      resolve({ shown: false, rewarded: false });
    }, 90_000);
    pendingAds.set(id, (r) => {
      clearTimeout(timer);
      resolve(r);
    });
    postHost({ type: 'ad', id, kind });
  });
}

/** Reklamsız paketi App Store'dan satın alır; Apple penceresi kapanınca sonuç döner. */
export function hostPurchase(): Promise<{ ok: boolean; cancelled: boolean }> {
  return new Promise((resolve) => {
    purchaseWaiter?.({ ok: false, cancelled: true });
    const timer = setTimeout(() => {
      purchaseWaiter = null;
      resolve({ ok: false, cancelled: false });
    }, 300_000);
    purchaseWaiter = (r) => {
      clearTimeout(timer);
      resolve(r);
    };
    postHost({ type: 'purchase' });
  });
}

/** Daha önceki satın alımları App Store'dan geri yükler. */
export function hostRestore(): Promise<{ found: boolean; ok: boolean }> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      restoreWaiter = null;
      resolve({ found: false, ok: false });
    }, 60_000);
    restoreWaiter = (r) => {
      clearTimeout(timer);
      resolve(r);
    };
    postHost({ type: 'restore' });
  });
}
