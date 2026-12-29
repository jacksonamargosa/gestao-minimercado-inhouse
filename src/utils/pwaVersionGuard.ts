import {
  APP_VERSION,
  SCHEMA_VERSION,
  SW_CACHE_VERSION,
  isRemoteVersionNewer,
} from './appVersion';
import type { RemoteSyncVersionMeta } from '../types/finance';

export class OutdatedAppVersionError extends Error {
  public readonly remoteMeta: RemoteSyncVersionMeta;
  public readonly localAppVersion: string;
  public readonly localSchemaVersion: number;

  constructor(remoteMeta: RemoteSyncVersionMeta) {
    super(
      `Versão local desatualizada (${APP_VERSION} / schema v${SCHEMA_VERSION}) frente à última escrita na planilha (${remoteMeta.appVersion} / schema v${remoteMeta.schemaVersion}). Recarregue o app antes de sincronizar.`
    );
    this.name = 'OutdatedAppVersionError';
    this.remoteMeta = remoteMeta;
    this.localAppVersion = APP_VERSION;
    this.localSchemaVersion = SCHEMA_VERSION;
  }
}

export function assertLocalVersionNotOutdated(remoteMeta?: RemoteSyncVersionMeta | null): void {
  if (remoteMeta && isRemoteVersionNewer(remoteMeta)) {
    throw new OutdatedAppVersionError(remoteMeta);
  }
}

/**
 * Forces Service Worker update check and purges caches older than SW_CACHE_VERSION.
 * Safe to invoke on `visibilitychange` and immediately before any write/sync/import.
 */
export async function forceServiceWorkerUpdate(
  reason: string,
  options?: { autoActivate?: boolean }
): Promise<{
  updated: boolean;
  waitingWorkerFound: boolean;
  clearedLegacyCaches: number;
}> {
  let updated = false;
  let waitingWorkerFound = false;
  let clearedLegacyCaches = 0;

  if (typeof window === 'undefined') {
    return { updated, waitingWorkerFound, clearedLegacyCaches };
  }

  try {
    if ('caches' in window) {
      const keys = await window.caches.keys();
      for (const key of keys) {
        if (key.startsWith('inhouse-pwa-') && key !== SW_CACHE_VERSION) {
          const ok = await window.caches.delete(key);
          if (ok) clearedLegacyCaches += 1;
        }
      }
    }
  } catch {
    // Non-fatal in private browsing or restricted iframe
  }

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update();
        updated = true;
        if (reg.waiting) {
          waitingWorkerFound = true;
          if (options?.autoActivate) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING', reason });
          }
        } else if (reg.active) {
          reg.active.postMessage({ type: 'CLEAR_STALE_CACHE', reason });
        }
      }
    }
  } catch {
    // Non-fatal if SW is not registered or offline
  }

  return { updated, waitingWorkerFound, clearedLegacyCaches };
}

/**
 * Hard-clears all inhouse-pwa caches, activates any waiting Service Worker, and reloads the page
 * so the browser fetches the latest bundle before writing to Google Sheets.
 */
export async function forceReloadToLatestBundle(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('inhouse-pwa-'))
          .map((key) => window.caches.delete(key))
      );
    }
  } catch {
    // ignore
  }
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update().catch(() => undefined);
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING', reason: 'mandatory_version_reload' });
        }
      }
    }
  } catch {
    // ignore
  }
  window.location.reload();
}
