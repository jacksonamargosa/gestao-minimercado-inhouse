import {
  CARD_OPTIONS,
  EXPENSE_CATEGORIES,
  type AuditLogEntry,
  type AuthorizedUser,
  type BillPaymentMethod,
  type CardCycleSettings,
  type CardName,
  type CreditCardConfig,
  type CustomerRecoveryEntry,
  type DuplicateReason,
  type EvandroCardSubType,
  type ExpenseCategory,
  type FinanceTransaction,
  type InvoiceItemCategory,
  type LocalFinanceDB,
  type MonthlyClosingRecord,
  type MonthlyPaymentOverride,
  type MonthlyPaymentTemplateItem,
  type ParsedInvoiceItem,
  type PendingSyncChange,
  type RecurringExpenseRule,
  type SheetExpenseType,
  type ShoppbudTracker,
  type UserRole,
} from '../types/finance';
import {
  addMonthsToCompetencia,
  clampDateInCompetencia,
  generateId,
  getCurrentCompetencia,
  normalizeToISODate,
} from '../utils/format';

export const DB_STORAGE_KEY = 'inhouse_minimercado_db_v2';
export const DEFAULT_MASTER_EMAIL = 'jacksonamargosa@gmail.com';

export const DEFAULT_CARD_QUICK_SUGGESTIONS = ['Atacadão', 'Picolé', 'Zeu', 'Diversos'];

export const DEFAULT_QUICK_SUGGESTIONS = [
  'Inhouse',
  'Palm',
  'MEI',
  'Internet',
  'Totem licença',
  'Zeu',
  'Picolé',
  'Marmitas',
  'Diversos',
];

export function normalizeZeuShortcutLabel(raw: string): string {
  const trimmed = (raw || '').trim();
  if (/^(lene|zelu)$/i.test(trimmed)) return 'Zeu';
  return trimmed;
}

export function normalizeQuickSuggestionsList(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const clean = normalizeZeuShortcutLabel(item);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

export const DEFAULT_CARDS: CreditCardConfig[] = [
  {
    id: 'card-atacadao',
    name: 'Cartão Atacadão',
    shortLabel: 'Atacadão',
    brand: 'Mastercard',
    closingDay: 15,
    dueDay: 25,
    limit: 6000,
    mode: 'consolidado',
    archived: false,
    color: '#059669',
  },
  {
    id: 'card-inter',
    name: 'Banco Inter',
    shortLabel: 'Inter',
    brand: 'Mastercard',
    closingDay: 10,
    dueDay: 17,
    limit: 6000,
    mode: 'consolidado',
    archived: false,
    color: '#EA580C',
  },
  {
    id: 'card-evandro',
    name: 'Cartão Evandro',
    shortLabel: 'Evandro',
    brand: 'Mastercard',
    closingDay: 10,
    dueDay: 20,
    limit: 2500,
    mode: 'separado',
    archived: false,
    color: '#0284C7',
  },
];

export const DEFAULT_CARD_CYCLES: Record<string, CardCycleSettings> = {
  'Cartão Atacadão': { closingDay: 15, dueDay: 25 },
  'Banco Inter': { closingDay: 10, dueDay: 17 },
  'Cartão Evandro': { closingDay: 10, dueDay: 20 },
};

export function buildCardCyclesFromCards(cards: CreditCardConfig[]): Record<string, CardCycleSettings> {
  const map: Record<string, CardCycleSettings> = {
    'Cartão Atacadão': { ...DEFAULT_CARD_CYCLES['Cartão Atacadão'] },
    'Banco Inter': { ...DEFAULT_CARD_CYCLES['Banco Inter'] },
    'Cartão Evandro': { ...DEFAULT_CARD_CYCLES['Cartão Evandro'] },
  };
  for (const card of cards) {
    map[card.name] = {
      closingDay: clampDay(card.closingDay, 10),
      dueDay: clampDay(card.dueDay, 20),
    };
  }
  return map;
}

export function getActiveCards(db: LocalFinanceDB): CreditCardConfig[] {
  const list = Array.isArray(db.cards) && db.cards.length > 0 ? db.cards : DEFAULT_CARDS;
  return list.filter((c) => !c.archived);
}

export function getAllCards(db: LocalFinanceDB): CreditCardConfig[] {
  return Array.isArray(db.cards) && db.cards.length > 0 ? db.cards : DEFAULT_CARDS;
}

export function getCardCycle(db: LocalFinanceDB, cardName: string): CardCycleSettings {
  const found = (db.cards || []).find((c) => c.name === cardName);
  if (found) {
    return {
      closingDay: clampDay(found.closingDay, 10),
      dueDay: clampDay(found.dueDay, 20),
    };
  }
  const fromCycles = db.cardCycles?.[cardName];
  if (fromCycles) {
    return {
      closingDay: clampDay(fromCycles.closingDay, 10),
      dueDay: clampDay(fromCycles.dueDay, 20),
    };
  }
  return { closingDay: 10, dueDay: 20 };
}

export function getCardShortLabel(card: Pick<CreditCardConfig, 'name' | 'shortLabel'>): string {
  if (card.shortLabel && card.shortLabel.trim()) return card.shortLabel.trim();
  if (card.name === 'Cartão Atacadão') return 'Atacadão';
  if (card.name === 'Banco Inter') return 'Inter';
  if (card.name === 'Cartão Evandro') return 'Evandro';
  return card.name.replace(/^Cart[aã]o\s+/i, '').slice(0, 14);
}

export const DEFAULT_MONTHLY_PAYMENT_TEMPLATES: MonthlyPaymentTemplateItem[] = [
  { id: 'tpl-palm', name: 'Palm', defaultExpected: 210, autoSource: 'manual', category: 'fixo' },
  {
    id: 'tpl-atacadao',
    name: 'Cartão Atacadão',
    defaultExpected: 0,
    autoSource: 'cartao_atacadao',
    category: 'cartao',
  },
  {
    id: 'tpl-inter',
    name: 'Cartão Inter',
    defaultExpected: 0,
    autoSource: 'cartao_inter',
    category: 'cartao',
  },
  {
    id: 'tpl-evandro-card',
    name: 'Cartão Evandro',
    defaultExpected: 0,
    autoSource: 'cartao_evandro',
    category: 'cartao',
  },
  {
    id: 'tpl-combustivel',
    name: 'Combustível',
    defaultExpected: 0,
    autoSource: 'combustivel',
    category: 'combustivel',
  },
  { id: 'tpl-zeu', name: 'Zeu', defaultExpected: 0, autoSource: 'manual', category: 'fixo' },
  { id: 'tpl-picole', name: 'Picolé', defaultExpected: 0, autoSource: 'manual', category: 'fixo' },
  {
    id: 'tpl-marmitas',
    name: 'Marmitas',
    defaultExpected: 0,
    autoSource: 'manual',
    category: 'fixo',
  },
  { id: 'tpl-mei', name: 'MEI', defaultExpected: 82.5, autoSource: 'manual', category: 'fixo' },
  {
    id: 'tpl-internet',
    name: 'Internet',
    defaultExpected: 84.9,
    autoSource: 'manual',
    category: 'fixo',
  },
  {
    id: 'tpl-inhouse',
    name: 'Inhouse',
    defaultExpected: 100,
    autoSource: 'manual',
    category: 'fixo',
  },
  {
    id: 'tpl-totem',
    name: 'Totem licença',
    defaultExpected: 111,
    autoSource: 'manual',
    category: 'fixo',
  },
  {
    id: 'tpl-diversos',
    name: 'Diversos',
    defaultExpected: 0,
    autoSource: 'manual',
    category: 'fixo',
  },
  {
    id: 'tpl-zeu-monitoramento',
    name: 'Pró-labore Zeu (Monitoramento)',
    defaultExpected: 100,
    autoSource: 'manual',
    isZeuProLabore: true,
    category: 'fixo',
  },
];

function normalizeRole(raw: unknown): UserRole {
  return raw === 'master' ? 'master' : 'secundario';
}

export function createInitialDB(): LocalFinanceDB {
  const now = new Date().toISOString();
  const initialCards = DEFAULT_CARDS.map((c) => ({ ...c }));
  return {
    version: 5,
    masterEmail: DEFAULT_MASTER_EMAIL,
    authorizedUsers: [
      {
        id: 'USR-MASTER',
        name: 'Administrador (Master)',
        email: DEFAULT_MASTER_EMAIL,
        role: 'master',
        active: true,
        addedAt: now,
      },
    ],
    cards: initialCards,
    cardCycles: buildCardCyclesFromCards(initialCards),
    transactions: [],
    trash: [],
    recurringRules: [],
    monthlyRevenues: {},
    monthlyPaymentTemplates: DEFAULT_MONTHLY_PAYMENT_TEMPLATES.map((t) => ({ ...t })),
    monthlyPaymentStates: {},
    zeuRecoveries: [],
    monthlyClosings: {},
    shoppbudByMonth: {},
    auditLog: [],
    pendingSyncQueue: [],
    quickSuggestions: [...DEFAULT_QUICK_SUGGESTIONS],
    cardQuickSuggestions: [...DEFAULT_CARD_QUICK_SUGGESTIONS],
    hasSeenGuideByEmail: {},
    sheetsMeta: {},
  };
}

export function loadLocalDB(): LocalFinanceDB {
  try {
    const raw = window.localStorage.getItem(DB_STORAGE_KEY);
    if (!raw) return createInitialDB();
    const parsed = JSON.parse(raw) as Partial<LocalFinanceDB>;
    const base = createInitialDB();

    const masterEmail = (parsed.masterEmail || DEFAULT_MASTER_EMAIL).trim().toLowerCase();
    const users = Array.isArray(parsed.authorizedUsers) ? parsed.authorizedUsers : [];
    const hasMaster = users.some(
      (u) => u.email.trim().toLowerCase() === masterEmail && u.role === 'master'
    );
    const normalizedUsers: AuthorizedUser[] = hasMaster
      ? users.map((u) => ({
          ...u,
          email: u.email.trim().toLowerCase(),
          role: normalizeRole(u.role),
          active: u.active !== false,
        }))
      : [
          {
            id: 'USR-MASTER',
            name: 'Administrador (Master)',
            email: masterEmail,
            role: 'master',
            active: true,
            addedAt: new Date().toISOString(),
          },
          ...users.map((u) => ({
            ...u,
            email: u.email.trim().toLowerCase(),
            role: normalizeRole(u.role),
            active: u.active !== false,
          })),
        ];

    const templates =
      Array.isArray(parsed.monthlyPaymentTemplates) && parsed.monthlyPaymentTemplates.length > 0
        ? parsed.monthlyPaymentTemplates.map((t) => ({
            ...t,
            name: normalizeZeuShortcutLabel(t.name),
          }))
        : base.monthlyPaymentTemplates;

    // Normalize legacy closing records cleanly
    const normalizedClosings: Record<string, MonthlyClosingRecord> = {};
    if (parsed.monthlyClosings && typeof parsed.monthlyClosings === 'object') {
      for (const [comp, rec] of Object.entries(parsed.monthlyClosings)) {
        const legacy = rec as Partial<MonthlyClosingRecord> & {
          statementTotalReceived?: number;
        };
        const netReceived =
          typeof legacy.netReceived === 'number'
            ? legacy.netReceived
            : typeof legacy.statementTotalReceived === 'number'
              ? legacy.statementTotalReceived
              : 0;
        const grossSales = typeof legacy.grossSales === 'number' ? legacy.grossSales : netReceived;
        const franchiseCostBRL = Number(Math.max(0, grossSales - netReceived).toFixed(2));
        const franchiseCostPct =
          grossSales > 0 ? Number(((franchiseCostBRL / grossSales) * 100).toFixed(2)) : 0;

        normalizedClosings[comp] = {
          competencia: comp,
          salesCompetencia: legacy.salesCompetencia || addMonthsToCompetencia(comp, -1),
          grossSales,
          netReceived,
          franchiseCostBRL,
          franchiseCostPct,
          expectedRetentionPct: legacy.expectedRetentionPct ?? 18,
          otherReceipts: Array.isArray(legacy.otherReceipts) ? legacy.otherReceipts : [],
          otherReceiptsTotal: Number(
            (
              legacy.otherReceiptsTotal ??
              (Array.isArray(legacy.otherReceipts)
                ? legacy.otherReceipts.reduce((acc, r) => acc + (Number(r.amount) || 0), 0)
                : 0)
            ).toFixed(2)
          ),
          extraRecoveredByZeu: legacy.extraRecoveredByZeu ?? 0,
          totalRecoveredByZeu: legacy.totalRecoveredByZeu ?? legacy.extraRecoveredByZeu ?? 0,
          zeuCommission20: legacy.zeuCommission20 ?? 0,
          restock50: legacy.restock50 ?? 0,
          surplus30: legacy.surplus30 ?? 0,
          zeuMonitoringAmount: legacy.zeuMonitoringAmount ?? 100,
          totalBillsFixed: legacy.totalBillsFixed ?? 0,
          totalCards: legacy.totalCards ?? 0,
          evandroCardFuel: legacy.evandroCardFuel ?? 0,
          evandroCardSporadic: legacy.evandroCardSporadic ?? 0,
          fuelTotal: legacy.fuelTotal ?? 0,
          netProfit: legacy.netProfit ?? 0,
          evandroProLabore30: legacy.evandroProLabore30 ?? 0,
          status:
            legacy.status === 'Aberto' || legacy.status === 'Conferido' || legacy.status === 'Fechado'
              ? legacy.status
              : 'Fechado',
          notes: legacy.notes,
          closedAt: legacy.closedAt || new Date().toISOString(),
        };
      }
    }

    // Normalize cards list (backwards-compatible with legacy cardCycles)
    const rawCards = Array.isArray(parsed.cards) && parsed.cards.length > 0 ? parsed.cards : null;
    const normalizedCards: CreditCardConfig[] = rawCards
      ? rawCards.map((c) => ({
          id: c.id || generateId('CARD'),
          name: (c.name || '').trim() || 'Cartão',
          shortLabel: c.shortLabel?.trim() || undefined,
          brand: c.brand || 'Mastercard',
          closingDay: clampDay(c.closingDay, 10),
          dueDay: clampDay(c.dueDay, 20),
          limit: Number.isFinite(Number(c.limit)) && Number(c.limit) >= 0 ? Number(c.limit) : 3000,
          mode: c.mode === 'separado' ? 'separado' : 'consolidado',
          archived: Boolean(c.archived),
          color: c.color,
        }))
      : DEFAULT_CARDS.map((def) => {
          const legacyCycle = parsed.cardCycles?.[def.name];
          return {
            ...def,
            closingDay: clampDay(legacyCycle?.closingDay, def.closingDay),
            dueDay: clampDay(legacyCycle?.dueDay, def.dueDay),
          };
        });

    const syncedCycles = buildCardCyclesFromCards(normalizedCards);
    if (parsed.cardCycles && typeof parsed.cardCycles === 'object') {
      for (const [cardKey, cyc] of Object.entries(parsed.cardCycles)) {
        if (!syncedCycles[cardKey]) {
          syncedCycles[cardKey] = {
            closingDay: clampDay(cyc?.closingDay, 10),
            dueDay: clampDay(cyc?.dueDay, 20),
          };
        }
      }
    }

    return {
      version: 5,
      masterEmail,
      authorizedUsers: normalizedUsers,
      cards: normalizedCards,
      cardCycles: syncedCycles,
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
      trash: Array.isArray(parsed.trash) ? parsed.trash : [],
      recurringRules: Array.isArray(parsed.recurringRules) ? parsed.recurringRules : [],
      monthlyRevenues:
        parsed.monthlyRevenues && typeof parsed.monthlyRevenues === 'object'
          ? parsed.monthlyRevenues
          : {},
      monthlyPaymentTemplates: templates,
      monthlyPaymentStates:
        parsed.monthlyPaymentStates && typeof parsed.monthlyPaymentStates === 'object'
          ? parsed.monthlyPaymentStates
          : {},
      zeuRecoveries: Array.isArray(parsed.zeuRecoveries)
        ? parsed.zeuRecoveries.map((r) => ({
            ...r,
            status: r.status === 'pendente' ? 'pendente' : 'recuperado',
          }))
        : [],
      monthlyClosings: normalizedClosings,
      shoppbudByMonth:
        parsed.shoppbudByMonth && typeof parsed.shoppbudByMonth === 'object'
          ? parsed.shoppbudByMonth
          : {},
      auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog.slice(0, 200) : [],
      pendingSyncQueue: Array.isArray(parsed.pendingSyncQueue) ? parsed.pendingSyncQueue : [],
      quickSuggestions:
        Array.isArray(parsed.quickSuggestions) && parsed.quickSuggestions.length > 0
          ? normalizeQuickSuggestionsList(parsed.quickSuggestions)
          : base.quickSuggestions,
      cardQuickSuggestions:
        Array.isArray(parsed.cardQuickSuggestions) && parsed.cardQuickSuggestions.length > 0
          ? normalizeQuickSuggestionsList(parsed.cardQuickSuggestions)
          : base.cardQuickSuggestions,
      hasSeenGuideByEmail:
        parsed.hasSeenGuideByEmail && typeof parsed.hasSeenGuideByEmail === 'object'
          ? parsed.hasSeenGuideByEmail
          : {},
      sheetsMeta:
        parsed.sheetsMeta && typeof parsed.sheetsMeta === 'object' ? parsed.sheetsMeta : {},
    };
  } catch {
    return createInitialDB();
  }
}

export function saveLocalDB(db: LocalFinanceDB): void {
  try {
    window.localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
  } catch {
    // Ignore storage quota errors
  }
}

export function clampDay(day: unknown, fallback: number): number {
  const num = typeof day === 'number' ? Math.round(day) : Number.parseInt(String(day ?? ''), 10);
  if (!Number.isFinite(num) || num < 1 || num > 31) return fallback;
  return num;
}

export function computeCardFirstCompetencia(purchaseDateISO: string, closingDay: number): string {
  const normalized = normalizeToISODate(purchaseDateISO);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!match) return getCurrentCompetencia();

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const safeClosing = clampDay(closingDay, 10);

  const baseComp = `${year}-${String(month).padStart(2, '0')}`;
  return day <= safeClosing ? baseComp : addMonthsToCompetencia(baseComp, 1);
}

export function splitInstallmentsExact(totalAmount: number, totalInstallments: number): number[] {
  const count = Math.max(1, Math.min(24, Math.round(totalInstallments)));
  const totalCents = Math.round(Math.max(0, totalAmount) * 100);
  if (count === 1) return [totalCents / 100];

  const baseCents = Math.round(totalCents / count);
  const firstCents = totalCents - baseCents * (count - 1);

  return Array.from({ length: count }, (_, idx) => (idx === 0 ? firstCents : baseCents) / 100);
}

export function normalizeDescriptionForKey(description: string): string {
  return (description || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // Strip installment markers in descriptions before hashing
    .replace(/\(?\s*parc(?:ela)?\.?\s*\d{1,2}\s*(?:de|\/|-)\s*\d{1,2}\s*\)?/gi, ' ')
    .replace(/[-–—]?\s*\d{1,2}\s*[-]?\s*\/\s*\d{1,2}\b/g, ' ')
    // Strip masked card numbers (e.g. 5497****2042)
    .replace(/\b\d{4}\*+\d{4}\b/g, ' ')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 40);
}

/**
 * Canonical unique key:
 * cartao + mes_competencia + descricao_normalizada + numero_parcela + total_parcelas + valor_absoluto
 */
export function buildCanonicalKey(params: {
  cardName?: string;
  competencia: string;
  description: string;
  installmentNumber: number;
  totalInstallments: number;
  amount: number;
}): string {
  const normCard = (params.cardName || 'fixo')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
  const normDesc = normalizeDescriptionForKey(params.description);
  const absCents = Math.abs(Math.round(params.amount * 100));
  const instNum = Math.max(1, Math.round(params.installmentNumber || 1));
  const instTotal = Math.max(instNum, Math.round(params.totalInstallments || 1));
  return `${normCard}|${params.competencia}|${normDesc}|${instNum}|${instTotal}|${absCents}`;
}

export function buildFingerprint(params: {
  cardName?: CardName;
  description: string;
  amount: number;
  competencia: string;
  installmentNumber: number;
  totalInstallments: number;
}): string {
  return buildCanonicalKey(params);
}

export function getTransactionCanonicalKey(tx: FinanceTransaction): string {
  return buildCanonicalKey({
    cardName: tx.kind === 'cartao' ? tx.cardName || 'cartao' : tx.paymentMethod,
    competencia: tx.competencia,
    description: tx.description,
    installmentNumber: tx.installmentNumber,
    totalInstallments: tx.totalInstallments,
    amount: tx.amount,
  });
}

function isoDateDiffDays(isoA: string, isoB: string): number {
  const mA = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoA);
  const mB = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoB);
  if (!mA || !mB) return 999;
  const tA = Date.UTC(Number(mA[1]), Number(mA[2]) - 1, Number(mA[3]));
  const tB = Date.UTC(Number(mB[1]), Number(mB[2]) - 1, Number(mB[3]));
  return Math.abs(Math.round((tA - tB) / 86400000));
}

function descriptionsLookEquivalent(normA: string, normB: string): boolean {
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (normA.length >= 6 && normB.length >= 6) {
    return normA.includes(normB) || normB.includes(normA);
  }
  return false;
}

function competenciaDiffMonths(compA: string, compB: string): number {
  const mA = /^(\d{4})-(\d{2})$/.exec(compA);
  const mB = /^(\d{4})-(\d{2})$/.exec(compB);
  if (!mA || !mB) return 999;
  const idxA = Number(mA[1]) * 12 + Number(mA[2]);
  const idxB = Number(mB[1]) * 12 + Number(mB[2]);
  return Math.abs(idxA - idxB);
}

export interface DuplicateCheckMatch {
  reason: Exclude<DuplicateReason, 'batch'>;
  matchedTx: FinanceTransaction;
  summary: string;
}

/**
 * Checks whether a candidate transaction conflicts with any existing transaction in Lancamentos_Contas:
 * 1. Exact canonical key match (cartão + competência + descrição + k/n + valor);
 * 2. Projected installment conflict: same card + equivalent description + same installment k/n + value (±R$ 0,10),
 *    even when closing-day differences shift competencia by ±1 month;
 * 3. Period/closing conflict: same card + equivalent description + date within ±2 days + value ±R$ 0,05 across adjacent closing month;
 * 4. Fuzzy match within the same month (±1 day / ±R$ 0,05).
 */
export function findDuplicateTransaction(
  candidate: {
    cardName?: string;
    competencia: string;
    purchaseDate: string;
    description: string;
    installmentNumber: number;
    totalInstallments: number;
    amount: number;
  },
  existingTransactions: FinanceTransaction[],
  ignoreTxId?: string
): DuplicateCheckMatch | null {
  const candidateKey = buildCanonicalKey(candidate);
  const candidateNormDesc = normalizeDescriptionForKey(candidate.description);
  const candidateCents = Math.abs(Math.round(candidate.amount * 100));

  for (const tx of existingTransactions) {
    if (ignoreTxId && tx.id === ignoreTxId) continue;

    const txKey = getTransactionCanonicalKey(tx);
    if (txKey === candidateKey || (tx.fingerprint && tx.fingerprint === candidateKey)) {
      return {
        reason: 'exact',
        matchedTx: tx,
        summary: `Chave idêntica: ${tx.description} (${tx.installmentNumber}/${tx.totalInstallments}) em ${tx.competencia}`,
      };
    }

    const txCard = tx.kind === 'cartao' ? tx.cardName || '' : tx.paymentMethod;
    const sameChannel =
      !candidate.cardName ||
      txCard.toLowerCase() === candidate.cardName.toLowerCase();
    if (!sameChannel) continue;

    const txCents = Math.abs(Math.round(tx.amount * 100));
    const centsDiff = Math.abs(txCents - candidateCents);
    if (centsDiff > 10) continue;

    const txNormDesc = normalizeDescriptionForKey(tx.description);
    if (!descriptionsLookEquivalent(candidateNormDesc, txNormDesc)) continue;

    const dayDiff = isoDateDiffDays(candidate.purchaseDate, tx.purchaseDate);
    const compDiff = competenciaDiffMonths(candidate.competencia, tx.competencia);
    const sameComp = compDiff === 0;

    // 2. Projected installment conflict (k/n already projected on the same card within ±1 closing month)
    if (
      candidate.totalInstallments > 1 &&
      tx.totalInstallments === candidate.totalInstallments &&
      tx.installmentNumber === candidate.installmentNumber &&
      compDiff <= 1
    ) {
      return {
        reason: 'projected_conflict',
        matchedTx: tx,
        summary: `Parcela ${tx.installmentNumber}/${tx.totalInstallments} já projetada em ${tx.competencia} (${txCard || 'Cartão'})`,
      };
    }

    // 3. Adjacent closing-month / period conflict for same purchase date & amount
    if (!sameComp && compDiff === 1 && dayDiff <= 2 && centsDiff <= 5) {
      return {
        reason: 'period_conflict',
        matchedTx: tx,
        summary: `Conflito de fechamento/período (${txCard}): mesmo lançamento já está em ${tx.competencia} (${tx.purchaseDate})`,
      };
    }

    // 4. Fuzzy check in same month or ±1 day
    if (centsDiff <= 5 && (dayDiff <= 1 || (sameComp && tx.installmentNumber === candidate.installmentNumber))) {
      return {
        reason: 'fuzzy',
        matchedTx: tx,
        summary: `Similar (±1 dia / centavos): ${tx.description} em ${tx.purchaseDate}`,
      };
    }
  }

  return null;
}

export interface MonthDuplicatePair {
  txId: string;
  reason: Exclude<DuplicateReason, 'batch'>;
  summary: string;
}

/**
 * Audits all transactions in a given month to flag duplicates/overlaps (App × Planilha).
 */
export function findMonthDuplicateMap(
  txs: FinanceTransaction[]
): Map<string, MonthDuplicatePair> {
  const duplicates = new Map<string, MonthDuplicatePair>();
  const seen: FinanceTransaction[] = [];

  for (const tx of txs) {
    const match = findDuplicateTransaction(
      {
        cardName: tx.kind === 'cartao' ? tx.cardName : tx.paymentMethod,
        competencia: tx.competencia,
        purchaseDate: tx.purchaseDate,
        description: tx.description,
        installmentNumber: tx.installmentNumber,
        totalInstallments: tx.totalInstallments,
        amount: tx.amount,
      },
      seen,
      tx.id
    );
    if (match) {
      duplicates.set(tx.id, {
        txId: tx.id,
        reason: match.reason,
        summary: match.summary,
      });
    }
    seen.push(tx);
  }

  return duplicates;
}

export function normalizeExpenseCategory(
  raw: unknown,
  fallback: ExpenseCategory = 'Outros'
): ExpenseCategory {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const exact = EXPENSE_CATEGORIES.find((cat) => cat.toLowerCase() === trimmed.toLowerCase());
  if (exact) return exact;
  const norm = trimmed
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/atacad|estoque|mercado|mercadoria/.test(norm)) return 'Atacado/Estoque';
  if (/bebida|cerveja|refri|agua\s+mineral|suco|picole|sorvete/.test(norm)) return 'Bebidas';
  if (/embalag|limpeza|sacola|descart|higiene/.test(norm)) return 'Embalagens/Limpeza';
  if (/combust|posto|gasolina|etanol|diesel|shell|ipiranga|petrobras/.test(norm)) return 'Combustível';
  if (/energia|luz|agua|internet|wifi|fibra|telecom|vivo|claro|tim|enel|coelba/.test(norm)) {
    return 'Energia/Água/Internet';
  }
  if (/manut|reparo|conserto|tecnic|ferrag|peca|eletric|refriger/.test(norm)) return 'Manutenção';
  if (/tarifa|anuidade|juros|iof|encargo|taxa|licenca|mei|inhouse|palm|totem/.test(norm)) {
    return 'Tarifas/Anuidade';
  }
  return fallback;
}

export function inferExpenseCategory(
  description: string,
  kind?: FinanceTransaction['kind'],
  invoiceCategory?: InvoiceItemCategory
): ExpenseCategory {
  if (kind === 'combustivel') return 'Combustível';
  if (invoiceCategory === 'tarifa_anuidade' || invoiceCategory === 'encargo') {
    return 'Tarifas/Anuidade';
  }
  const norm = (description || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (/posto|combust|gasolina|etanol|diesel|ipiranga|shell|petrobras|br\s+distrib/.test(norm)) {
    return 'Combustível';
  }
  if (/anuidade|tarifa|iof|encargo|juros|multa|\bmei\b|totem\s+licenca|inhouse|palm/.test(norm)) {
    return 'Tarifas/Anuidade';
  }
  if (/internet|fibra|energia|luz|coelba|enel|cemig|embasa|sabesp|\bagua\b|telefone|claro|vivo|\btim\b/.test(norm)) {
    return 'Energia/Água/Internet';
  }
  if (/bebida|ambev|coca|heineken|cerveja|refriger|distribuidora\s+de\s+bebida|deposito\s+de\s+bebida|adega|suco/.test(norm)) {
    return 'Bebidas';
  }
  if (/embalag|sacola|limpeza|descartav|plastico|papelao|detergente|higiene/.test(norm)) {
    return 'Embalagens/Limpeza';
  }
  if (/manutencao|reparo|conserto|freezer|geladeira|refrigeracao|ar\s+condicionado|eletricista|pecas|ferragem/.test(norm)) {
    return 'Manutenção';
  }
  if (
    /atacadao|assai|mix\s+mateus|atakarejo|sam\s*s|makro|supermercado|mercado|distribuidora|mercearia|marmita|picole|sorvete|lene|biscoito|alimento|estoque|padaria|acougue|hortifruti/.test(
      norm
    )
  ) {
    return 'Atacado/Estoque';
  }
  return 'Outros';
}

const EVANDRO_FUEL_REGEX =
  /posto|combust|gasolina|etanol|diesel|abastec|ipiranga|shell|petrobras|br\s+distrib|gnv|alcool/i;

export function isFuelText(text: string): boolean {
  const norm = (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return EVANDRO_FUEL_REGEX.test(norm);
}

/**
 * Classifies Cartão Evandro entries automatically into:
 * - 'combustivel' (when mentioning posto/gasolina/etanol/diesel/abastecimento or category Combustível)
 * - 'esporadica' (punctual store purchases)
 */
export function classifyEvandroCardTx(
  tx: Pick<FinanceTransaction, 'kind' | 'cardName' | 'category' | 'description' | 'note'>
): EvandroCardSubType {
  if (tx.kind === 'combustivel') return 'combustivel';
  if (tx.category === 'Combustível') return 'combustivel';
  if (isFuelText(`${tx.description || ''} ${tx.note || ''}`)) return 'combustivel';
  return 'esporadica';
}

export function getTransactionCategory(tx: FinanceTransaction): ExpenseCategory {
  if (tx.cardName === 'Cartão Evandro' && classifyEvandroCardTx(tx) === 'combustivel') {
    return 'Combustível';
  }
  if (tx.category) return normalizeExpenseCategory(tx.category);
  return inferExpenseCategory(tx.description, tx.kind);
}

export function inferSheetExpenseType(tx: FinanceTransaction): SheetExpenseType {
  if (tx.sheetType) return tx.sheetType;
  if (tx.kind === 'cartao') return 'Cartão';
  if (tx.kind === 'combustivel') return 'Combustível';
  if (tx.paymentMethod === 'Boleto') return 'Boleto';
  if (tx.isRecurring) return 'Fixo';
  return 'Variável';
}

export function createCardPurchaseTransactions(params: {
  cardName: CardName;
  description: string;
  purchaseDate: string;
  amountMode: 'total' | 'parcela';
  inputAmount: number;
  totalInstallments: number;
  closingDay: number;
  category?: ExpenseCategory;
  urgentRestock?: boolean;
  createdBy?: string;
}): FinanceTransaction[] {
  const count = Math.max(1, Math.min(24, Math.round(params.totalInstallments)));
  const totalAmount =
    params.amountMode === 'parcela'
      ? Number((params.inputAmount * count).toFixed(2))
      : Number(params.inputAmount.toFixed(2));
  const amounts =
    params.amountMode === 'parcela'
      ? Array.from({ length: count }, () => Number(params.inputAmount.toFixed(2)))
      : splitInstallmentsExact(totalAmount, count);

  const firstComp = computeCardFirstCompetencia(params.purchaseDate, params.closingDay);
  const groupId = generateId('GRP');
  const resolvedCategory =
    params.category || inferExpenseCategory(params.description.trim(), 'cartao');

  return amounts.map((amount, idx) => {
    const installmentNumber = idx + 1;
    const competencia = addMonthsToCompetencia(firstComp, idx);
    return {
      id: `${groupId}-P${String(installmentNumber).padStart(2, '0')}`,
      groupId,
      kind: 'cartao',
      sheetType: 'Cartão',
      category: resolvedCategory,
      cardName: params.cardName,
      paymentMethod: 'Crédito',
      description: params.description.trim(),
      purchaseDate: params.purchaseDate,
      competencia,
      amount,
      paidAmount: 0,
      totalPurchaseAmount: totalAmount,
      installmentNumber,
      totalInstallments: count,
      isRecurring: false,
      checked: false,
      urgentRestock: Boolean(params.urgentRestock),
      projectedStatus: idx > 0 ? 'Previsto' : 'Realizado',
      createdBy: params.createdBy,
      source: 'manual',
      fingerprint: buildCanonicalKey({
        cardName: params.cardName,
        description: params.description.trim(),
        amount,
        competencia,
        installmentNumber,
        totalInstallments: count,
      }),
    };
  });
}

export function createFuelTransaction(params: {
  amount: number;
  date: string;
  paymentMethod: 'Pix' | 'Dinheiro' | 'Débito' | 'Crédito';
  cardName?: CardName;
  closingDay?: number;
  note?: string;
  category?: ExpenseCategory;
  createdBy?: string;
}): FinanceTransaction {
  const normalizedDate = normalizeToISODate(params.date);
  const competencia =
    params.paymentMethod === 'Crédito' && params.cardName
      ? computeCardFirstCompetencia(normalizedDate, params.closingDay ?? 10)
      : normalizedDate.slice(0, 7);

  const id = generateId('CMB');
  const safeAmount = Number(params.amount.toFixed(2));
  const label = params.note?.trim() ? `Combustível — ${params.note.trim()}` : 'Combustível';

  return {
    id,
    groupId: id,
    kind: 'combustivel',
    sheetType: 'Combustível',
    category: params.category || 'Combustível',
    cardName: params.paymentMethod === 'Crédito' ? params.cardName : undefined,
    paymentMethod: params.paymentMethod,
    description: label,
    note: params.note?.trim() || undefined,
    purchaseDate: normalizedDate,
    competencia,
    amount: safeAmount,
    paidAmount: 0,
    totalPurchaseAmount: safeAmount,
    installmentNumber: 1,
    totalInstallments: 1,
    isRecurring: false,
    checked: false,
    createdBy: params.createdBy,
    source: 'manual',
    fingerprint: buildCanonicalKey({
      cardName: params.paymentMethod === 'Crédito' ? params.cardName : params.paymentMethod,
      competencia,
      description: label,
      installmentNumber: 1,
      totalInstallments: 1,
      amount: safeAmount,
    }),
  };
}

export function createBillOrPixTransactions(params: {
  description: string;
  paymentMethod: BillPaymentMethod;
  amount: number;
  dueDate: string;
  totalInstallments: number;
  isRecurring: boolean;
  category?: ExpenseCategory;
  createdBy?: string;
}): {
  transactions: FinanceTransaction[];
  recurringRule?: RecurringExpenseRule;
} {
  const normalizedDate = normalizeToISODate(params.dueDate);
  const startCompetencia = normalizedDate.slice(0, 7);
  const dayOfMonth = Number.parseInt(normalizedDate.slice(8, 10), 10) || 10;
  const resolvedCategory =
    params.category || inferExpenseCategory(params.description.trim(), 'fixo');

  if (params.isRecurring) {
    const ruleId = generateId('REC');
    const rule: RecurringExpenseRule = {
      id: ruleId,
      description: params.description.trim(),
      paymentMethod: params.paymentMethod,
      amount: Number(params.amount.toFixed(2)),
      dayOfMonth: clampDay(dayOfMonth, 10),
      startCompetencia,
      active: true,
      skippedCompetencias: [],
    };
    const firstTx: FinanceTransaction = {
      id: generateId('FIX'),
      groupId: ruleId,
      kind: 'fixo',
      sheetType: params.paymentMethod === 'Boleto' ? 'Boleto' : 'Fixo',
      category: resolvedCategory,
      paymentMethod: params.paymentMethod,
      description: rule.description,
      purchaseDate: clampDateInCompetencia(startCompetencia, rule.dayOfMonth),
      competencia: startCompetencia,
      amount: rule.amount,
      paidAmount: 0,
      totalPurchaseAmount: rule.amount,
      installmentNumber: 1,
      totalInstallments: 1,
      isRecurring: true,
      recurringRuleId: ruleId,
      checked: false,
      createdBy: params.createdBy,
      source: 'recurring',
      fingerprint: buildCanonicalKey({
        cardName: params.paymentMethod,
        competencia: startCompetencia,
        description: rule.description,
        installmentNumber: 1,
        totalInstallments: 1,
        amount: rule.amount,
      }),
    };
    return { transactions: [firstTx], recurringRule: rule };
  }

  const count = Math.max(1, Math.min(24, Math.round(params.totalInstallments)));
  const groupId = generateId('BOL');
  const eachAmount = Number(params.amount.toFixed(2));
  const totalAmount = Number((eachAmount * count).toFixed(2));
  const sheetType: SheetExpenseType =
    params.paymentMethod === 'Boleto' ? 'Boleto' : 'Variável';

  const transactions: FinanceTransaction[] = Array.from({ length: count }, (_, idx) => {
    const installmentNumber = idx + 1;
    const competencia = addMonthsToCompetencia(startCompetencia, idx);
    return {
      id: `${groupId}-P${String(installmentNumber).padStart(2, '0')}`,
      groupId,
      kind: 'fixo',
      sheetType,
      category: resolvedCategory,
      paymentMethod: params.paymentMethod,
      description: params.description.trim(),
      purchaseDate: clampDateInCompetencia(competencia, dayOfMonth),
      competencia,
      amount: eachAmount,
      paidAmount: 0,
      totalPurchaseAmount: totalAmount,
      installmentNumber,
      totalInstallments: count,
      isRecurring: false,
      checked: false,
      createdBy: params.createdBy,
      source: 'manual',
      fingerprint: buildCanonicalKey({
        cardName: params.paymentMethod,
        competencia,
        description: params.description.trim(),
        installmentNumber,
        totalInstallments: count,
        amount: eachAmount,
      }),
    };
  });

  return { transactions };
}

/**
 * Generates transactions for selected imported statement lines AND remaining installments (k+1..n).
 * - Never generates future installments when k === n (last installment).
 * - Never duplicates future installments that already exist in Lancamentos_Contas or earlier in the same batch.
 * - Requires explicit forceDuplicateIds set to import items flagged as duplicate.
 */
export function buildTransactionsFromImportedInvoice(
  items: ParsedInvoiceItem[],
  existingTransactions: FinanceTransaction[],
  includeCurrentStatementLine: boolean,
  createdBy?: string,
  forceDuplicateIds?: Set<string>
): {
  transactions: FinanceTransaction[];
  skippedDuplicates: number;
  projectedFutureCount: number;
} {
  const created: FinanceTransaction[] = [];
  const workingPool: FinanceTransaction[] = [...existingTransactions];
  let skippedDuplicates = 0;
  let projectedFutureCount = 0;

  for (const item of items) {
    if (!item.selected) continue;

    // Never import credits/payments as purchases even if somehow toggled accidentally unless user explicitly selected
    const isForced = Boolean(forceDuplicateIds?.has(item.tempId));
    if (item.isDuplicate && !isForced) {
      skippedDuplicates += 1;
      continue;
    }

    const groupId = generateId('IMP');
    const totalPurchaseAmount = Number(
      (item.installmentAmount * item.totalInstallments).toFixed(2)
    );

    const startIdx = includeCurrentStatementLine
      ? item.currentInstallment
      : item.currentInstallment + 1;

    // If k === n (last installment) and includeCurrentStatementLine is false, loop runs 0 times
    for (let k = startIdx; k <= item.totalInstallments; k += 1) {
      const monthOffset = k - item.currentInstallment;
      const competencia = addMonthsToCompetencia(item.invoiceCompetencia, monthOffset);
      const isFuture = k > item.currentInstallment;

      const canonicalKey = buildCanonicalKey({
        cardName: item.cardName,
        competencia,
        description: item.description,
        installmentNumber: k,
        totalInstallments: item.totalInstallments,
        amount: item.installmentAmount,
      });

      const dupCheck = findDuplicateTransaction(
        {
          cardName: item.cardName,
          competencia,
          purchaseDate: item.purchaseDate,
          description: item.description,
          installmentNumber: k,
          totalInstallments: item.totalInstallments,
          amount: item.installmentAmount,
        },
        workingPool
      );

      // For future installments (k+1..n), ALWAYS block duplicates even if current line was forced
      if (dupCheck && (isFuture || !isForced)) {
        skippedDuplicates += 1;
        continue;
      }

      const tx: FinanceTransaction = {
        id: `${groupId}-P${String(k).padStart(2, '0')}`,
        groupId,
        kind: 'cartao',
        sheetType: 'Cartão',
        category:
          item.expenseCategory ||
          inferExpenseCategory(item.description, 'cartao', item.category),
        cardName: item.cardName,
        paymentMethod: 'Crédito',
        description: item.description,
        note: item.cardMask ? `Cartão ${item.cardMask}` : undefined,
        purchaseDate: item.purchaseDate,
        competencia,
        amount: Number(item.installmentAmount.toFixed(2)),
        paidAmount: 0,
        totalPurchaseAmount,
        installmentNumber: k,
        totalInstallments: item.totalInstallments,
        isRecurring: false,
        checked: false,
        projectedStatus: isFuture ? 'Previsto' : 'Realizado',
        createdBy,
        source: 'import',
        fingerprint: canonicalKey,
      };

      created.push(tx);
      workingPool.push(tx);
      if (isFuture) projectedFutureCount += 1;
    }
  }

  return { transactions: created, skippedDuplicates, projectedFutureCount };
}

export function getEffectiveTransactionsForCompetencia(
  db: LocalFinanceDB,
  competencia: string
): FinanceTransaction[] {
  const direct = db.transactions.filter((t) => t.competencia === competencia);
  const existingRuleIds = new Set(
    direct.map((t) => t.recurringRuleId).filter((id): id is string => Boolean(id))
  );

  const virtualRecurring: FinanceTransaction[] = [];
  for (const rule of db.recurringRules) {
    if (!rule.active) continue;
    if (competencia < rule.startCompetencia) continue;
    if (rule.skippedCompetencias?.includes(competencia)) continue;
    if (existingRuleIds.has(rule.id)) continue;

    virtualRecurring.push({
      id: `VIRTUAL-${rule.id}-${competencia}`,
      groupId: rule.id,
      kind: 'fixo',
      sheetType: rule.paymentMethod === 'Boleto' ? 'Boleto' : 'Fixo',
      category: inferExpenseCategory(rule.description, 'fixo'),
      paymentMethod: rule.paymentMethod,
      description: rule.description,
      purchaseDate: clampDateInCompetencia(competencia, rule.dayOfMonth),
      competencia,
      amount: rule.amount,
      paidAmount: 0,
      totalPurchaseAmount: rule.amount,
      installmentNumber: 1,
      totalInstallments: 1,
      isRecurring: true,
      recurringRuleId: rule.id,
      checked: false,
      source: 'recurring',
    });
  }

  return [...direct, ...virtualRecurring];
}

export interface ResolvedMonthlyPaymentRow {
  templateId: string;
  name: string;
  autoSource: MonthlyPaymentTemplateItem['autoSource'];
  cardName?: string;
  category: MonthlyPaymentTemplateItem['category'];
  isZeuProLabore: boolean;
  autoComputedAmount: number;
  expectedAmount: number;
  paidAmount: number;
  paid: boolean;
  paidAt?: string;
}

export function getResolvedMonthlyPayments(
  db: LocalFinanceDB,
  competencia: string
): ResolvedMonthlyPaymentRow[] {
  const txs = getEffectiveTransactionsForCompetencia(db, competencia);
  const monthOverrides = db.monthlyPaymentStates[competencia] || {};

  let atacadaoAuto = 0;
  let interAuto = 0;
  let evandroAuto = 0;
  let combustivelAuto = 0;
  const customCardTotals: Record<string, number> = {};

  for (const tx of txs) {
    if (tx.cardName === 'Cartão Evandro') {
      evandroAuto += tx.amount;
    } else if (tx.kind === 'cartao') {
      if (tx.cardName === 'Cartão Atacadão') atacadaoAuto += tx.amount;
      else if (tx.cardName === 'Banco Inter') interAuto += tx.amount;
      else if (tx.cardName) {
        customCardTotals[tx.cardName] = (customCardTotals[tx.cardName] || 0) + tx.amount;
      } else {
        interAuto += tx.amount;
      }
    } else if (tx.kind === 'combustivel') {
      combustivelAuto += tx.amount;
    }
  }

  // Ensure every active custom card (outside the 3 built-ins) gets a dynamic row in Conferência
  const builtInNames = new Set<string>(CARD_OPTIONS);
  const customCards = getAllCards(db).filter(
    (c) => !builtInNames.has(c.name) && (!c.archived || (customCardTotals[c.name] || 0) > 0)
  );
  const effectiveTemplates: MonthlyPaymentTemplateItem[] = [...db.monthlyPaymentTemplates];
  for (const card of customCards) {
    const tplId = `tpl-card-${card.id}`;
    if (!effectiveTemplates.some((t) => t.id === tplId || t.cardName === card.name)) {
      effectiveTemplates.splice(4, 0, {
        id: tplId,
        name: card.name,
        defaultExpected: 0,
        autoSource: 'custom_card',
        cardName: card.name,
        category: 'cartao',
      });
    }
  }

  return effectiveTemplates.map((tpl) => {
    const ov: MonthlyPaymentOverride | undefined = monthOverrides[tpl.id];
    let autoComputedAmount = 0;
    let resolvedCardName: string | undefined = tpl.cardName;
    if (tpl.autoSource === 'cartao_atacadao') {
      autoComputedAmount = atacadaoAuto;
      resolvedCardName = 'Cartão Atacadão';
    } else if (tpl.autoSource === 'cartao_inter') {
      autoComputedAmount = interAuto;
      resolvedCardName = 'Banco Inter';
    } else if (tpl.autoSource === 'cartao_evandro') {
      autoComputedAmount = evandroAuto;
      resolvedCardName = 'Cartão Evandro';
    } else if (tpl.autoSource === 'custom_card' && tpl.cardName) {
      autoComputedAmount = customCardTotals[tpl.cardName] || 0;
      resolvedCardName = tpl.cardName;
    } else if (tpl.autoSource === 'combustivel') {
      autoComputedAmount = combustivelAuto;
    }

    let expectedAmount = tpl.defaultExpected;
    if (
      tpl.autoSource === 'cartao_atacadao' ||
      tpl.autoSource === 'cartao_inter' ||
      tpl.autoSource === 'cartao_evandro' ||
      tpl.autoSource === 'custom_card'
    ) {
      expectedAmount =
        autoComputedAmount > 0
          ? autoComputedAmount
          : ov?.expectedAmount !== undefined
            ? ov.expectedAmount
            : tpl.defaultExpected;
    } else if (tpl.autoSource === 'combustivel') {
      expectedAmount =
        ov?.expectedAmount !== undefined ? ov.expectedAmount : autoComputedAmount;
    } else {
      expectedAmount =
        ov?.expectedAmount !== undefined ? ov.expectedAmount : tpl.defaultExpected;
    }

    const paid = Boolean(ov?.paid);
    const paidAmount =
      ov?.paidAmount !== undefined ? ov.paidAmount : paid ? expectedAmount : 0;

    return {
      templateId: tpl.id,
      name: ov?.name || tpl.name,
      autoSource: tpl.autoSource,
      cardName: resolvedCardName,
      category: tpl.category,
      isZeuProLabore: Boolean(tpl.isZeuProLabore),
      autoComputedAmount: Number(autoComputedAmount.toFixed(2)),
      expectedAmount: Number(expectedAmount.toFixed(2)),
      paidAmount: Number(paidAmount.toFixed(2)),
      paid,
      paidAt: ov?.paidAt,
    };
  });
}

export function getMonthRevenueTotal(db: LocalFinanceDB, competencia: string): number {
  const entries = db.monthlyRevenues[competencia] || [];
  return entries.reduce((acc, e) => acc + e.amount, 0);
}

export function getMonthZeuRecoveries(
  db: LocalFinanceDB,
  competencia: string
): CustomerRecoveryEntry[] {
  return db.zeuRecoveries.filter((r) => r.competencia === competencia);
}

export function getEffectiveZeuRecoveries(
  db: LocalFinanceDB,
  competencia: string
): CustomerRecoveryEntry[] {
  return db.zeuRecoveries.filter(
    (r) => r.competencia === competencia && r.status !== 'pendente'
  );
}

export function getPendingZeuRecoveries(db: LocalFinanceDB): CustomerRecoveryEntry[] {
  return db.zeuRecoveries.filter((r) => r.status === 'pendente');
}

export function computeZeuRecoverySplit(recoveredAmount: number) {
  const safe = Math.max(0, Number.isFinite(recoveredAmount) ? recoveredAmount : 0);
  const zeuCommission20 = Number((safe * 0.2).toFixed(2));
  const restock50 = Number((safe * 0.5).toFixed(2));
  const surplus30 = Number((safe - zeuCommission20 - restock50).toFixed(2));
  return {
    totalRecovered: Number(safe.toFixed(2)),
    zeuCommission20,
    restock50,
    surplus30,
  };
}

/**
 * Splits a month's card invoice into:
 * - oldInstallments: installments continuing from previous months (installmentNumber > 1)
 * - newSpending: new purchases / 1st installments (installmentNumber === 1)
 */
export function computeCardInvoiceBreakdown(db: LocalFinanceDB, competencia: string) {
  const txs = getEffectiveTransactionsForCompetencia(db, competencia).filter(
    (t) => t.kind === 'cartao'
  );

  let oldInstallments = 0;
  let newSpending = 0;

  for (const tx of txs) {
    if (tx.installmentNumber > 1) {
      oldInstallments += tx.amount;
    } else {
      newSpending += tx.amount;
    }
  }

  return {
    competencia,
    oldInstallments: Number(oldInstallments.toFixed(2)),
    newSpending: Number(newSpending.toFixed(2)),
    total: Number((oldInstallments + newSpending).toFixed(2)),
  };
}

export interface MonthTotals {
  competencia: string;
  salesCompetencia: string; // Previous month whose sales pay this cycle (ex: Nov/2026 -> Dez/2026)
  faturamento: number; // Líquido recebido no extrato no ciclo
  atacadaoTotal: number;
  interTotal: number;
  mainCardsTotal: number; // Atacadão + Inter
  evandroCardTotal: number; // Separate operational subtotal (same cash-coverage weight)
  evandroFuelTotal: number; // Cartão Evandro -> Combustível
  evandroSporadicTotal: number; // Cartão Evandro -> Compras Esporádicas
  totalCartoes: number; // Atacadão + Inter + Evandro
  combustivelTotal: number; // Combustível fora do Cartão Evandro (Pix/Débito/Dinheiro/outros)
  allFuelTotal: number; // Combustível total (avulso + Cartão Evandro Combustível)
  fixosChecklistTotal: number;
  zeuMonitoringFixed: number;
  extraBillsTotal: number;
  fixosOutrosTotal: number;
  totalContasPagarSemZeu: number;
  totalContasPagar: number;
  totalPago: number;
  faltaPagar: number;
  totalPagoSemZeu: number;
  faltaPagarSemZeu: number;
  // Cash Coverage Thermometer & Zeu Portfolio
  zeuRecoveredMonthTotal: number; // Efetivamente recuperado no mês (entra no rateio)
  zeuNetCash80: number; // 50% Reposição + 30% Sobra (caixa líquido após 20% comissão)
  zeuPendingPortfolioTotal: number; // Saldo pendente de cobrança (não entra no rateio)
  zeuPendingCount: number;
  cashAvailableForCycle: number; // Líquido Recebido + 80% líquido da Recuperação Zeu
  faltaCobrirCaixa: number; // Quanto ainda falta de caixa para cobrir 100% do ciclo
  sobraCoberturaCaixa: number; // Excedente de caixa acima dos compromissos do ciclo
  cashCoveragePct: number; // 0..100
  saldoLivre: number;
  itemCount: number;
}

export function computeMonthTotals(db: LocalFinanceDB, competencia: string): MonthTotals {
  const txs = getEffectiveTransactionsForCompetencia(db, competencia);
  const rows = getResolvedMonthlyPayments(db, competencia);
  const faturamento = getMonthRevenueTotal(db, competencia);
  const savedClosing = db.monthlyClosings[competencia];
  const salesCompetencia =
    savedClosing?.salesCompetencia || addMonthsToCompetencia(competencia, -1);

  let atacadaoTotal = 0;
  let interTotal = 0;
  let evandroCardTotal = 0;
  let otherConsolidatedCardsTotal = 0;
  let otherSeparateCardsTotal = 0;
  let combustivelTotal = 0;
  let fixosChecklistSemZeu = 0;
  let zeuMonitoringFixed = 0;

  let checklistPaidTotal = 0;
  let checklistPaidSemZeu = 0;

  const cardsByName = new Map(getAllCards(db).map((c) => [c.name, c]));

  for (const row of rows) {
    if (row.autoSource === 'cartao_atacadao') {
      atacadaoTotal = row.expectedAmount;
    } else if (row.autoSource === 'cartao_inter') {
      interTotal = row.expectedAmount;
    } else if (row.autoSource === 'cartao_evandro') {
      evandroCardTotal = row.expectedAmount;
    } else if (row.autoSource === 'custom_card') {
      const cfg = row.cardName ? cardsByName.get(row.cardName) : undefined;
      if (cfg?.mode === 'separado') {
        otherSeparateCardsTotal += row.expectedAmount;
      } else {
        otherConsolidatedCardsTotal += row.expectedAmount;
      }
    } else if (row.autoSource === 'combustivel') {
      combustivelTotal = row.expectedAmount;
    } else if (row.isZeuProLabore) {
      zeuMonitoringFixed += row.expectedAmount;
    } else {
      fixosChecklistSemZeu += row.expectedAmount;
    }

    const effectivePaid = row.paid
      ? row.paidAmount > 0
        ? row.paidAmount
        : row.expectedAmount
      : row.paidAmount;
    checklistPaidTotal += effectivePaid;
    if (!row.isZeuProLabore) {
      checklistPaidSemZeu += effectivePaid;
    }
  }

  // Classify Cartão Evandro transactions into Combustível vs Esporádicas
  let evandroFuelTotal = 0;
  let evandroSporadicTotal = 0;
  let extraBillsTotal = 0;
  let extraBillsPaid = 0;

  for (const tx of txs) {
    if (tx.cardName === 'Cartão Evandro') {
      if (classifyEvandroCardTx(tx) === 'combustivel') {
        evandroFuelTotal += tx.amount;
      } else {
        evandroSporadicTotal += tx.amount;
      }
    }
    if (tx.kind === 'fixo') {
      extraBillsTotal += tx.amount;
      if (tx.checked) extraBillsPaid += tx.paidAmount && tx.paidAmount > 0 ? tx.paidAmount : tx.amount;
    }
  }

  // If Cartão Evandro has only a manual checklist override without detailed transactions, count it as sporadic
  if (evandroFuelTotal === 0 && evandroSporadicTotal === 0 && evandroCardTotal > 0) {
    evandroSporadicTotal = evandroCardTotal;
  }

  const mainCardsTotal = Number((atacadaoTotal + interTotal + otherConsolidatedCardsTotal).toFixed(2));
  const totalCartoes = Number((mainCardsTotal + evandroCardTotal + otherSeparateCardsTotal).toFixed(2));
  const fixosOutrosTotal = Number((fixosChecklistSemZeu + extraBillsTotal).toFixed(2));
  const totalContasPagarSemZeu = Number(
    (totalCartoes + combustivelTotal + fixosOutrosTotal).toFixed(2)
  );
  const totalContasPagar = Number((totalContasPagarSemZeu + zeuMonitoringFixed).toFixed(2));

  const totalPago = Number((checklistPaidTotal + extraBillsPaid).toFixed(2));
  const totalPagoSemZeu = Number((checklistPaidSemZeu + extraBillsPaid).toFixed(2));

  const faltaPagar = Number(Math.max(0, totalContasPagar - totalPago).toFixed(2));
  const faltaPagarSemZeu = Number(Math.max(0, totalContasPagarSemZeu - totalPagoSemZeu).toFixed(2));

  // Zeu Portfolio: recovered (effective) vs pending
  const effectiveRecoveries = getEffectiveZeuRecoveries(db, competencia);
  const zeuRecoveredMonthTotal = Number(
    (
      effectiveRecoveries.reduce((acc, r) => acc + r.amount, 0) +
      (savedClosing?.extraRecoveredByZeu || 0)
    ).toFixed(2)
  );
  const zeuSplit = computeZeuRecoverySplit(zeuRecoveredMonthTotal);
  const zeuNetCash80 = Number((zeuSplit.restock50 + zeuSplit.surplus30).toFixed(2));

  const pendingRecoveries = getPendingZeuRecoveries(db);
  const zeuPendingPortfolioTotal = Number(
    pendingRecoveries.reduce((acc, r) => acc + r.amount, 0).toFixed(2)
  );

  const effectiveNetReceived = faturamento > 0 ? faturamento : savedClosing?.netReceived || 0;
  const otherReceiptsTotal = Number((savedClosing?.otherReceiptsTotal || 0).toFixed(2));
  const cashAvailableForCycle = Number(
    (effectiveNetReceived + otherReceiptsTotal + zeuNetCash80).toFixed(2)
  );
  const faltaCobrirCaixa = Number(Math.max(0, totalContasPagar - cashAvailableForCycle).toFixed(2));
  const sobraCoberturaCaixa = Number(
    Math.max(0, cashAvailableForCycle - totalContasPagar).toFixed(2)
  );
  const cashCoveragePct =
    totalContasPagar > 0
      ? Math.min(100, Math.round((cashAvailableForCycle / totalContasPagar) * 100))
      : cashAvailableForCycle > 0
        ? 100
        : 0;

  const saldoLivre = Number((cashAvailableForCycle - totalContasPagar).toFixed(2));
  const allFuelTotal = Number((combustivelTotal + evandroFuelTotal).toFixed(2));

  return {
    competencia,
    salesCompetencia,
    faturamento: Number(faturamento.toFixed(2)),
    atacadaoTotal: Number(atacadaoTotal.toFixed(2)),
    interTotal: Number(interTotal.toFixed(2)),
    mainCardsTotal,
    evandroCardTotal: Number(evandroCardTotal.toFixed(2)),
    evandroFuelTotal: Number(evandroFuelTotal.toFixed(2)),
    evandroSporadicTotal: Number(evandroSporadicTotal.toFixed(2)),
    totalCartoes,
    combustivelTotal: Number(combustivelTotal.toFixed(2)),
    allFuelTotal,
    fixosChecklistTotal: Number(fixosChecklistSemZeu.toFixed(2)),
    zeuMonitoringFixed: Number(zeuMonitoringFixed.toFixed(2)),
    extraBillsTotal: Number(extraBillsTotal.toFixed(2)),
    fixosOutrosTotal,
    totalContasPagarSemZeu,
    totalContasPagar,
    totalPago,
    faltaPagar,
    totalPagoSemZeu,
    faltaPagarSemZeu,
    zeuRecoveredMonthTotal,
    zeuNetCash80,
    zeuPendingPortfolioTotal,
    zeuPendingCount: pendingRecoveries.length,
    cashAvailableForCycle,
    faltaCobrirCaixa,
    sobraCoberturaCaixa,
    cashCoveragePct,
    saldoLivre,
    itemCount: txs.length,
  };
}

// ============================================================
// CARD FUTURE INSTALLMENTS, HEADROOM, SHOPPBUD, AUDIT & QUEUE
// ============================================================

export function getCardActiveFutureInstallmentsCount(
  db: LocalFinanceDB,
  cardName: string,
  fromCompetencia: string = getCurrentCompetencia()
): number {
  return db.transactions.filter(
    (tx) =>
      tx.cardName === cardName &&
      tx.competencia >= fromCompetencia &&
      !tx.checked
  ).length;
}

export interface CardHeadroomInfo {
  card: CreditCardConfig;
  shortLabel: string;
  limit: number;
  currentMonthCommitted: number;
  futureCommitted: number;
  totalCommitted: number;
  headroom: number;
  usagePct: number;
}

export function computeCardHeadroom(
  db: LocalFinanceDB,
  competencia: string
): CardHeadroomInfo[] {
  const activeCards = getActiveCards(db);
  return activeCards.map((card) => {
    let currentMonthCommitted = 0;
    let futureCommitted = 0;
    for (const tx of db.transactions) {
      if (tx.cardName !== card.name) continue;
      if (tx.checked) continue;
      if (tx.competencia === competencia) {
        currentMonthCommitted += tx.amount;
      } else if (tx.competencia > competencia) {
        futureCommitted += tx.amount;
      }
    }
    const totalCommitted = Number((currentMonthCommitted + futureCommitted).toFixed(2));
    const limit = Math.max(0, Number(card.limit || 0));
    const headroom = Number((limit - totalCommitted).toFixed(2));
    const usagePct = limit > 0 ? Math.min(999, Math.round((totalCommitted / limit) * 100)) : 0;

    return {
      card,
      shortLabel: getCardShortLabel(card),
      limit,
      currentMonthCommitted: Number(currentMonthCommitted.toFixed(2)),
      futureCommitted: Number(futureCommitted.toFixed(2)),
      totalCommitted,
      headroom,
      usagePct,
    };
  });
}

export function getHistoricalAverageRetentionPct(db: LocalFinanceDB): number {
  const valid = Object.values(db.monthlyClosings).filter(
    (c) => c.grossSales > 0 && c.netReceived > 0 && c.franchiseCostPct >= 0 && c.franchiseCostPct < 60
  );
  if (valid.length === 0) return 18;
  const avg = valid.reduce((acc, c) => acc + c.franchiseCostPct, 0) / valid.length;
  return Number(avg.toFixed(2));
}

export interface ShoppbudProjectionResult {
  competencia: string;
  salesCompetencia: string;
  daysInSalesMonth: number;
  accumulatedSales: number;
  updatedUntilDay: number;
  dailyAverage: number;
  projectedGrossSales: number;
  historicalRetentionPct: number;
  projectedNetReceived: number;
  hasRealizedNet: boolean;
  realizedNetReceived: number;
  baseNetForCeiling: number;
  fixedAndFuelAndOldInstallments: number;
  safetyMarginPct: number;
  safetyMarginBRL: number;
  suggestedCeiling: number;
  effectiveCeiling: number;
  isManualCeiling: boolean;
  usedPurchasesThisMonth: number;
  remainingToBuy: number;
  next3MonthsCommitment: Array<{ competencia: string; total: number }>;
}

export function computeShoppbudProjection(
  db: LocalFinanceDB,
  competencia: string
): ShoppbudProjectionResult {
  const tracker: ShoppbudTracker | undefined = db.shoppbudByMonth?.[competencia];
  const savedClosing = db.monthlyClosings[competencia];
  const salesCompetencia =
    savedClosing?.salesCompetencia || addMonthsToCompetencia(competencia, -1);

  const [sYearStr, sMonthStr] = salesCompetencia.split('-');
  const sYear = Number.parseInt(sYearStr, 10) || new Date().getFullYear();
  const sMonth = Number.parseInt(sMonthStr, 10) || 1;
  const daysInSalesMonth = new Date(sYear, sMonth, 0).getDate();

  const accumulatedSales = Math.max(0, Number(tracker?.accumulatedSales || 0));
  const updatedUntilDay = Math.max(
    1,
    Math.min(daysInSalesMonth, Math.round(tracker?.updatedUntilDay || 1))
  );
  const dailyAverage =
    accumulatedSales > 0 ? Number((accumulatedSales / updatedUntilDay).toFixed(2)) : 0;
  const projectedGrossSales =
    accumulatedSales > 0 ? Number((dailyAverage * daysInSalesMonth).toFixed(2)) : 0;

  const historicalRetentionPct = getHistoricalAverageRetentionPct(db);
  const projectedNetReceived =
    projectedGrossSales > 0
      ? Number((projectedGrossSales * (1 - historicalRetentionPct / 100)).toFixed(2))
      : 0;

  const monthTotals = computeMonthTotals(db, competencia);
  const realizedNetReceived =
    monthTotals.faturamento > 0 ? monthTotals.faturamento : savedClosing?.netReceived || 0;
  const hasRealizedNet = realizedNetReceived > 0;
  const baseNetForCeiling = hasRealizedNet ? realizedNetReceived : projectedNetReceived;

  const breakdown = computeCardInvoiceBreakdown(db, competencia);
  const fixedAndFuelAndOldInstallments = Number(
    (
      monthTotals.fixosOutrosTotal +
      monthTotals.zeuMonitoringFixed +
      monthTotals.combustivelTotal +
      monthTotals.evandroFuelTotal +
      breakdown.oldInstallments
    ).toFixed(2)
  );

  const safetyMarginPct =
    typeof tracker?.safetyMarginPct === 'number' && Number.isFinite(tracker.safetyMarginPct)
      ? Math.max(0, Math.min(50, tracker.safetyMarginPct))
      : 10;
  const safetyMarginBRL = Number(((baseNetForCeiling * safetyMarginPct) / 100).toFixed(2));

  const suggestedCeiling = Number(
    Math.max(0, baseNetForCeiling - fixedAndFuelAndOldInstallments - safetyMarginBRL).toFixed(2)
  );

  const isManualCeiling =
    typeof tracker?.manualBudgetLimit === 'number' &&
    Number.isFinite(tracker.manualBudgetLimit) &&
    tracker.manualBudgetLimit >= 0;

  const effectiveCeiling = isManualCeiling
    ? Number((tracker?.manualBudgetLimit || 0).toFixed(2))
    : suggestedCeiling;

  // "Já usado" no mês = novas compras do mês (parcela 1/N em cartões, exceto combustível Evandro que já está em combustível)
  const monthTxs = getEffectiveTransactionsForCompetencia(db, competencia);
  const usedPurchasesThisMonth = Number(
    monthTxs
      .filter((tx) => {
        if (tx.kind !== 'cartao') return false;
        if (tx.installmentNumber > 1) return false;
        if (tx.cardName === 'Cartão Evandro' && classifyEvandroCardTx(tx) === 'combustivel') {
          return false;
        }
        return true;
      })
      .reduce((acc, tx) => acc + tx.amount, 0)
      .toFixed(2)
  );

  const remainingToBuy = Number((effectiveCeiling - usedPurchasesThisMonth).toFixed(2));

  const next3MonthsCommitment = [1, 2, 3].map((offset) => {
    const comp = addMonthsToCompetencia(competencia, offset);
    const t = computeMonthTotals(db, comp);
    return { competencia: comp, total: t.totalContasPagarSemZeu };
  });

  return {
    competencia,
    salesCompetencia,
    daysInSalesMonth,
    accumulatedSales,
    updatedUntilDay,
    dailyAverage,
    projectedGrossSales,
    historicalRetentionPct,
    projectedNetReceived,
    hasRealizedNet,
    realizedNetReceived,
    baseNetForCeiling,
    fixedAndFuelAndOldInstallments,
    safetyMarginPct,
    safetyMarginBRL,
    suggestedCeiling,
    effectiveCeiling,
    isManualCeiling,
    usedPurchasesThisMonth,
    remainingToBuy,
    next3MonthsCommitment,
  };
}

export function appendAuditLog(
  db: LocalFinanceDB,
  userEmail: string,
  action: string,
  detail = ''
): LocalFinanceDB {
  const entry: AuditLogEntry = {
    id: generateId('AUD'),
    timestamp: new Date().toISOString(),
    userEmail: userEmail || db.masterEmail,
    action,
    detail,
  };
  return {
    ...db,
    auditLog: [entry, ...(db.auditLog || [])].slice(0, 200),
  };
}

export function enqueuePendingSync(
  db: LocalFinanceDB,
  kind: PendingSyncChange['kind'],
  summary: string
): LocalFinanceDB {
  const item: PendingSyncChange = {
    id: generateId('SYNC'),
    timestamp: new Date().toISOString(),
    kind,
    summary,
  };
  return {
    ...db,
    pendingSyncQueue: [item, ...(db.pendingSyncQueue || [])].slice(0, 100),
  };
}

export function exportDBToJSON(db: LocalFinanceDB): string {
  return JSON.stringify(db, null, 2);
}

export function exportTransactionsToCSV(db: LocalFinanceDB): string {
  const headers = [
    'ID',
    'Data',
    'Mes_Competencia',
    'Tipo',
    'Categoria',
    'Descricao',
    'Meio_Cartao',
    'Parcela',
    'Valor_Previsto',
    'Valor_Pago',
    'Status',
    'Inserido_Por',
    'Data_Pagamento',
  ];
  const escape = (val: string | number | boolean) => {
    const str = String(val ?? '');
    if (str.includes(';') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const rows = db.transactions.map((t) => [
    t.id,
    t.purchaseDate,
    t.competencia,
    inferSheetExpenseType(t),
    getTransactionCategory(t),
    t.description,
    t.kind === 'cartao'
      ? t.cardName || CARD_OPTIONS[0]
      : t.cardName
        ? `${t.paymentMethod} (${t.cardName})`
        : t.paymentMethod,
    `${t.installmentNumber}/${t.totalInstallments}`,
    t.amount.toFixed(2).replace('.', ','),
    (t.checked ? t.paidAmount || t.amount : 0).toFixed(2).replace('.', ','),
    t.checked ? 'Pago' : 'Pendente',
    t.createdBy || '',
    t.checkedAt ? t.checkedAt.slice(0, 10) : '',
  ]);
  return [headers.join(';'), ...rows.map((r) => r.map(escape).join(';'))].join('\n');
}
