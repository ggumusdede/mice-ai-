// M-1 store app start-up (main.tsx calls this only when isNative()): no service worker, status bar + splash, deep links
// (universal links / app links + the Android share intent "Projeye ilet"), Android back button, native push listeners.
import { appLinkHosts, deepLinkPath } from '../platform';

export async function bootstrapNative(navigate: (path: string) => void): Promise<void> {
  document.documentElement.classList.add('native');
  const [{ App }, { SplashScreen }, { StatusBar, Style }] = await Promise.all([
    import('@capacitor/app'), import('@capacitor/splash-screen'), import('@capacitor/status-bar'),
  ]);
  const hosts = appLinkHosts();
  const open = (url: string) => {
    const path = deepLinkPath(url, hosts);
    if (path) navigate(path);
  };
  await App.addListener('appUrlOpen', (e) => open(e.url));
  const launch = await App.getLaunchUrl().catch(() => undefined);
  if (launch?.url) open(launch.url);
  await App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) window.history.back();
    else void App.minimizeApp();
  });
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => undefined);
  await import('./push').then((m) => m.initNativePush(navigate)).catch(() => undefined);
  await SplashScreen.hide().catch(() => undefined);
}
