import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { forceServiceWorkerUpdate } from './utils/pwaVersionGuard';

createRoot(document.getElementById('root')!).render(<App />);

export const SW_UPDATE_AVAILABLE_EVENT = 'inhouse:sw-update-available';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const notifyUpdateReady = (registration: ServiceWorkerRegistration) => {
      window.dispatchEvent(
        new CustomEvent(SW_UPDATE_AVAILABLE_EVENT, {
          detail: { registration },
        })
      );
    };

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        if (registration.waiting) {
          notifyUpdateReady(registration);
        }

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              notifyUpdateReady(registration);
            }
          });
        });

        // Trigger immediate update check and clear legacy caches on startup
        registration.update().catch(() => undefined);
        void forceServiceWorkerUpdate('startup');

        const checkForUpdates = (reason: string) => {
          registration.update().catch(() => undefined);
          void forceServiceWorkerUpdate(reason).then((res) => {
            if (res.waitingWorkerFound) {
              notifyUpdateReady(registration);
            }
          });
        };

        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            checkForUpdates('visibilitychange');
          }
        });

        window.addEventListener('online', () => {
          checkForUpdates('online_reconnect');
        });
      })
      .catch(() => {
        // Service Worker registration failed or is unavailable in this context
      });
  });
}
