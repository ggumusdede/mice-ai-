// M-1 store app (ana çatı 1): the SAME apps/web build wrapped with Capacitor — no separate mobile code base.
// docs/13-mobil-uygulama.md has the build / signing / store steps.
import type { CapacitorConfig } from '@capacitor/cli';

// [Ürün kararı] bundle id / application id — placeholder until the Apple Developer org account and Play Console exist.
// It cannot change after the first store upload (new id = new app). Override with MOBILE_APP_ID for test builds.
const appId = process.env.MOBILE_APP_ID ?? 'com.worldmiceclub.app';
// Dev live reload (never in a store build): CAP_SERVER_URL=http://<LAN-IP>:5173 npx cap run android|ios — the app then loads the
// Vite dev server instead of the bundled dist-native (cleartext only for that session).
const devServer = process.env.CAP_SERVER_URL;

const config: CapacitorConfig = {
  appId,
  appName: 'World MICE Club',
  webDir: '../web/dist-native',
  loggingBehavior: 'debug',
  ios: {
    // the web layout handles safe areas itself (viewport-fit=cover + env(safe-area-inset-*))
    contentInset: 'never',
    limitsNavigationsToAppBoundDomains: false,
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: !!devServer,
  },
  server: {
    androidScheme: 'https',
    ...(devServer ? { url: devServer, cleartext: devServer.startsWith('http://') } : {}),
  },
  plugins: {
    SplashScreen: { launchShowDuration: 1500, launchAutoHide: false, backgroundColor: '#f2f2f7', showSpinner: false },
    PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
    SystemBars: { insetsHandling: 'css', initialViewportFitValueHint: 'cover' },
  },
};

export default config;
