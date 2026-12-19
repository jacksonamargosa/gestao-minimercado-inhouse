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
    : '1.2.0';

export const APP_VERSION = rawVersion.startsWith('v') ? rawVersion : `v${rawVersion}`;

export const APP_BUILD_TIME_ISO =
  typeof __APP_BUILD_TIME_ISO__ === 'string' && __APP_BUILD_TIME_ISO__.trim()
    ? __APP_BUILD_TIME_ISO__.trim()
    : new Date().toISOString();

export const APP_BUILD_TIME_BR =
  typeof __APP_BUILD_TIME_BR__ === 'string' && __APP_BUILD_TIME_BR__.trim()
    ? __APP_BUILD_TIME_BR__.trim()
    : fallbackPtBrNow();
