import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { AuthProvider } from './auth/AuthContext';
import { I18nProvider } from './i18n';
import { OfflineQueueProvider } from './lib/OfflineQueueProvider';
import { ToastProvider } from './components/Toast';
import { NativeBridge } from './components/NativeBridge';
import { isNative } from './lib/platform';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider lang="tr">
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <OfflineQueueProvider>
              <App />
              <NativeBridge />
            </OfflineQueueProvider>
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </I18nProvider>
  </StrictMode>,
);

// PWA: installable on iPhone home screen; offline app shell (§18.16). Dev uses Vite HMR, so register only in prod.
// The store app (M-1) ships the shell inside the binary and uses native push → no service worker there.
if ('serviceWorker' in navigator && import.meta.env.PROD && !isNative()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        window.addEventListener('online', () => reg.active?.postMessage('flush-queue'));
        // the browser rotated the push subscription (sw.js 'pushsubscriptionchange') → register the new one
        navigator.serviceWorker.addEventListener('message', (e) => {
          if (e.data === 'push-resubscribe' && 'Notification' in window && Notification.permission === 'granted') {
            import('./lib/push').then((m) => m.enablePush()).catch(() => undefined);
          }
        });
      })
      .catch(() => undefined);
  });
}
