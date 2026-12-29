import type { LocalFinanceDB } from '../types/finance';

export type GrossSalesSource = 'manual' | 'shopbuddy_api';
export type GrossSalesEntryMode = 'diaria' | 'acumulada';

export interface GrossSalesRecord {
  id: string;
  competencia: string; // YYYY-MM
  referenceDate: string; // YYYY-MM-DD
  mode: GrossSalesEntryMode;
  amount: number;
  source: GrossSalesSource;
  note?: string;
  updatedByName: string;
  updatedByEmail: string;
  updatedAt: string; // ISO-8601
  externalRefId?: string;
}

export interface GrossSalesThermometerSettings {
  allowSocioEdit: boolean;
  manualPassThroughPctOverride: number | null;
  reserveTargetBRLByCycle: Record<string, number>;
  activeSource: GrossSalesSource;
}

export interface GrossSalesStoreState {
  version: number;
  recordsByCycle: Record<string, GrossSalesRecord[]>;
  settings: GrossSalesThermometerSettings;
}

export interface SaveGrossSalesInput {
  competencia: string;
  referenceDate: string;
  mode: GrossSalesEntryMode;
  amount: number;
  note?: string;
  updatedByName: string;
  updatedByEmail: string;
  source?: GrossSalesSource;
  externalRefId?: string;
}

export interface GrossSalesAdapter {
  readonly source: GrossSalesSource;
  readonly label: string;
  isConfigured(): boolean;
  getCycleRecords(competencia: string): GrossSalesRecord[];
  saveRecord(input: SaveGrossSalesInput): GrossSalesRecord;
  deleteRecord(competencia: string, recordId: string): void;
  /**
   * Gancho preparado para futura integração automática com o ShopBuddy via API/webhook.
   * Quando configurado em um proxy backend (/api/shopbuddy/sales), sincroniza sem alterar
   * a interface nem os cálculos financeiros do app.
   */
  fetchRemoteLatest?(competencia: string): Promise<GrossSalesRecord | null>;
}

export interface HistoricalPassThroughSample {
  competencia: string;
  grossSales: number;
  netInflow: number;
  ratePct: number;
  sourceLabel: string;
}

export interface HistoricalPassThroughResult {
  ratePct: number;
  sampleCount: number;
  usedFallback: boolean;
  fallbackPct: number;
  samples: HistoricalPassThroughSample[];
}

export interface EffectiveGrossSalesResult {
  effectiveGrossSales: number;
  latestRecord: GrossSalesRecord | null;
  latestAccumulatedRecord: GrossSalesRecord | null;
  dailySumAfterSnapshot: number;
  recordsCount: number;
  baseModeLabel: string;
}

export interface RelativeAgeResult {
  label: string;
  ageHours: number;
  staleness: 'fresh' | 'attention' | 'stale';
}

export interface SalesThermometerSnapshot {
  competencia: string;
  effectiveGrossSales: number;
  recordsCount: number;
  baseModeLabel: string;
  appliedPassThroughPct: number;
  historicalPassThrough: HistoricalPassThroughResult;
  isManualRateOverride: boolean;
  estimatedNetReceiptBRL: number;
  fixedRecurringBRL: number;
  cardInstallmentsMonthBRL: number;
  reserveTargetBRL: number;
  totalCommitmentsWithReserveBRL: number;
  dynamicBuyingMarginBRL: number;
  dynamicBuyingMarginPct: number;
  trafficLight: 'verde' | 'amarelo' | 'vermelho';
  latestRecord: GrossSalesRecord | null;
  lastUpdatedExactBR: string | null;
  relativeAge: RelativeAgeResult | null;
}

const STORAGE_KEY = 'inhouse_gross_sales_thermometer_v1';
export const DEFAULT_PASS_THROUGH_FALLBACK_PCT = 88;

const DEFAULT_SETTINGS: GrossSalesThermometerSettings = {
  allowSocioEdit: true,
  manualPassThroughPctOverride: null,
  reserveTargetBRLByCycle: {},
  activeSource: 'manual',
};

let memoryFallbackState: GrossSalesStoreState = {
  version: 1,
  recordsByCycle: {},
  settings: { ...DEFAULT_SETTINGS, reserveTargetBRLByCycle: {} },
};

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const r = Number(n.toFixed(2));
  return Math.abs(r) < 0.005 ? 0 : r;
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Private mode / unavailable storage
  }
  return null;
}

export function loadGrossSalesStore(): GrossSalesStoreState {
  const storage = getSafeStorage();
  if (!storage) {
    return memoryFallbackState;
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        version: 1,
        recordsByCycle: {},
        settings: { ...DEFAULT_SETTINGS, reserveTargetBRLByCycle: {} },
      };
    }
    const parsed = JSON.parse(raw) as Partial<GrossSalesStoreState>;
    const rawSettings = (parsed.settings || {}) as Partial<GrossSalesThermometerSettings>;
    return {
      version: 1,
      recordsByCycle:
        parsed.recordsByCycle && typeof parsed.recordsByCycle === 'object'
          ? parsed.recordsByCycle
          : {},
      settings: {
        allowSocioEdit: rawSettings.allowSocioEdit !== false,
        manualPassThroughPctOverride:
          typeof rawSettings.manualPassThroughPctOverride === 'number' &&
          Number.isFinite(rawSettings.manualPassThroughPctOverride) &&
          rawSettings.manualPassThroughPctOverride > 0 &&
          rawSettings.manualPassThroughPctOverride <= 100
            ? round2(rawSettings.manualPassThroughPctOverride)
            : null,
        reserveTargetBRLByCycle:
          rawSettings.reserveTargetBRLByCycle &&
          typeof rawSettings.reserveTargetBRLByCycle === 'object'
            ? rawSettings.reserveTargetBRLByCycle
            : {},
        activeSource:
          rawSettings.activeSource === 'shopbuddy_api' ? 'shopbuddy_api' : 'manual',
      },
    };
  } catch {
    return {
      version: 1,
      recordsByCycle: {},
      settings: { ...DEFAULT_SETTINGS, reserveTargetBRLByCycle: {} },
    };
  }
}

export function saveGrossSalesStore(state: GrossSalesStoreState): void {
  memoryFallbackState = state;
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function updateGrossSalesSettings(
  patch: Partial<GrossSalesThermometerSettings>
): GrossSalesStoreState {
  const current = loadGrossSalesStore();
  const next: GrossSalesStoreState = {
    ...current,
    settings: {
      ...current.settings,
      ...patch,
      reserveTargetBRLByCycle: {
        ...current.settings.reserveTargetBRLByCycle,
        ...(patch.reserveTargetBRLByCycle || {}),
      },
    },
  };
  saveGrossSalesStore(next);
  return next;
}

export function setCycleReserveTargetBRL(
  competencia: string,
  amountBRL: number
): GrossSalesStoreState {
  const safeVal = Math.max(0, round2(amountBRL));
  const current = loadGrossSalesStore();
  const next: GrossSalesStoreState = {
    ...current,
    settings: {
      ...current.settings,
      reserveTargetBRLByCycle: {
        ...current.settings.reserveTargetBRLByCycle,
        [competencia]: safeVal,
      },
    },
  };
  saveGrossSalesStore(next);
  return next;
}

export class ManualGrossSalesAdapter implements GrossSalesAdapter {
  readonly source: GrossSalesSource = 'manual';
  readonly label = 'Registro Manual (Master / Sócio)';

  isConfigured(): boolean {
    return true;
  }

  getCycleRecords(competencia: string): GrossSalesRecord[] {
    const store = loadGrossSalesStore();
    const list = store.recordsByCycle[competencia] || [];
    return [...list].sort(
      (a, b) =>
        b.referenceDate.localeCompare(a.referenceDate) ||
        b.updatedAt.localeCompare(a.updatedAt)
    );
  }

  saveRecord(input: SaveGrossSalesInput): GrossSalesRecord {
    const amount = round2(Math.max(0, Number(input.amount) || 0));
    const record: GrossSalesRecord = {
      id: `gs-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      competencia: input.competencia,
      referenceDate: input.referenceDate,
      mode: input.mode,
      amount,
      source: input.source || 'manual',
      note: input.note?.trim() || undefined,
      updatedByName: input.updatedByName.trim() || input.updatedByEmail,
      updatedByEmail: input.updatedByEmail.trim().toLowerCase(),
      updatedAt: new Date().toISOString(),
      externalRefId: input.externalRefId,
    };

    const store = loadGrossSalesStore();
    const existing = store.recordsByCycle[input.competencia] || [];
    const nextList = [record, ...existing].slice(0, 120);
    saveGrossSalesStore({
      ...store,
      recordsByCycle: {
        ...store.recordsByCycle,
        [input.competencia]: nextList,
      },
    });
    return record;
  }

  deleteRecord(competencia: string, recordId: string): void {
    const store = loadGrossSalesStore();
    const existing = store.recordsByCycle[competencia] || [];
    const nextList = existing.filter((r) => r.id !== recordId);
    saveGrossSalesStore({
      ...store,
      recordsByCycle: {
        ...store.recordsByCycle,
        [competencia]: nextList,
      },
    });
  }
}

/**
 * Adaptador desacoplado pronto para futura integração automática com o ShopBuddy
 * via API/webhook (proxy server-side, sem segredos no front-end).
 */
export class ShopBuddyApiAdapter implements GrossSalesAdapter {
  readonly source: GrossSalesSource = 'shopbuddy_api';
  readonly label = 'ShopBuddy API / Webhook (Pronto para integração)';
  private readonly fallbackManual = new ManualGrossSalesAdapter();

  isConfigured(): boolean {
    const endpoint =
      typeof import.meta !== 'undefined'
        ? (import.meta as { env?: Record<string, string | undefined> }).env
            ?.VITE_SHOPBUDDY_PROXY_URL
        : undefined;
    return Boolean(endpoint && endpoint.trim().length > 0);
  }

  getCycleRecords(competencia: string): GrossSalesRecord[] {
    return this.fallbackManual.getCycleRecords(competencia);
  }

  saveRecord(input: SaveGrossSalesInput): GrossSalesRecord {
    return this.fallbackManual.saveRecord({
      ...input,
      source: 'shopbuddy_api',
    });
  }

  deleteRecord(competencia: string, recordId: string): void {
    this.fallbackManual.deleteRecord(competencia, recordId);
  }

  async fetchRemoteLatest(_competencia: string): Promise<GrossSalesRecord | null> {
    // Intencionalmente inativo até a futura ativação do webhook/proxy ShopBuddy.
    return null;
  }
}

export function getGrossSalesAdapter(source: GrossSalesSource = 'manual'): GrossSalesAdapter {
  if (source === 'shopbuddy_api') {
    const apiAdapter = new ShopBuddyApiAdapter();
    if (apiAdapter.isConfigured()) return apiAdapter;
  }
  return new ManualGrossSalesAdapter();
}

/**
 * Consolida a Venda Bruta vigente do ciclo sem interferir em Entradas/Saídas reais:
 * - Se houver snapshot(s) 'acumulada', parte do snapshot mais recente (referenceDate/updatedAt)
 *   e soma apenas lançamentos 'diaria' com data estritamente posterior à data desse snapshot.
 * - Se houver apenas lançamentos 'diaria', soma todos os lançamentos diários do ciclo.
 */
export function computeEffectiveGrossSalesForCycle(
  records: GrossSalesRecord[]
): EffectiveGrossSalesResult {
  if (!records || records.length === 0) {
    return {
      effectiveGrossSales: 0,
      latestRecord: null,
      latestAccumulatedRecord: null,
      dailySumAfterSnapshot: 0,
      recordsCount: 0,
      baseModeLabel: 'Sem venda bruta registrada no ciclo',
    };
  }

  const byUpdatedDesc = [...records].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const latestRecord = byUpdatedDesc[0] || null;

  const accumulated = records
    .filter((r) => r.mode === 'acumulada')
    .sort(
      (a, b) =>
        b.referenceDate.localeCompare(a.referenceDate) ||
        b.updatedAt.localeCompare(a.updatedAt)
    );
  const latestAccumulated = accumulated[0] || null;

  if (latestAccumulated) {
    const dailyAfter = records.filter(
      (r) => r.mode === 'diaria' && r.referenceDate > latestAccumulated.referenceDate
    );
    const dailySum = round2(dailyAfter.reduce((sum, r) => sum + (Number(r.amount) || 0), 0));
    const effective = round2((Number(latestAccumulated.amount) || 0) + dailySum);
    return {
      effectiveGrossSales: effective,
      latestRecord,
      latestAccumulatedRecord: latestAccumulated,
      dailySumAfterSnapshot: dailySum,
      recordsCount: records.length,
      baseModeLabel:
        dailyAfter.length > 0
          ? `Acumulado + ${dailyAfter.length} lançamento(s) diário(s) posterior(es)`
          : 'Acumulado do ciclo / semana',
    };
  }

  const dailyTotal = round2(records.reduce((sum, r) => sum + (Number(r.amount) || 0), 0));
  return {
    effectiveGrossSales: dailyTotal,
    latestRecord,
    latestAccumulatedRecord: null,
    dailySumAfterSnapshot: dailyTotal,
    recordsCount: records.length,
    baseModeLabel: `Soma de ${records.length} registro(s) diário(s)`,
  };
}

/**
 * Calcula automaticamente a Taxa de Repasse Líquido (%) como média histórica
 * das últimas entradas líquidas (Inter) divididas pela venda bruta dos ciclos fechados.
 * Nunca altera nenhum cálculo financeiro ou fechamento do app.
 */
export function computeHistoricalPassThroughRate(
  db: LocalFinanceDB,
  upToCompetencia?: string
): HistoricalPassThroughResult {
  const candidateMap = new Map<string, HistoricalPassThroughSample>();

  // 1. Ciclos fechados/travados em Historico_Fechamento
  const histEntries = Object.values(db.historicoFechamento || {});
  for (const rec of histEntries) {
    const comp = rec.ciclo;
    if (!comp) continue;
    if (upToCompetencia && comp > upToCompetencia) continue;
    const isClosed =
      /travado|fechado/i.test(String(rec.status || '')) || Boolean(db.lockedCycles?.[comp]);
    if (!isClosed) continue;

    const gross = Number(rec.vendaBrutaRefMesAnt) || 0;
    const netInflow = Number(rec.totalEntradasInter) || 0;
    if (gross <= 0 || netInflow <= 0) continue;

    const ratioPct = round2((netInflow / gross) * 100);
    if (ratioPct < 40 || ratioPct > 115) continue;

    candidateMap.set(comp, {
      competencia: comp,
      grossSales: round2(gross),
      netInflow: round2(netInflow),
      ratePct: ratioPct,
      sourceLabel: 'Historico_Fechamento',
    });
  }

  // 2. Complementa com monthlyClosings fechados/travados quando ausentes no histórico
  const closings = Object.values(db.monthlyClosings || {});
  for (const closing of closings) {
    const comp = closing.competencia;
    if (!comp || candidateMap.has(comp)) continue;
    if (upToCompetencia && comp > upToCompetencia) continue;
    const isClosed =
      closing.status === 'Fechado' ||
      Boolean(closing.cycleLocked) ||
      Boolean(db.lockedCycles?.[comp]);
    if (!isClosed) continue;

    const gross = Number(closing.grossSales) || 0;
    const interSum = round2(
      (Number(closing.interPwaInhouseTotal) || 0) +
        (Number(closing.interShoppbudTotal) || 0) +
        (Number(closing.interPagBankTotal) || 0) +
        (Number(closing.interZeuGrossTotal) || 0)
    );
    const netInflow = interSum > 0 ? interSum : Number(closing.netReceived) || 0;
    if (gross <= 0 || netInflow <= 0) continue;

    const ratioPct = round2((netInflow / gross) * 100);
    if (ratioPct < 40 || ratioPct > 115) continue;

    candidateMap.set(comp, {
      competencia: comp,
      grossSales: round2(gross),
      netInflow: round2(netInflow),
      ratePct: ratioPct,
      sourceLabel: 'Fechamento do Ciclo',
    });
  }

  const samples = Array.from(candidateMap.values())
    .sort((a, b) => a.competencia.localeCompare(b.competencia))
    .slice(-6);

  if (samples.length === 0) {
    return {
      ratePct: DEFAULT_PASS_THROUGH_FALLBACK_PCT,
      sampleCount: 0,
      usedFallback: true,
      fallbackPct: DEFAULT_PASS_THROUGH_FALLBACK_PCT,
      samples: [],
    };
  }

  const avgPct = round2(samples.reduce((sum, s) => sum + s.ratePct, 0) / samples.length);
  return {
    ratePct: avgPct,
    sampleCount: samples.length,
    usedFallback: false,
    fallbackPct: DEFAULT_PASS_THROUGH_FALLBACK_PCT,
    samples,
  };
}

export function formatExactDateTimeBR(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} às ${hh}:${min}`;
}

export function formatRelativeUpdateAge(
  iso: string,
  now: Date = new Date()
): RelativeAgeResult {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return {
      label: 'Data de atualização indisponível',
      ageHours: 999,
      staleness: 'stale',
    };
  }
  const diffMs = Math.max(0, now.getTime() - dt.getTime());
  const totalMinutes = Math.floor(diffMs / 60_000);
  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;

  let label = 'Atualizado agora mesmo';
  if (days >= 1) {
    const dayStr = `${days} ${days === 1 ? 'dia' : 'dias'}`;
    if (remHours > 0) {
      const hourStr = `${remHours} ${remHours === 1 ? 'hora' : 'horas'}`;
      label = `Última atualização há ${dayStr} e ${hourStr}`;
    } else {
      label = `Última atualização há ${dayStr}`;
    }
  } else if (totalHours >= 1) {
    label = `Última atualização há ${totalHours} ${totalHours === 1 ? 'hora' : 'horas'}`;
  } else if (totalMinutes >= 1) {
    label = `Última atualização há ${totalMinutes} min`;
  }

  const ageHours = round2(diffMs / 3_600_000);
  const staleness: RelativeAgeResult['staleness'] =
    ageHours >= 72 ? 'stale' : ageHours >= 24 ? 'attention' : 'fresh';

  return { label, ageHours, staleness };
}

export function computeSalesThermometerSnapshot(params: {
  competencia: string;
  records: GrossSalesRecord[];
  historicalPassThrough: HistoricalPassThroughResult;
  manualPassThroughPctOverride: number | null;
  fixedRecurringBRL: number;
  cardInstallmentsMonthBRL: number;
  reserveTargetBRL: number;
  now?: Date;
}): SalesThermometerSnapshot {
  const {
    competencia,
    records,
    historicalPassThrough,
    manualPassThroughPctOverride,
    fixedRecurringBRL,
    cardInstallmentsMonthBRL,
    reserveTargetBRL,
    now = new Date(),
  } = params;

  const effective = computeEffectiveGrossSalesForCycle(records);
  const isManualRateOverride =
    typeof manualPassThroughPctOverride === 'number' &&
    Number.isFinite(manualPassThroughPctOverride) &&
    manualPassThroughPctOverride > 0 &&
    manualPassThroughPctOverride <= 100;

  const appliedPassThroughPct = isManualRateOverride
    ? round2(manualPassThroughPctOverride)
    : historicalPassThrough.ratePct;

  const estimatedNetReceiptBRL = round2(
    effective.effectiveGrossSales * (appliedPassThroughPct / 100)
  );
  const fixedSafe = round2(Math.max(0, fixedRecurringBRL));
  const cardsSafe = round2(Math.max(0, cardInstallmentsMonthBRL));
  const reserveSafe = round2(Math.max(0, reserveTargetBRL));
  const totalCommitmentsWithReserveBRL = round2(fixedSafe + cardsSafe + reserveSafe);
  const dynamicBuyingMarginBRL = round2(
    estimatedNetReceiptBRL - totalCommitmentsWithReserveBRL
  );
  const dynamicBuyingMarginPct =
    estimatedNetReceiptBRL > 0
      ? Math.round((dynamicBuyingMarginBRL / estimatedNetReceiptBRL) * 100)
      : 0;

  const trafficLight: 'verde' | 'amarelo' | 'vermelho' =
    effective.effectiveGrossSales <= 0
      ? 'amarelo'
      : dynamicBuyingMarginBRL <= 0 || dynamicBuyingMarginPct < 10
        ? 'vermelho'
        : dynamicBuyingMarginPct < 25
          ? 'amarelo'
          : 'verde';

  const latestRecord = effective.latestRecord;

  return {
    competencia,
    effectiveGrossSales: effective.effectiveGrossSales,
    recordsCount: effective.recordsCount,
    baseModeLabel: effective.baseModeLabel,
    appliedPassThroughPct,
    historicalPassThrough,
    isManualRateOverride,
    estimatedNetReceiptBRL,
    fixedRecurringBRL: fixedSafe,
    cardInstallmentsMonthBRL: cardsSafe,
    reserveTargetBRL: reserveSafe,
    totalCommitmentsWithReserveBRL,
    dynamicBuyingMarginBRL,
    dynamicBuyingMarginPct,
    trafficLight,
    latestRecord,
    lastUpdatedExactBR: latestRecord ? formatExactDateTimeBR(latestRecord.updatedAt) : null,
    relativeAge: latestRecord ? formatRelativeUpdateAge(latestRecord.updatedAt, now) : null,
  };
}
