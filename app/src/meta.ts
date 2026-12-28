/**
 * Meta (Facebook/Instagram) reklamları için yükleme ve olay ölçümü. Yalnızca derlemede Meta kimlikleri
 * verildiyse (app.config.ts › metaPlugin, extra.meta.enabled) ve native modül varsa çalışır; Expo Go'da ve
 * kimliksiz derlemede hiçbir şey yapmaz.
 *
 * SDK, takip izni (ATT) sorulduktan sonra başlatılır ve oyuncunun cevabına uyar: izin yoksa reklam kimliği
 * (IDFA) gönderilmez. Açılış ve App Store satın alımları SDK'nın kendi otomatik olaylarıyla gider.
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import type * as Fbsdk from 'react-native-fbsdk-next';
import { isExpoGo } from './ads';

type FbsdkModule = typeof Fbsdk;

const enabled =
  (Constants.expoConfig?.extra as { meta?: { enabled?: boolean } } | undefined)?.meta?.enabled ===
  true;

let sdk: FbsdkModule | null = null;
try {
  sdk = enabled && !isExpoGo ? (require('react-native-fbsdk-next') as FbsdkModule) : null;
} catch {
  sdk = null;
}

let started = false;

/** Takip izni cevaplandıktan sonra çağrılır. `tracking`: oyuncu izin verdi mi. */
export async function startMeta(tracking: boolean): Promise<void> {
  const m = sdk;
  if (!m || started) return;
  started = true;
  try {
    if (Platform.OS === 'ios') await m.Settings.setAdvertiserTrackingEnabled(tracking);
    m.Settings.setAdvertiserIDCollectionEnabled(tracking);
    m.Settings.setAutoLogAppEventsEnabled(true);
    m.Settings.initializeSDK();
  } catch {
    started = false;
  }
}

/** Oyundan gelen ölçüm olayı: kilometre taşı seviye ya da öğreticinin bitişi. */
export function logGameEvent(name: 'level' | 'tutorial', level: number): void {
  const m = sdk;
  if (!m || !started) return;
  try {
    const { AppEvents, AppEventParams } = m.AppEventsLogger;
    if (name === 'level')
      m.AppEventsLogger.logEvent(AppEvents.AchievedLevel, {
        [AppEventParams.Level]: String(level),
      });
    else m.AppEventsLogger.logEvent(AppEvents.CompletedTutorial);
  } catch {
    // ölçüm oyunu asla bozmaz
  }
}

export const metaAvailable = () => sdk !== null;
