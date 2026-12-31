/**
 * app-ads.txt: reklam ağlarının (AdMob, Unity, Liftoff) bu uygulamanın reklam envanterini satmaya yetkili
 * olduğunu doğrulayan herkese açık dosya. AdMob onu mağaza sayfasındaki geliştirici sitesinin kökünde arar
 * (pazarlama URL'si https://baharat.bagce.dev). Coolify'da APP_ADS_TXT verilirse onun içeriği kullanılır;
 * yoksa aşağıdaki varsayılan (Google AdMob yayıncı kimliği ve uyumlulaştırma ağlarının hesapları).
 */
export const DEFAULT_APP_ADS_TXT = `google.com, pub-7675764460364294, DIRECT, f08c47fec0942fa0
# Unity Ads
unity.com, 18968527430418, DIRECT, 96cabb5fbdde37a7
# Liftoff (Vungle)
vungle.com, 6ad60742b0b4a336610b467f, DIRECT, c107d686becd2d77
`;
