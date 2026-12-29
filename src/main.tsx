import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { forceServiceWorkerUpdate } from './utils/pwaVersionGuard';

createRoot(document.getElementById('root')!).render(<App />);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const base = import.meta.env.BASE_URL || './';
    const swUrl = base.endsWith('/') ? `${base}sw.js` : `${base}/sw.js`;
    navigator.serviceWorker
      .register(swUrl)
      .then((registration) => {
        // Trigger immediate update check and clear legacy caches on startup
        registration.update().catch(() => undefined);
        void forceServiceWorkerUpdate('startup');

        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            registration.update().catch(() => undefined);
            void forceServiceWorkerUpdate('visibilitychange');
          }
        });
      })
      .catch(() => {
        // Service Worker registration failed or is unavailable in this context
      });
  });
}
