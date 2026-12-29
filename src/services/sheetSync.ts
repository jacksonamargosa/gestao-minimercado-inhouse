import {
  APP_BRAND_NAME,
  DEFAULT_SPREADSHEET_ID,
  DEFAULT_SPREADSHEET_NAME,
  ENV_DEFAULT_SCRIPT_URL,
  ENV_DEFAULT_SHEET_WEB_URL,
  resolveSheetScriptUrl,
  resolveSheetWebUrl,
} from '../config/appDefaults';
import {
  buildCanonicalKey,
  getTransactionCanonicalKey,
  isCycleLocked,
  isPicoleSeasonalTransaction,
  upsertTransactionsWithCanonicalMerge,
} from '../storage/localDb';
import type {
  ClosingStatus,
  EvandroNatureza,
  FinanceTransaction,
  LocalFinanceDB,
  MonthlyClosingRecord,
  PaymentMethod,
  RemoteSyncVersionMeta,
  SyncTombstone,
} from '../types/finance';
import { APP_VERSION, SCHEMA_VERSION, getOrCreateDeviceId } from '../utils/appVersion';
import { assertLocalVersionNotOutdated } from '../utils/pwaVersionGuard';
import {
  appendTombstonesRespectingLock,
  isTransactionTombstoned,
  mergeTombstones,
} from '../utils/syncTombstones';

export type SheetV2LaunchStatus = 'Pago' | 'Pendente' | 'deleted';

export interface SheetV2LaunchRecord {
  id: string;
  groupId: string;
  canonicalKey: string;
  cycleKey: string;
  purchaseDate: string;
  competencia: string;
  description: string;
  amount: number;
  totalPurchaseAmount: number;
  kind: FinanceTransaction['kind'];
  category: string;
  paymentMethod: PaymentMethod;
  cardName?: string;
  installmentNumber: number;
  totalInstallments: number;
  status: SheetV2LaunchStatus;
  checked: boolean;
  origemLancamento?: FinanceTransaction['origemLancamento'];
  repasseZeuId?: string;
  tipoLinhaZeu?: FinanceTransaction['tipoLinhaZeu'];
  evandroNatureza?: EvandroNatureza;
  isPartnerAdvance?: boolean;
  isRecurring: boolean;
  updatedAt: string;
  deletedAt: string | null;
  deviceId?: string;
}

export interface SheetV2CycleRecord {
  cycleKey: string;
  competencia: string;
  status: ClosingStatus | string;
  grossSales?: number;
  netReceived?: number;
  notes?: string;
  closedAt?: string;
  updatedAt?: string;
}

export interface SheetV2PullResult {
  ok: boolean;
  brand: string;
  spreadsheetName: string;
  spreadsheetUrl: string;
  launches: SheetV2LaunchRecord[];
  /** Alias PT-BR mantido em sincronia com `launches`. */
  lancamentos: SheetV2LaunchRecord[];
  cycles: SheetV2CycleRecord[];
  /** Alias PT-BR mantido em sincronia com `cycles`. */
  ciclos: SheetV2CycleRecord[];
  tombstones: SyncTombstone[];
  remoteSyncVersion?: RemoteSyncVersionMeta;
  pulledAt: string;
}

export interface SheetV2UpsertPayload {
  action: 'upsert';
  spreadsheetId: string;
  spreadsheetName: string;
  appVersion: string;
  schemaVersion: number;
  deviceId: string;
  canonicalKey: string;
  cycleKey: string;
  updatedAt: string;
  deletedAt: string | null;
  item: SheetV2LaunchRecord;
  items: SheetV2LaunchRecord[];
}

export interface SheetV2DeletePayload {
  action: 'delete';
  spreadsheetId: string;
  spreadsheetName: string;
  appVersion: string;
  schemaVersion: number;
  deviceId: string;
  id: string;
  canonicalKey: string;
  cycleKey: string;
  deletedAt: string;
  updatedAt: string;
  status: 'deleted';
  entityType: 'transaction' | 'transfer';
  items: Array<{
    id: string;
    canonicalKey: string;
    cycleKey: string;
    deletedAt: string;
    updatedAt: string;
    deviceId: string;
    status: 'deleted';
    entityType: 'transaction' | 'transfer';
  }>;
}

export interface SheetSyncRequestOptions {
  scriptUrl?: string;
  cycleKey?: string;
  remoteVersion?: RemoteSyncVersionMeta | null;
  signal?: AbortSignal;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pickString(obj: Record<string, unknown>, keys: string[], fallback = ''): string {
  for (const key of keys) {
    const raw = obj[key];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return String(raw);
    }
  }
  return fallback;
}

function pickNumber(obj: Record<string, unknown>, keys: string[], fallback = 0): number {
  for (const key of keys) {
    const raw = obj[key];
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (typeof raw === 'string' && raw.trim()) {
      const normalized = raw
        .trim()
        .replace(/R\$/gi, '')
        .replace(/\s+/g, '')
        .replace(/\.(?=\d{3}(?:[,.]|$))/g, '')
        .replace(',', '.');
      const parsed = Number(normalized);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

function pickBoolean(obj: Record<string, unknown>, keys: string[], fallback = false): boolean {
  for (const key of keys) {
    const raw = obj[key];
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'string') {
      const low = raw.trim().toLowerCase();
      if (low === 'true' || low === '1' || low === 'sim' || low === 'pago') return true;
      if (low === 'false' || low === '0' || low === 'nao' || low === 'não' || low === 'pendente') {
        return false;
      }
    }
  }
  return fallback;
}

function normalizeCycleKey(raw: string): string {
  const clean = raw.trim().replace(/^'/, '');
  if (/^\d{4}-\d{2}$/.test(clean)) return clean;
  const isoMatch = clean.match(/^(\d{4}-\d{2})-\d{2}/);
  if (isoMatch?.[1]) return isoMatch[1];
  const brMatch = clean.match(/^(\d{2})\/(\d{4})$/);
  if (brMatch) return `${brMatch[2]}-${brMatch[1]}`;
  return clean;
}

function normalizePaymentAndCard(
  rawMethod: string,
  rawCard: string
): { paymentMethod: PaymentMethod; cardName?: string } {
  const combined = `${rawCard} ${rawMethod}`.trim().toLowerCase();
  if (combined.includes('atacad')) {
    return { paymentMethod: 'Crédito', cardName: 'Cartão Atacadão' };
  }
  if (combined.includes('inter')) {
    return { paymentMethod: 'Crédito', cardName: 'Banco Inter' };
  }
  if (combined.includes('evandro')) {
    return { paymentMethod: 'Crédito', cardName: 'Cartão Evandro' };
  }
  if (combined.includes('crédito') || combined.includes('credito') || combined.includes('cartão') || combined.includes('cartao')) {
    return { paymentMethod: 'Crédito', cardName: rawCard.trim() || undefined };
  }
  if (combined.includes('boleto')) return { paymentMethod: 'Boleto' };
  if (combined.includes('débito') || combined.includes('debito')) return { paymentMethod: 'Débito' };
  if (combined.includes('dinheiro')) return { paymentMethod: 'Dinheiro' };
  return { paymentMethod: 'Pix', cardName: rawCard.trim() || undefined };
}

function inferKind(rawKind: string, cardName?: string, category?: string): FinanceTransaction['kind'] {
  const low = rawKind.trim().toLowerCase();
  if (low === 'cartao' || low === 'cartão') return 'cartao';
  if (low === 'combustivel' || low === 'combustível') return 'combustivel';
  if (low === 'fixo') return 'fixo';
  if (cardName) return 'cartao';
  if ((category || '').toLowerCase().includes('combust')) return 'combustivel';
  return 'fixo';
}

function normalizePullLaunch(rawItem: unknown): SheetV2LaunchRecord | null {
  const obj = asRecord(rawItem);
  if (!obj) return null;

  const id = pickString(obj, ['id', 'ID', 'txId', 'launchId', 'lancamentoId']);
  const description = pickString(obj, ['description', 'descricao', 'Descrição', 'titulo', 'merchant']);
  const rawCycle = pickString(obj, [
    'cycleKey',
    'cycle_key',
    'competencia',
    'mesCompetencia',
    'Mês competência',
    'cycle',
    'ciclo',
  ]);
  const purchaseDate = pickString(
    obj,
    ['purchaseDate', 'purchase_date', 'data', 'Data', 'date'],
    rawCycle ? `${normalizeCycleKey(rawCycle)}-01` : ''
  );
  const cycleKey = normalizeCycleKey(rawCycle || purchaseDate.slice(0, 7));
  if (!cycleKey || (!id && !description)) return null;

  const amount = pickNumber(obj, ['amount', 'valor', 'Valor Previsto', 'valorPrevisto', 'value'], 0);
  const totalPurchaseAmount = pickNumber(
    obj,
    ['totalPurchaseAmount', 'valorTotal', 'total_purchase_amount'],
    amount
  );

  const rawPayment = pickString(obj, ['paymentMethod', 'payment_method', 'meioPagamento', 'Meio/Cartão'], 'Pix');
  const rawCard = pickString(obj, ['cardName', 'card_name', 'cartao']);
  const { paymentMethod, cardName } = normalizePaymentAndCard(rawPayment, rawCard);

  const installmentNumber = Math.max(
    1,
    Math.round(pickNumber(obj, ['installmentNumber', 'installment_number', 'parcelaAtual'], 1))
  );
  const totalInstallments = Math.max(
    1,
    Math.round(
      pickNumber(
        obj,
        ['totalInstallments', 'installmentTotal', 'installment_total', 'parcelaTotal'],
        1
      )
    )
  );

  const rawStatus = pickString(obj, ['status', 'Status'], 'Pendente');
  const deletedAtRaw = pickString(obj, ['deletedAt', 'deleted_at', 'excluidoEm', 'Excluído em']);
  const isDeleted = Boolean(deletedAtRaw) || rawStatus.toLowerCase() === 'deleted';
  const status: SheetV2LaunchStatus = isDeleted
    ? 'deleted'
    : rawStatus.toLowerCase() === 'pago'
      ? 'Pago'
      : 'Pendente';
  const checked = status === 'Pago' || pickBoolean(obj, ['checked', 'conferido', 'pago'], false);

  const category = pickString(obj, ['category', 'categoria', 'Categoria'], 'Compras de Reposição');
  const kind = inferKind(pickString(obj, ['kind', 'tipo', 'Tipo']), cardName, category);

  const repasseZeuId = pickString(obj, ['repasseZeuId', 'repasse_zeu_id']) || undefined;
  const rawTipoZeu = pickString(obj, ['tipoLinhaZeu', 'tipo_linha_zeu']);
  const tipoLinhaZeu =
    rawTipoZeu === 'comissao_20' || rawTipoZeu === 'fixo_mensal' ? rawTipoZeu : undefined;

  const canonicalKey =
    pickString(obj, ['canonicalKey', 'canonical_key', 'fingerprint']) ||
    buildCanonicalKey({
      competencia: cycleKey,
      description,
      amount,
      cardName: cardName || paymentMethod,
      installmentNumber,
      totalInstallments,
      purchaseDate,
      tipoLinhaZeu,
      repasseZeuId,
    });

  const nowIso = new Date().toISOString();
  const updatedAt = pickString(obj, ['updatedAt', 'updated_at', 'atualizadoEm'], nowIso);
  const deletedAt = isDeleted ? deletedAtRaw || updatedAt : null;

  const rawEvandroNat = pickString(obj, ['evandroNatureza', 'evandro_natureza']);
  const evandroNatureza: EvandroNatureza | undefined =
    rawEvandroNat === 'custo_operacional_evandro' ||
    rawEvandroNat === 'pro_labore_evandro' ||
    rawEvandroNat === 'liquidacao_pix_evandro'
      ? rawEvandroNat
      : undefined;

  const resolvedId = id || `sheetv2-${canonicalKey}`;

  return {
    id: resolvedId,
    groupId: pickString(obj, ['groupId', 'group_id', 'Grupo_ID'], resolvedId),
    canonicalKey,
    cycleKey,
    purchaseDate: purchaseDate || `${cycleKey}-01`,
    competencia: cycleKey,
    description,
    amount,
    totalPurchaseAmount,
    kind,
    category,
    paymentMethod,
    cardName,
    installmentNumber,
    totalInstallments,
    status,
    checked,
    origemLancamento: (pickString(obj, ['origemLancamento', 'origem', 'Origem']) ||
      undefined) as FinanceTransaction['origemLancamento'],
    repasseZeuId,
    tipoLinhaZeu,
    evandroNatureza,
    isPartnerAdvance: pickBoolean(obj, ['isPartnerAdvance', 'is_partner_advance'], false) || undefined,
    isRecurring: pickBoolean(obj, ['isRecurring', 'recorrente', 'Recorrente'], false),
    updatedAt,
    deletedAt,
    deviceId: pickString(obj, ['deviceId', 'device_id']) || undefined,
  };
}

function normalizePullCycle(rawItem: unknown): SheetV2CycleRecord | null {
  const obj = asRecord(rawItem);
  if (!obj) return null;

  const cycleKey = normalizeCycleKey(
    pickString(obj, ['cycleKey', 'cycle_key', 'competencia', 'mes', 'Mês', 'id'])
  );
  if (!cycleKey) return null;

  const status = pickString(obj, ['status', 'Status'], 'Em aberto');
  return {
    cycleKey,
    competencia: cycleKey,
    status,
    grossSales:
      obj.grossSales !== undefined || obj.vendasBrutas !== undefined || obj['Vendas Brutas'] !== undefined
        ? pickNumber(obj, ['grossSales', 'vendasBrutas', 'Vendas Brutas'])
        : undefined,
    netReceived:
      obj.netReceived !== undefined || obj.liquidoRecebido !== undefined || obj['Líquido Recebido'] !== undefined
        ? pickNumber(obj, ['netReceived', 'liquidoRecebido', 'Líquido Recebido'])
        : undefined,
    notes: pickString(obj, ['notes', 'observacoes', 'Observações']) || undefined,
    closedAt: pickString(obj, ['closedAt', 'fechadoEm', 'Fechado Em']) || undefined,
    updatedAt: pickString(obj, ['updatedAt', 'updated_at', 'atualizadoEm']) || undefined,
  };
}

function normalizePullTombstone(rawItem: unknown): SyncTombstone | null {
  const obj = asRecord(rawItem);
  if (!obj) return null;
  const id = pickString(obj, ['id', 'ID']);
  const canonicalKey = pickString(obj, ['canonicalKey', 'canonical_key']);
  const cycleKey = normalizeCycleKey(pickString(obj, ['cycleKey', 'cycle_key', 'competencia']));
  const deletedAt = pickString(obj, ['deletedAt', 'deleted_at']);
  if ((!id && !canonicalKey) || !deletedAt) return null;

  const entityType =
    pickString(obj, ['entityType', 'entity_type']) === 'transfer' ? 'transfer' : 'transaction';

  return {
    id,
    canonicalKey,
    cycleKey,
    deletedAt,
    deviceId: pickString(obj, ['deviceId', 'device_id'], 'DEV-SHEET-V2'),
    entityType,
  };
}

/**
 * Faz o parse do retorno do endpoint `action=pull` do backend Google Sheets v2,
 * aceitando simultaneamente `launches`/`cycles` (EN) e `lancamentos`/`ciclos` (PT-BR).
 */
export function parseSheetPullResponse(rawPayload: unknown): SheetV2PullResult {
  const root = asRecord(rawPayload) || {};
  const nestedData = asRecord(root.data) || asRecord(root.payload) || root;

  const rawLaunches =
    (Array.isArray(nestedData.launches) ? nestedData.launches : null) ||
    (Array.isArray(nestedData.lancamentos) ? nestedData.lancamentos : null) ||
    (Array.isArray(root.launches) ? root.launches : null) ||
    (Array.isArray(root.lancamentos) ? root.lancamentos : null) ||
    [];

  const rawCycles =
    (Array.isArray(nestedData.cycles) ? nestedData.cycles : null) ||
    (Array.isArray(nestedData.ciclos) ? nestedData.ciclos : null) ||
    (Array.isArray(root.cycles) ? root.cycles : null) ||
    (Array.isArray(root.ciclos) ? root.ciclos : null) ||
    [];

  const rawTombstones =
    (Array.isArray(nestedData.tombstones) ? nestedData.tombstones : null) ||
    (Array.isArray(root.tombstones) ? root.tombstones : null) ||
    [];

  const allLaunches = rawLaunches
    .map(normalizePullLaunch)
    .filter((item): item is SheetV2LaunchRecord => item !== null);

  const explicitTombstones = rawTombstones
    .map(normalizePullTombstone)
    .filter((item): item is SyncTombstone => item !== null);

  // Qualquer lançamento vindo com deletedAt ou status="deleted" também alimenta Tombstones
  const derivedTombstones: SyncTombstone[] = allLaunches
    .filter((item) => item.status === 'deleted' || Boolean(item.deletedAt))
    .map((item) => ({
      id: item.id,
      canonicalKey: item.canonicalKey,
      cycleKey: item.cycleKey,
      deletedAt: item.deletedAt || item.updatedAt,
      deviceId: item.deviceId || 'DEV-SHEET-V2',
      entityType: 'transaction',
    }));

  const tombstones = mergeTombstones(explicitTombstones, derivedTombstones);
  const activeLaunches = allLaunches.filter(
    (item) => item.status !== 'deleted' && !item.deletedAt
  );

  const cycles = rawCycles
    .map(normalizePullCycle)
    .filter((item): item is SheetV2CycleRecord => item !== null);

  const metaObj =
    asRecord(nestedData.remoteSyncVersion) ||
    asRecord(nestedData.versionMeta) ||
    asRecord(nestedData.meta) ||
    asRecord(root.meta);

  const remoteAppVersion = metaObj ? pickString(metaObj, ['appVersion', 'app_version']) : '';
  const remoteSchemaVersion = metaObj
    ? pickNumber(metaObj, ['schemaVersion', 'schema_version'], 0)
    : 0;
  const remoteSyncVersion: RemoteSyncVersionMeta | undefined =
    remoteAppVersion || remoteSchemaVersion > 0
      ? {
          appVersion: remoteAppVersion || APP_VERSION,
          schemaVersion: remoteSchemaVersion || SCHEMA_VERSION,
          updatedAt:
            (metaObj && pickString(metaObj, ['updatedAt', 'updated_at'])) ||
            new Date().toISOString(),
          deviceId: metaObj ? pickString(metaObj, ['deviceId', 'device_id']) || undefined : undefined,
        }
      : undefined;

  return {
    ok: root.ok === undefined ? true : Boolean(root.ok),
    brand: APP_BRAND_NAME,
    spreadsheetName:
      pickString(root, ['spreadsheetName', 'spreadsheet_name']) || DEFAULT_SPREADSHEET_NAME,
    spreadsheetUrl: resolveSheetWebUrl(pickString(root, ['spreadsheetUrl', 'spreadsheet_url'])),
    launches: activeLaunches,
    lancamentos: activeLaunches,
    cycles,
    ciclos: cycles,
    tombstones,
    remoteSyncVersion,
    pulledAt: new Date().toISOString(),
  };
}

/**
 * Converte FinanceTransaction local no registro canônico v2 garantindo
 * `canonicalKey`, `cycleKey`, `updatedAt` e `deletedAt`.
 */
export function toSheetV2LaunchRecord(
  tx: FinanceTransaction,
  options?: { nowIso?: string; deviceId?: string; deletedAt?: string | null }
): SheetV2LaunchRecord {
  const nowIso = options?.nowIso || new Date().toISOString();
  const canonicalKey = getTransactionCanonicalKey(tx);
  const cycleKey = normalizeCycleKey(tx.competencia);
  const deletedAt = options?.deletedAt ?? null;
  const isDeleted = Boolean(deletedAt);

  return {
    id: tx.id,
    groupId: tx.groupId || tx.id,
    canonicalKey,
    cycleKey,
    purchaseDate: tx.purchaseDate || `${cycleKey}-01`,
    competencia: cycleKey,
    description: tx.description,
    amount: tx.amount,
    totalPurchaseAmount: tx.totalPurchaseAmount ?? tx.amount,
    kind: tx.kind,
    category: tx.category || 'Compras de Reposição',
    paymentMethod: tx.paymentMethod,
    cardName: tx.cardName,
    installmentNumber: tx.installmentNumber || 1,
    totalInstallments: tx.totalInstallments || 1,
    status: isDeleted ? 'deleted' : tx.checked ? 'Pago' : 'Pendente',
    checked: Boolean(tx.checked),
    origemLancamento: tx.origemLancamento,
    repasseZeuId: tx.repasseZeuId,
    tipoLinhaZeu: tx.tipoLinhaZeu,
    evandroNatureza: tx.evandroNatureza,
    isPartnerAdvance: tx.isPartnerAdvance,
    isRecurring: isPicoleSeasonalTransaction(tx) ? false : Boolean(tx.isRecurring),
    updatedAt: tx.updatedAt || nowIso,
    deletedAt,
    deviceId: options?.deviceId || getOrCreateDeviceId(),
  };
}

/**
 * Monta payload padronizado para `action=upsert` garantindo sempre
 * `canonicalKey`, `cycleKey`, `deletedAt` e `updatedAt`.
 */
export function buildUpsertPayload(
  txOrList: FinanceTransaction | FinanceTransaction[],
  options?: { nowIso?: string; deviceId?: string }
): SheetV2UpsertPayload {
  const nowIso = options?.nowIso || new Date().toISOString();
  const deviceId = options?.deviceId || getOrCreateDeviceId();
  const list = Array.isArray(txOrList) ? txOrList : [txOrList];
  if (list.length === 0) {
    throw new Error('Nenhum lançamento informado para upsert no Google Sheets v2.');
  }

  const records = list.map((tx) =>
    toSheetV2LaunchRecord(tx, { nowIso, deviceId, deletedAt: null })
  );
  const primary = records[0];

  return {
    action: 'upsert',
    spreadsheetId: DEFAULT_SPREADSHEET_ID,
    spreadsheetName: DEFAULT_SPREADSHEET_NAME,
    appVersion: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    deviceId,
    canonicalKey: primary.canonicalKey,
    cycleKey: primary.cycleKey,
    updatedAt: primary.updatedAt || nowIso,
    deletedAt: null,
    item: primary,
    items: records,
  };
}

/**
 * Monta payload padronizado para `action=delete` (exclusão lógica / tombstone)
 * garantindo sempre `canonicalKey`, `cycleKey`, `deletedAt` e `updatedAt`.
 */
export function buildDeletePayload(
  target:
    | FinanceTransaction
    | FinanceTransaction[]
    | {
        id: string;
        canonicalKey: string;
        cycleKey: string;
        deletedAt?: string;
        updatedAt?: string;
        entityType?: 'transaction' | 'transfer';
      },
  options?: { nowIso?: string; deviceId?: string; db?: LocalFinanceDB }
): SheetV2DeletePayload {
  const nowIso = options?.nowIso || new Date().toISOString();
  const deviceId = options?.deviceId || getOrCreateDeviceId();

  const rawItems = Array.isArray(target) ? target : [target];
  if (rawItems.length === 0) {
    throw new Error('Nenhum registro informado para delete no Google Sheets v2.');
  }

  const normalizedItems = rawItems.map((entry) => {
    const isTx = 'competencia' in entry;
    const cycleKey = normalizeCycleKey(isTx ? entry.competencia : entry.cycleKey);
    if (options?.db && cycleKey && isCycleLocked(options.db, cycleKey)) {
      throw new Error(
        `Exclusão bloqueada: o ciclo ${cycleKey} está Travado. Reabra formalmente com motivo antes de excluir.`
      );
    }

    const canonicalKey = isTx
      ? getTransactionCanonicalKey(entry)
      : entry.canonicalKey;
    const deletedAt = (!isTx && entry.deletedAt) || nowIso;
    const updatedAt = (!isTx && entry.updatedAt) || deletedAt;

    return {
      id: entry.id,
      canonicalKey,
      cycleKey,
      deletedAt,
      updatedAt,
      deviceId,
      status: 'deleted' as const,
      entityType: (!isTx && entry.entityType) || ('transaction' as const),
    };
  });

  const primary = normalizedItems[0];

  return {
    action: 'delete',
    spreadsheetId: DEFAULT_SPREADSHEET_ID,
    spreadsheetName: DEFAULT_SPREADSHEET_NAME,
    appVersion: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    deviceId,
    id: primary.id,
    canonicalKey: primary.canonicalKey,
    cycleKey: primary.cycleKey,
    deletedAt: primary.deletedAt,
    updatedAt: primary.updatedAt,
    status: 'deleted',
    entityType: primary.entityType,
    items: normalizedItems,
  };
}

/**
 * Executa `action=pull` no Web App Google Sheets v2 (`ENV_DEFAULT_SCRIPT_URL`).
 */
export async function pullFromSheetV2(
  options?: SheetSyncRequestOptions
): Promise<SheetV2PullResult> {
  const baseUrl = resolveSheetScriptUrl(options?.scriptUrl);
  const url = new URL(baseUrl);
  url.searchParams.set('action', 'pull');
  if (options?.cycleKey) {
    url.searchParams.set('cycleKey', normalizeCycleKey(options.cycleKey));
  }

  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: options?.signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Erro ao executar action=pull no Sheets v2 (${res.status}): ${text.slice(0, 180)}`);
  }

  const json = (await res.json()) as unknown;
  return parseSheetPullResponse(json);
}

/**
 * Envia `action=upsert` ao Web App Google Sheets v2 com `canonicalKey`, `cycleKey`, `deletedAt` e `updatedAt`.
 */
export async function upsertToSheetV2(
  txOrList: FinanceTransaction | FinanceTransaction[],
  options?: SheetSyncRequestOptions
): Promise<{ ok: boolean; payload: SheetV2UpsertPayload; response: unknown }> {
  if (options?.remoteVersion) {
    assertLocalVersionNotOutdated(options.remoteVersion);
  }
  const scriptUrl = resolveSheetScriptUrl(options?.scriptUrl);
  const payload = buildUpsertPayload(txOrList);

  const res = await fetch(scriptUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    signal: options?.signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Erro ao executar action=upsert no Sheets v2 (${res.status}): ${text.slice(0, 180)}`);
  }

  const response = await res.json().catch(() => ({ ok: true }));
  return { ok: true, payload, response };
}

/**
 * Envia `action=delete` (tombstone lógico) ao Web App Google Sheets v2 com
 * `canonicalKey`, `cycleKey`, `deletedAt` e `updatedAt`, respeitando ciclos Travado.
 */
export async function deleteFromSheetV2(
  target: Parameters<typeof buildDeletePayload>[0],
  options?: SheetSyncRequestOptions & { db?: LocalFinanceDB }
): Promise<{ ok: boolean; payload: SheetV2DeletePayload; response: unknown }> {
  if (options?.remoteVersion) {
    assertLocalVersionNotOutdated(options.remoteVersion);
  }
  const scriptUrl = resolveSheetScriptUrl(options?.scriptUrl);
  const payload = buildDeletePayload(target, { db: options?.db });

  const res = await fetch(scriptUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    signal: options?.signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Erro ao executar action=delete no Sheets v2 (${res.status}): ${text.slice(0, 180)}`);
  }

  const response = await res.json().catch(() => ({ ok: true }));
  return { ok: true, payload, response };
}

/**
 * Aplica o resultado de `pullFromSheetV2` sobre `LocalFinanceDB` usando Upsert canônico,
 * Tombstones anti-zumbi e preservação de ciclos `Travado`.
 */
export function applySheetV2PullToLocalDb(
  localDb: LocalFinanceDB,
  pullResult: SheetV2PullResult
): LocalFinanceDB {
  const mergedTombstones = appendTombstonesRespectingLock(localDb, pullResult.tombstones);

  const candidateLocked = new Set<string>([
    ...Object.keys(localDb.lockedCycles || {}),
    ...Object.keys(localDb.monthlyClosings || {}),
    ...Object.keys(localDb.historicoFechamento || {}),
  ]);
  const lockedCompetencias = new Set(
    Array.from(candidateLocked).filter((comp) => isCycleLocked(localDb, comp))
  );

  // Filtra locais tombstonados (exceto ciclos travados)
  const survivingLocal = localDb.transactions.filter(
    (tx) => lockedCompetencias.has(tx.competencia) || !isTransactionTombstoned(tx, mergedTombstones)
  );

  const incomingTransactions: FinanceTransaction[] = pullResult.launches
    .map((item): FinanceTransaction => {
      const candidate: FinanceTransaction = {
        id: item.id,
        groupId: item.groupId || item.id,
        kind: item.kind,
        competencia: item.cycleKey,
        purchaseDate: item.purchaseDate,
        description: item.description,
        amount: item.amount,
        totalPurchaseAmount: item.totalPurchaseAmount,
        category: item.category,
        paymentMethod: item.paymentMethod,
        cardName: item.cardName,
        installmentNumber: item.installmentNumber,
        totalInstallments: item.totalInstallments,
        checked: item.checked,
        origemLancamento: item.origemLancamento,
        repasseZeuId: item.repasseZeuId,
        tipoLinhaZeu: item.tipoLinhaZeu,
        evandroNatureza: item.evandroNatureza,
        isPartnerAdvance: item.isPartnerAdvance,
        isRecurring: item.isRecurring,
        source: 'sheets',
        fingerprint: item.canonicalKey,
        updatedAt: item.updatedAt,
      };
      if (isPicoleSeasonalTransaction(candidate)) {
        candidate.isRecurring = false;
      }
      return candidate;
    })
    .filter((tx) => !isTransactionTombstoned(tx, mergedTombstones));

  const upserted = upsertTransactionsWithCanonicalMerge(survivingLocal, incomingTransactions, {
    lockedCompetencias,
  });

  const nextClosings: Record<string, MonthlyClosingRecord> = { ...localDb.monthlyClosings };
  for (const cycle of pullResult.cycles) {
    if (lockedCompetencias.has(cycle.cycleKey)) continue;
    const existing = nextClosings[cycle.cycleKey];
    if (existing) {
      nextClosings[cycle.cycleKey] = {
        ...existing,
        status: (cycle.status as ClosingStatus) || existing.status,
        notes: cycle.notes ?? existing.notes,
        closedAt: cycle.closedAt ?? existing.closedAt,
      };
    }
  }

  return {
    ...localDb,
    transactions: upserted.transactions,
    monthlyClosings: nextClosings,
    tombstones: mergedTombstones,
    sheetsMeta: {
      ...localDb.sheetsMeta,
      spreadsheetId: localDb.sheetsMeta.spreadsheetId || DEFAULT_SPREADSHEET_ID,
      spreadsheetName: pullResult.spreadsheetName || DEFAULT_SPREADSHEET_NAME,
      spreadsheetUrl: pullResult.spreadsheetUrl || ENV_DEFAULT_SHEET_WEB_URL,
      lastSyncedAt: pullResult.pulledAt,
      remoteSyncVersion: pullResult.remoteSyncVersion || localDb.sheetsMeta.remoteSyncVersion,
    },
  };
}

export {
  APP_BRAND_NAME,
  DEFAULT_SPREADSHEET_ID,
  DEFAULT_SPREADSHEET_NAME,
  ENV_DEFAULT_SCRIPT_URL,
  ENV_DEFAULT_SHEET_WEB_URL,
};
