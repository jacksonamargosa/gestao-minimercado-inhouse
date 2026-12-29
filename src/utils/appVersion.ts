declare const __APP_VERSION__: string | undefined;
declare const __APP_BUILD_TIME_ISO__: string | undefined;
declare const __APP_BUILD_TIME_BR__: string | undefined;

function fallbackPtBrNow(): string {
  try {
    const parts = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${pick('day')}/${pick('month')}/${pick('year')} ${pick('hour')}:${pick('minute')}`;
  } catch {
    return new Date().toISOString().slice(0, 16).replace('T', ' ');
  }
}

const rawVersion =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim()
    ? __APP_VERSION__.trim()
    : '1.5.0';

export const APP_VERSION = rawVersion.startsWith('v') ? rawVersion : `v${rawVersion}`;

/**
 * Schema / sync contract version bumped whenever sync invariants (e.g. Tombstones, cloud simulation parity) change.
 * Remote writes stamp both APP_VERSION and SCHEMA_VERSION in Config_Usuarios (SYNC_META).
 */
export const SCHEMA_VERSION = 5;

/**
 * Service Worker cache name — strictly newer than legacy inhouse-pwa-v2 / v3 / v4 / v5.
 */
export const SW_CACHE_VERSION = 'inhouse-pwa-v6';

export const APP_BUILD_TIME_ISO =
  typeof __APP_BUILD_TIME_ISO__ === 'string' && __APP_BUILD_TIME_ISO__.trim()
    ? __APP_BUILD_TIME_ISO__.trim()
    : new Date().toISOString();

export const APP_BUILD_TIME_BR =
  typeof __APP_BUILD_TIME_BR__ === 'string' && __APP_BUILD_TIME_BR__.trim()
    ? __APP_BUILD_TIME_BR__.trim()
    : fallbackPtBrNow();

const DEVICE_ID_STORAGE_KEY = 'inhouse_sync_device_id_v1';

export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined' || !window.localStorage) {
    return 'DEV-NODE';
  }
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim()) return existing.trim();
    const isMobile = /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');
    const prefix = isMobile ? 'MOB' : 'PC';
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
    const created = `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return 'DEV-FALLBACK';
  }
}

export function parseSemverParts(version: string): [number, number, number] {
  const clean = (version || '').trim().replace(/^v/i, '').split('-')[0];
  const [maj = '0', min = '0', pat = '0'] = clean.split('.');
  return [
    Number.parseInt(maj, 10) || 0,
    Number.parseInt(min, 10) || 0,
    Number.parseInt(pat, 10) || 0,
  ];
}

/**
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] < pb[i]) return -1;
    if (pa[i] > pb[i]) return 1;
  }
  return 0;
}

export function isRemoteVersionNewer(remote?: {
  appVersion?: string;
  schemaVersion?: number;
} | null): boolean {
  if (!remote) return false;
  if (
    typeof remote.schemaVersion === 'number' &&
    Number.isFinite(remote.schemaVersion) &&
    remote.schemaVersion > SCHEMA_VERSION
  ) {
    return true;
  }
  if (remote.appVersion && compareSemver(APP_VERSION, remote.appVersion) < 0) {
    return true;
  }
  return false;
}
