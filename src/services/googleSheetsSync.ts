import {
  CARD_OPTIONS,
  type AuthorizedUser,
  type BillPaymentMethod,
  type CardBrand,
  type CardCycleSettings,
  type CardName,
  type CashflowCheckpoint,
  type CategoryConfig,
  type ClosingStatus,
  type CreditCardConfig,
  type CustomerRecoveryEntry,
  type CycleHistoricoComparison,
  type CycleOtherReceipt,
  type CycleSimulationState,
  type EvandroReportSnapshot,
  type FinanceTransaction,
  type HistoricalClosingSummary,
  type ImportConflictModifiedRow,
  type InterTransferEntry,
  type InterTransferOrigin,
  type InvoiceReconciliationRecord,
  type LocalFinanceDB,
  type LockedCycleImportConflict,
  type MonthlyClosingRecord,
  type MonthlyPaymentTemplateItem,
  type PaymentMethod,
  type RecurringExpenseRule,
  type RemoteSyncVersionMeta,
  type SheetComparisonReport,
  type SheetConflictItem,
  type SheetDuplicateItem,
  type SheetExpenseType,
  type ShoppbudTracker,
  type SimulationCloudSettings,
  type SpreadsheetLinkStatus,
  type SyncTombstone,
  type TrashItem,
} from '../types/finance';
import { loadGrossSalesStore, saveGrossSalesStore } from './grossSalesAdapter';
import { loadZeuReceiptsSimStore, saveZeuReceiptsSimStore } from './zeuReceiptsSimulation';
import {
  buildCanonicalKey,
  buildCardCyclesFromCards,
  clampDay,
  computeInterCashSummary,
  computeMonthTotals,
  computePartnership7030Split,
  DEFAULT_CARDS,
  findCanonicalCollisionIndex,
  findMonthDuplicateMap,
  formatCategoryCell,
  getAllCards,
  getCategories,
  getCycleHistoricalFallback,
  getReconciliationToleranceBRL,
  getTransactionCanonicalKey,
  getTransactionCategory,
  getTransactionSubcategory,
  inferExpenseCategory,
  inferSheetExpenseType,
  inferZeuLineType,
  isCycleLocked,
  isPicoleSeasonalTransaction,
  mapLegacyCategoryToTaxonomy,
  mergeCollidingTransactions,
  normalizeDescriptionForKey,
  normalizeLeneToZeuText,
  normalizeQuickSuggestionsList,
  normalizeZeuShortcutLabel,
} from '../storage/localDb';
import { generateId, normalizeToISODate, parseBRL } from '../utils/format';
import { buildCycleComparisonDiff } from '../utils/duplicityAudit';
import {
  APP_VERSION,
  SCHEMA_VERSION,
  getOrCreateDeviceId,
} from '../utils/appVersion';
import { assertLocalVersionNotOutdated } from '../utils/pwaVersionGuard';
import {
  isTransactionTombstoned,
  isTransferTombstoned,
  mergeTombstones,
} from '../utils/syncTombstones';
import {
  buildStructuredBackupTabsData,
  CONFIG_CARTOES_BACKUP_HEADERS,
  HISTORICO_FECHAMENTO_HEADERS,
  LANCAMENTOS_ENTRADAS_HEADERS,
  LANCAMENTOS_SAIDAS_HEADERS,
  STRUCTURED_BACKUP_TABS,
} from '../utils/backupWorkbook';

import {
  DEFAULT_SPREADSHEET_ID,
  DEFAULT_SPREADSHEET_NAME,
  isLegacyMeuBolsoReference,
} from '../config/appDefaults';

export const DRIVE_FOLDER_NAME = 'Gestão Minimercado InHouse';
export const SPREADSHEET_NAME = DEFAULT_SPREADSHEET_NAME;

/**
 * Per-cycleId + updatedAt non-destructive merge for cloud simulation state (grossSalesRecords, zeuReceipts, toggles).
 * Guarantees that saved Venda Bruta (`grossSalesRecords`) or Zeu deposits survive F5/reloads and are NEVER
 * overwritten by `0` / empty arrays during initial Sheets hydration.
 */
export function mergeCycleSimulationStates(
  localSim: CycleSimulationState | undefined,
  incomingSim: CycleSimulationState,
  options?: { overwriteLocal?: boolean }
): CycleSimulationState {
  const overwriteLocal = Boolean(options?.overwriteLocal);
  if (!localSim) {
    return {
      ...incomingSim,
      grossSalesRecords: [...(incomingSim.grossSalesRecords || [])],
      zeuReceipts: [...(incomingSim.zeuReceipts || [])],
    };
  }

  const localMs = localSim.updatedAt ? Date.parse(localSim.updatedAt) || 0 : 0;
  const incomingMs = incomingSim.updatedAt ? Date.parse(incomingSim.updatedAt) || 0 : 0;
  const incomingIsNewer = incomingMs >= localMs;

  // Merge grossSalesRecords by ID keeping the newest updatedAt per record.
  // Never wipe non-empty local grossSalesRecords with an empty incoming array during hydration.
  const localSales = Array.isArray(localSim.grossSalesRecords) ? localSim.grossSalesRecords : [];
  const remoteSales = Array.isArray(incomingSim.grossSalesRecords)
    ? incomingSim.grossSalesRecords
    : [];

  let mergedGrossSales: CycleSimulationState['grossSalesRecords'];
  if (remoteSales.length === 0 && localSales.length > 0) {
    mergedGrossSales = [...localSales];
  } else if (overwriteLocal && incomingIsNewer && remoteSales.length > 0) {
    const byId = new Map<string, CycleSimulationState['grossSalesRecords'][number]>();
    for (const r of localSales) {
      if ((Date.parse(r.updatedAt) || 0) > incomingMs) byId.set(r.id, r);
    }
    for (const r of remoteSales) {
      const prev = byId.get(r.id);
      if (!prev || (Date.parse(r.updatedAt) || 0) >= (Date.parse(prev.updatedAt) || 0)) {
        byId.set(r.id, r);
      }
    }
    mergedGrossSales = Array.from(byId.values());
  } else {
    const byId = new Map<string, CycleSimulationState['grossSalesRecords'][number]>();
    for (const r of localSales) byId.set(r.id, r);
    for (const r of remoteSales) {
      const prev = byId.get(r.id);
      if (!prev || (Date.parse(r.updatedAt) || 0) >= (Date.parse(prev.updatedAt) || 0)) {
        byId.set(r.id, r);
      }
    }
    mergedGrossSales = Array.from(byId.values());
  }
  mergedGrossSales.sort(
    (a, b) =>
      b.referenceDate.localeCompare(a.referenceDate) || b.updatedAt.localeCompare(a.updatedAt)
  );

  // Merge zeuReceipts by ID non-destructively as well
  const localZeu = Array.isArray(localSim.zeuReceipts) ? localSim.zeuReceipts : [];
  const remoteZeu = Array.isArray(incomingSim.zeuReceipts) ? incomingSim.zeuReceipts : [];
  let mergedZeu: CycleSimulationState['zeuReceipts'];
  if (remoteZeu.length === 0 && localZeu.length > 0) {
    mergedZeu = [...localZeu];
  } else {
    const byId = new Map<string, CycleSimulationState['zeuReceipts'][number]>();
    for (const z of localZeu) byId.set(z.id, z);
    for (const z of remoteZeu) {
      const prev = byId.get(z.id);
      if (!prev || (Date.parse(z.updatedAt) || 0) >= (Date.parse(prev.updatedAt) || 0)) {
        byId.set(z.id, z);
      }
    }
    mergedZeu = Array.from(byId.values());
  }
  mergedZeu.sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));

  const useIncomingScalar = incomingIsNewer || (overwriteLocal && localMs === 0);
  const incomingReserve = Number(incomingSim.reserveTargetBRL) || 0;
  const localReserve = Number(localSim.reserveTargetBRL) || 0;
  const resolvedReserve =
    useIncomingScalar && incomingReserve > 0
      ? incomingReserve
      : localReserve > 0 && !incomingIsNewer
        ? localReserve
        : incomingReserve || localReserve || 0;

  return {
    cycleId: incomingSim.cycleId || localSim.cycleId,
    grossSalesRecords: mergedGrossSales,
    reserveTargetBRL: resolvedReserve,
    zeuReceipts: mergedZeu,
    includeZeuInProjection: useIncomingScalar
      ? incomingSim.includeZeuInProjection
      : localSim.includeZeuInProjection,
    includeZeuFixedBase: useIncomingScalar
      ? incomingSim.includeZeuFixedBase
      : localSim.includeZeuFixedBase,
    updatedAt: incomingIsNewer ? incomingSim.updatedAt : localSim.updatedAt,
    updatedBy: incomingIsNewer
      ? incomingSim.updatedBy || localSim.updatedBy
      : localSim.updatedBy || incomingSim.updatedBy,
  };
}

export const SHEET_TABS = {
  FECHAMENTO: 'Fechamento_Mensal',
  LANCAMENTOS: 'Lancamentos_Contas',
  CONFIG: 'Config_Usuarios',
  LIXEIRA: 'Lixeira',
  TOMBSTONES: 'Tombstones',
} as const;

export const TOMBSTONES_HEADERS = [
  'id',
  'canonicalKey',
  'cycleKey',
  'deletedAt',
  'deviceId',
  'entityType',
];

const FECHAMENTO_HEADERS = [
  'Mês',
  'Vendas Brutas',
  'Líquido Recebido',
  'Custo Franquia R$',
  'Custo Franquia %',
  'Total Contas/Fixos',
  'Total Cartões',
  'Combustível',
  'Recuperação Zeu',
  'Comissão Zeu 20%',
  'Reposição 50%',
  'Sobra 30%',
  'Pró-labore Zeu Fixo',
  'Lucro Líquido',
  'Pró-labore Evandro 30%',
  'Status',
  'Observações',
  'Fechado Em',
  'Outros Recebimentos',
  'Mês Vendas',
];

const LANCAMENTOS_HEADERS = [
  'Data',
  'Mês competência',
  'Tipo',
  'Categoria',
  'Descrição',
  'Meio/Cartão',
  'Parcela',
  'Valor Previsto',
  'Valor Pago',
  'Status',
  'Inserido por',
  'Data Pagamento',
  'ID',
  'Grupo_ID',
  'Recorrente',
  'Origem',
];

const CONFIG_HEADERS = ['Secao', 'Chave', 'Valor_1', 'Valor_2', 'Valor_3', 'Valor_4'];

const LIXEIRA_HEADERS = [
  'Excluído em',
  'Excluído por',
  'ID',
  'Data',
  'Mês competência',
  'Tipo',
  'Descrição',
  'Meio/Cartão',
  'Parcela',
  'Valor Previsto',
  'Origem',
];

export class WorkspaceAuthError extends Error {
  constructor(message = 'Sua sessão do Google Drive/Sheets expirou. Entre novamente para sincronizar.') {
    super(message);
    this.name = 'WorkspaceAuthError';
  }
}

async function googleFetch<T>(url: string, accessToken: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (res.status === 401) {
    throw new WorkspaceAuthError();
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Erro na API do Google (${res.status}): ${errText.slice(0, 180)}`);
  }

  return (await res.json()) as T;
}

export interface DriveSpreadsheetCandidate {
  id: string;
  name: string;
  folderId?: string;
  modifiedTime?: string;
  webViewLink: string;
}

export interface SpreadsheetVerificationResult {
  status: SpreadsheetLinkStatus;
  spreadsheetId: string;
  spreadsheetName?: string;
  folderId?: string;
  spreadsheetUrl: string;
  message: string;
}

export function buildSpreadsheetOpenUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId.trim())}/edit`;
}

export function buildDriveLocateUrl(folderId?: string): string {
  const cleanFolder = (folderId || '').trim();
  if (cleanFolder) {
    return `https://drive.google.com/drive/folders/${encodeURIComponent(cleanFolder)}`;
  }
  return `https://drive.google.com/drive/search?q=${encodeURIComponent(SPREADSHEET_NAME)}`;
}

export function formatShortSpreadsheetId(spreadsheetId?: string): string {
  const clean = (spreadsheetId || '').trim();
  if (!clean) return 'Não vinculado';
  if (clean.length <= 14) return clean;
  return `${clean.slice(0, 8)}…${clean.slice(-4)}`;
}

/**
 * Extracts a Google Spreadsheet ID from either a full Google Sheets URL or a raw ID string.
 */
export function extractSpreadsheetIdFromInput(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  const urlMatch = /\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,})/.exec(trimmed);
  if (urlMatch) return urlMatch[1];

  const idParamMatch = /[?&]id=([a-zA-Z0-9-_]{15,})/.exec(trimmed);
  if (idParamMatch) return idParamMatch[1];

  if (/^[a-zA-Z0-9-_]{15,120}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Verifies whether a given spreadsheetId exists and is accessible with the current OAuth token.
 * Never throws on 404/403 so callers can render status cleanly without blocking UI.
 */
export async function verifySpreadsheetLink(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetVerificationResult> {
  const cleanId = spreadsheetId.trim();
  const fallbackUrl = buildSpreadsheetOpenUrl(cleanId);

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cleanId)}?fields=id,name,parents,webViewLink,trashed,mimeType`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (res.status === 401) {
    throw new WorkspaceAuthError();
  }

  if (res.status === 403) {
    return {
      status: 'no_permission',
      spreadsheetId: cleanId,
      spreadsheetUrl: fallbackUrl,
      message: 'Sem permissão para acessar esta planilha nesta conta Google.',
    };
  }

  if (res.status === 404) {
    return {
      status: 'not_found',
      spreadsheetId: cleanId,
      spreadsheetUrl: fallbackUrl,
      message: 'Planilha não encontrada no Google Drive (pode ter sido removida).',
    };
  }

  if (!res.ok) {
    return {
      status: 'unverified',
      spreadsheetId: cleanId,
      spreadsheetUrl: fallbackUrl,
      message: `Não foi possível verificar o vínculo (HTTP ${res.status}).`,
    };
  }

  const file = (await res.json()) as {
    id?: string;
    name?: string;
    parents?: string[];
    webViewLink?: string;
    trashed?: boolean;
    mimeType?: string;
  };

  if (file.trashed) {
    return {
      status: 'not_found',
      spreadsheetId: cleanId,
      spreadsheetName: file.name,
      spreadsheetUrl: file.webViewLink || fallbackUrl,
      message: 'A planilha vinculada está na Lixeira do Google Drive.',
    };
  }

  if (file.mimeType && file.mimeType !== 'application/vnd.google-apps.spreadsheet') {
    return {
      status: 'not_found',
      spreadsheetId: cleanId,
      spreadsheetName: file.name,
      spreadsheetUrl: fallbackUrl,
      message: 'O ID informado não corresponde a uma Planilha Google válida.',
    };
  }

  return {
    status: 'linked',
    spreadsheetId: file.id || cleanId,
    spreadsheetName: file.name || SPREADSHEET_NAME,
    folderId: file.parents?.[0],
    spreadsheetUrl: file.webViewLink || fallbackUrl,
    message: 'Planilha vinculada e acessível.',
  };
}

/**
 * Lists spreadsheets accessible in the user's Google Drive so Master can reconnect or switch spreadsheets.
 */
export async function listDriveSpreadsheets(
  accessToken: string,
  searchQuery?: string
): Promise<DriveSpreadsheetCandidate[]> {
  const safeQuery = (searchQuery || '').trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const clauses = [
    "mimeType='application/vnd.google-apps.spreadsheet'",
    'trashed=false',
  ];
  if (safeQuery) {
    clauses.push(`name contains '${safeQuery}'`);
  }

  const q = encodeURIComponent(clauses.join(' and '));
  const data = await googleFetch<{
    files?: Array<{
      id: string;
      name: string;
      parents?: string[];
      modifiedTime?: string;
      webViewLink?: string;
    }>;
  }>(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,parents,modifiedTime,webViewLink)&orderBy=modifiedTime%20desc&pageSize=20&spaces=drive`,
    accessToken
  );

  return (data.files || []).map((f) => ({
    id: f.id,
    name: f.name,
    folderId: f.parents?.[0],
    modifiedTime: f.modifiedTime,
    webViewLink: f.webViewLink || buildSpreadsheetOpenUrl(f.id),
  }));
}

// Anti-duplication lock in memory
let provisionInFlight: Promise<{
  folderId: string;
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl: string;
  createdNew: boolean;
}> | null = null;

async function findOrCreateDriveFolder(accessToken: string): Promise<string> {
  const q = encodeURIComponent(
    `mimeType='application/vnd.google-apps.folder' and name='${DRIVE_FOLDER_NAME}' and trashed=false`
  );
  const search = await googleFetch<{ files?: Array<{ id: string; name: string }> }>(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&spaces=drive`,
    accessToken
  );

  if (search.files && search.files.length > 0) {
    return search.files[0].id;
  }

  const created = await googleFetch<{ id: string }>(
    'https://www.googleapis.com/drive/v3/files?fields=id',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        name: DRIVE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
  return created.id;
}

async function findExistingSpreadsheet(
  accessToken: string,
  folderId: string
): Promise<{ id: string; name?: string; parents?: string[]; webViewLink?: string } | null> {
  // First search inside the dedicated folder
  const qInFolder = encodeURIComponent(
    `mimeType='application/vnd.google-apps.spreadsheet' and name='${SPREADSHEET_NAME}' and '${folderId}' in parents and trashed=false`
  );
  const resFolder = await googleFetch<{
    files?: Array<{ id: string; name?: string; parents?: string[]; webViewLink?: string }>;
  }>(
    `https://www.googleapis.com/drive/v3/files?q=${qInFolder}&fields=files(id,name,parents,webViewLink)&spaces=drive`,
    accessToken
  );
  if (resFolder.files && resFolder.files.length > 0) {
    return resFolder.files[0];
  }

  // Fallback search across Drive by exact name so we never duplicate an existing spreadsheet
  const qAny = encodeURIComponent(
    `mimeType='application/vnd.google-apps.spreadsheet' and name='${SPREADSHEET_NAME}' and trashed=false`
  );
  const resAny = await googleFetch<{
    files?: Array<{ id: string; name?: string; parents?: string[]; webViewLink?: string }>;
  }>(
    `https://www.googleapis.com/drive/v3/files?q=${qAny}&fields=files(id,name,parents,webViewLink)&spaces=drive`,
    accessToken
  );
  if (resAny.files && resAny.files.length > 0) {
    return resAny.files[0];
  }

  return null;
}

async function ensureRequiredTabsAndHeaders(
  accessToken: string,
  spreadsheetId: string
): Promise<void> {
  const meta = await googleFetch<{
    sheets?: Array<{ properties?: { title?: string; sheetId?: number } }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(title,sheetId)`,
    accessToken
  );

  const existingTitles = new Set(
    (meta.sheets || []).map((s) => s.properties?.title || '').filter(Boolean)
  );

  const required = [
    SHEET_TABS.FECHAMENTO,
    SHEET_TABS.LANCAMENTOS,
    SHEET_TABS.CONFIG,
    SHEET_TABS.LIXEIRA,
    SHEET_TABS.TOMBSTONES,
    STRUCTURED_BACKUP_TABS.HISTORICO_FECHAMENTO,
    STRUCTURED_BACKUP_TABS.LANCAMENTOS_SAIDAS,
    STRUCTURED_BACKUP_TABS.LANCAMENTOS_ENTRADAS,
    STRUCTURED_BACKUP_TABS.CONFIG_CARTOES_BACKUP,
  ];
  const missing = required.filter((title) => !existingTitles.has(title));

  if (missing.length > 0) {
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: missing.map((title) => ({
            addSheet: { properties: { title } },
          })),
        }),
      }
    );
  }

  // Check if row 1 headers exist on each tab; initialize ONLY empty tabs (never overwrite data!)
  const headerRanges = required.map((t) => `${t}!A1:T1`);
  const rangeParams = headerRanges
    .map((r) => `ranges=${encodeURIComponent(r)}`)
    .join('&');
  const existingHeaders = await googleFetch<{
    valueRanges?: Array<{ range?: string; values?: string[][] }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${rangeParams}`,
    accessToken
  );

  const headerPayload: Array<{ range: string; values: string[][] }> = [];
  const expectedMap: Record<string, string[]> = {
    [SHEET_TABS.FECHAMENTO]: FECHAMENTO_HEADERS,
    [SHEET_TABS.LANCAMENTOS]: LANCAMENTOS_HEADERS,
    [SHEET_TABS.CONFIG]: CONFIG_HEADERS,
    [SHEET_TABS.LIXEIRA]: LIXEIRA_HEADERS,
    [SHEET_TABS.TOMBSTONES]: TOMBSTONES_HEADERS,
    [STRUCTURED_BACKUP_TABS.HISTORICO_FECHAMENTO]: HISTORICO_FECHAMENTO_HEADERS,
    [STRUCTURED_BACKUP_TABS.LANCAMENTOS_SAIDAS]: LANCAMENTOS_SAIDAS_HEADERS,
    [STRUCTURED_BACKUP_TABS.LANCAMENTOS_ENTRADAS]: LANCAMENTOS_ENTRADAS_HEADERS,
    [STRUCTURED_BACKUP_TABS.CONFIG_CARTOES_BACKUP]: CONFIG_CARTOES_BACKUP_HEADERS,
  };

  required.forEach((tab, idx) => {
    const row1 = existingHeaders.valueRanges?.[idx]?.values?.[0];
    if (!row1 || row1.length === 0) {
      headerPayload.push({
        range: `${tab}!A1`,
        values: [expectedMap[tab]],
      });
    }
  });

  if (headerPayload.length > 0) {
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: headerPayload,
        }),
      }
    );
  }
}

/**
 * Applies professional Google Sheets styling across all 4 tabs:
 * - Row 1 frozen with dark navy (#0F172A) background and bold white text
 * - Auto-filter enabled on all columns of Lancamentos_Contas and Fechamento_Mensal
 * - BRL currency formatting (R$ #,##0.00) on monetary columns and dd/mm/yyyy on date columns
 * - Light zebra striping (addBanding, guarded against existing bandedRanges)
 * - Auto column width sizing (autoResizeDimensions)
 */
export async function applyProfessionalSheetFormatting(
  accessToken: string,
  spreadsheetId: string
): Promise<void> {
  const meta = await googleFetch<{
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { columnCount?: number; rowCount?: number };
      };
      bandedRanges?: Array<{ bandedRangeId?: number }>;
    }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets(properties(sheetId,title,gridProperties(columnCount,rowCount)),bandedRanges(bandedRangeId))`,
    accessToken
  );

  const tabColumns: Record<string, number> = {
    [SHEET_TABS.FECHAMENTO]: FECHAMENTO_HEADERS.length,
    [SHEET_TABS.LANCAMENTOS]: LANCAMENTOS_HEADERS.length,
    [SHEET_TABS.CONFIG]: CONFIG_HEADERS.length,
    [SHEET_TABS.LIXEIRA]: LIXEIRA_HEADERS.length,
    [SHEET_TABS.TOMBSTONES]: TOMBSTONES_HEADERS.length,
  };

  const navyBg = { red: 15 / 255, green: 23 / 255, blue: 42 / 255 };
  const whiteColor = { red: 1, green: 1, blue: 1 };
  const zebraColor = { red: 248 / 255, green: 250 / 255, blue: 252 / 255 };

  const requests: Array<Record<string, unknown>> = [];

  for (const sheet of meta.sheets || []) {
    const title = sheet.properties?.title || '';
    const sheetId = sheet.properties?.sheetId;
    const colCount = tabColumns[title];
    if (sheetId === undefined || !colCount) continue;

    // 1. Freeze row 1
    requests.push({
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: { frozenRowCount: 1 },
        },
        fields: 'gridProperties.frozenRowCount',
      },
    });

    // 2. Dark navy header row with bold white text
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: colCount,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: navyBg,
            horizontalAlignment: 'LEFT',
            verticalAlignment: 'MIDDLE',
            textFormat: {
              foregroundColor: whiteColor,
              bold: true,
              fontSize: 10,
            },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,textFormat)',
      },
    });

    // 3. Comfortable header height (34px)
    requests.push({
      updateDimensionProperties: {
        range: {
          sheetId,
          dimension: 'ROWS',
          startIndex: 0,
          endIndex: 1,
        },
        properties: { pixelSize: 34 },
        fields: 'pixelSize',
      },
    });

    // 4. Light zebra striping (only add if sheet doesn't already have a bandedRange)
    if (!sheet.bandedRanges || sheet.bandedRanges.length === 0) {
      requests.push({
        addBanding: {
          bandedRange: {
            range: {
              sheetId,
              startRowIndex: 0,
              startColumnIndex: 0,
              endColumnIndex: colCount,
            },
            rowProperties: {
              headerColor: navyBg,
              firstBandColor: whiteColor,
              secondBandColor: zebraColor,
            },
          },
        },
      });
    }

    // 5. Auto-filter across ALL columns on Lancamentos_Contas & Fechamento_Mensal
    if (title === SHEET_TABS.LANCAMENTOS || title === SHEET_TABS.FECHAMENTO) {
      requests.push({
        setBasicFilter: {
          filter: {
            range: {
              sheetId,
              startRowIndex: 0,
              startColumnIndex: 0,
              endColumnIndex: colCount,
            },
          },
        },
      });
    }

    // 6. BRL Currency & dd/mm/yyyy Date number formatting per tab
    if (title === SHEET_TABS.LANCAMENTOS) {
      // Data (col A = 0) and Data Pagamento (col L = 11)
      requests.push(
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 1, startColumnIndex: 0, endColumnIndex: 1 },
            cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } } },
            fields: 'userEnteredFormat.numberFormat',
          },
        },
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 1, startColumnIndex: 11, endColumnIndex: 12 },
            cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } } },
            fields: 'userEnteredFormat.numberFormat',
          },
        },
        // Valor Previsto (col H = 7) & Valor Pago (col I = 8)
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 1, startColumnIndex: 7, endColumnIndex: 9 },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'CURRENCY', pattern: '"R$" #,##0.00' },
                horizontalAlignment: 'RIGHT',
              },
            },
            fields: 'userEnteredFormat(numberFormat,horizontalAlignment)',
          },
        }
      );
    } else if (title === SHEET_TABS.FECHAMENTO) {
      // Vendas Brutas, Líquido Recebido, Custo Franquia R$ (cols B..D = 1..4)
      requests.push(
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 1, startColumnIndex: 1, endColumnIndex: 4 },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'CURRENCY', pattern: '"R$" #,##0.00' },
                horizontalAlignment: 'RIGHT',
              },
            },
            fields: 'userEnteredFormat(numberFormat,horizontalAlignment)',
          },
        },
        // Custo Franquia % (col E = 4)
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 1, startColumnIndex: 4, endColumnIndex: 5 },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'NUMBER', pattern: '0.00"%"' },
                horizontalAlignment: 'RIGHT',
              },
            },
            fields: 'userEnteredFormat(numberFormat,horizontalAlignment)',
          },
        },
        // Total Contas/Fixos through Pró-labore Evandro 30% (cols F..O = 5..15)
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 1, startColumnIndex: 5, endColumnIndex: 15 },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'CURRENCY', pattern: '"R$" #,##0.00' },
                horizontalAlignment: 'RIGHT',
              },
            },
            fields: 'userEnteredFormat(numberFormat,horizontalAlignment)',
          },
        },
        // Outros Recebimentos (col S = 18)
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 1, startColumnIndex: 18, endColumnIndex: 19 },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'CURRENCY', pattern: '"R$" #,##0.00' },
                horizontalAlignment: 'RIGHT',
              },
            },
            fields: 'userEnteredFormat(numberFormat,horizontalAlignment)',
          },
        }
      );
    } else if (title === SHEET_TABS.LIXEIRA) {
      // Data (col D = 3) & Valor Previsto (col J = 9)
      requests.push(
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 1, startColumnIndex: 3, endColumnIndex: 4 },
            cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } } },
            fields: 'userEnteredFormat.numberFormat',
          },
        },
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 1, startColumnIndex: 9, endColumnIndex: 10 },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'CURRENCY', pattern: '"R$" #,##0.00' },
                horizontalAlignment: 'RIGHT',
              },
            },
            fields: 'userEnteredFormat(numberFormat,horizontalAlignment)',
          },
        }
      );
    }

    // 7. Auto column widths
    requests.push({
      autoResizeDimensions: {
        dimensions: {
          sheetId,
          dimension: 'COLUMNS',
          startIndex: 0,
          endIndex: colCount,
        },
      },
    });
  }

  if (requests.length > 0) {
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({ requests }),
      }
    );
  }
}

/**
 * Provisions folder "Gestão Minimercado InHouse" and spreadsheet "Controle Financeiro Minimercado InHouse"
 * in Google Drive with anti-duplication lock, without overwriting existing files.
 * If `preferredSpreadsheetId` is provided and still valid, reuses that linked spreadsheet.
 */
export async function ensureDriveSpreadsheet(
  accessToken: string,
  preferredSpreadsheetId?: string
): Promise<{
  folderId: string;
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl: string;
  createdNew: boolean;
}> {
  if (provisionInFlight) return provisionInFlight;

  provisionInFlight = (async () => {
    // 1. Honor explicitly connected spreadsheetId (or official v2 default spreadsheet) when valid and accessible
    const rawPreferred = (preferredSpreadsheetId || '').trim();
    const cleanPreferred =
      rawPreferred && !isLegacyMeuBolsoReference(rawPreferred)
        ? rawPreferred
        : DEFAULT_SPREADSHEET_ID;
    if (cleanPreferred) {
      const check = await verifySpreadsheetLink(accessToken, cleanPreferred);
      if (check.status === 'linked') {
        await ensureRequiredTabsAndHeaders(accessToken, check.spreadsheetId);
        await applyProfessionalSheetFormatting(accessToken, check.spreadsheetId).catch(() => {});
        return {
          folderId: check.folderId || '',
          spreadsheetId: check.spreadsheetId,
          spreadsheetName: check.spreadsheetName || SPREADSHEET_NAME,
          spreadsheetUrl: check.spreadsheetUrl,
          createdNew: false,
        };
      }
    }

    const folderId = await findOrCreateDriveFolder(accessToken);
    const existing = await findExistingSpreadsheet(accessToken, folderId);

    if (existing) {
      await ensureRequiredTabsAndHeaders(accessToken, existing.id);
      await applyProfessionalSheetFormatting(accessToken, existing.id).catch(() => {});
      return {
        folderId: existing.parents?.[0] || folderId,
        spreadsheetId: existing.id,
        spreadsheetName: existing.name || SPREADSHEET_NAME,
        spreadsheetUrl: existing.webViewLink || buildSpreadsheetOpenUrl(existing.id),
        createdNew: false,
      };
    }

    // Create new spreadsheet directly inside the folder via Drive API, then add 4 tabs via Sheets API
    const createdFile = await googleFetch<{ id: string; webViewLink?: string }>(
      'https://www.googleapis.com/drive/v3/files?fields=id,webViewLink',
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          name: SPREADSHEET_NAME,
          mimeType: 'application/vnd.google-apps.spreadsheet',
          parents: [folderId],
        }),
      }
    );

    // Rename default first sheet to Fechamento_Mensal and create the other 3 tabs
    const meta = await googleFetch<{
      sheets?: Array<{ properties?: { sheetId?: number } }>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${createdFile.id}?fields=sheets.properties.sheetId`,
      accessToken
    );

    const firstSheetId = meta.sheets?.[0]?.properties?.sheetId ?? 0;

    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${createdFile.id}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              updateSheetProperties: {
                properties: { sheetId: firstSheetId, title: SHEET_TABS.FECHAMENTO },
                fields: 'title',
              },
            },
            { addSheet: { properties: { title: SHEET_TABS.LANCAMENTOS } } },
            { addSheet: { properties: { title: SHEET_TABS.CONFIG } } },
            { addSheet: { properties: { title: SHEET_TABS.LIXEIRA } } },
            { addSheet: { properties: { title: SHEET_TABS.TOMBSTONES } } },
          ],
        }),
      }
    );

    await ensureRequiredTabsAndHeaders(accessToken, createdFile.id);
    await applyProfessionalSheetFormatting(accessToken, createdFile.id).catch(() => {});

    return {
      folderId,
      spreadsheetId: createdFile.id,
      spreadsheetName: SPREADSHEET_NAME,
      spreadsheetUrl: createdFile.webViewLink || buildSpreadsheetOpenUrl(createdFile.id),
      createdNew: true,
    };
  })();

  try {
    return await provisionInFlight;
  } finally {
    provisionInFlight = null;
  }
}

/**
 * Verifies a chosen spreadsheet (by ID or full Google Sheets URL), prepares its required tabs
 * without overwriting data, and returns the resolved metadata.
 */
export async function connectExistingSpreadsheet(
  accessToken: string,
  idOrUrl: string
): Promise<SpreadsheetVerificationResult> {
  const extracted = extractSpreadsheetIdFromInput(idOrUrl);
  if (!extracted) {
    return {
      status: 'not_found',
      spreadsheetId: '',
      spreadsheetUrl: '',
      message: 'Informe um ID válido ou a URL completa da planilha do Google Sheets.',
    };
  }

  const check = await verifySpreadsheetLink(accessToken, extracted);
  if (check.status !== 'linked') {
    return check;
  }

  try {
    await ensureRequiredTabsAndHeaders(accessToken, check.spreadsheetId);
    await applyProfessionalSheetFormatting(accessToken, check.spreadsheetId).catch(() => {});
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    return {
      ...check,
      status: 'no_permission',
      message:
        'A planilha foi localizada, mas esta conta Google não tem permissão de edição nela.',
    };
  }

  return check;
}

function parseInstallmentPair(raw: string): { current: number; total: number } {
  const m = /(\d{1,2})\s*\/\s*(\d{1,2})/.exec(raw || '');
  if (!m) return { current: 1, total: 1 };
  const current = Math.max(1, Number.parseInt(m[1], 10));
  const total = Math.max(current, Math.min(24, Number.parseInt(m[2], 10)));
  return { current, total };
}

function parseCardOrPayment(
  rawTipo: string,
  rawMeio: string
): {
  kind: FinanceTransaction['kind'];
  sheetType: SheetExpenseType;
  cardName?: CardName;
  paymentMethod: PaymentMethod;
} {
  const tipo = (rawTipo || '').trim();
  const meio = (rawMeio || '').trim();

  const matchedCard = CARD_OPTIONS.find(
    (c) => c.toLowerCase() === meio.toLowerCase() || meio.toLowerCase().includes(c.toLowerCase())
  );

  if (tipo.toLowerCase().includes('combust')) {
    const pm: PaymentMethod = matchedCard
      ? 'Crédito'
      : meio.toLowerCase().includes('dinheiro')
        ? 'Dinheiro'
        : meio.toLowerCase().includes('déb') || meio.toLowerCase().includes('deb')
          ? 'Débito'
          : 'Pix';
    return {
      kind: 'combustivel',
      sheetType: 'Combustível',
      cardName: matchedCard,
      paymentMethod: pm,
    };
  }

  if (tipo.toLowerCase().includes('cart') || matchedCard) {
    return {
      kind: 'cartao',
      sheetType: 'Cartão',
      cardName: matchedCard || meio || 'Cartão Atacadão',
      paymentMethod: 'Crédito',
    };
  }

  const billMethod: BillPaymentMethod = meio.toLowerCase().includes('boleto')
    ? 'Boleto'
    : meio.toLowerCase().includes('dinheiro')
      ? 'Dinheiro'
      : meio.toLowerCase().includes('déb') || meio.toLowerCase().includes('deb')
        ? 'Débito'
        : 'Pix';

  const sheetType: SheetExpenseType =
    tipo === 'Boleto' || tipo === 'Fixo' || tipo === 'Variável'
      ? tipo
      : billMethod === 'Boleto'
        ? 'Boleto'
        : 'Fixo';

  return {
    kind: 'fixo',
    sheetType,
    paymentMethod: billMethod,
  };
}

/**
 * Pulls legacy tabs + structured tabs (`Historico_Fechamento`, `Lancamentos_Saidas`, `Lancamentos_Entradas`)
 * from Google Sheets.
 * - By default merges non-destructively into LocalFinanceDB.
 * - When `options.overwriteLocal` is true, replaces local cache with spreadsheet data.
 * - When `options.preserveLockedLocalCycles` is also true, locally locked cycles that already hold local
 *   data (e.g. Dezembro 2026) are NEVER erased; instead, local entries are preserved and returned in
 *   `preservedLockedConflicts` so the user sees a side-by-side conflict/comparison alert.
 */
export async function pullFromGoogleSheets(
  accessToken: string,
  spreadsheetId: string,
  localDb: LocalFinanceDB,
  options?: { overwriteLocal?: boolean; preserveLockedLocalCycles?: boolean }
): Promise<{
  mergedDb: LocalFinanceDB;
  importedCounts: {
    lancamentos: number;
    fechamentos: number;
    lixeira: number;
    historicoFechamento: number;
  };
  preservedLockedConflicts: LockedCycleImportConflict[];
  remoteSyncVersion?: RemoteSyncVersionMeta;
  tombstonedSkippedCount: number;
}> {
  const overwriteLocal = Boolean(options?.overwriteLocal);
  const preserveLockedLocalCycles = Boolean(options?.preserveLockedLocalCycles);
  const ranges = [
    `${SHEET_TABS.FECHAMENTO}!A2:T500`,
    `${SHEET_TABS.LANCAMENTOS}!A1:P5000`,
    `${SHEET_TABS.CONFIG}!A2:F1000`,
    `${SHEET_TABS.LIXEIRA}!A2:K1000`,
  ];
  const qs = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
  const data = await googleFetch<{
    valueRanges?: Array<{ values?: string[][] }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${qs}`,
    accessToken
  );

  const fechamentoRows = data.valueRanges?.[0]?.values || [];
  const rawLancamentos = data.valueRanges?.[1]?.values || [];
  const configRows = data.valueRanges?.[2]?.values || [];
  const lixeiraRows = data.valueRanges?.[3]?.values || [];

  // Fetch Historico_Fechamento, Tombstones, Lancamentos_Saidas & Lancamentos_Entradas when present
  const normTabTitle = (t: string) =>
    (t || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_');

  let rawHistoricoRows: string[][] = [];
  let rawStructuredSaidasRows: string[][] = [];
  let rawStructuredEntradasRows: string[][] = [];
  let rawTombstonesRows: string[][] = [];

  try {
    const meta = await googleFetch<{
      sheets?: Array<{ properties?: { title?: string } }>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title`,
      accessToken
    );
    const allTitles = (meta.sheets || [])
      .map((s) => s.properties?.title || '')
      .filter(Boolean);

    const histTitle =
      allTitles.find((t) => normTabTitle(t) === 'historico_fechamento') ||
      allTitles.find(
        (t) => normTabTitle(t).includes('historico') && normTabTitle(t).includes('fechamento')
      );
    const saidasTitle = allTitles.find((t) => normTabTitle(t) === 'lancamentos_saidas');
    const entradasTitle = allTitles.find((t) => normTabTitle(t) === 'lancamentos_entradas');
    const tombstonesTitle = allTitles.find((t) => normTabTitle(t) === 'tombstones');

    const extraRanges: Array<{
      key: 'hist' | 'saidas' | 'entradas' | 'tombstones';
      range: string;
    }> = [];
    if (histTitle) extraRanges.push({ key: 'hist', range: `'${histTitle.replace(/'/g, "''")}'!A1:Z5000` });
    if (saidasTitle) extraRanges.push({ key: 'saidas', range: `'${saidasTitle.replace(/'/g, "''")}'!A1:O10000` });
    if (entradasTitle) extraRanges.push({ key: 'entradas', range: `'${entradasTitle.replace(/'/g, "''")}'!A1:L5000` });
    if (tombstonesTitle) extraRanges.push({ key: 'tombstones', range: `'${tombstonesTitle.replace(/'/g, "''")}'!A2:F5000` });

    if (extraRanges.length > 0) {
      const extraQs = extraRanges.map((r) => `ranges=${encodeURIComponent(r.range)}`).join('&');
      const extraData = await googleFetch<{
        valueRanges?: Array<{ values?: string[][] }>;
      }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${extraQs}`,
        accessToken
      );
      extraRanges.forEach((item, idx) => {
        const vals = extraData.valueRanges?.[idx]?.values || [];
        if (item.key === 'hist') rawHistoricoRows = vals;
        if (item.key === 'saidas') rawStructuredSaidasRows = vals;
        if (item.key === 'entradas') rawStructuredEntradasRows = vals;
        if (item.key === 'tombstones') rawTombstonesRows = vals;
      });
    }
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    // Direct fallback read for Historico_Fechamento if metadata lookup failed
    try {
      const histData = await googleFetch<{ values?: string[][] }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
          `${STRUCTURED_BACKUP_TABS.HISTORICO_FECHAMENTO}!A1:Z5000`
        )}`,
        accessToken
      );
      rawHistoricoRows = histData.values || [];
    } catch {
      rawHistoricoRows = [];
    }
  }

  // Parse remote Tombstones tab and merge with local Tombstones
  const remoteTombstones: SyncTombstone[] = [];
  for (const row of rawTombstonesRows) {
    const id = (row[0] || '').trim();
    const canonicalKey = (row[1] || '').trim();
    const cycleKey = (row[2] || '').trim().replace(/^'/, '');
    const deletedAt = (row[3] || '').trim();
    const deviceId = (row[4] || 'DEV-REMOTE').trim();
    const rawEntity = (row[5] || '').trim().toLowerCase();
    if ((!id && !canonicalKey) || !deletedAt) continue;
    remoteTombstones.push({
      id,
      canonicalKey,
      cycleKey,
      deletedAt,
      deviceId,
      entityType: rawEntity === 'transfer' ? 'transfer' : 'transaction',
    });
  }
  const mergedTombstones = mergeTombstones(localDb.tombstones || [], remoteTombstones);
  let tombstonedSkippedCount = 0;

  // Detect whether Lancamentos_Contas uses the new 16-col schema (with Categoria at index 3)
  const lancamentoHeader = rawLancamentos[0] || [];
  const hasCategoryCol = (lancamentoHeader[3] || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .includes('categoria');
  const lancamentoRows = rawLancamentos.slice(1);

  // 1. Merge or Replace Fechamento_Mensal
  const mergedClosings: Record<string, MonthlyClosingRecord> = overwriteLocal
    ? {}
    : { ...localDb.monthlyClosings };
  let fechamentoCount = 0;
  for (const row of fechamentoRows) {
    const comp = (row[0] || '').trim();
    if (!/^\d{4}-\d{2}$/.test(comp)) continue;
    fechamentoCount += 1;
    const grossSales = parseBRL(row[1]);
    const netReceived = parseBRL(row[2]);
    const franchiseCostBRL = parseBRL(row[3]);
    const franchiseCostPct = parseBRL(row[4]);
    const totalBillsFixed = parseBRL(row[5]);
    const totalCards = parseBRL(row[6]);
    const fuelTotal = parseBRL(row[7]);
    const totalRecoveredByZeu = parseBRL(row[8]);
    const zeuCommission20 = parseBRL(row[9]);
    const restock50 = parseBRL(row[10]);
    const surplus30 = parseBRL(row[11]);
    const zeuMonitoringAmount = parseBRL(row[12]);
    const netProfit = parseBRL(row[13]);
    const evandroProLabore30 = parseBRL(row[14]);
    const rawStatus = (row[15] || '').trim();
    const status: ClosingStatus =
      rawStatus === 'Aberto'
        ? 'Aberto'
        : rawStatus === 'Conferido'
          ? 'Conferido'
          : 'Fechado';
    const otherReceiptsTotal = parseBRL(row[18]);
    const rawSalesComp = (row[19] || '').trim().replace(/^'/, '');

    mergedClosings[comp] = {
      competencia: comp,
      salesCompetencia: /^\d{4}-\d{2}$/.test(rawSalesComp)
        ? rawSalesComp
        : mergedClosings[comp]?.salesCompetencia,
      grossSales,
      netReceived,
      franchiseCostBRL,
      franchiseCostPct,
      expectedRetentionPct: mergedClosings[comp]?.expectedRetentionPct ?? 18,
      otherReceipts: mergedClosings[comp]?.otherReceipts ?? [],
      otherReceiptsTotal:
        otherReceiptsTotal > 0
          ? Number(otherReceiptsTotal.toFixed(2))
          : mergedClosings[comp]?.otherReceiptsTotal ?? 0,
      totalBillsFixed,
      totalCards,
      fuelTotal,
      extraRecoveredByZeu: mergedClosings[comp]?.extraRecoveredByZeu ?? totalRecoveredByZeu,
      totalRecoveredByZeu,
      zeuCommission20,
      restock50,
      surplus30,
      zeuMonitoringAmount,
      netProfit,
      evandroProLabore30,
      status,
      notes: row[16] || undefined,
      closedAt: row[17] || new Date().toISOString(),
    };
  }

  // 2. Merge or Replace Lancamentos_Contas (Tombstones anti-zombie + normalized canonical Upsert)
  const deletedTxIdSet = !overwriteLocal
    ? new Set(localDb.pendingDeletedTransactionIds || [])
    : new Set<string>();
  const deletedCanonSet = !overwriteLocal
    ? new Set(localDb.pendingDeletedCanonicalKeys || [])
    : new Set<string>();
  const deletedTransferIdSet = !overwriteLocal
    ? new Set(localDb.pendingDeletedTransferIds || [])
    : new Set<string>();

  const txList: FinanceTransaction[] = [];
  if (!overwriteLocal) {
    for (const tx of localDb.transactions) {
      // Discard local rows that were tombstoned on another device (with deletedAt >= local updatedAt)
      if (isTransactionTombstoned(tx, mergedTombstones)) {
        tombstonedSkippedCount += 1;
        continue;
      }
      txList.push(tx);
    }
  }

  let remoteTxCount = 0;
  const colOff = hasCategoryCol ? 1 : 0;

  for (const row of lancamentoRows) {
    const dateISO = normalizeToISODate(row[0]);
    const comp = (row[1] || '').trim() || dateISO.slice(0, 7);
    const rawCategory = hasCategoryCol ? (row[3] || '').trim() : '';
    const rawDescription = (row[3 + colOff] || '').trim();
    const descNorm = normalizeLeneToZeuText(rawDescription);
    const description = descNorm.normalized;
    const expectedAmount = parseBRL(row[6 + colOff]);
    if (!description || !comp || expectedAmount <= 0) continue;

    remoteTxCount += 1;
    const id = (row[11 + colOff] || '').trim() || generateId('SH');
    const groupId = (row[12 + colOff] || '').trim() || id;
    const parsed = parseCardOrPayment(row[2] || '', row[4 + colOff] || '');
    const inst = parseInstallmentPair(row[5 + colOff] || '1/1');
    const paidAmount = parseBRL(row[7 + colOff]);
    const statusStr = (row[8 + colOff] || '').trim().toLowerCase();
    const checked = statusStr === 'pago' || statusStr === 'conferido';
    const mappedTaxonomy = mapLegacyCategoryToTaxonomy(
      rawCategory,
      undefined,
      description,
      parsed.kind,
      localDb.categories
    );
    const inferredZeuType = inferZeuLineType({
      description,
      subcategory: mappedTaxonomy.subcategory,
    });
    const rawCheckedAt = (row[10 + colOff] || '').trim();
    const resolvedDate = dateISO || `${comp}-01`;
    const rawOriginCell = (row[14 + colOff] || '').trim();
    const rawOriginNorm = rawOriginCell
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const isImportSource = rawOriginNorm === 'import' || rawOriginNorm.includes('fatura');

    const canonicalKey = buildCanonicalKey({
      cardName: parsed.kind === 'cartao' ? parsed.cardName || 'cartao' : parsed.paymentMethod,
      competencia: comp,
      description,
      installmentNumber: inst.current,
      totalInstallments: inst.total,
      amount: expectedAmount,
      purchaseDate: resolvedDate,
      tipoLinhaZeu: inferredZeuType || undefined,
      repasseZeuId: inferredZeuType ? `ZEU-${comp}` : undefined,
    });

    const candidateTx: FinanceTransaction = {
      id,
      groupId,
      kind: parsed.kind,
      sheetType: parsed.sheetType,
      category: mappedTaxonomy.category,
      subcategory: mappedTaxonomy.subcategory,
      cardName: parsed.cardName,
      paymentMethod: parsed.paymentMethod,
      boletoPixType:
        parsed.kind === 'fixo'
          ? parsed.paymentMethod === 'Boleto'
            ? 'Boleto'
            : 'Pix'
          : undefined,
      dueDate: parsed.kind === 'fixo' ? resolvedDate : undefined,
      description,
      originalDescriptionAudit: descNorm.originalAudit,
      tipoLinhaZeu: inferredZeuType || undefined,
      repasseZeuId: inferredZeuType ? `ZEU-${comp}` : undefined,
      purchaseDate: resolvedDate,
      competencia: comp,
      amount: Number(expectedAmount.toFixed(2)),
      paidAmount: Number((paidAmount > 0 ? paidAmount : checked ? expectedAmount : 0).toFixed(2)),
      totalPurchaseAmount: Number((expectedAmount * inst.total).toFixed(2)),
      installmentNumber: inst.current,
      totalInstallments: inst.total,
      isRecurring: (row[13 + colOff] || '').trim().toLowerCase() === 'sim',
      checked,
      projectedStatus: statusStr.includes('previsto') ? 'Previsto' : 'Realizado',
      checkedAt: rawCheckedAt ? normalizeToISODate(rawCheckedAt) || rawCheckedAt : undefined,
      createdBy: (row[9 + colOff] || '').trim() || undefined,
      source: isImportSource ? 'import' : 'sheets',
      origemLancamento: isImportSource ? 'fatura_importada' : undefined,
      origem: isImportSource ? 'importado_fatura' : 'planilha',
      captureOrigin: (() => {
        if (rawOriginNorm === 'foto') return 'foto' as const;
        if (rawOriginNorm === 'audio') return 'audio' as const;
        return undefined;
      })(),
      fingerprint: canonicalKey,
    };

    // Enforce Picolé seasonal invariant (never recurring)
    if (isPicoleSeasonalTransaction(candidateTx)) {
      candidateTx.isRecurring = false;
    }

    // Respect Tombstones & legacy pending deletion sets so deleted rows NEVER rehydrate ("zombie effect")
    if (
      deletedTxIdSet.has(id) ||
      deletedCanonSet.has(canonicalKey) ||
      isTransactionTombstoned(candidateTx, mergedTombstones)
    ) {
      tombstonedSkippedCount += 1;
      continue;
    }

    // Normalized canonical Upsert: on collision, merge metadata (prioritizing Pago & fatura_importada) instead of inserting duplicate
    const collisionIdx = findCanonicalCollisionIndex(candidateTx, txList);
    if (collisionIdx !== -1) {
      txList[collisionIdx] = mergeCollidingTransactions(txList[collisionIdx], candidateTx);
    } else {
      txList.push(candidateTx);
    }
  }

  const txById = new Map<string, FinanceTransaction>();
  const txIdByCanonical = new Map<string, string>();
  for (const tx of txList) {
    txById.set(tx.id, tx);
    txIdByCanonical.set(getTransactionCanonicalKey(tx), tx.id);
  }

  // 3. Merge Config_Usuarios (users, cards, card cycles, Shoppbud trackers, default monthly fixed expenses, quick shortcuts)
  const remoteUsers: AuthorizedUser[] = [];
  const remoteCards: CreditCardConfig[] = [];
  const mergedCardCycles: Record<string, CardCycleSettings> = {
    ...localDb.cardCycles,
  };
  const remoteShoppbud: Record<string, ShoppbudTracker> = overwriteLocal
    ? {}
    : { ...(localDb.shoppbudByMonth || {}) };
  const remoteTemplates: MonthlyPaymentTemplateItem[] = [];
  const remoteZeuRecoveries: CustomerRecoveryEntry[] = [];
  const remoteQuickSuggestions: string[] = [];
  const remoteCategories: CategoryConfig[] = [];
  const remoteCheckpoints: CashflowCheckpoint[] = [];
  const remoteInterTransfers: InterTransferEntry[] = [];
  const remoteReportSnapshots: Record<string, EvandroReportSnapshot> = overwriteLocal
    ? {}
    : { ...(localDb.reportSnapshots || {}) };
  const remoteLockedCycles: Record<string, { lockedAt: string; lockedBy: string }> = overwriteLocal
    ? {}
    : { ...(localDb.lockedCycles || {}) };
  const remoteRecurringRules: RecurringExpenseRule[] = [];
  const remoteSimulationByCycle: Record<string, CycleSimulationState> = {};
  for (const [cid, sim] of Object.entries(localDb.simulationByCycle || {})) {
    remoteSimulationByCycle[cid] = {
      ...sim,
      grossSalesRecords: [...(sim.grossSalesRecords || [])],
      zeuReceipts: [...(sim.zeuReceipts || [])],
    };
  }
  // Also preserve any locally cached offline grossSales/Zeu entries that haven't hit cloud yet
  try {
    const offlineSales = loadGrossSalesStore();
    for (const [cid, recs] of Object.entries(offlineSales.recordsByCycle || {})) {
      if (!/^\d{4}-\d{2}$/.test(cid) || !Array.isArray(recs) || recs.length === 0) continue;
      const existing = remoteSimulationByCycle[cid];
      const byId = new Map<string, CycleSimulationState['grossSalesRecords'][number]>();
      for (const r of existing?.grossSalesRecords || []) byId.set(r.id, r);
      for (const r of recs) {
        const prev = byId.get(r.id);
        if (!prev || (Date.parse(r.updatedAt) || 0) >= (Date.parse(prev.updatedAt) || 0)) {
          byId.set(r.id, r);
        }
      }
      const mergedRecs = Array.from(byId.values()).sort(
        (a, b) =>
          b.referenceDate.localeCompare(a.referenceDate) ||
          b.updatedAt.localeCompare(a.updatedAt)
      );
      remoteSimulationByCycle[cid] = {
        cycleId: cid,
        grossSalesRecords: mergedRecs,
        reserveTargetBRL:
          existing?.reserveTargetBRL ?? offlineSales.settings.reserveTargetBRLByCycle?.[cid] ?? 0,
        zeuReceipts: existing?.zeuReceipts || [],
        includeZeuInProjection: existing?.includeZeuInProjection ?? true,
        includeZeuFixedBase: existing?.includeZeuFixedBase ?? true,
        updatedAt: existing?.updatedAt || mergedRecs[0]?.updatedAt || new Date().toISOString(),
        updatedBy: existing?.updatedBy || mergedRecs[0]?.updatedByEmail,
      };
    }
    const offlineZeu = loadZeuReceiptsSimStore();
    for (const [cid, zItems] of Object.entries(offlineZeu.itemsByCycle || {})) {
      if (!/^\d{4}-\d{2}$/.test(cid) || !Array.isArray(zItems) || zItems.length === 0) continue;
      const existing = remoteSimulationByCycle[cid];
      const byId = new Map<string, CycleSimulationState['zeuReceipts'][number]>();
      for (const z of existing?.zeuReceipts || []) byId.set(z.id, z);
      for (const z of zItems) {
        const prev = byId.get(z.id);
        if (!prev || (Date.parse(z.updatedAt) || 0) >= (Date.parse(prev.updatedAt) || 0)) {
          byId.set(z.id, z);
        }
      }
      const mergedZeu = Array.from(byId.values()).sort(
        (a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt)
      );
      remoteSimulationByCycle[cid] = {
        cycleId: cid,
        grossSalesRecords: existing?.grossSalesRecords || [],
        reserveTargetBRL: existing?.reserveTargetBRL ?? 0,
        zeuReceipts: mergedZeu,
        includeZeuInProjection: existing?.includeZeuInProjection ?? offlineZeu.includeZeuInProjection,
        includeZeuFixedBase: existing?.includeZeuFixedBase ?? offlineZeu.includeZeuFixedBase,
        updatedAt: existing?.updatedAt || mergedZeu[0]?.updatedAt || new Date().toISOString(),
        updatedBy: existing?.updatedBy || mergedZeu[0]?.updatedByEmail,
      };
    }
  } catch {
    // Non-fatal in non-browser contexts
  }
  let remoteSimulationSettings: SimulationCloudSettings | undefined = localDb.simulationSettings;
  let remoteActiveCycleId: string | undefined = localDb.activeCycleId;
  const remoteInvoiceReconByCycle: Record<string, InvoiceReconciliationRecord[]> = overwriteLocal
    ? {}
    : Object.fromEntries(
        Object.entries(localDb.invoiceReconciliationByCycle || {}).map(([k, v]) => [k, [...v]])
      );
  let remoteSyncVersion: RemoteSyncVersionMeta | undefined;

  for (const row of configRows) {
    const section = (row[0] || '').trim().toUpperCase();
    if (section === 'USUARIO') {
      const email = (row[1] || '').trim().toLowerCase();
      if (!email.includes('@')) continue;
      const rawRoleField = (row[2] || '').trim().toLowerCase();
      const [rolePart, statusPart] = rawRoleField.split('|');
      const role = rolePart === 'master' ? 'master' : 'secundario';
      const active = role === 'master' ? true : statusPart !== 'inativo';
      const name = (row[3] || email).trim();
      const id = (row[4] || generateId('USR')).trim();
      remoteUsers.push({
        id,
        name,
        email,
        role,
        active,
        addedAt: (row[5] || new Date().toISOString()).trim(),
      });
    } else if (section === 'CARTAO') {
      const cardName = (row[1] || '').trim();
      if (!cardName) continue;
      const fallbackDef =
        DEFAULT_CARDS.find((c) => c.name.toLowerCase() === cardName.toLowerCase()) ||
        (localDb.cards || []).find((c) => c.name.toLowerCase() === cardName.toLowerCase());
      const closingDay = clampDay(row[2], fallbackDef?.closingDay ?? 10);
      const dueDay = clampDay(row[3], fallbackDef?.dueDay ?? 20);
      const [rawBrand, rawLimit, rawMode, rawArchived] = (row[4] || '').split('|');
      const [rawId, rawShortLabel] = (row[5] || '').split('|');

      mergedCardCycles[cardName] = { closingDay, dueDay };
      const parsedLimit = rawLimit ? parseBRL(rawLimit) : fallbackDef?.limit ?? 3000;
      remoteCards.push({
        id: (rawId || fallbackDef?.id || generateId('CARD')).trim(),
        name: cardName,
        shortLabel: (rawShortLabel || fallbackDef?.shortLabel || '').trim() || undefined,
        brand: ((rawBrand || fallbackDef?.brand || 'Mastercard').trim() || 'Mastercard') as CardBrand,
        closingDay,
        dueDay,
        limit: Number.isFinite(parsedLimit) && parsedLimit >= 0 ? parsedLimit : 3000,
        mode:
          rawMode === 'separado' || (!rawMode && fallbackDef?.mode === 'separado')
            ? 'separado'
            : 'consolidado',
        archived: rawArchived === 'arquivado',
        color: fallbackDef?.color,
      });
    } else if (section === 'TETO_SHOPPBUD') {
      const comp = (row[1] || '').trim().replace(/^'/, '');
      if (!/^\d{4}-\d{2}$/.test(comp)) continue;
      const accumulatedSales = parseBRL(row[2]);
      const updatedUntilDay = clampDay(row[3], 1);
      const rawManual = (row[4] || '').trim();
      const manualBudgetLimit = rawManual !== '' ? parseBRL(rawManual) : null;
      const rawMargin = (row[5] || '').trim();
      const safetyMarginPct = rawMargin !== '' ? parseBRL(rawMargin) : 10;
      remoteShoppbud[comp] = {
        competencia: comp,
        accumulatedSales,
        updatedUntilDay,
        manualBudgetLimit,
        safetyMarginPct,
        updatedAt: new Date().toISOString(),
      };
    } else if (section === 'FIXO_PADRAO') {
      const id = (row[1] || '').trim();
      const name = normalizeZeuShortcutLabel(row[2] || '');
      if (!id || !name) continue;
      const defaultExpected = parseBRL(row[3]);
      const autoSource = (row[4] || 'manual') as MonthlyPaymentTemplateItem['autoSource'];
      const category = (row[5] || 'fixo') as MonthlyPaymentTemplateItem['category'];
      remoteTemplates.push({
        id,
        name,
        defaultExpected: Number(defaultExpected.toFixed(2)),
        autoSource,
        category,
        isZeuProLabore:
          id === 'tpl-zeu-monitoramento' ||
          name.toLowerCase().includes('pró-labore zeu') ||
          name.toLowerCase().includes('monitoramento'),
      });
    } else if (section === 'ATALHO_FIXO') {
      const label = normalizeZeuShortcutLabel(row[1] || '');
      if (label) remoteQuickSuggestions.push(label);
    } else if (section === 'ZEU_RECUPERACAO') {
      const id = (row[1] || '').trim();
      const [compPart, datePart] = (row[2] || '').split('|');
      const amount = parseBRL(row[3]);
      if (!id || amount <= 0) continue;
      const status = (row[4] || '').trim().toLowerCase() === 'pendente' ? 'pendente' : 'recuperado';
      const [customerName, note, recoveredAt] = (row[5] || '').split('|');
      const cleanDate = normalizeToISODate(datePart) || `${(compPart || '2026-01').trim()}-01`;
      const cleanComp = /^\d{4}-\d{2}$/.test((compPart || '').trim())
        ? (compPart || '').trim()
        : cleanDate.slice(0, 7);
      remoteZeuRecoveries.push({
        id,
        competencia: cleanComp,
        date: cleanDate,
        amount: Number(amount.toFixed(2)),
        status,
        customerName: (customerName || '').trim() || undefined,
        note: (note || '').trim() || undefined,
        recoveredAt: (recoveredAt || '').trim() || undefined,
      });
    } else if (section === 'OUTRO_RECEBIMENTO') {
      const comp = (row[1] || '').trim().replace(/^'/, '');
      const id = (row[2] || '').trim();
      const label = (row[3] || '').trim();
      const amount = parseBRL(row[4]);
      const date = normalizeToISODate(row[5]) || `${comp || '2026-01'}-01`;
      if (!/^\d{4}-\d{2}$/.test(comp) || !id || !label || amount <= 0) continue;
      if (mergedClosings[comp]) {
        const existingList = mergedClosings[comp].otherReceipts || [];
        if (!existingList.some((x) => x.id === id)) {
          const nextList: CycleOtherReceipt[] = [
            ...existingList,
            { id, label, amount: Number(amount.toFixed(2)), date },
          ];
          mergedClosings[comp] = {
            ...mergedClosings[comp],
            otherReceipts: nextList,
            otherReceiptsTotal: Number(
              nextList.reduce((acc, item) => acc + item.amount, 0).toFixed(2)
            ),
          };
        }
      }
    } else if (section === 'CATEGORIA') {
      const id = (row[1] || '').trim() || generateId('CAT');
      const name = (row[2] || '').trim();
      if (!name) continue;
      const subcategories = (row[3] || '')
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      const consumesRestockCeiling = (row[4] || '').trim().toLowerCase() === 'sim';
      const note = (row[5] || '').trim() || undefined;
      remoteCategories.push({
        id,
        name,
        subcategories,
        consumesRestockCeiling,
        isSystem: false,
        note,
      });
    } else if (section === 'CHECKPOINT') {
      const id = (row[1] || '').trim() || generateId('CHK');
      const [compPart, recAtPart] = (row[2] || '').replace(/^'/, '').split('|');
      const comp = (compPart || '').trim();
      if (!/^\d{4}-\d{2}$/.test(comp)) continue;
      const gross = parseBRL(row[3]);
      const avail = parseBRL(row[4]);
      const [pagbankRaw, recordedByRaw] = (row[5] || '').split('|');
      const pagbank = parseBRL(pagbankRaw);
      const totalNetCycle = Number((avail + pagbank).toFixed(2));
      // Pure Shoppbud retention: 1 - (availableShoppbud / grossSalesShoppbud)
      const retentionAmount = Number(Math.max(0, gross - avail).toFixed(2));
      const retentionPct =
        gross > 0 ? Number(((1 - avail / gross) * 100).toFixed(2)) : 0;
      remoteCheckpoints.push({
        id,
        competencia: comp,
        recordedAt: (recAtPart || new Date().toISOString()).trim(),
        grossSalesShoppbud: Number(gross.toFixed(2)),
        availableShoppbud: Number(avail.toFixed(2)),
        pagbankBalance: Number(pagbank.toFixed(2)),
        totalNetCycle,
        retentionAmount,
        retentionPct,
        recordedBy: (recordedByRaw || '').trim() || undefined,
      });
    } else if (section === 'ENTRADA_INTER') {
      const id = (row[1] || '').trim() || generateId('TRF');
      const [compPart, datePart] = (row[2] || '').replace(/^'/, '').split('|');
      const comp = (compPart || '').trim();
      const rawOrigin = (row[3] || '').trim();
      const grossAmount = parseBRL(row[4]);
      if (!/^\d{4}-\d{2}$/.test(comp) || grossAmount <= 0) continue;
      const origin: InterTransferOrigin =
        rawOrigin === 'PWA InHouse -> Inter' ||
        rawOrigin === 'Shoppbud -> Inter' ||
        rawOrigin === 'Zeu -> Inter' ||
        rawOrigin === 'PagBank -> Inter'
          ? rawOrigin
          : 'PagBank -> Inter';
      const [notePart, createdByPart, updatedAtPart, statusPart, confirmedAtPart, confirmedByPart] =
        (row[5] || '').split('|');
      const status = statusPart === 'pendente' ? 'pendente' : 'confirmada';
      remoteInterTransfers.push({
        id,
        competencia: comp,
        date: normalizeToISODate(datePart) || `${comp}-01`,
        origin,
        grossAmount: Number(grossAmount.toFixed(2)),
        status,
        confirmedAt: (confirmedAtPart || '').trim() || undefined,
        confirmedBy: (confirmedByPart || '').trim() || undefined,
        note: (notePart || '').trim() || undefined,
        createdBy: (createdByPart || '').trim() || undefined,
        updatedAt: (updatedAtPart || '').trim() || undefined,
      });
    } else if (section === 'RELATORIO_EVANDRO') {
      const comp = (row[1] || '').trim().replace(/^'/, '');
      const jsonPayload = (row[4] || '').trim();
      if (!/^\d{4}-\d{2}$/.test(comp) || !jsonPayload) continue;
      try {
        const parsedSnap = JSON.parse(jsonPayload) as EvandroReportSnapshot;
        if (parsedSnap && parsedSnap.competencia === comp) {
          remoteReportSnapshots[comp] = parsedSnap;
        }
      } catch {
        // Ignore malformed snapshot JSON
      }
    } else if (section === 'CICLO_TRAVADO') {
      const comp = (row[1] || '').trim().replace(/^'/, '');
      if (!/^\d{4}-\d{2}$/.test(comp)) continue;
      remoteLockedCycles[comp] = {
        lockedAt: (row[2] || new Date().toISOString()).trim(),
        lockedBy: (row[3] || '').trim() || localDb.masterEmail,
      };
    } else if (section === 'RECORRENCIA') {
      const ruleId = (row[1] || '').trim();
      const jsonPayload = (row[4] || '').trim();
      if (!ruleId || !jsonPayload) continue;
      try {
        const parsedRule = JSON.parse(jsonPayload) as RecurringExpenseRule;
        if (parsedRule && parsedRule.id && parsedRule.description) {
          remoteRecurringRules.push(parsedRule);
        }
      } catch {
        // Ignore malformed recurring rule JSON
      }
    } else if (section === 'SIMULACAO_CICLO') {
      const cycleId = (row[1] || '').trim().replace(/^'/, '');
      const jsonPayload = (row[4] || '').trim();
      if (!/^\d{4}-\d{2}$/.test(cycleId) || !jsonPayload) continue;
      try {
        const parsedSim = JSON.parse(jsonPayload) as Partial<CycleSimulationState>;
        if (!parsedSim || typeof parsedSim !== 'object') continue;
        const incomingUpdatedAt = (parsedSim.updatedAt || row[2] || new Date().toISOString()).trim();
        const incomingSim: CycleSimulationState = {
          cycleId,
          grossSalesRecords: Array.isArray(parsedSim.grossSalesRecords)
            ? parsedSim.grossSalesRecords
            : [],
          reserveTargetBRL: Number(parsedSim.reserveTargetBRL) || 0,
          zeuReceipts: Array.isArray(parsedSim.zeuReceipts) ? parsedSim.zeuReceipts : [],
          includeZeuInProjection: parsedSim.includeZeuInProjection !== false,
          includeZeuFixedBase: parsedSim.includeZeuFixedBase !== false,
          updatedAt: incomingUpdatedAt,
          updatedBy: (parsedSim.updatedBy || row[3] || '').trim() || undefined,
        };
        remoteSimulationByCycle[cycleId] = mergeCycleSimulationStates(
          remoteSimulationByCycle[cycleId],
          incomingSim,
          { overwriteLocal }
        );
      } catch {
        // Ignore malformed SIMULACAO_CICLO JSON
      }
    } else if (section === 'SIMULACAO_CONFIG') {
      const jsonPayload = (row[4] || '').trim();
      const rawActiveCycle = (row[5] || '').trim().replace(/^'/, '');
      if (/^\d{4}-\d{2}$/.test(rawActiveCycle)) {
        remoteActiveCycleId = rawActiveCycle;
      }
      if (!jsonPayload) continue;
      try {
        const parsedCfg = JSON.parse(jsonPayload) as Partial<SimulationCloudSettings>;
        const incomingUpdatedAt = (parsedCfg.updatedAt || row[2] || new Date().toISOString()).trim();
        const existingMs = remoteSimulationSettings?.updatedAt
          ? Date.parse(remoteSimulationSettings.updatedAt)
          : 0;
        const incomingMs = Date.parse(incomingUpdatedAt) || 0;
        if (overwriteLocal || !remoteSimulationSettings || incomingMs >= existingMs) {
          remoteSimulationSettings = {
            allowSocioEdit: parsedCfg.allowSocioEdit !== false,
            manualPassThroughPctOverride:
              typeof parsedCfg.manualPassThroughPctOverride === 'number' &&
              Number.isFinite(parsedCfg.manualPassThroughPctOverride)
                ? parsedCfg.manualPassThroughPctOverride
                : null,
            activeSource: parsedCfg.activeSource === 'shopbuddy_api' ? 'shopbuddy_api' : 'manual',
            includeZeuInProjection: parsedCfg.includeZeuInProjection !== false,
            includeZeuFixedBase: parsedCfg.includeZeuFixedBase !== false,
            updatedAt: incomingUpdatedAt,
            updatedBy: (parsedCfg.updatedBy || row[3] || '').trim() || undefined,
          };
        }
      } catch {
        // Ignore malformed SIMULACAO_CONFIG JSON
      }
    } else if (section === 'FATURA_CONFERIDA') {
      const comp = (row[1] || '').trim().replace(/^'/, '');
      const jsonPayload = (row[4] || '').trim();
      if (!/^\d{4}-\d{2}$/.test(comp) || !jsonPayload) continue;
      try {
        const parsedRec = JSON.parse(jsonPayload) as InvoiceReconciliationRecord;
        if (!parsedRec || !parsedRec.cardName) continue;
        const list = remoteInvoiceReconByCycle[comp] || [];
        const existingIdx = list.findIndex(
          (item) => item.cardName.toLowerCase() === parsedRec.cardName.toLowerCase()
        );
        if (existingIdx === -1) {
          list.push(parsedRec);
        } else {
          const existingMs = Date.parse(list[existingIdx].updatedAt || '') || 0;
          const incomingMs = Date.parse(parsedRec.updatedAt || '') || 0;
          if (overwriteLocal || incomingMs >= existingMs) {
            list[existingIdx] = parsedRec;
          }
        }
        remoteInvoiceReconByCycle[comp] = list;
      } catch {
        // Ignore malformed FATURA_CONFERIDA JSON
      }
    } else if (section === 'SYNC_META') {
      const appVersion = (row[2] || '').trim();
      const schemaVersion = Number.parseInt((row[3] || '').trim(), 10);
      const updatedAt = (row[4] || '').trim() || new Date().toISOString();
      const [deviceId, etag] = (row[5] || '').split('|');
      if (appVersion || Number.isFinite(schemaVersion)) {
        remoteSyncVersion = {
          appVersion: appVersion || APP_VERSION,
          schemaVersion: Number.isFinite(schemaVersion) ? schemaVersion : 1,
          updatedAt,
          deviceId: (deviceId || '').trim() || undefined,
          etag: (etag || '').trim() || undefined,
        };
      }
    }
  }

  let mergedUsers = localDb.authorizedUsers;
  if (remoteUsers.length > 0) {
    const byEmail = new Map<string, AuthorizedUser>();
    if (!overwriteLocal) {
      for (const u of localDb.authorizedUsers) byEmail.set(u.email.toLowerCase(), u);
    }
    for (const u of remoteUsers) byEmail.set(u.email.toLowerCase(), u);
    // Always guarantee master user stays present
    const masterKey = localDb.masterEmail.trim().toLowerCase();
    if (!byEmail.has(masterKey)) {
      const existingMaster = localDb.authorizedUsers.find(
        (u) => u.email.trim().toLowerCase() === masterKey
      );
      if (existingMaster) byEmail.set(masterKey, existingMaster);
    }
    mergedUsers = Array.from(byEmail.values());
  }

  // 4. Merge or Replace Lixeira
  const trashById = new Map<string, TrashItem>();
  if (!overwriteLocal) {
    for (const item of localDb.trash) trashById.set(item.original.id, item);
  }
  let remoteTrashCount = 0;
  for (const row of lixeiraRows) {
    const origId = (row[2] || '').trim();
    const desc = (row[6] || '').trim();
    if (!origId || !desc) continue;
    remoteTrashCount += 1;
    const parsed = parseCardOrPayment(row[5] || '', row[7] || '');
    const inst = parseInstallmentPair(row[8] || '1/1');
    const amount = parseBRL(row[9]);
    trashById.set(origId, {
      id: `TR-${origId}`,
      deletedAt: (row[0] || new Date().toISOString()).trim(),
      deletedBy: (row[1] || '').trim(),
      original: {
        id: origId,
        groupId: origId,
        kind: parsed.kind,
        sheetType: parsed.sheetType,
        category: inferExpenseCategory(desc, parsed.kind),
        cardName: parsed.cardName,
        paymentMethod: parsed.paymentMethod,
        description: desc,
        purchaseDate: normalizeToISODate(row[3]) || `${row[4] || '2026-01'}-01`,
        competencia: (row[4] || '').trim(),
        amount,
        paidAmount: 0,
        totalPurchaseAmount: Number((amount * inst.total).toFixed(2)),
        installmentNumber: inst.current,
        totalInstallments: inst.total,
        isRecurring: false,
        checked: false,
        source: 'sheets',
      },
    });
  }

  // Merge Zeu recovery/pending portfolio cleanly
  const zeuById = new Map<string, CustomerRecoveryEntry>();
  if (!overwriteLocal) {
    for (const r of localDb.zeuRecoveries) zeuById.set(r.id, r);
  }
  for (const r of remoteZeuRecoveries) zeuById.set(r.id, r);

  const mergedCards =
    remoteCards.length > 0 ? remoteCards : getAllCards(localDb);
  const finalCardCycles = {
    ...mergedCardCycles,
    ...buildCardCyclesFromCards(mergedCards),
  };

  const cpById = new Map<string, CashflowCheckpoint>();
  if (!overwriteLocal) {
    for (const cp of localDb.checkpoints || []) cpById.set(cp.id, cp);
  }
  for (const cp of remoteCheckpoints) cpById.set(cp.id, cp);

  const trfById = new Map<string, InterTransferEntry>();
  if (!overwriteLocal) {
    for (const trf of localDb.interTransfers || []) {
      if (isTransferTombstoned(trf, mergedTombstones)) {
        tombstonedSkippedCount += 1;
        continue;
      }
      trfById.set(trf.id, trf);
    }
  }
  for (const trf of remoteInterTransfers) {
    if (deletedTransferIdSet.has(trf.id) || isTransferTombstoned(trf, mergedTombstones)) {
      tombstonedSkippedCount += 1;
      continue;
    }
    trfById.set(trf.id, trf);
  }

  const recurringById = new Map<string, RecurringExpenseRule>();
  if (!overwriteLocal) {
    for (const rule of localDb.recurringRules || []) recurringById.set(rule.id, rule);
  }
  for (const rule of remoteRecurringRules) recurringById.set(rule.id, rule);

  // 5. Parse structured Lancamentos_Saidas & Lancamentos_Entradas (if populated for cycles missing from legacy tabs)
  const parseSheetNumber = (raw: unknown): number => {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
    if (typeof raw !== 'string') return 0;
    return parseBRL(raw.replace(/−/g, '-').replace(/%/g, '').trim());
  };

  const PT_MONTH_MAP: Record<string, string> = {
    jan: '01', janeiro: '01',
    fev: '02', feb: '02', fevereiro: '02',
    mar: '03', marco: '03',
    abr: '04', apr: '04', abril: '04',
    mai: '05', may: '05', maio: '05',
    jun: '06', junho: '06',
    jul: '07', julho: '07',
    ago: '08', aug: '08', agosto: '08',
    set: '09', sep: '09', setembro: '09',
    out: '10', oct: '10', outubro: '10',
    nov: '11', novembro: '11',
    dez: '12', dec: '12', dezembro: '12',
  };

  const normalizeCicloCell = (raw: string): string => {
    const clean = (raw || '').trim().replace(/^'/, '');
    if (!clean) return '';
    if (/^\d{4}-\d{2}$/.test(clean)) return clean;
    const yyyySlashMm = /^(\d{4})\/(\d{1,2})$/.exec(clean);
    if (yyyySlashMm) return `${yyyySlashMm[1]}-${yyyySlashMm[2].padStart(2, '0')}`;
    const isoPrefix = /^(\d{4})-(\d{1,2})-\d{1,2}/.exec(clean);
    if (isoPrefix) return `${isoPrefix[1]}-${isoPrefix[2].padStart(2, '0')}`;
    const mmyyyy = /^(\d{1,2})\/(\d{4})$/.exec(clean);
    if (mmyyyy) return `${mmyyyy[2]}-${mmyyyy[1].padStart(2, '0')}`;
    const ddmmyyyy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(clean);
    if (ddmmyyyy) return `${ddmmyyyy[3]}-${ddmmyyyy[2].padStart(2, '0')}`;
    const normWord = clean
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const mNameYear = /^([a-z]{3,12})[\s/\-.]+(\d{4})$/.exec(normWord);
    if (mNameYear && PT_MONTH_MAP[mNameYear[1]]) {
      return `${mNameYear[2]}-${PT_MONTH_MAP[mNameYear[1]]}`;
    }
    const yearMName = /^(\d{4})[\s/\-.]+([a-z]{3,12})$/.exec(normWord);
    if (yearMName && PT_MONTH_MAP[yearMName[2]]) {
      return `${yearMName[1]}-${PT_MONTH_MAP[yearMName[2]]}`;
    }
    return '';
  };

  // Hydrate individual entries from Lancamentos_Saidas if present and not already loaded from Lancamentos_Contas
  if (rawStructuredSaidasRows.length > 1) {
    const sHeader = rawStructuredSaidasRows[0] || [];
    const sNorm = (s: string) =>
      (s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_');
    const sIdx = new Map<string, number>();
    sHeader.forEach((h, i) => {
      const k = sNorm(h);
      if (k) sIdx.set(k, i);
    });
    const sCell = (row: string[], keys: string[], fallback: number) => {
      for (const k of keys) {
        const idx = sIdx.get(k);
        if (idx !== undefined && row[idx] !== undefined) return row[idx];
      }
      return row[fallback] || '';
    };
    const cyclesAlreadyLoadedFromLegacy = new Set<string>(
      Array.from(txById.values()).map((t) => t.competencia)
    );
    for (const row of rawStructuredSaidasRows.slice(1)) {
      const comp = normalizeCicloCell(sCell(row, ['ciclo', 'competencia'], 1));
      const rawDescription = (sCell(row, ['descricao'], 5) || '').trim();
      const descNorm = normalizeLeneToZeuText(rawDescription);
      const description = descNorm.normalized;
      const amount = parseSheetNumber(sCell(row, ['valor_rs', 'valor'], 9));
      if (!comp || !description || amount <= 0) continue;
      // Only hydrate cycles that didn't already come from Lancamentos_Contas to avoid duplication
      if (cyclesAlreadyLoadedFromLegacy.has(comp)) continue;
      const id = (sCell(row, ['id_unico', 'id'], 0) || '').trim() || generateId('SHS');
      if (txById.has(id)) continue;
      const purchaseDate = normalizeToISODate(sCell(row, ['data_compra', 'data'], 2)) || `${comp}-01`;
      const dueDate = normalizeToISODate(sCell(row, ['vencimento_fatura'], 3)) || undefined;
      const forma = (sCell(row, ['forma_pagamento', 'meio_cartao'], 4) || '').trim();
      const rawCat = (sCell(row, ['categoria'], 6) || '').trim();
      const inst = parseInstallmentPair(sCell(row, ['parcela'], 7) || '1/1');
      const groupId = (sCell(row, ['id_serie', 'grupo_id'], 8) || '').trim() || id;
      const statusStr = (sCell(row, ['status'], 11) || '').trim().toLowerCase();
      const checked = statusStr === 'pago' || statusStr === 'conferido';
      const parsed = parseCardOrPayment('', forma);
      const mappedTaxonomy = mapLegacyCategoryToTaxonomy(rawCat, undefined, description, parsed.kind, localDb.categories);
      const inferredZeuType = inferZeuLineType({
        description,
        subcategory: mappedTaxonomy.subcategory,
      });
      const canonicalKey = buildCanonicalKey({
        cardName: parsed.kind === 'cartao' ? parsed.cardName || 'cartao' : parsed.paymentMethod,
        competencia: comp,
        description,
        installmentNumber: inst.current,
        totalInstallments: inst.total,
        amount,
        purchaseDate,
        tipoLinhaZeu: inferredZeuType || undefined,
        repasseZeuId: inferredZeuType ? `ZEU-${comp}` : undefined,
      });
      const tx: FinanceTransaction = {
        id,
        groupId,
        kind: parsed.kind,
        sheetType: parsed.sheetType,
        category: mappedTaxonomy.category,
        subcategory: mappedTaxonomy.subcategory,
        cardName: parsed.cardName,
        paymentMethod: parsed.paymentMethod,
        boletoPixType: parsed.kind === 'fixo' ? (parsed.paymentMethod === 'Boleto' ? 'Boleto' : 'Pix') : undefined,
        dueDate: parsed.kind === 'fixo' ? dueDate || purchaseDate : undefined,
        invoiceDueDate: parsed.kind === 'cartao' ? dueDate : undefined,
        description,
        originalDescriptionAudit: descNorm.originalAudit,
        tipoLinhaZeu: inferredZeuType || undefined,
        repasseZeuId: inferredZeuType ? `ZEU-${comp}` : undefined,
        purchaseDate,
        competencia: comp,
        amount: Number(amount.toFixed(2)),
        paidAmount: checked ? Number(amount.toFixed(2)) : 0,
        totalPurchaseAmount: Number((amount * inst.total).toFixed(2)),
        installmentNumber: inst.current,
        totalInstallments: inst.total,
        isRecurring: (sCell(row, ['origem'], 12) || '').toLowerCase().includes('recorr'),
        checked,
        source: 'sheets',
        fingerprint: canonicalKey,
      };
      if (isPicoleSeasonalTransaction(tx)) {
        tx.isRecurring = false;
      }
      if (
        deletedTxIdSet.has(id) ||
        deletedCanonSet.has(canonicalKey) ||
        isTransactionTombstoned(tx, mergedTombstones)
      ) {
        tombstonedSkippedCount += 1;
        continue;
      }
      const existingArr = Array.from(txById.values());
      const colIdx = findCanonicalCollisionIndex(tx, existingArr);
      if (colIdx !== -1) {
        const mergedTx = mergeCollidingTransactions(existingArr[colIdx], tx);
        txById.set(mergedTx.id, mergedTx);
        txIdByCanonical.set(getTransactionCanonicalKey(mergedTx), mergedTx.id);
        continue;
      }
      remoteTxCount += 1;
      txById.set(id, tx);
      txIdByCanonical.set(canonicalKey, id);
    }
  }

  // Hydrate individual entries from Lancamentos_Entradas if present for cycles missing from ENTRADA_INTER
  if (rawStructuredEntradasRows.length > 1) {
    const eHeader = rawStructuredEntradasRows[0] || [];
    const eNorm = (s: string) =>
      (s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_');
    const eIdx = new Map<string, number>();
    eHeader.forEach((h, i) => {
      const k = eNorm(h);
      if (k) eIdx.set(k, i);
    });
    const eCell = (row: string[], keys: string[], fallback: number) => {
      for (const k of keys) {
        const idx = eIdx.get(k);
        if (idx !== undefined && row[idx] !== undefined) return row[idx];
      }
      return row[fallback] || '';
    };
    const cyclesAlreadyLoadedTransfers = new Set<string>(
      Array.from(trfById.values()).map((t) => t.competencia)
    );
    for (const row of rawStructuredEntradasRows.slice(1)) {
      const comp = normalizeCicloCell(eCell(row, ['ciclo', 'competencia'], 1));
      const grossAmount = parseSheetNumber(eCell(row, ['valor_bruto', 'valor'], 5));
      if (!comp || grossAmount <= 0) continue;
      if (cyclesAlreadyLoadedTransfers.has(comp)) continue;
      const id = (eCell(row, ['id_unico', 'id'], 0) || '').trim() || generateId('TRFS');
      if (deletedTransferIdSet.has(id)) continue;
      if (trfById.has(id)) continue;
      const rawOrigin = (eCell(row, ['origem'], 3) || '').trim().toLowerCase();
      const origin: InterTransferOrigin = rawOrigin.includes('pwa')
        ? 'PWA InHouse -> Inter'
        : rawOrigin.includes('shoppbud')
          ? 'Shoppbud -> Inter'
          : rawOrigin.includes('zeu')
            ? 'Zeu -> Inter'
            : 'PagBank -> Inter';
      const date = normalizeToISODate(eCell(row, ['data_entrada', 'data'], 2)) || `${comp}-01`;
      const statusRaw = (eCell(row, ['status'], 10) || '').trim().toLowerCase();
      const status = statusRaw.includes('pend') ? 'pendente' : 'confirmada';
      const note = (eCell(row, ['descricao_ref', 'descricao'], 4) || '').trim() || undefined;
      trfById.set(id, {
        id,
        competencia: comp,
        date,
        origin,
        grossAmount: Number(grossAmount.toFixed(2)),
        status,
        note,
      });
    }
  }

  // 6. Parse Historico_Fechamento (read-only consolidated fallback for 2022-09..2026+ cycles)
  const mergedHistorico: Record<string, HistoricalClosingSummary> = overwriteLocal
    ? {}
    : { ...(localDb.historicoFechamento || {}) };
  let importedHistoricoCount = 0;

  if (rawHistoricoRows.length > 0) {
    const headerRow = rawHistoricoRows[0] || [];
    const normHeader = (s: string) =>
      (s || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_');
    const colIndexMap = new Map<string, number>();
    headerRow.forEach((h, idx) => {
      const k = normHeader(h);
      if (k) colIndexMap.set(k, idx);
    });
    const firstRowIsHeader =
      colIndexMap.has('ciclo') ||
      colIndexMap.has('total_entradas_inter') ||
      colIndexMap.has('mes') ||
      colIndexMap.has('competencia');
    const dataRows = firstRowIsHeader ? rawHistoricoRows.slice(1) : rawHistoricoRows;

    const getCell = (row: string[], keys: string[], fallbackIdx: number): string => {
      for (const k of keys) {
        const idx = colIndexMap.get(k);
        if (idx !== undefined && row[idx] !== undefined) return row[idx];
      }
      return row[fallbackIdx] || '';
    };

    for (const row of dataRows) {
      const ciclo = normalizeCicloCell(getCell(row, ['ciclo', 'mes', 'competencia'], 0));
      if (!ciclo) continue;

      const rawStatus = (getCell(row, ['status', 'status_fechamento'], 2) || '').trim() || 'Aberto';
      const vendaBrutaRefMesAnt = parseSheetNumber(
        getCell(row, ['venda_bruta_ref_mes_ant', 'venda_bruta', 'vendas_brutas', 'faturamento_bruto'], 3)
      );
      const retencaoShoppbudPct = parseSheetNumber(
        getCell(row, ['retencao_shoppbud_pct', 'retencao_pct', 'retencao_shoppbud'], 4)
      );
      const entradaShoppbudInter = parseSheetNumber(
        getCell(row, ['entrada_shoppbud_inter', 'shoppbud_inter'], 5)
      );
      const entradaPagBankInter = parseSheetNumber(
        getCell(row, ['entrada_pagbank_inter', 'pagbank_inter'], 6)
      );
      const entradaZeuConfirmada = parseSheetNumber(
        getCell(row, ['entrada_zeu_confirmada', 'zeu_inter'], 7)
      );
      const totalEntradasInter = parseSheetNumber(
        getCell(row, ['total_entradas_inter', 'entradas_inter', 'total_entradas', 'entradas'], 8)
      );
      const totalCompromissos = parseSheetNumber(
        getCell(row, ['total_compromissos', 'debitos', 'total_saidas', 'compromissos'], 9)
      );
      const pagoNoCiclo = parseSheetNumber(getCell(row, ['pago_no_ciclo'], 10));
      const pendenteNoCiclo = parseSheetNumber(getCell(row, ['pendente_no_ciclo'], 11));
      const liquidoTotal = parseSheetNumber(
        getCell(row, ['liquido_total', 'saldo_liquido', 'lucro_liquido', 'saldo'], 12)
      );
      const rawRetidoLoja70 = parseSheetNumber(getCell(row, ['retido_loja_70', 'loja_70'], 13));
      const rawRepasseEvandro30 = parseSheetNumber(getCell(row, ['repasse_evandro_30', 'evandro_30'], 14));
      const adiantamentosEvandro = parseSheetNumber(getCell(row, ['adiantamentos_evandro'], 15));
      const split7030 = computePartnership7030Split(ciclo, liquidoTotal);
      const retidoLoja70 =
        split7030.isPartnership && liquidoTotal > 0
          ? rawRetidoLoja70 > 0 || rawRepasseEvandro30 > 0
            ? rawRetidoLoja70
            : split7030.retidoLoja70
          : 0;
      const repasseEvandro30 =
        split7030.isPartnership && liquidoTotal > 0
          ? rawRetidoLoja70 > 0 || rawRepasseEvandro30 > 0
            ? rawRepasseEvandro30
            : split7030.repasseEvandro30
          : 0;
      const deficitRaw = (getCell(row, ['sem_distribuicao_deficit'], 16) || '').trim().toLowerCase();
      const semDistribuicaoDeficit =
        deficitRaw === 'sim' || deficitRaw === 'true' || liquidoTotal <= 0;
      const observacoes = (getCell(row, ['observacoes', 'obs'], 17) || '').trim() || undefined;
      const retiradaInvestimentoCrystian = Number(
        Math.abs(
          parseSheetNumber(
            getCell(
              row,
              [
                'retirada_investimento_crystian',
                'retirada_crystian',
                'investimento_crystian',
                'crystian',
              ],
              18
            )
          )
        ).toFixed(2)
      );
      const dataFechamento = (getCell(row, ['data_fechamento'], 1) || '').trim() || undefined;

      const summary: HistoricalClosingSummary = {
        ciclo,
        dataFechamento,
        status: rawStatus,
        vendaBrutaRefMesAnt: Number(vendaBrutaRefMesAnt.toFixed(2)),
        retencaoShoppbudPct: Number(retencaoShoppbudPct.toFixed(2)),
        entradaShoppbudInter: Number(entradaShoppbudInter.toFixed(2)),
        entradaPagBankInter: Number(entradaPagBankInter.toFixed(2)),
        entradaZeuConfirmada: Number(entradaZeuConfirmada.toFixed(2)),
        totalEntradasInter: Number(totalEntradasInter.toFixed(2)),
        totalCompromissos: Number(totalCompromissos.toFixed(2)),
        pagoNoCiclo: Number(pagoNoCiclo.toFixed(2)),
        pendenteNoCiclo: Number(pendenteNoCiclo.toFixed(2)),
        liquidoTotal: Number(liquidoTotal.toFixed(2)),
        retidoLoja70: Number(retidoLoja70.toFixed(2)),
        repasseEvandro30: Number(repasseEvandro30.toFixed(2)),
        adiantamentosEvandro: Number(adiantamentosEvandro.toFixed(2)),
        semDistribuicaoDeficit,
        observacoes,
        retiradaInvestimentoCrystian,
        source: 'sheets_historico',
      };
      mergedHistorico[ciclo] = summary;
      importedHistoricoCount += 1;

      // Auto-lock cycles whose Historico_Fechamento Status is Travado or Fechado
      const statusNorm = rawStatus
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      if (statusNorm === 'travado' || statusNorm === 'fechado') {
        if (!remoteLockedCycles[ciclo]) {
          remoteLockedCycles[ciclo] = {
            lockedAt: dataFechamento || new Date().toISOString(),
            lockedBy: 'Historico_Fechamento',
          };
        }
        // Prevent a R$ 0,00 legacy Fechamento_Mensal row from masking a locked historical consolidated cycle
        const legacyRec = mergedClosings[ciclo];
        if (legacyRec) {
          const legacyIsZero =
            Math.abs(legacyRec.grossSales || 0) < 0.005 &&
            Math.abs(legacyRec.netReceived || 0) < 0.005 &&
            Math.abs(legacyRec.totalCards || 0) < 0.005 &&
            Math.abs(legacyRec.totalBillsFixed || 0) < 0.005 &&
            Math.abs(legacyRec.netProfit || 0) < 0.005;
          const histHasRealNumbers =
            Math.abs(summary.vendaBrutaRefMesAnt) > 0.005 ||
            Math.abs(summary.totalEntradasInter) > 0.005 ||
            Math.abs(summary.totalCompromissos) > 0.005 ||
            Math.abs(summary.liquidoTotal) > 0.005;
          if (legacyIsZero && histHasRealNumbers) {
            delete mergedClosings[ciclo];
          }
        }
      }
    }
  }

  // 7. Protect locally locked cycles AND manually edited Venda_Bruta_Ref_Mes_Ant on open cycles
  // during "Importar da Planilha (Sobrescrever App)" so manual edits are NEVER erased silently.
  const preservedLockedConflicts: LockedCycleImportConflict[] = [];

  for (const [ciclo, remoteSummary] of Object.entries(mergedHistorico)) {
    const isLockedAnywhere =
      isCycleLocked(localDb, ciclo) || Boolean(remoteLockedCycles[ciclo]);
    if (isLockedAnywhere) continue;

    const localClosing = localDb.monthlyClosings?.[ciclo];
    const localHist = localDb.historicoFechamento?.[ciclo];
    const localVendaBruta =
      localClosing?.grossSales && localClosing.grossSales > 0.005
        ? Number(localClosing.grossSales.toFixed(2))
        : localHist?.vendaBrutaRefMesAnt && localHist.vendaBrutaRefMesAnt > 0.005
          ? Number(localHist.vendaBrutaRefMesAnt.toFixed(2))
          : 0;
    const sheetVendaBruta = Number((remoteSummary.vendaBrutaRefMesAnt || 0).toFixed(2));

    if (localVendaBruta > 0.005 && Math.abs(localVendaBruta - sheetVendaBruta) > 0.05) {
      mergedHistorico[ciclo] = {
        ...remoteSummary,
        vendaBrutaRefMesAnt: localVendaBruta,
      };
      if (mergedClosings[ciclo]) {
        mergedClosings[ciclo] = {
          ...mergedClosings[ciclo],
          grossSales: localVendaBruta,
        };
      }
      const localInter = computeInterCashSummary(localDb, ciclo);
      const localTotals = computeMonthTotals(localDb, ciclo);
      preservedLockedConflicts.push({
        competencia: ciclo,
        localTransactionsCount: (localDb.transactions || []).filter((t) => t.competencia === ciclo)
          .length,
        localTransfersCount: (localDb.interTransfers || []).filter((t) => t.competencia === ciclo)
          .length,
        localEntradasInter: Number(localInter.interTotalAvailable.toFixed(2)),
        localSaidasTotal: Number(localTotals.totalContasPagar.toFixed(2)),
        localLiquido: Number(
          (localInter.interTotalAvailable - localTotals.totalContasPagar).toFixed(2)
        ),
        sheetTransactionsCount: Array.from(txById.values()).filter((t) => t.competencia === ciclo)
          .length,
        sheetTransfersCount: Array.from(trfById.values()).filter((t) => t.competencia === ciclo)
          .length,
        sheetEntradasInter: remoteSummary.totalEntradasInter,
        sheetSaidasTotal: remoteSummary.totalCompromissos,
        sheetLiquido: remoteSummary.liquidoTotal,
        sheetHistoricoStatus: remoteSummary.status,
        reason: `Ciclo Aberto: Venda Bruta de referência editada manualmente no App (R$ ${localVendaBruta
          .toFixed(2)
          .replace('.', ',')}) preservada frente à planilha (R$ ${sheetVendaBruta
          .toFixed(2)
          .replace('.', ',')}). Confira a divergência no Comparativo App vs. Planilha.`,
      });
    }
  }

  if (overwriteLocal && preserveLockedLocalCycles) {
    const candidateLockedCycles = new Set<string>();
    Object.keys(localDb.lockedCycles || {}).forEach((c) => /^\d{4}-\d{2}$/.test(c) && candidateLockedCycles.add(c));
    Object.entries(localDb.monthlyClosings || {}).forEach(([c, rec]) => {
      if (/^\d{4}-\d{2}$/.test(c) && (rec.cycleLocked || rec.status === 'Fechado')) {
        candidateLockedCycles.add(c);
      }
    });

    for (const comp of Array.from(candidateLockedCycles).sort()) {
      if (!isCycleLocked(localDb, comp)) continue;
      const localTxs = (localDb.transactions || []).filter((t) => t.competencia === comp);
      const localTrfs = (localDb.interTransfers || []).filter((t) => t.competencia === comp);
      const localCps = (localDb.checkpoints || []).filter((c) => c.competencia === comp);
      const localClosing = localDb.monthlyClosings?.[comp];
      const localClosingHasValues = Boolean(
        localClosing &&
          (Math.abs(localClosing.grossSales || 0) > 0.005 ||
            Math.abs(localClosing.netReceived || 0) > 0.005 ||
            Math.abs(localClosing.totalCards || 0) > 0.005 ||
            Math.abs(localClosing.totalBillsFixed || 0) > 0.005 ||
            Math.abs(localClosing.netProfit || 0) > 0.005)
      );
      const hasLocalCycleData =
        localTxs.length > 0 || localTrfs.length > 0 || localCps.length > 0 || localClosingHasValues;
      if (!hasLocalCycleData) continue;

      // Capture what the spreadsheet had for this cycle before protecting local entries
      const sheetTxsForComp = Array.from(txById.values()).filter((t) => t.competencia === comp);
      const sheetTrfsForComp = Array.from(trfById.values()).filter((t) => t.competencia === comp);
      const sheetHistForComp = mergedHistorico[comp];
      const sheetClosingForComp = mergedClosings[comp];

      const localInter = computeInterCashSummary(localDb, comp);
      const localTotals = computeMonthTotals(localDb, comp);
      const localEntradas =
        localInter.interTotalAvailable > 0
          ? Number(localInter.interTotalAvailable.toFixed(2))
          : Number(
              (
                (localClosing?.interPwaInhouseTotal || 0) +
                (localClosing?.interShoppbudTotal ?? localClosing?.shoppbudAvailable ?? localClosing?.netReceived ?? 0) +
                (localClosing?.interPagBankTotal ?? localClosing?.pagbankBalance ?? 0)
              ).toFixed(2)
            );
      const localSaidas = Number(localTotals.totalContasPagar.toFixed(2));
      const localLiquido =
        localClosing?.netProfit !== undefined
          ? Number(localClosing.netProfit.toFixed(2))
          : Number((localEntradas - localSaidas).toFixed(2));

      const sheetSaidasFromTxs = Number(
        sheetTxsForComp.reduce((acc, t) => acc + t.amount, 0).toFixed(2)
      );
      const sheetEntradasFromTrfs = Number(
        sheetTrfsForComp
          .filter((t) => t.status !== 'pendente')
          .reduce((acc, t) => acc + t.grossAmount, 0)
          .toFixed(2)
      );
      const sheetEntradas =
        sheetEntradasFromTrfs > 0
          ? sheetEntradasFromTrfs
          : sheetHistForComp?.totalEntradasInter ?? sheetClosingForComp?.netReceived ?? 0;
      const sheetSaidas =
        sheetSaidasFromTxs > 0
          ? sheetSaidasFromTxs
          : sheetHistForComp?.totalCompromissos ??
            Number(((sheetClosingForComp?.totalCards || 0) + (sheetClosingForComp?.totalBillsFixed || 0)).toFixed(2));
      const sheetLiquido =
        sheetTxsForComp.length > 0 || sheetTrfsForComp.length > 0
          ? Number((sheetEntradas - sheetSaidas).toFixed(2))
          : sheetHistForComp?.liquidoTotal ?? sheetClosingForComp?.netProfit ?? 0;

      // Remove remote entries for this locked cycle and preserve ALL local entries untouched
      for (const [k, tx] of Array.from(txById.entries())) {
        if (tx.competencia === comp) txById.delete(k);
      }
      for (const localTx of localTxs) {
        txById.set(localTx.id, localTx);
      }

      for (const [k, trf] of Array.from(trfById.entries())) {
        if (trf.competencia === comp) trfById.delete(k);
      }
      for (const localTrf of localTrfs) {
        trfById.set(localTrf.id, localTrf);
      }

      for (const [k, cp] of Array.from(cpById.entries())) {
        if (cp.competencia === comp) cpById.delete(k);
      }
      for (const localCp of localCps) {
        cpById.set(localCp.id, localCp);
      }

      if (localClosing) {
        mergedClosings[comp] = localClosing;
      }
      if (localDb.reportSnapshots?.[comp]) {
        remoteReportSnapshots[comp] = localDb.reportSnapshots[comp];
      }
      if (localDb.shoppbudByMonth?.[comp]) {
        remoteShoppbud[comp] = localDb.shoppbudByMonth[comp];
      }
      remoteLockedCycles[comp] = localDb.lockedCycles?.[comp] || {
        lockedAt: localClosing?.lockedAt || localClosing?.closedAt || new Date().toISOString(),
        lockedBy: localClosing?.lockedBy || localDb.masterEmail,
      };

      const hasDifference =
        sheetTxsForComp.length !== localTxs.length ||
        sheetTrfsForComp.length !== localTrfs.length ||
        Math.abs(localEntradas - sheetEntradas) > 0.05 ||
        Math.abs(localSaidas - sheetSaidas) > 0.05 ||
        Math.abs(localLiquido - sheetLiquido) > 0.05;

      // Always alert for Dezembro 2026 (2026-12) or whenever any difference exists on a locked cycle
      if (comp === '2026-12' || hasDifference) {
        const cycleDiff = buildCycleComparisonDiff({
          localDb,
          remoteTransactions: sheetTxsForComp,
          competencia: comp,
        });
        // Detect matched rows whose amount or paid status differ between App and Sheet
        const modifiedRows: ImportConflictModifiedRow[] = [];
        const sheetByIdMap = new Map<string, FinanceTransaction>();
        const sheetByCanonMap = new Map<string, FinanceTransaction>();
        for (const sTx of sheetTxsForComp) {
          sheetByIdMap.set(sTx.id, sTx);
          sheetByCanonMap.set(getTransactionCanonicalKey(sTx), sTx);
        }
        for (const lTx of localTxs) {
          const match =
            sheetByIdMap.get(lTx.id) || sheetByCanonMap.get(getTransactionCanonicalKey(lTx));
          if (!match) continue;
          const reasons: string[] = [];
          if (Math.abs(lTx.amount - match.amount) > 0.01) {
            reasons.push(
              `Valor: App R$ ${lTx.amount.toFixed(2)} vs Planilha R$ ${match.amount.toFixed(2)}`
            );
          }
          if (lTx.checked !== match.checked) {
            reasons.push(
              `Status: App ${lTx.checked ? 'Pago' : 'Pendente'} vs Planilha ${match.checked ? 'Pago' : 'Pendente'}`
            );
          }
          if (reasons.length > 0) {
            modifiedRows.push({
              rowKey: `mod:${lTx.id}`,
              local: lTx,
              remote: match,
              reasons,
            });
          }
        }

        preservedLockedConflicts.push({
          competencia: comp,
          isLockedLocally: true,
          localTransactionsCount: localTxs.length,
          localTransfersCount: localTrfs.length,
          localEntradasInter: localEntradas,
          localSaidasTotal: localSaidas,
          localLiquido,
          sheetTransactionsCount: sheetTxsForComp.length,
          sheetTransfersCount: sheetTrfsForComp.length,
          sheetEntradasInter: Number(sheetEntradas.toFixed(2)),
          sheetSaidasTotal: Number(sheetSaidas.toFixed(2)),
          sheetLiquido: Number(sheetLiquido.toFixed(2)),
          sheetHistoricoStatus: sheetHistForComp?.status,
          reason:
            sheetTxsForComp.length === 0 && localTxs.length > 0
              ? 'Ciclo travado com lançamentos locais preservados (a planilha não possui lançamentos individuais para este ciclo).'
              : hasDifference
                ? 'Ciclo travado com divergência entre os dados locais e a planilha — revise linha a linha abaixo.'
                : 'Ciclo travado localmente preservado intacto durante a importação.',
          diff: cycleDiff,
          modifiedRows,
          localCycleTransactions: localTxs,
          sheetCycleTransactions: sheetTxsForComp,
          localCycleTransfers: localTrfs,
          sheetCycleTransfers: sheetTrfsForComp,
          sheetCycleClosing: sheetClosingForComp,
          sheetCycleHistorico: sheetHistForComp,
        });
      }
    }
  }

  const mergedDb: LocalFinanceDB = {
    ...localDb,
    authorizedUsers: mergedUsers,
    cards: mergedCards,
    cardCycles: finalCardCycles,
    categories: remoteCategories.length > 0 ? remoteCategories : getCategories(localDb),
    checkpoints: Array.from(cpById.values()).sort((a, b) =>
      b.recordedAt.localeCompare(a.recordedAt)
    ),
    interTransfers: Array.from(trfById.values()).sort((a, b) => b.date.localeCompare(a.date)),
    reportSnapshots: remoteReportSnapshots,
    lockedCycles: remoteLockedCycles,
    recurringRules:
      remoteRecurringRules.length > 0 || overwriteLocal
        ? Array.from(recurringById.values())
        : localDb.recurringRules,
    shoppbudByMonth: remoteShoppbud,
    monthlyPaymentTemplates:
      remoteTemplates.length > 0 ? remoteTemplates : localDb.monthlyPaymentTemplates,
    quickSuggestions:
      remoteQuickSuggestions.length > 0
        ? normalizeQuickSuggestionsList(remoteQuickSuggestions)
        : normalizeQuickSuggestionsList(localDb.quickSuggestions),
    zeuRecoveries:
      remoteZeuRecoveries.length > 0 || overwriteLocal
        ? Array.from(zeuById.values())
        : localDb.zeuRecoveries,
    transactions: Array.from(txById.values()),
    trash: Array.from(trashById.values()),
    tombstones: mergedTombstones,
    monthlyClosings: mergedClosings,
    historicoFechamento: mergedHistorico,
    invoiceReconciliationByCycle: remoteInvoiceReconByCycle,
    simulationByCycle: remoteSimulationByCycle,
    simulationSettings: remoteSimulationSettings,
    activeCycleId: remoteActiveCycleId,
    sheetsMeta: {
      ...localDb.sheetsMeta,
      spreadsheetId,
      lastSyncedAt: new Date().toISOString(),
      remoteSyncVersion: remoteSyncVersion || localDb.sheetsMeta?.remoteSyncVersion,
    },
  };

  // Mirror cloud-merged simulation state into temporary offline localStorage caches
  try {
    const recordsByCycle: Record<string, CycleSimulationState['grossSalesRecords']> = {};
    const reserveTargetBRLByCycle: Record<string, number> = {};
    const zeuItemsByCycle: Record<string, CycleSimulationState['zeuReceipts']> = {};
    for (const [cid, sim] of Object.entries(remoteSimulationByCycle)) {
      recordsByCycle[cid] = sim.grossSalesRecords || [];
      if (typeof sim.reserveTargetBRL === 'number' && sim.reserveTargetBRL > 0) {
        reserveTargetBRLByCycle[cid] = sim.reserveTargetBRL;
      }
      zeuItemsByCycle[cid] = sim.zeuReceipts || [];
    }
    saveGrossSalesStore({
      version: 1,
      recordsByCycle,
      settings: {
        allowSocioEdit: remoteSimulationSettings?.allowSocioEdit !== false,
        manualPassThroughPctOverride:
          remoteSimulationSettings?.manualPassThroughPctOverride ?? null,
        reserveTargetBRLByCycle,
        activeSource:
          remoteSimulationSettings?.activeSource === 'shopbuddy_api' ? 'shopbuddy_api' : 'manual',
      },
    });
    saveZeuReceiptsSimStore({
      version: 1,
      includeZeuInProjection: remoteSimulationSettings?.includeZeuInProjection !== false,
      includeZeuFixedBase: remoteSimulationSettings?.includeZeuFixedBase !== false,
      itemsByCycle: zeuItemsByCycle,
    });
  } catch {
    // Non-fatal offline cache mirror failure
  }

  return {
    mergedDb,
    importedCounts: {
      lancamentos: remoteTxCount,
      fechamentos: fechamentoCount,
      lixeira: remoteTrashCount,
      historicoFechamento: importedHistoricoCount,
    },
    preservedLockedConflicts,
    remoteSyncVersion,
    tombstonedSkippedCount,
  };
}

function buildFechamentoSheetRows(
  monthlyClosings: Record<string, MonthlyClosingRecord>
): Array<Array<string | number>> {
  return Object.values(monthlyClosings)
    .sort((a, b) => a.competencia.localeCompare(b.competencia))
    .map((c) => [
      `'${c.competencia}`,
      c.grossSales,
      c.netReceived,
      c.franchiseCostBRL,
      c.franchiseCostPct,
      c.totalBillsFixed,
      c.totalCards,
      c.fuelTotal,
      c.totalRecoveredByZeu,
      c.zeuCommission20,
      c.restock50,
      c.surplus30,
      c.zeuMonitoringAmount,
      c.netProfit,
      c.evandroProLabore30,
      c.status,
      c.notes || '',
      c.closedAt,
      c.otherReceiptsTotal ?? 0,
      c.salesCompetencia ? `'${c.salesCompetencia}` : '',
    ]);
}

/**
 * Non-blocking background sync strictly for the `Fechamento_Mensal` tab.
 * Updates closing records while preserving auto-filter and BRL/% formatting without touching other tabs.
 */
export async function syncFechamentoMensalBackground(
  accessToken: string,
  spreadsheetId: string,
  monthlyClosings: Record<string, MonthlyClosingRecord>
): Promise<void> {
  const fechamentoRows = buildFechamentoSheetRows(monthlyClosings);

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: [`${SHEET_TABS.FECHAMENTO}!A1:T5000`],
      }),
    }
  );

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          {
            range: `${SHEET_TABS.FECHAMENTO}!A1`,
            values: [FECHAMENTO_HEADERS, ...fechamentoRows],
          },
        ],
      }),
    }
  );

  // Re-apply professional formatting (keeps auto-filter on Mês and BRL/% formatting intact)
  await applyProfessionalSheetFormatting(accessToken, spreadsheetId).catch(() => {});
}

function buildConfigUsuariosRows(db: LocalFinanceDB): Array<Array<string | number>> {
  const otherReceiptConfigRows: Array<Array<string | number>> = [];
  for (const closing of Object.values(db.monthlyClosings)) {
    for (const item of closing.otherReceipts || []) {
      otherReceiptConfigRows.push([
        'OUTRO_RECEBIMENTO',
        `'${closing.competencia}`,
        item.id,
        item.label,
        item.amount,
        item.date,
      ]);
    }
  }

  return [
    ...db.authorizedUsers.map((u) => [
      'USUARIO',
      u.email.trim().toLowerCase(),
      u.role === 'master'
        ? 'Master'
        : u.active === false
          ? 'Secundario|Inativo'
          : 'Secundario',
      u.name,
      u.id,
      u.addedAt,
    ]),
    ...getAllCards(db).map((card) => [
      'CARTAO',
      card.name,
      card.closingDay,
      card.dueDay,
      `${card.brand}|${card.limit}|${card.mode}|${card.archived ? 'arquivado' : 'ativo'}`,
      `${card.id}|${card.shortLabel || ''}`,
    ]),
    ...Object.values(db.shoppbudByMonth || {}).map((sp) => [
      'TETO_SHOPPBUD',
      `'${sp.competencia}`,
      sp.accumulatedSales,
      sp.updatedUntilDay,
      sp.manualBudgetLimit !== null && sp.manualBudgetLimit !== undefined
        ? sp.manualBudgetLimit
        : '',
      sp.safetyMarginPct ?? 10,
    ]),
    ...db.monthlyPaymentTemplates.map((t) => [
      'FIXO_PADRAO',
      t.id,
      normalizeZeuShortcutLabel(t.name),
      t.defaultExpected,
      t.autoSource,
      t.category,
    ]),
    ...normalizeQuickSuggestionsList(db.quickSuggestions).map((label, idx) => [
      'ATALHO_FIXO',
      label,
      idx + 1,
      '',
      '',
      '',
    ]),
    ...db.zeuRecoveries.map((r) => [
      'ZEU_RECUPERACAO',
      r.id,
      `${r.competencia}|${r.date}`,
      r.amount,
      r.status === 'pendente' ? 'pendente' : 'recuperado',
      `${(r.customerName || '').replace(/\|/g, ' ')}|${(r.note || '').replace(/\|/g, ' ')}|${r.recoveredAt || ''}`,
    ]),
    ...otherReceiptConfigRows,
    ...getCategories(db).map((cat) => [
      'CATEGORIA',
      cat.id,
      cat.name,
      cat.subcategories.map((s) => s.replace(/\|/g, '/')).join('|'),
      cat.consumesRestockCeiling ? 'sim' : 'nao',
      cat.note || '',
    ]),
    ...(db.checkpoints || []).map((cp) => [
      'CHECKPOINT',
      cp.id,
      `'${cp.competencia}|${cp.recordedAt}`,
      cp.grossSalesShoppbud,
      cp.availableShoppbud,
      `${cp.pagbankBalance}|${cp.recordedBy || ''}`,
    ]),
    ...(db.interTransfers || []).map((trf) => [
      'ENTRADA_INTER',
      trf.id,
      `'${trf.competencia}|${trf.date}`,
      trf.origin,
      trf.grossAmount,
      `${(trf.note || '').replace(/\|/g, ' ')}|${trf.createdBy || ''}|${trf.updatedAt || ''}|${trf.status === 'pendente' ? 'pendente' : 'confirmada'}|${trf.confirmedAt || ''}|${trf.confirmedBy || ''}`,
    ]),
    ...Object.values(db.reportSnapshots || {}).map((snap) => [
      'RELATORIO_EVANDRO',
      `'${snap.competencia}`,
      snap.status,
      snap.emittedAt,
      JSON.stringify(snap),
      snap.emittedBy || '',
    ]),
    ...Object.entries(db.lockedCycles || {}).map(([comp, lock]) => [
      'CICLO_TRAVADO',
      `'${comp}`,
      lock.lockedAt,
      lock.lockedBy,
      '',
      '',
    ]),
    ...(db.recurringRules || []).map((rule) => [
      'RECORRENCIA',
      rule.id,
      rule.description,
      rule.active ? 'ativo' : 'inativo',
      JSON.stringify(rule),
      rule.startCompetencia,
    ]),
    ...Object.entries(db.simulationByCycle || {})
      .filter(([cycleId]) => /^\d{4}-\d{2}$/.test(cycleId))
      .map(([cycleId, sim]) => [
        'SIMULACAO_CICLO',
        `'${cycleId}`,
        sim.updatedAt || new Date().toISOString(),
        sim.updatedBy || '',
        JSON.stringify({ ...sim, cycleId }),
        sim.includeZeuInProjection ? 'com_zeu' : 'sem_zeu',
      ]),
    ...(db.simulationSettings || db.activeCycleId
      ? [
          [
            'SIMULACAO_CONFIG',
            'GLOBAL',
            db.simulationSettings?.updatedAt || new Date().toISOString(),
            db.simulationSettings?.updatedBy || '',
            JSON.stringify(
              db.simulationSettings || {
                allowSocioEdit: true,
                manualPassThroughPctOverride: null,
                activeSource: 'manual',
                includeZeuInProjection: true,
                includeZeuFixedBase: true,
                updatedAt: new Date().toISOString(),
              }
            ),
            db.activeCycleId ? `'${db.activeCycleId}` : '',
          ],
        ]
      : []),
    ...Object.entries(db.invoiceReconciliationByCycle || {}).flatMap(([comp, recs]) =>
      (recs || []).map((rec) => [
        'FATURA_CONFERIDA',
        `'${comp}`,
        rec.cardName,
        rec.updatedAt || new Date().toISOString(),
        JSON.stringify(rec),
        rec.adjustmentConfirmed ? 'conferida' : 'pendente',
      ])
    ),
    [
      'SYNC_META',
      'VERSION_GATE',
      APP_VERSION,
      String(SCHEMA_VERSION),
      new Date().toISOString(),
      `${getOrCreateDeviceId()}|${APP_VERSION}-s${SCHEMA_VERSION}-${Date.now().toString(36)}`,
    ],
  ];
}

/**
 * Non-blocking background sync strictly for the `Config_Usuarios` tab.
 * Persists authorized Gmails (Master/Secundário/Inativo), card cycles, fixed templates and Zeu shortcut immediately.
 */
export async function syncConfigUsuariosBackground(
  accessToken: string,
  spreadsheetId: string,
  db: LocalFinanceDB
): Promise<void> {
  const configRows = buildConfigUsuariosRows(db);

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: [`${SHEET_TABS.CONFIG}!A1:F2000`],
      }),
    }
  );

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          {
            range: `${SHEET_TABS.CONFIG}!A1`,
            values: [CONFIG_HEADERS, ...configRows],
          },
        ],
      }),
    }
  );
}

/**
 * Queries the official spreadsheet `Controle Financeiro Minimercado InHouse` (including files shared with the user)
 * and reads `Config_Usuarios` so newly authorized Secundário Gmails are recognized on any device.
 */
export async function fetchAuthorizedUsersFromSheets(
  accessToken: string,
  preferredSpreadsheetId?: string
): Promise<{ spreadsheetId: string; users: AuthorizedUser[] } | null> {
  let targetId = (preferredSpreadsheetId || '').trim();

  if (!targetId) {
    const safeName = SPREADSHEET_NAME.replace(/'/g, "\\'");
    const q = encodeURIComponent(
      `name='${safeName}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`
    );
    const search = await googleFetch<{
      files?: Array<{ id: string; name: string }>;
    }>(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&orderBy=modifiedTime%20desc&pageSize=5&spaces=drive`,
      accessToken
    );
    targetId = search.files?.[0]?.id || '';
  }

  if (!targetId) return null;

  const data = await googleFetch<{
    values?: string[][];
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(targetId)}/values/${encodeURIComponent(`${SHEET_TABS.CONFIG}!A2:F1000`)}`,
    accessToken
  );

  const rows = data.values || [];
  const users: AuthorizedUser[] = [];
  for (const row of rows) {
    if ((row[0] || '').trim().toUpperCase() !== 'USUARIO') continue;
    const email = (row[1] || '').trim().toLowerCase();
    if (!email.includes('@')) continue;
    const rawRoleField = (row[2] || '').trim().toLowerCase();
    const [rolePart, statusPart] = rawRoleField.split('|');
    const role = rolePart === 'master' ? 'master' : 'secundario';
    const active = role === 'master' ? true : statusPart !== 'inativo';
    users.push({
      id: (row[4] || generateId('USR')).trim(),
      name: (row[3] || email).trim(),
      email,
      role,
      active,
      addedAt: (row[5] || new Date().toISOString()).trim(),
    });
  }

  return { spreadsheetId: targetId, users };
}

/**
 * Lightweight pre-write remote version check (reads SYNC_META from Config_Usuarios).
 * Used to block stale PWA clients before overwriting newer remote writes.
 */
export async function fetchRemoteSyncVersionMeta(
  accessToken: string,
  spreadsheetId: string
): Promise<RemoteSyncVersionMeta | null> {
  try {
    const data = await googleFetch<{ values?: string[][] }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${SHEET_TABS.CONFIG}!A2:F1000`)}`,
      accessToken
    );
    const rows = data.values || [];
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i];
      if ((row[0] || '').trim().toUpperCase() === 'SYNC_META') {
        const appVersion = (row[2] || '').trim();
        const schemaVersion = Number.parseInt((row[3] || '').trim(), 10);
        const updatedAt = (row[4] || '').trim() || new Date().toISOString();
        const [deviceId, etag] = (row[5] || '').split('|');
        return {
          appVersion: appVersion || APP_VERSION,
          schemaVersion: Number.isFinite(schemaVersion) ? schemaVersion : 1,
          updatedAt,
          deviceId: (deviceId || '').trim() || undefined,
          etag: (etag || '').trim() || undefined,
        };
      }
    }
    return null;
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    return null;
  }
}

/**
 * Pushes LocalFinanceDB cleanly to all tabs (including Tombstones + SYNC_META version stamp)
 * and enforces version gate against newer remote writes BEFORE clearing/writing.
 * MUST ONLY be invoked after explicit user confirmation!
 */
export async function pushToGoogleSheets(
  accessToken: string,
  spreadsheetId: string,
  db: LocalFinanceDB
): Promise<void> {
  // Version / ETag gate: refuse writes from stale bundles if a newer appVersion/schemaVersion wrote remotely
  const remoteVersion = await fetchRemoteSyncVersionMeta(accessToken, spreadsheetId);
  assertLocalVersionNotOutdated(remoteVersion);

  // Build Fechamento_Mensal rows (prefix YYYY-MM with ' so USER_ENTERED keeps it as literal text)
  const fechamentoRows = buildFechamentoSheetRows(db.monthlyClosings);

  // Build Lancamentos_Contas rows (16 cols with Categoria; prefix Mês & Parcela with ' so Sheets doesn't convert "1/3" to a date)
  const lancamentoRows = [...db.transactions]
    .sort((a, b) => a.competencia.localeCompare(b.competencia) || a.purchaseDate.localeCompare(b.purchaseDate))
    .map((t) => [
      t.purchaseDate,
      `'${t.competencia}`,
      inferSheetExpenseType(t),
      formatCategoryCell(getTransactionCategory(t), getTransactionSubcategory(t)),
      t.description,
      t.kind === 'cartao'
        ? t.cardName || 'Cartão Atacadão'
        : t.cardName
          ? `${t.paymentMethod} (${t.cardName})`
          : t.paymentMethod,
      `'${t.installmentNumber}/${t.totalInstallments}`,
      t.amount,
      t.checked ? t.paidAmount || t.amount : 0,
      t.checked ? 'Pago' : t.projectedStatus === 'Previsto' ? 'Previsto' : 'Pendente',
      t.createdBy || '',
      t.checkedAt ? t.checkedAt.slice(0, 10) : '',
      t.id,
      t.groupId,
      t.isRecurring ? 'Sim' : 'Não',
      t.captureOrigin === 'foto'
        ? 'Foto'
        : t.captureOrigin === 'audio'
          ? 'Áudio'
          : t.source,
    ]);

  // Build Config_Usuarios rows (includes SYNC_META version stamp)
  const configRows = buildConfigUsuariosRows(db);

  // Build Lixeira rows
  const lixeiraRows = db.trash.map((item) => [
    item.deletedAt,
    item.deletedBy,
    item.original.id,
    item.original.purchaseDate,
    `'${item.original.competencia}`,
    inferSheetExpenseType(item.original),
    item.original.description,
    item.original.kind === 'cartao'
      ? item.original.cardName || 'Cartão Atacadão'
      : item.original.paymentMethod,
    `'${item.original.installmentNumber}/${item.original.totalInstallments}`,
    item.original.amount,
    item.original.source,
  ]);

  // Build Tombstones rows (written with RAW so cycleKey & ISO timestamps stay intact)
  const tombstoneRows = mergeTombstones(db.tombstones || [], []).map((tb) => [
    tb.id,
    tb.canonicalKey,
    tb.cycleKey,
    tb.deletedAt,
    tb.deviceId,
    tb.entityType || 'transaction',
  ]);

  // Ensure legacy tabs, Tombstones tab, and the 4 fixed structured backup tabs exist
  await ensureRequiredTabsAndHeaders(accessToken, spreadsheetId);
  const structuredTabs = buildStructuredBackupTabsData(db);

  // Clear existing data rows (keeping tabs intact) then write clean batches
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: [
          `${SHEET_TABS.FECHAMENTO}!A1:T5000`,
          `${SHEET_TABS.LANCAMENTOS}!A1:P10000`,
          `${SHEET_TABS.CONFIG}!A1:F2000`,
          `${SHEET_TABS.LIXEIRA}!A1:K5000`,
          `${SHEET_TABS.TOMBSTONES}!A1:F5000`,
          `${STRUCTURED_BACKUP_TABS.HISTORICO_FECHAMENTO}!A1:S5000`,
          `${STRUCTURED_BACKUP_TABS.LANCAMENTOS_SAIDAS}!A1:O10000`,
          `${STRUCTURED_BACKUP_TABS.LANCAMENTOS_ENTRADAS}!A1:L5000`,
          `${STRUCTURED_BACKUP_TABS.CONFIG_CARTOES_BACKUP}!A1:F2000`,
        ],
      }),
    }
  );

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          { range: `${SHEET_TABS.FECHAMENTO}!A1`, values: [FECHAMENTO_HEADERS, ...fechamentoRows] },
          { range: `${SHEET_TABS.LANCAMENTOS}!A1`, values: [LANCAMENTOS_HEADERS, ...lancamentoRows] },
          { range: `${SHEET_TABS.CONFIG}!A1`, values: [CONFIG_HEADERS, ...configRows] },
          { range: `${SHEET_TABS.LIXEIRA}!A1`, values: [LIXEIRA_HEADERS, ...lixeiraRows] },
        ],
      }),
    }
  );

  // Write Tombstones + the 4 structured backup tabs with RAW so Ciclo (AAAA-MM), Parcela (1/N) and ISO timestamps never get converted
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: [
          {
            range: `${SHEET_TABS.TOMBSTONES}!A1`,
            values: [TOMBSTONES_HEADERS, ...tombstoneRows],
          },
          {
            range: `${STRUCTURED_BACKUP_TABS.HISTORICO_FECHAMENTO}!A1`,
            values: structuredTabs.historicoFechamento,
          },
          {
            range: `${STRUCTURED_BACKUP_TABS.LANCAMENTOS_SAIDAS}!A1`,
            values: structuredTabs.lancamentosSaidas,
          },
          {
            range: `${STRUCTURED_BACKUP_TABS.LANCAMENTOS_ENTRADAS}!A1`,
            values: structuredTabs.lancamentosEntradas,
          },
          {
            range: `${STRUCTURED_BACKUP_TABS.CONFIG_CARTOES_BACKUP}!A1`,
            values: structuredTabs.configCartoesBackup,
          },
        ],
      }),
    }
  );

  await applyProfessionalSheetFormatting(accessToken, spreadsheetId).catch(() => {});
}

/**
 * Read-only comparison between the local App cache and the live Google Spreadsheet ("Verificar divergências").
 * Never mutates either the App or the Spreadsheet.
 */
export async function compareAppWithGoogleSheets(
  accessToken: string,
  spreadsheetId: string,
  localDb: LocalFinanceDB,
  spreadsheetName?: string,
  selectedCompetencia?: string
): Promise<SheetComparisonReport> {
  const { mergedDb: remoteSnapshot } = await pullFromGoogleSheets(
    accessToken,
    spreadsheetId,
    localDb,
    { overwriteLocal: true }
  );

  const appTxs = localDb.transactions;
  const sheetTxs = remoteSnapshot.transactions;

  const sheetById = new Map<string, FinanceTransaction>();
  const sheetByCanonical = new Map<string, FinanceTransaction[]>();
  const sheetByLooseKey = new Map<string, FinanceTransaction[]>();

  const buildLooseKey = (tx: FinanceTransaction) =>
    `${(tx.cardName || tx.paymentMethod).toLowerCase()}|${normalizeDescriptionForKey(tx.description)}|${tx.installmentNumber}/${tx.totalInstallments}`;

  for (const tx of sheetTxs) {
    sheetById.set(tx.id, tx);
    const canon = getTransactionCanonicalKey(tx);
    const canonBucket = sheetByCanonical.get(canon) || [];
    canonBucket.push(tx);
    sheetByCanonical.set(canon, canonBucket);

    const loose = buildLooseKey(tx);
    const looseBucket = sheetByLooseKey.get(loose) || [];
    looseBucket.push(tx);
    sheetByLooseKey.set(loose, looseBucket);
  }

  const toleranceBRL = getReconciliationToleranceBRL(localDb);
  const matchedSheetIds = new Set<string>();
  const onlyInApp: FinanceTransaction[] = [];
  const conflictingItems: SheetConflictItem[] = [];
  let absorbedRoundingCount = 0;

  for (const appTx of appTxs) {
    const canon = getTransactionCanonicalKey(appTx);
    let sheetMatch: FinanceTransaction | undefined;
    const idHit = sheetById.get(appTx.id);
    if (idHit && !matchedSheetIds.has(idHit.id)) {
      sheetMatch = idHit;
    }
    if (!sheetMatch) {
      sheetMatch = (sheetByCanonical.get(canon) || []).find((s) => !matchedSheetIds.has(s.id));
    }
    if (!sheetMatch) {
      sheetMatch = (sheetByLooseKey.get(buildLooseKey(appTx)) || []).find(
        (s) => !matchedSheetIds.has(s.id)
      );
    }

    if (!sheetMatch) {
      onlyInApp.push(appTx);
      continue;
    }

    matchedSheetIds.add(sheetMatch.id);
    const diffs: string[] = [];
    const amountDiff = Math.abs(appTx.amount - sheetMatch.amount);
    if (amountDiff > toleranceBRL + 0.0001) {
      diffs.push(
        `Valor: App R$ ${appTx.amount.toFixed(2).replace('.', ',')} × Planilha R$ ${sheetMatch.amount.toFixed(2).replace('.', ',')}`
      );
    } else if (amountDiff > 0.0001) {
      absorbedRoundingCount += 1;
    }
    if (appTx.checked !== sheetMatch.checked) {
      diffs.push(
        `Status: App ${appTx.checked ? 'Pago' : 'Pendente'} × Planilha ${sheetMatch.checked ? 'Pago' : 'Pendente'}`
      );
    }
    if (appTx.competencia !== sheetMatch.competencia) {
      diffs.push(`Mês: App ${appTx.competencia} × Planilha ${sheetMatch.competencia}`);
    }
    if (diffs.length > 0) {
      conflictingItems.push({
        id: appTx.id,
        appTx,
        sheetTx: sheetMatch,
        differences: diffs,
      });
    }
  }

  const onlyInSheet: FinanceTransaction[] = sheetTxs.filter(
    (sTx) => !matchedSheetIds.has(sTx.id)
  );

  // Detect internal duplicate candidates across months in local app (respecting cent tolerance)
  const byComp = new Map<string, FinanceTransaction[]>();
  for (const tx of appTxs) {
    const arr = byComp.get(tx.competencia) || [];
    arr.push(tx);
    byComp.set(tx.competencia, arr);
  }
  const duplicateAppItems: SheetDuplicateItem[] = [];
  for (const monthList of byComp.values()) {
    const dupMap = findMonthDuplicateMap(monthList, toleranceBRL);
    const seenKeys = new Map<string, string>();
    for (const tx of monthList) {
      const key = `${(tx.cardName || tx.paymentMethod).toLowerCase()}|${normalizeDescriptionForKey(tx.description)}|${Math.round(tx.amount * 100)}|${tx.installmentNumber}/${tx.totalInstallments}`;
      if (seenKeys.has(key)) {
        duplicateAppItems.push({
          tx,
          duplicateOfId: seenKeys.get(key)!,
          reason: dupMap.get(tx.id)?.summary || 'Lançamento repetido no mesmo mês',
        });
      } else {
        seenKeys.set(key, tx.id);
      }
    }
  }

  const appTxTotal = Number(appTxs.reduce((acc, t) => acc + t.amount, 0).toFixed(2));
  const sheetTxTotal = Number(sheetTxs.reduce((acc, t) => acc + t.amount, 0).toFixed(2));
  const totalDiffBRL = Number((appTxTotal - sheetTxTotal).toFixed(2));
  const withinTolerance = Math.abs(totalDiffBRL) <= toleranceBRL + 0.0001;

  // Cycle-specific confrontation against Historico_Fechamento (in addition to legacy tabs)
  let cycleComparison: CycleHistoricoComparison | undefined;
  const remoteHistoricoMap = remoteSnapshot.historicoFechamento || {};
  if (selectedCompetencia && /^\d{4}-\d{2}$/.test(selectedCompetencia)) {
    const remoteHistRow = remoteHistoricoMap[selectedCompetencia] || null;
    const fallbackInfo = getCycleHistoricalFallback(
      {
        ...localDb,
        historicoFechamento: {
          ...(localDb.historicoFechamento || {}),
          ...remoteHistoricoMap,
        },
      },
      selectedCompetencia
    );

    const interSummary = computeInterCashSummary(localDb, selectedCompetencia);
    const monthTotals = computeMonthTotals(localDb, selectedCompetencia);

    const appEntradas = fallbackInfo.isHistoricalConsolidatedFallback
      ? (fallbackInfo.record?.totalEntradasInter ?? 0)
      : Number(interSummary.interTotalAvailable.toFixed(2));
    const appSaidas = fallbackInfo.isHistoricalConsolidatedFallback
      ? (fallbackInfo.record?.totalCompromissos ?? 0)
      : Number(monthTotals.totalContasPagar.toFixed(2));
    const appLiquido = fallbackInfo.isHistoricalConsolidatedFallback
      ? (fallbackInfo.record?.liquidoTotal ?? 0)
      : Number((appEntradas - appSaidas).toFixed(2));

    const sheetHistoricoEntradas = remoteHistRow?.totalEntradasInter ?? 0;
    const sheetHistoricoSaidas = remoteHistRow?.totalCompromissos ?? 0;
    const sheetHistoricoLiquido = remoteHistRow?.liquidoTotal ?? 0;

    const localClosingForComp = localDb.monthlyClosings?.[selectedCompetencia];
    const localHistForComp = localDb.historicoFechamento?.[selectedCompetencia];
    const appVendaBrutaRef = Number(
      (
        localClosingForComp?.grossSales ??
        localHistForComp?.vendaBrutaRefMesAnt ??
        0
      ).toFixed(2)
    );
    const sheetHistoricoVendaBrutaRef = Number(
      (remoteHistRow?.vendaBrutaRefMesAnt ?? 0).toFixed(2)
    );
    const vendaBrutaRefDiff = Number(
      (appVendaBrutaRef - sheetHistoricoVendaBrutaRef).toFixed(2)
    );

    const entradasDiff = Number((appEntradas - sheetHistoricoEntradas).toFixed(2));
    const saidasDiff = Number((appSaidas - sheetHistoricoSaidas).toFixed(2));
    const liquidoDiff = Number((appLiquido - sheetHistoricoLiquido).toFixed(2));
    const hasVendaBrutaDivergence =
      Boolean(remoteHistRow) &&
      (appVendaBrutaRef > 0.005 || sheetHistoricoVendaBrutaRef > 0.005) &&
      Math.abs(vendaBrutaRefDiff) > toleranceBRL + 0.0001;

    const matchesWithinTolerance =
      Boolean(remoteHistRow) &&
      Math.abs(entradasDiff) <= toleranceBRL + 0.0001 &&
      Math.abs(saidasDiff) <= toleranceBRL + 0.0001 &&
      Math.abs(liquidoDiff) <= toleranceBRL + 0.0001;

    let summaryMessage: string;
    if (fallbackInfo.isHistoricalConsolidatedFallback && remoteHistRow) {
      summaryMessage = `Ciclo em Modo Histórico/Consolidado (Historico_Fechamento · Status: ${remoteHistRow.status}). Sem lançamentos individuais detalhados — exibindo consolidado da planilha.`;
    } else if (!remoteHistRow) {
      summaryMessage = `Ciclo ${selectedCompetencia} ainda não possui linha consolidada na aba Historico_Fechamento da planilha.`;
    } else if (matchesWithinTolerance && !hasVendaBrutaDivergence) {
      summaryMessage = `Lançamentos detalhados do ciclo conferem com Historico_Fechamento dentro da tolerância (±R$ ${toleranceBRL.toFixed(2).replace('.', ',')}).`;
    } else if (matchesWithinTolerance && hasVendaBrutaDivergence) {
      summaryMessage = `Caixa (Entradas/Saídas/Líquido) confere, mas há divergência na Venda Bruta de referência (App: R$ ${appVendaBrutaRef
        .toFixed(2)
        .replace('.', ',')} × Planilha: R$ ${sheetHistoricoVendaBrutaRef
        .toFixed(2)
        .replace('.', ',')}) — apenas KPI informativo, fora do 70/30.`;
    } else {
      summaryMessage = `Divergência entre lançamentos detalhados do App e Historico_Fechamento neste ciclo (Líquido: dif. R$ ${Math.abs(liquidoDiff).toFixed(2).replace('.', ',')}).`;
    }

    cycleComparison = {
      competencia: selectedCompetencia,
      isConsolidatedMode: fallbackInfo.isHistoricalConsolidatedFallback,
      hasHistoricoRow: Boolean(remoteHistRow),
      historicoStatus: remoteHistRow?.status,
      appEntradas,
      sheetHistoricoEntradas,
      appSaidas,
      sheetHistoricoSaidas,
      appLiquido,
      sheetHistoricoLiquido,
      appVendaBrutaRef,
      sheetHistoricoVendaBrutaRef,
      vendaBrutaRefDiff,
      entradasDiff,
      saidasDiff,
      liquidoDiff,
      matchesWithinTolerance,
      summaryMessage,
    };
  }

  const cycleDiffDetails =
    selectedCompetencia && /^\d{4}-\d{2}$/.test(selectedCompetencia)
      ? buildCycleComparisonDiff({
          localDb,
          remoteTransactions: sheetTxs,
          competencia: selectedCompetencia,
        })
      : undefined;

  return {
    comparedAt: new Date().toISOString(),
    spreadsheetName: spreadsheetName || localDb.sheetsMeta.spreadsheetName || SPREADSHEET_NAME,
    appTxCount: appTxs.length,
    sheetTxCount: sheetTxs.length,
    appTxTotal,
    sheetTxTotal,
    totalDiffBRL,
    toleranceBRL,
    withinTolerance,
    absorbedRoundingCount,
    onlyInAppCount: onlyInApp.length,
    onlyInSheetCount: onlyInSheet.length,
    conflictsCount: conflictingItems.length,
    duplicateInAppCount: duplicateAppItems.length,
    appClosingsCount: Object.keys(localDb.monthlyClosings).length,
    sheetClosingsCount: Object.keys(remoteSnapshot.monthlyClosings).length,
    sheetHistoricoCount: Object.keys(remoteHistoricoMap).length,
    cycleComparison,
    cycleDiffDetails,
    onlyInAppSamples: onlyInApp
      .slice(0, 5)
      .map((t) => `${t.competencia} · ${t.description} (R$ ${t.amount.toFixed(2).replace('.', ',')})`),
    onlyInSheetSamples: onlyInSheet
      .slice(0, 5)
      .map((t) => `${t.competencia} · ${t.description} (R$ ${t.amount.toFixed(2).replace('.', ',')})`),
    onlyInAppItems: onlyInApp,
    onlyInSheetItems: onlyInSheet,
    conflictingItems,
    duplicateAppItems,
  };
}

function normalizeCicloKeyForSheet(raw: string): string {
  const clean = (raw || '').trim().replace(/^'/, '');
  if (!clean) return '';
  if (/^\d{4}-\d{2}$/.test(clean)) return clean;
  const iso = /^(\d{4})-(\d{1,2})-\d{1,2}/.exec(clean);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}`;
  const yyyySlash = /^(\d{4})\/(\d{1,2})$/.exec(clean);
  if (yyyySlash) return `${yyyySlash[1]}-${yyyySlash[2].padStart(2, '0')}`;
  const mmYyyy = /^(\d{1,2})\/(\d{4})$/.exec(clean);
  if (mmYyyy) return `${mmYyyy[2]}-${mmYyyy[1].padStart(2, '0')}`;
  const ddMmYyyy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(clean);
  if (ddMmYyyy) return `${ddMmYyyy[3]}-${ddMmYyyy[2].padStart(2, '0')}`;
  return '';
}

async function resolveHistoricoSheetMeta(
  accessToken: string,
  spreadsheetId: string
): Promise<{ title: string; sheetId: number } | null> {
  const norm = (t: string) =>
    (t || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_');

  const meta = await googleFetch<{
    sheets?: Array<{ properties?: { title?: string; sheetId?: number } }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(title,sheetId)`,
    accessToken
  );

  const sheets = meta.sheets || [];
  const exact =
    sheets.find((s) => norm(s.properties?.title || '') === 'historico_fechamento') ||
    sheets.find((s) => {
      const n = norm(s.properties?.title || '');
      return n.includes('historico') && n.includes('fechamento');
    });

  if (!exact?.properties?.title || exact.properties.sheetId === undefined) return null;
  return { title: exact.properties.title, sheetId: exact.properties.sheetId };
}

function columnIndexToA1(indexZeroBased: number): string {
  let n = indexZeroBased + 1;
  let col = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col || 'A';
}

/**
 * Surgically updates (or inserts) a single cycle row in the `Historico_Fechamento` tab
 * of Google Sheets, keeping all other historical rows intact and respecting the sheet's header layout.
 */
export async function upsertHistoricoFechamentoRowBackground(
  accessToken: string,
  spreadsheetId: string,
  summary: HistoricalClosingSummary
): Promise<{ action: 'updated' | 'appended'; rowNumber: number }> {
  await ensureRequiredTabsAndHeaders(accessToken, spreadsheetId);
  const sheetMeta = await resolveHistoricoSheetMeta(accessToken, spreadsheetId);
  const tabTitle = sheetMeta?.title || STRUCTURED_BACKUP_TABS.HISTORICO_FECHAMENTO;
  const escapedTab = `'${tabTitle.replace(/'/g, "''")}'`;

  const existing = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
      `${escapedTab}!A1:Z5000`
    )}`,
    accessToken
  );
  const rows = existing.values || [];
  const headerRow = rows[0] || [];

  const normHeader = (s: string) =>
    (s || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_');

  const colIndexMap = new Map<string, number>();
  headerRow.forEach((h, idx) => {
    const k = normHeader(h);
    if (k) colIndexMap.set(k, idx);
  });

  const hasRecognizedHeader =
    colIndexMap.has('ciclo') ||
    colIndexMap.has('total_entradas_inter') ||
    colIndexMap.has('mes') ||
    colIndexMap.has('competencia');

  const cicloColIdx =
    colIndexMap.get('ciclo') ??
    colIndexMap.get('mes') ??
    colIndexMap.get('competencia') ??
    0;

  const split7030 = computePartnership7030Split(summary.ciclo, summary.liquidoTotal);
  const canonicalRow: Array<string | number> = [
    summary.ciclo,
    summary.dataFechamento || '',
    summary.status || 'Aberto',
    Number(summary.vendaBrutaRefMesAnt.toFixed(2)),
    Number(summary.retencaoShoppbudPct.toFixed(2)),
    Number(summary.entradaShoppbudInter.toFixed(2)),
    Number(summary.entradaPagBankInter.toFixed(2)),
    Number(summary.entradaZeuConfirmada.toFixed(2)),
    Number(summary.totalEntradasInter.toFixed(2)),
    Number(summary.totalCompromissos.toFixed(2)),
    Number(summary.pagoNoCiclo.toFixed(2)),
    Number(summary.pendenteNoCiclo.toFixed(2)),
    Number(summary.liquidoTotal.toFixed(2)),
    split7030.retidoLoja70,
    split7030.repasseEvandro30,
    Number(summary.adiantamentosEvandro.toFixed(2)),
    split7030.semDistribuicaoDeficit ? 'Sim' : 'Nao',
    summary.observacoes || '',
    Number(Math.max(0, summary.retiradaInvestimentoCrystian || 0).toFixed(2)),
  ];

  // Find existing row index (skipping header row 0 when recognized)
  let matchedRowIndex = -1;
  const startIdx = hasRecognizedHeader ? 1 : 0;
  for (let i = startIdx; i < rows.length; i += 1) {
    if (normalizeCicloKeyForSheet(rows[i]?.[cicloColIdx] || '') === summary.ciclo) {
      matchedRowIndex = i;
      break;
    }
  }

  let rowValues: Array<string | number> = canonicalRow;
  if (hasRecognizedHeader) {
    const existingRow = matchedRowIndex >= 0 ? rows[matchedRowIndex] || [] : [];
    const width = Math.max(headerRow.length, existingRow.length, canonicalRow.length);
    const merged: Array<string | number> = Array.from({ length: width }, (_, idx) =>
      existingRow[idx] !== undefined ? existingRow[idx] : ''
    );
    const assignByKeys = (keys: string[], value: string | number, fallbackIdx: number) => {
      for (const k of keys) {
        const idx = colIndexMap.get(k);
        if (idx !== undefined) {
          merged[idx] = value;
          return;
        }
      }
      if (fallbackIdx < width) merged[fallbackIdx] = value;
    };

    assignByKeys(['ciclo', 'mes', 'competencia'], summary.ciclo, 0);
    assignByKeys(['data_fechamento'], summary.dataFechamento || '', 1);
    assignByKeys(['status', 'status_fechamento'], summary.status || 'Aberto', 2);
    assignByKeys(
      ['venda_bruta_ref_mes_ant', 'venda_bruta', 'vendas_brutas', 'faturamento_bruto'],
      Number(summary.vendaBrutaRefMesAnt.toFixed(2)),
      3
    );
    assignByKeys(
      ['retencao_shoppbud_pct', 'retencao_pct', 'retencao_shoppbud'],
      Number(summary.retencaoShoppbudPct.toFixed(2)),
      4
    );
    assignByKeys(
      ['entrada_shoppbud_inter', 'shoppbud_inter'],
      Number(summary.entradaShoppbudInter.toFixed(2)),
      5
    );
    assignByKeys(
      ['entrada_pagbank_inter', 'pagbank_inter'],
      Number(summary.entradaPagBankInter.toFixed(2)),
      6
    );
    assignByKeys(
      ['entrada_zeu_confirmada', 'zeu_inter'],
      Number(summary.entradaZeuConfirmada.toFixed(2)),
      7
    );
    assignByKeys(
      ['total_entradas_inter', 'entradas_inter', 'total_entradas', 'entradas'],
      Number(summary.totalEntradasInter.toFixed(2)),
      8
    );
    assignByKeys(
      ['total_compromissos', 'debitos', 'total_saidas', 'compromissos'],
      Number(summary.totalCompromissos.toFixed(2)),
      9
    );
    assignByKeys(['pago_no_ciclo'], Number(summary.pagoNoCiclo.toFixed(2)), 10);
    assignByKeys(['pendente_no_ciclo'], Number(summary.pendenteNoCiclo.toFixed(2)), 11);
    assignByKeys(
      ['liquido_total', 'saldo_liquido', 'lucro_liquido', 'saldo'],
      Number(summary.liquidoTotal.toFixed(2)),
      12
    );
    assignByKeys(['retido_loja_70', 'loja_70'], split7030.retidoLoja70, 13);
    assignByKeys(['repasse_evandro_30', 'evandro_30'], split7030.repasseEvandro30, 14);
    assignByKeys(['adiantamentos_evandro'], Number(summary.adiantamentosEvandro.toFixed(2)), 15);
    assignByKeys(['sem_distribuicao_deficit'], split7030.semDistribuicaoDeficit ? 'Sim' : 'Nao', 16);
    assignByKeys(['observacoes', 'obs'], summary.observacoes || '', 17);
    assignByKeys(
      [
        'retirada_investimento_crystian',
        'retirada_crystian',
        'investimento_crystian',
        'crystian',
      ],
      Number(Math.max(0, summary.retiradaInvestimentoCrystian || 0).toFixed(2)),
      18
    );
    rowValues = merged;
  }

  const endCol = columnIndexToA1(rowValues.length - 1);

  if (matchedRowIndex >= 0) {
    const rowNumber = matchedRowIndex + 1;
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
        `${escapedTab}!A${rowNumber}:${endCol}${rowNumber}`
      )}?valueInputOption=RAW`,
      accessToken,
      {
        method: 'PUT',
        body: JSON.stringify({ values: [rowValues] }),
      }
    );
    return { action: 'updated', rowNumber };
  }

  const nextRowNumber = Math.max(2, rows.length + 1);
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
      `${escapedTab}!A${nextRowNumber}:${endCol}${nextRowNumber}`
    )}?valueInputOption=RAW`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({ values: [rowValues] }),
    }
  );
  return { action: 'appended', rowNumber: nextRowNumber };
}

/**
 * Surgically deletes ONLY the matching cycle row(s) from the `Historico_Fechamento` tab
 * in Google Sheets using `deleteDimension`, leaving every other cycle untouched.
 */
export async function deleteHistoricoFechamentoRowBackground(
  accessToken: string,
  spreadsheetId: string,
  ciclo: string
): Promise<{ deletedRows: number }> {
  const sheetMeta = await resolveHistoricoSheetMeta(accessToken, spreadsheetId);
  if (!sheetMeta) return { deletedRows: 0 };

  const escapedTab = `'${sheetMeta.title.replace(/'/g, "''")}'`;
  const existing = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
      `${escapedTab}!A1:Z5000`
    )}`,
    accessToken
  );
  const rows = existing.values || [];
  const headerRow = rows[0] || [];
  const normHeader = (s: string) =>
    (s || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_');

  let cicloColIdx = 0;
  let hasRecognizedHeader = false;
  headerRow.forEach((h, idx) => {
    const k = normHeader(h);
    if (k === 'ciclo' || k === 'mes' || k === 'competencia') {
      cicloColIdx = idx;
      hasRecognizedHeader = true;
    }
  });

  // Collect all matching 0-based indices (excluding header row 0 when recognized) in descending order
  const matchingIndices: number[] = [];
  const startIdx = hasRecognizedHeader ? 1 : 0;
  for (let i = startIdx; i < rows.length; i += 1) {
    if (normalizeCicloKeyForSheet(rows[i]?.[cicloColIdx] || '') === ciclo) {
      matchingIndices.push(i);
    }
  }
  if (matchingIndices.length === 0) return { deletedRows: 0 };

  matchingIndices.sort((a, b) => b - a);
  const requests = matchingIndices.map((idx) => ({
    deleteDimension: {
      range: {
        sheetId: sheetMeta.sheetId,
        dimension: 'ROWS',
        startIndex: idx,
        endIndex: idx + 1,
      },
    },
  }));

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ requests }),
    }
  );

  return { deletedRows: matchingIndices.length };
}

