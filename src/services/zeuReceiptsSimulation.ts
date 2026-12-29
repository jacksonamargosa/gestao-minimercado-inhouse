import {
  formatExactDateTimeBR,
  formatRelativeUpdateAge,
  type RelativeAgeResult,
} from './grossSalesAdapter';

export interface ZeuReceiptSimItem {
  id: string;
  competencia: string; // YYYY-MM
  date: string; // YYYY-MM-DD
  amount: number;
  note?: string;
  updatedByName: string;
  updatedByEmail: string;
  updatedAt: string; // ISO-8601
}

export const ZEU_FIXED_BASE_BRL = 100;

export interface ZeuReceiptsSimStore {
  version: number;
  includeZeuInProjection: boolean;
  includeZeuFixedBase: boolean;
  itemsByCycle: Record<string, ZeuReceiptSimItem[]>;
}

export interface SaveZeuReceiptInput {
  id?: string; // If provided, edits existing item
  competencia: string;
  date: string;
  amount: number;
  note?: string;
  updatedByName: string;
  updatedByEmail: string;
}

export interface MasterProjection7030Result {
  competencia: string;
  estimatedNetReceiptFromSalesBRL: number;
  totalZeuReceivedBRL: number;
  includeZeuInProjection: boolean;
  includeZeuFixedBase: boolean;
  zeuAppliedBRL: number;
  // Destinação 20/50/30 de Z (quando COM Zeu e Z > 0)
  zeuRestock50BRL: number; // 50% de Z: reposição / reforço folga próximo ciclo
  zeuCommission20BRL: number; // 20% de Z (0 quando Z = 0 ou SEM Zeu)
  zeuSurplus30BRL: number; // 30% de Z: parcela somada ao saldo para divisão
  zeuFixedBaseBRL: number; // R$ 100,00 quando toggle base fixa ativo
  zeuConditionalSettlementBRL: number; // Acerto Zeu Condicional = base fixa + 20% de Z
  estimatedCycleBaseBRL: number;
  fixedRecurringBRL: number;
  cardsInstallmentsCycleBRL: number;
  totalOutflowsInFormulaBRL: number;
  projectedResultBRL: number; // Sobra / Prejuízo
  isDeficit: boolean;
  jacksonShare70BRL: number; // 0 when deficit
  evandroShare30BRL: number; // 0 when deficit
  status: 'sobra' | 'atencao' | 'prejuizo';
  statusLabel: 'Sobra' | 'Atenção' | 'Prejuízo';
  latestItem: ZeuReceiptSimItem | null;
  lastUpdatedExactBR: string | null;
  relativeAge: RelativeAgeResult | null;
}

const STORAGE_KEY = 'inhouse_zeu_receipts_sim_v1';

let memoryStore: ZeuReceiptsSimStore = {
  version: 1,
  includeZeuInProjection: true,
  includeZeuFixedBase: true,
  itemsByCycle: {},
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
    // Private browsing / Node environment
  }
  return null;
}

export function loadZeuReceiptsSimStore(): ZeuReceiptsSimStore {
  const storage = getSafeStorage();
  if (!storage) return memoryStore;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        version: 1,
        includeZeuInProjection: true,
        includeZeuFixedBase: true,
        itemsByCycle: {},
      };
    }
    const parsed = JSON.parse(raw) as Partial<ZeuReceiptsSimStore>;
    return {
      version: 1,
      includeZeuInProjection: parsed.includeZeuInProjection !== false,
      includeZeuFixedBase: parsed.includeZeuFixedBase !== false,
      itemsByCycle:
        parsed.itemsByCycle && typeof parsed.itemsByCycle === 'object'
          ? parsed.itemsByCycle
          : {},
    };
  } catch {
    return {
      version: 1,
      includeZeuInProjection: true,
      includeZeuFixedBase: true,
      itemsByCycle: {},
    };
  }
}

export function saveZeuReceiptsSimStore(store: ZeuReceiptsSimStore): void {
  memoryStore = store;
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

export function getZeuReceiptsForCycle(competencia: string): ZeuReceiptSimItem[] {
  const store = loadZeuReceiptsSimStore();
  const list = store.itemsByCycle[competencia] || [];
  return [...list].sort(
    (a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt)
  );
}

export function setIncludeZeuInProjection(include: boolean): ZeuReceiptsSimStore {
  const current = loadZeuReceiptsSimStore();
  const next: ZeuReceiptsSimStore = {
    ...current,
    includeZeuInProjection: Boolean(include),
  };
  saveZeuReceiptsSimStore(next);
  return next;
}

export function setIncludeZeuFixedBase(include: boolean): ZeuReceiptsSimStore {
  const current = loadZeuReceiptsSimStore();
  const next: ZeuReceiptsSimStore = {
    ...current,
    includeZeuFixedBase: Boolean(include),
  };
  saveZeuReceiptsSimStore(next);
  return next;
}

export function upsertZeuReceiptItem(input: SaveZeuReceiptInput): ZeuReceiptSimItem {
  const store = loadZeuReceiptsSimStore();
  const existing = store.itemsByCycle[input.competencia] || [];
  const amount = round2(Math.max(0, Number(input.amount) || 0));
  const nowISO = new Date().toISOString();

  const item: ZeuReceiptSimItem = {
    id: input.id || `zeu-sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    competencia: input.competencia,
    date: input.date,
    amount,
    note: input.note?.trim() || undefined,
    updatedByName: input.updatedByName.trim() || input.updatedByEmail,
    updatedByEmail: input.updatedByEmail.trim().toLowerCase(),
    updatedAt: nowISO,
  };

  const nextList = input.id
    ? existing.map((x) => (x.id === input.id ? item : x))
    : [item, ...existing];

  saveZeuReceiptsSimStore({
    ...store,
    itemsByCycle: {
      ...store.itemsByCycle,
      [input.competencia]: nextList,
    },
  });
  return item;
}

export function deleteZeuReceiptItem(competencia: string, id: string): void {
  const store = loadZeuReceiptsSimStore();
  const existing = store.itemsByCycle[competencia] || [];
  saveZeuReceiptsSimStore({
    ...store,
    itemsByCycle: {
      ...store.itemsByCycle,
      [competencia]: existing.filter((x) => x.id !== id),
    },
  });
}

/**
 * Calcula a Previsão Gerencial 70/30 (exclusiva do modo Master) com destinação 20/50/30 de Zeu
 * e Acerto Zeu Condicional (R$ 100,00 quando ativo + 20% de Z; 0% variável se Z = 0):
 * - Base Estimada do Ciclo = Recebimento Líquido Estimado (Venda Bruta × Taxa) + (toggleZeuAtivo ? Total Z : 0)
 * - Destinação de Z (quando toggle ativo e Z > 0):
 *     * 50% de Z → reposição / reforço da folga de compra do próximo ciclo
 *     * 20% de Z (+ R$ 100,00 se base fixa ativa) → Acerto Zeu Condicional (saída dedicada do repasse)
 *     * 30% de Z → parcela somada ao saldo para divisão
 * - Resultado Projetado = Base Estimada − Despesas Fixas/Recorrentes − Cartões/Parcelas − Acerto Zeu Condicional
 * - Divisão 70% Jackson / 30% Evandro aplicada APENAS quando Resultado Projetado > 0;
 *   caso contrário exibe Déficit Projetado sem simular partilha de lucro.
 */
export function computeMasterProjection7030(params: {
  competencia: string;
  estimatedNetReceiptFromSalesBRL: number;
  zeuItems: ZeuReceiptSimItem[];
  includeZeuInProjection: boolean;
  includeZeuFixedBase?: boolean;
  fixedRecurringBRL: number;
  cardsInstallmentsCycleBRL: number;
  now?: Date;
}): MasterProjection7030Result {
  const {
    competencia,
    estimatedNetReceiptFromSalesBRL,
    zeuItems,
    includeZeuInProjection,
    includeZeuFixedBase = true,
    fixedRecurringBRL,
    cardsInstallmentsCycleBRL,
    now = new Date(),
  } = params;

  const salesNet = round2(Math.max(0, estimatedNetReceiptFromSalesBRL));
  const totalZeu = round2(
    zeuItems.reduce((sum, item) => sum + Math.max(0, Number(item.amount) || 0), 0)
  );
  const zeuApplied = includeZeuInProjection ? totalZeu : 0;
  const zeuActiveForSplit = includeZeuInProjection && totalZeu > 0;

  const zeuRestock50BRL = zeuActiveForSplit ? round2(totalZeu * 0.5) : 0;
  const zeuCommission20BRL = zeuActiveForSplit ? round2(totalZeu * 0.2) : 0;
  const zeuSurplus30BRL = zeuActiveForSplit
    ? round2(totalZeu - zeuRestock50BRL - zeuCommission20BRL)
    : 0;
  // Quando SEM ZEU estiver selecionado (includeZeuInProjection === false), zerar o impacto
  // tanto da destinação 20/50/30 quanto da base fixa condicional de R$ 100,00 na simulação.
  const zeuFixedBaseBRL = includeZeuInProjection && includeZeuFixedBase ? ZEU_FIXED_BASE_BRL : 0;
  const zeuConditionalSettlementBRL = includeZeuInProjection
    ? round2(zeuFixedBaseBRL + zeuCommission20BRL)
    : 0;

  const estimatedCycleBaseBRL = round2(salesNet + zeuApplied);

  const fixedSafe = round2(Math.max(0, fixedRecurringBRL));
  const cardsSafe = round2(Math.max(0, cardsInstallmentsCycleBRL));
  const totalOutflowsInFormulaBRL = round2(
    fixedSafe + cardsSafe + zeuConditionalSettlementBRL
  );

  const projectedResultBRL = round2(estimatedCycleBaseBRL - totalOutflowsInFormulaBRL);
  const isDeficit = projectedResultBRL <= 0;

  const jacksonShare70BRL = isDeficit ? 0 : round2(projectedResultBRL * 0.7);
  const evandroShare30BRL = isDeficit ? 0 : round2(projectedResultBRL - jacksonShare70BRL);

  const marginRatioPct =
    estimatedCycleBaseBRL > 0 ? (projectedResultBRL / estimatedCycleBaseBRL) * 100 : 0;

  const status: MasterProjection7030Result['status'] = isDeficit
    ? 'prejuizo'
    : marginRatioPct < 15
      ? 'atencao'
      : 'sobra';

  const statusLabel: MasterProjection7030Result['statusLabel'] =
    status === 'sobra' ? 'Sobra' : status === 'atencao' ? 'Atenção' : 'Prejuízo';

  const sortedByUpdated = [...zeuItems].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
  const latestItem = sortedByUpdated[0] || null;

  return {
    competencia,
    estimatedNetReceiptFromSalesBRL: salesNet,
    totalZeuReceivedBRL: totalZeu,
    includeZeuInProjection,
    includeZeuFixedBase,
    zeuAppliedBRL: zeuApplied,
    zeuRestock50BRL,
    zeuCommission20BRL,
    zeuSurplus30BRL,
    zeuFixedBaseBRL,
    zeuConditionalSettlementBRL,
    estimatedCycleBaseBRL,
    fixedRecurringBRL: fixedSafe,
    cardsInstallmentsCycleBRL: cardsSafe,
    totalOutflowsInFormulaBRL,
    projectedResultBRL,
    isDeficit,
    jacksonShare70BRL,
    evandroShare30BRL,
    status,
    statusLabel,
    latestItem,
    lastUpdatedExactBR: latestItem ? formatExactDateTimeBR(latestItem.updatedAt) : null,
    relativeAge: latestItem ? formatRelativeUpdateAge(latestItem.updatedAt, now) : null,
  };
}
