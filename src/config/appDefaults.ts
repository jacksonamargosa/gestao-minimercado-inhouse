/**
 * Configurações oficiais do backend Google Sheets v2 — InHouse Gestão.
 * Sem qualquer fallback para planilhas legadas do MeuBolso.
 */

export const ENV_DEFAULT_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbysxxvsPHnHM3-CNH4jv07J_pc-Go5vC1cJ6VgU3NOMcvqm4e0dAAjnNO-bfvRqZqTUOg/exec';

export const ENV_DEFAULT_SHEET_WEB_URL =
  'https://docs.google.com/spreadsheets/d/1tn3R9B2EAIpXhxy2R2LhBql0utwMevmsuOIuDTkzhCg/edit';

export const APP_BRAND_NAME = 'InHouse Gestão';

export const DEFAULT_SPREADSHEET_NAME = '20261228_InHouse_PalmVille_v2_DB';

export const DEFAULT_SPREADSHEET_ID = '1tn3R9B2EAIpXhxy2R2LhBql0utwMevmsuOIuDTkzhCg';

export const PRODUCTION_APP_URL = 'https://gestao-minimercado-inhouse.vercel.app';

export function resolveProductionAppUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? ((import.meta.env.VITE_PRODUCTION_APP_URL as string | undefined) || '').trim()
      : '';
  if (envUrl && /^https:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  return PRODUCTION_APP_URL;
}

/**
 * Detecta referências a planilhas antigas do MeuBolso para impedir qualquer fallback legado.
 */
export function isLegacyMeuBolsoReference(value?: string | null): boolean {
  if (!value) return false;
  return /meu\s*[-_ ]?\s*bolso/i.test(value);
}

/**
 * Extrai o ID da planilha a partir de uma URL do Google Sheets (ou retorna o próprio ID se já limpo).
 * Nunca faz fallback para planilhas legadas do MeuBolso.
 */
export function extractSpreadsheetIdFromUrl(urlOrId?: string | null): string | null {
  const clean = (urlOrId || '').trim();
  if (!clean || isLegacyMeuBolsoReference(clean)) return null;
  const match = clean.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match?.[1]) return match[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(clean)) return clean;
  return null;
}

/**
 * Resolve a URL do Web App (Google Apps Script) v2 sem fallback para MeuBolso.
 */
export function resolveSheetScriptUrl(overrideUrl?: string | null): string {
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? ((import.meta.env.VITE_SHEET_SCRIPT_URL as string | undefined) || '').trim()
      : '';
  const candidate = (overrideUrl || envUrl || '').trim();
  if (candidate && !isLegacyMeuBolsoReference(candidate) && /^https:\/\//i.test(candidate)) {
    return candidate;
  }
  return ENV_DEFAULT_SCRIPT_URL;
}

/**
 * Resolve a URL web oficial da planilha Google Sheets v2 sem fallback para MeuBolso.
 */
export function resolveSheetWebUrl(overrideUrl?: string | null): string {
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? ((import.meta.env.VITE_SHEET_WEB_URL as string | undefined) || '').trim()
      : '';
  const candidate = (overrideUrl || envUrl || '').trim();
  if (candidate && !isLegacyMeuBolsoReference(candidate) && /^https:\/\//i.test(candidate)) {
    return candidate;
  }
  return ENV_DEFAULT_SHEET_WEB_URL;
}

/**
 * Resolve o Spreadsheet ID padrão oficial v2.
 */
export function resolveDefaultSpreadsheetId(): string {
  return extractSpreadsheetIdFromUrl(resolveSheetWebUrl()) || DEFAULT_SPREADSHEET_ID;
}
