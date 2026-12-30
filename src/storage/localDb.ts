import {
  CARD_OPTIONS,
  EXPENSE_CATEGORIES,
  type AuditLogEntry,
  type AuthorizedUser,
  type BillEditScope,
  type BillOrPixEditPayload,
  type BillPaymentMethod,
  type CardCycleSettings,
  type CardName,
  type CardOrProjectionEditPayload,
  type CashflowCheckpoint,
  type CategoryConfig,
  type CreditCardConfig,
  type CustomerRecoveryEntry,
  type CycleBalanceAuditResult,
  type CycleConsolidationOrigin,
  type CycleReopenAuditEntry,
  type CycleZeuReconciliation,
  type DueDateAlertStatus,
  type DuplicateConflictPair,
  type DuplicateReason,
  type EvandroCardSubType,
  type EvandroConferenciaStatus,
  type EvandroNatureza,
  type EvandroReportCyclePoint,
  type EvandroReportSnapshot,
  type ExpenseCategory,
  type FinanceTransaction,
  type HistoricalCashViewMode,
  type HistoricalClosingSummary,
  type InterTransferDuplicatePair,
  type InterTransferEntry,
  type InterTransferOrigin,
  type InterTransferStatus,
  type InvoiceItemCategory,
  type InvoiceReconciliationRecord,
  type LancamentoOrigem,
  type LocalFinanceDB,
  type MonthlyClosingRecord,
  type MonthlyPaymentOverride,
  type MonthlyPaymentTemplateItem,
  type ParsedInvoiceItem,
  type PendingSyncChange,
  type PurchaseOriginFilter,
  type RecurringExpenseRule,
  type SheetExpenseType,
  type ShoppbudTracker,
  type SyncTombstone,
  type TransactionOriginBadge,
  type UserRole,
  type ZeuSaidaLineType,
} from '../types/finance';
import {
  addMonthsToCompetencia,
  clampDateInCompetencia,
  formatBRL,
  formatCompetenciaLong,
  formatCompetenciaMMYYYY,
  formatCompetenciaShort,
  formatISOToBR,
  generateId,
  getCurrentCompetencia,
  getTodayISO,
  normalizeToISODate,
} from '../utils/format';
import { saveDBToIndexedDB } from './indexedDbMirror';
import { montarNotaConciliacaoZeu } from '../utils/fechamentoGovernanca';

export const DB_STORAGE_KEY = 'inhouse_minimercado_db_v2';
export const PRE_MIGRATION_BACKUP_KEY = 'inhouse_pre_migration_backup_v1';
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

const LENE_WORD_REGEX = /\b(lene|zelu)\b/gi;

/**
 * Normalizes any occurrence of legacy "Lene" (or typo "Zelu") to canonical "Zeu".
 * Preserves the original raw text in `originalAudit` when a replacement occurred.
 */
export function normalizeLeneToZeuText(raw: string): {
  normalized: string;
  originalAudit?: string;
} {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { normalized: '' };
  if (!LENE_WORD_REGEX.test(trimmed)) {
    LENE_WORD_REGEX.lastIndex = 0;
    return { normalized: trimmed };
  }
  LENE_WORD_REGEX.lastIndex = 0;
  const normalized = trimmed.replace(LENE_WORD_REGEX, 'Zeu');
  return {
    normalized,
    originalAudit: normalized !== trimmed ? trimmed : undefined,
  };
}

export function normalizeZeuShortcutLabel(raw: string): string {
  return normalizeLeneToZeuText(raw).normalized;
}

export function buildZeuAntiDuplicateKey(
  competencia: string,
  repasseZeuId: string,
  tipoLinhaZeu: ZeuSaidaLineType
): string {
  return `${competencia}|${repasseZeuId.trim()}|${tipoLinhaZeu}`;
}

export function inferZeuLineType(
  tx: Pick<
    FinanceTransaction,
    'tipoLinhaZeu' | 'repasseZeuId' | 'description' | 'subcategory' | 'note'
  >
): ZeuSaidaLineType | null {
  if (tx.tipoLinhaZeu === 'comissao_20' || tx.tipoLinhaZeu === 'fixo_mensal') {
    return tx.tipoLinhaZeu;
  }
  const text = `${tx.description || ''} ${tx.subcategory || ''} ${tx.note || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const mentionsZeu = /\b(zeu|lene|zelu)\b/.test(text) || Boolean(tx.repasseZeuId);
  if (!mentionsZeu) return null;
  if (/comiss|20%|repasse\s+20|recuperac/.test(text)) {
    return 'comissao_20';
  }
  if (/fixo|monitoramento|pro[\s-]?labore|mensal/.test(text)) {
    return 'fixo_mensal';
  }
  return null;
}

export function getTransactionZeuAntiDupKey(
  tx: Pick<
    FinanceTransaction,
    'competencia' | 'repasseZeuId' | 'tipoLinhaZeu' | 'description' | 'subcategory' | 'note'
  >
): string | null {
  const lineType = inferZeuLineType(tx);
  if (!lineType) return null;
  const repasseId = (tx.repasseZeuId || `ZEU-${tx.competencia}`).trim();
  return buildZeuAntiDuplicateKey(tx.competencia, repasseId, lineType);
}

/**
 * Persists a pre-migration JSON snapshot to localStorage and returns JSON/CSV payloads
 * plus a new AuditLogEntry before structural migrations or bulk operations.
 */
export function createPreMigrationBackupSnapshot(
  db: LocalFinanceDB,
  reason: string,
  actorEmail?: string
): {
  savedAt: string;
  json: string;
  auditEntry: AuditLogEntry;
} {
  const savedAt = new Date().toISOString();
  const payload = {
    savedAt,
    reason,
    version: db.version,
    db,
  };
  const json = JSON.stringify(payload);
  try {
    window.localStorage.setItem(PRE_MIGRATION_BACKUP_KEY, json);
  } catch {
    // Ignore storage quota issues while keeping exportable json in memory
  }
  const auditEntry: AuditLogEntry = {
    id: generateId('AUD'),
    timestamp: savedAt,
    userEmail: actorEmail || db.masterEmail || DEFAULT_MASTER_EMAIL,
    action: 'Backup pré-migração (automático)',
    detail: `${reason} (${db.transactions.length} lançamentos, ${
      Object.keys(db.historicoFechamento || {}).length
    } ciclos históricos preservados).`,
  };
  return { savedAt, json, auditEntry };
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

export const DEFAULT_CATEGORIES: CategoryConfig[] = [
  {
    id: 'cat-reposicao',
    name: 'Compras de Reposição',
    subcategories: ['Supermercado / Atacado', 'Sorvetes e Picolés', 'Outros'],
    consumesRestockCeiling: true,
    isSystem: true,
    note: 'Única categoria que consome o Teto de Compras de Reposição.',
  },
  {
    id: 'cat-combustivel',
    name: 'Combustível e Deslocamento',
    subcategories: ['Combustível', 'Estacionamento / Pedágio', 'Manutenção / Transporte'],
    consumesRestockCeiling: false,
    isSystem: true,
  },
  {
    id: 'cat-servicos',
    name: 'Serviços e Infraestrutura',
    subcategories: ['Internet', 'Energia / Água', 'Sistema / Mensalidade', 'Manutenção / Reparos'],
    consumesRestockCeiling: false,
    isSystem: true,
  },
  {
    id: 'cat-impostos',
    name: 'Impostos, Taxas e Bancos',
    subcategories: [
      'DAS / MEI / Impostos',
      'Anuidade / Tarifa de cartão',
      'Taxas de maquininha',
    ],
    consumesRestockCeiling: false,
    isSystem: true,
    note: 'Taxas de maquininha apenas avulsas; taxas de franquia e cartão descontadas na venda não entram como despesa.',
  },
  {
    id: 'cat-retiradas',
    name: 'Retiradas e Acertos',
    subcategories: ['Pró-labore / Lucro (70/30)', 'Acerto Evandro', 'Comissão Zeu'],
    consumesRestockCeiling: false,
    isSystem: true,
  },
];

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
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  return s === 'master' || s === 'admin' ? 'master' : 'secundario';
}

export function createInitialDB(): LocalFinanceDB {
  const now = new Date().toISOString();
  const initialCards = DEFAULT_CARDS.map((c) => ({ ...c }));
  return {
    version: 6,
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
    categories: DEFAULT_CATEGORIES.map((c) => ({
      ...c,
      subcategories: [...c.subcategories],
    })),
    checkpoints: [],
    interTransfers: [],
    reportSnapshots: {},
    lockedCycles: {},
    transactions: [],
    trash: [],
    recurringRules: [],
    monthlyRevenues: {},
    monthlyPaymentTemplates: DEFAULT_MONTHLY_PAYMENT_TEMPLATES.map((t) => ({ ...t })),
    monthlyPaymentStates: {},
    zeuRecoveries: [],
    monthlyClosings: {},
    historicoFechamento: {},
    shoppbudByMonth: {},
    auditLog: [],
    pendingSyncQueue: [],
    quickSuggestions: [...DEFAULT_QUICK_SUGGESTIONS],
    cardQuickSuggestions: [...DEFAULT_CARD_QUICK_SUGGESTIONS],
    hasSeenGuideByEmail: {},
    reconciliationToleranceBRL: DEFAULT_RECONCILIATION_TOLERANCE_BRL,
    ignoredDuplicatePairs: [],
    invoiceReconciliationByCycle: {},
    simulationByCycle: {},
    simulationSettings: {
      allowSocioEdit: true,
      manualPassThroughPctOverride: null,
      activeSource: 'manual',
      includeZeuInProjection: true,
      includeZeuFixedBase: true,
      updatedAt: now,
    },
    activeCycleId: undefined,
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
          masterShare70: legacy.masterShare70,
          evandroAdvances: legacy.evandroAdvances,
          evandroFinalToReceive: legacy.evandroFinalToReceive,
          shoppbudAvailable: legacy.shoppbudAvailable,
          pagbankBalance: legacy.pagbankBalance,
          interShoppbudTotal: legacy.interShoppbudTotal,
          interPagBankTotal: legacy.interPagBankTotal,
          interZeuGrossTotal: legacy.interZeuGrossTotal,
          consolidationOrigin: legacy.consolidationOrigin,
          reopenHistory: Array.isArray(legacy.reopenHistory)
            ? (legacy.reopenHistory as CycleReopenAuditEntry[])
            : undefined,
          cycleLocked: Boolean(legacy.cycleLocked),
          lockedAt: legacy.lockedAt,
          lockedBy: legacy.lockedBy,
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

    const normalizedCategories: CategoryConfig[] =
      Array.isArray(parsed.categories) && parsed.categories.length > 0
        ? parsed.categories.map((cat) => {
            const rawSubs = Array.isArray(cat.subcategories)
              ? cat.subcategories.map((s) => String(s).trim()).filter(Boolean)
              : [];
            const isRetiradas =
              (cat.name || '').trim().toLowerCase() === 'retiradas e acertos';
            const mappedSubs = isRetiradas
              ? Array.from(
                  new Set(
                    rawSubs.map((s) =>
                      s.toLowerCase() === 'recuperação zeu' ? 'Comissão Zeu' : s
                    )
                  )
                )
              : rawSubs;
            return {
              id: cat.id || generateId('CAT'),
              name: (cat.name || '').trim() || 'Outros',
              subcategories: mappedSubs,
              consumesRestockCeiling: Boolean(cat.consumesRestockCeiling),
              isSystem: Boolean(cat.isSystem),
              note: cat.note,
            };
          })
        : DEFAULT_CATEGORIES.map((c) => ({ ...c, subcategories: [...c.subcategories] }));

    const normalizedCheckpoints: CashflowCheckpoint[] = Array.isArray(parsed.checkpoints)
      ? parsed.checkpoints
          .filter((cp) => cp && typeof cp.competencia === 'string')
          .map((cp) => {
            const gross = Math.max(0, Number(cp.grossSalesShoppbud) || 0);
            const avail = Math.max(0, Number(cp.availableShoppbud) || 0);
            const pagbank = Math.max(0, Number(cp.pagbankBalance) || 0);
            const totalNetCycle = Number((avail + pagbank).toFixed(2));
            // Pure Shoppbud retention: 1 - (availableShoppbud / grossSalesShoppbud), never mixing PagBank or Zeu
            const retentionAmount = Number(Math.max(0, gross - avail).toFixed(2));
            const retentionPct =
              gross > 0 ? Number(((1 - avail / gross) * 100).toFixed(2)) : 0;
            return {
              id: cp.id || generateId('CHK'),
              competencia: cp.competencia,
              recordedAt: cp.recordedAt || new Date().toISOString(),
              grossSalesShoppbud: Number(gross.toFixed(2)),
              availableShoppbud: Number(avail.toFixed(2)),
              pagbankBalance: Number(pagbank.toFixed(2)),
              totalNetCycle,
              retentionAmount,
              retentionPct,
              recordedBy: cp.recordedBy,
            };
          })
      : [];

    const normalizedInterTransfers: InterTransferEntry[] = Array.isArray(parsed.interTransfers)
      ? parsed.interTransfers
          .filter((t) => t && typeof t.competencia === 'string' && Number(t.grossAmount) > 0)
          .map((t) => {
            const normNote = t.note ? normalizeLeneToZeuText(t.note).normalized : undefined;
            return {
              id: t.id || generateId('TRF'),
              competencia: t.competencia,
              date: normalizeToISODate(t.date) || `${t.competencia}-01`,
              origin:
                t.origin === 'PWA InHouse -> Inter' ||
                t.origin === 'PagBank -> Inter' ||
                t.origin === 'Shoppbud -> Inter' ||
                t.origin === 'Zeu -> Inter'
                  ? t.origin
                  : 'PagBank -> Inter',
              grossAmount: Number(Math.max(0, Number(t.grossAmount) || 0).toFixed(2)),
              status: t.status === 'pendente' ? 'pendente' : 'confirmada',
              confirmedAt: t.confirmedAt,
              confirmedBy: t.confirmedBy,
              note: normNote || undefined,
              createdBy: t.createdBy,
              updatedAt: t.updatedAt,
            };
          })
      : [];

    const normalizedReportSnapshots: Record<string, EvandroReportSnapshot> =
      parsed.reportSnapshots && typeof parsed.reportSnapshots === 'object'
        ? { ...parsed.reportSnapshots }
        : {};

    const normalizedLockedCycles: Record<string, { lockedAt: string; lockedBy: string }> =
      parsed.lockedCycles && typeof parsed.lockedCycles === 'object' ? { ...parsed.lockedCycles } : {};
    for (const [comp, rec] of Object.entries(normalizedClosings)) {
      if (rec.cycleLocked && !normalizedLockedCycles[comp]) {
        normalizedLockedCycles[comp] = {
          lockedAt: rec.lockedAt || rec.closedAt || new Date().toISOString(),
          lockedBy: rec.lockedBy || masterEmail,
        };
      }
    }

    const rawTransactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
    let normalizedLeneCount = 0;
    const normalizedTransactions: FinanceTransaction[] = rawTransactions.map((tx) => {
      const descNorm = normalizeLeneToZeuText(tx.description || '');
      const noteNorm = tx.note ? normalizeLeneToZeuText(tx.note) : { normalized: '' };
      if (descNorm.originalAudit) normalizedLeneCount += 1;
      const normalizedSub =
        tx.subcategory?.trim().toLowerCase() === 'recuperação zeu'
          ? 'Comissão Zeu'
          : tx.subcategory
            ? normalizeLeneToZeuText(tx.subcategory).normalized
            : tx.subcategory;
      const mapped = mapLegacyCategoryToTaxonomy(
        tx.category,
        normalizedSub,
        descNorm.normalized,
        tx.kind,
        normalizedCategories
      );
      const inferredZeuType = inferZeuLineType({
        tipoLinhaZeu: tx.tipoLinhaZeu,
        repasseZeuId: tx.repasseZeuId,
        description: descNorm.normalized,
        subcategory: mapped.subcategory,
        note: noteNorm.normalized || undefined,
      });
      return {
        ...tx,
        description: descNorm.normalized || tx.description,
        originalDescriptionAudit: tx.originalDescriptionAudit || descNorm.originalAudit,
        note: noteNorm.normalized || undefined,
        category: mapped.category,
        subcategory: mapped.subcategory,
        tipoLinhaZeu: tx.tipoLinhaZeu || inferredZeuType || undefined,
        repasseZeuId:
          tx.repasseZeuId ||
          (inferredZeuType ? `ZEU-${tx.competencia}` : undefined),
        dueDate:
          tx.dueDate ||
          (tx.kind === 'fixo' && tx.paymentMethod === 'Boleto' ? tx.purchaseDate : undefined),
        boletoPixType:
          tx.boletoPixType ||
          (tx.kind === 'fixo'
            ? tx.paymentMethod === 'Boleto'
              ? 'Boleto'
              : 'Pix'
            : undefined),
      };
    });

    const normalizedRecurringRules: RecurringExpenseRule[] = Array.isArray(parsed.recurringRules)
      ? parsed.recurringRules.map((rule) => ({
          ...rule,
          description: normalizeLeneToZeuText(rule.description).normalized,
          note: rule.note ? normalizeLeneToZeuText(rule.note).normalized : undefined,
        }))
      : [];

    const assembledDb: LocalFinanceDB = {
      version: 8,
      masterEmail,
      authorizedUsers: normalizedUsers,
      cards: normalizedCards,
      cardCycles: syncedCycles,
      categories: normalizedCategories,
      checkpoints: normalizedCheckpoints,
      interTransfers: normalizedInterTransfers,
      reportSnapshots: normalizedReportSnapshots,
      lockedCycles: normalizedLockedCycles,
      transactions: normalizedTransactions,
      trash: Array.isArray(parsed.trash) ? parsed.trash : [],
      recurringRules: normalizedRecurringRules,
      monthlyRevenues:
        parsed.monthlyRevenues && typeof parsed.monthlyRevenues === 'object'
          ? parsed.monthlyRevenues
          : {},
      monthlyPaymentTemplates: templates.filter((t) => t.id !== 'tpl-picole'),
      monthlyPaymentStates:
        parsed.monthlyPaymentStates && typeof parsed.monthlyPaymentStates === 'object'
          ? parsed.monthlyPaymentStates
          : {},
      zeuRecoveries: Array.isArray(parsed.zeuRecoveries)
        ? parsed.zeuRecoveries.map((r) => ({
            ...r,
            customerName: r.customerName
              ? normalizeLeneToZeuText(r.customerName).normalized
              : undefined,
            note: r.note ? normalizeLeneToZeuText(r.note).normalized : undefined,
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
      reconciliationToleranceBRL: normalizeReconciliationToleranceBRL(
        parsed.reconciliationToleranceBRL
      ),
      historicoFechamento:
        parsed.historicoFechamento && typeof parsed.historicoFechamento === 'object'
          ? parsed.historicoFechamento
          : {},
      ignoredDuplicatePairs: Array.isArray(parsed.ignoredDuplicatePairs)
        ? parsed.ignoredDuplicatePairs.filter((x): x is string => typeof x === 'string')
        : [],
      invoiceReconciliationByCycle:
        parsed.invoiceReconciliationByCycle &&
        typeof parsed.invoiceReconciliationByCycle === 'object'
          ? parsed.invoiceReconciliationByCycle
          : {},
      simulationByCycle: (() => {
        if (
          parsed.simulationByCycle &&
          typeof parsed.simulationByCycle === 'object' &&
          Object.keys(parsed.simulationByCycle).length > 0
        ) {
          return parsed.simulationByCycle;
        }
        // One-time safe migration from legacy offline-only localStorage simulation caches into cloud-synced LocalFinanceDB
        const migrated: NonNullable<LocalFinanceDB['simulationByCycle']> = {};
        try {
          const rawGs = window.localStorage.getItem('inhouse_gross_sales_thermometer_v1');
          const rawZeu = window.localStorage.getItem('inhouse_zeu_receipts_sim_v1');
          const gsParsed = rawGs ? (JSON.parse(rawGs) as Record<string, unknown>) : null;
          const zeuParsed = rawZeu ? (JSON.parse(rawZeu) as Record<string, unknown>) : null;
          const gsByCycle = (gsParsed?.recordsByCycle || {}) as Record<string, unknown[]>;
          const gsSettings = (gsParsed?.settings || {}) as Record<string, unknown>;
          const reserveByCycle = (gsSettings?.reserveTargetBRLByCycle || {}) as Record<string, number>;
          const zeuByCycle = (zeuParsed?.itemsByCycle || {}) as Record<string, unknown[]>;
          const defaultIncludeZeu = zeuParsed?.includeZeuInProjection !== false;
          const defaultIncludeZeuFixedBase = zeuParsed?.includeZeuFixedBase !== false;
          const allCycles = new Set<string>([
            ...Object.keys(gsByCycle),
            ...Object.keys(reserveByCycle),
            ...Object.keys(zeuByCycle),
          ]);
          const nowIso = new Date().toISOString();
          for (const cycleId of allCycles) {
            if (!/^\d{4}-\d{2}$/.test(cycleId)) continue;
            const grossSalesRecords = Array.isArray(gsByCycle[cycleId])
              ? (gsByCycle[cycleId] as NonNullable<LocalFinanceDB['simulationByCycle']>[string]['grossSalesRecords'])
              : [];
            const zeuReceipts = Array.isArray(zeuByCycle[cycleId])
              ? (zeuByCycle[cycleId] as NonNullable<LocalFinanceDB['simulationByCycle']>[string]['zeuReceipts'])
              : [];
            const reserveTargetBRL = Number(reserveByCycle[cycleId]) || 0;
            if (grossSalesRecords.length === 0 && zeuReceipts.length === 0 && reserveTargetBRL <= 0) {
              continue;
            }
            const latestIso =
              [...grossSalesRecords.map((r) => r.updatedAt), ...zeuReceipts.map((z) => z.updatedAt)]
                .filter(Boolean)
                .sort()
                .reverse()[0] || nowIso;
            migrated[cycleId] = {
              cycleId,
              grossSalesRecords,
              reserveTargetBRL,
              zeuReceipts,
              includeZeuInProjection: defaultIncludeZeu,
              includeZeuFixedBase: defaultIncludeZeuFixedBase,
              updatedAt: latestIso,
            };
          }
        } catch {
          // Ignore malformed legacy caches
        }
        return migrated;
      })(),
      simulationSettings: (() => {
        if (parsed.simulationSettings && typeof parsed.simulationSettings === 'object') {
          return {
            allowSocioEdit: parsed.simulationSettings.allowSocioEdit !== false,
            manualPassThroughPctOverride:
              typeof parsed.simulationSettings.manualPassThroughPctOverride === 'number' &&
              Number.isFinite(parsed.simulationSettings.manualPassThroughPctOverride)
                ? parsed.simulationSettings.manualPassThroughPctOverride
                : null,
            activeSource:
              parsed.simulationSettings.activeSource === 'shopbuddy_api'
                ? 'shopbuddy_api'
                : 'manual',
            includeZeuInProjection: parsed.simulationSettings.includeZeuInProjection !== false,
            includeZeuFixedBase: parsed.simulationSettings.includeZeuFixedBase !== false,
            updatedAt: parsed.simulationSettings.updatedAt || new Date().toISOString(),
            updatedBy: parsed.simulationSettings.updatedBy,
          };
        }
        try {
          const rawGs = window.localStorage.getItem('inhouse_gross_sales_thermometer_v1');
          const rawZeu = window.localStorage.getItem('inhouse_zeu_receipts_sim_v1');
          const gsSettings = rawGs
            ? ((JSON.parse(rawGs) as { settings?: Record<string, unknown> }).settings || {})
            : {};
          const zeuParsed = rawZeu
            ? (JSON.parse(rawZeu) as { includeZeuInProjection?: boolean; includeZeuFixedBase?: boolean })
            : {};
          return {
            allowSocioEdit: gsSettings.allowSocioEdit !== false,
            manualPassThroughPctOverride:
              typeof gsSettings.manualPassThroughPctOverride === 'number'
                ? gsSettings.manualPassThroughPctOverride
                : null,
            activeSource:
              gsSettings.activeSource === 'shopbuddy_api' ? 'shopbuddy_api' : 'manual',
            includeZeuInProjection: zeuParsed.includeZeuInProjection !== false,
            includeZeuFixedBase: zeuParsed.includeZeuFixedBase !== false,
            updatedAt: new Date().toISOString(),
          };
        } catch {
          return base.simulationSettings;
        }
      })(),
      activeCycleId:
        typeof parsed.activeCycleId === 'string' && /^\d{4}-\d{2}$/.test(parsed.activeCycleId)
          ? parsed.activeCycleId
          : undefined,
      sheetsMeta:
        parsed.sheetsMeta && typeof parsed.sheetsMeta === 'object' ? parsed.sheetsMeta : {},
    };

    // Automatic safe cleanup of stale completed k/N projections (e.g. 3/3 lingering in 2027-01 after 2026-12)
    // Never touches Travado cycles; saves pre-migration backup snapshot + audit log when anything changes.
    const cleanup = cleanupStaleCompletedInstallmentProjections(assembledDb);
    if (cleanup.removedCount > 0 || normalizedLeneCount > 0) {
      const reasons: string[] = [];
      if (normalizedLeneCount > 0) {
        reasons.push(`${normalizedLeneCount} texto(s) Lene normalizado(s) para Zeu`);
      }
      if (cleanup.removedCount > 0) {
        reasons.push(
          `${cleanup.removedCount} projeção(ões) obsoleta(s) k/N encerrada(s) removida(s) (${cleanup.affectedCycles.join(', ')})`
        );
      }
      const backup = createPreMigrationBackupSnapshot(
        assembledDb,
        `Migração automática Passe A: ${reasons.join(' · ')}`,
        masterEmail
      );
      return {
        ...cleanup.nextDb,
        auditLog: [backup.auditEntry, ...cleanup.nextDb.auditLog].slice(0, 200),
      };
    }

    return assembledDb;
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
  void saveDBToIndexedDB(db);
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

const STORE_CITY_UF_TOKENS = new Set([
  'salvador',
  'pituba',
  'palmas',
  'paralela',
  'lauro',
  'freitas',
  'feira',
  'santana',
  'camacari',
  'amargosa',
  'iguatemi',
  'itaigara',
  'barra',
  'brotas',
  'stella',
  'maris',
  'itapua',
  'cajazeiras',
  'simoes',
  'filho',
  'brasilia',
  'recife',
  'fortaleza',
  'aracaju',
  'maceio',
  'curitiba',
  'goiania',
  'ba',
  'to',
  'sp',
  'rj',
  'mg',
  'df',
  'pe',
  'ce',
  'se',
  'al',
  'go',
  'pr',
  'sc',
  'rs',
  'es',
  'pa',
  'am',
  'ma',
  'pi',
  'pb',
  'rn',
  'mt',
  'ms',
  'ro',
  'rr',
  'ap',
  'ac',
  'br',
  'bra',
  'brasil',
  'ltda',
  'sa',
  'me',
  'epp',
  'eireli',
  'comercio',
  'comercial',
  'supermercados',
  'supermercado',
  'atacadista',
]);

/**
 * Normalizes a merchant / store description into a deterministic `storeSlug`:
 * - Lowercase, accent-free
 * - Removes installment markers (k/N), masked card numbers, branch codes (LJ12, FILIAL 04, LOJA 03)
 * - Removes common city/neighborhood/UF suffixes (SALVADOR, PITUBA, PALMAS, BA, TO, etc.)
 * - Collapses known wholesale & seasonal aliases (Atacadão, Assaí, Atakarejo, Americanas, Picolé)
 * - Preserves Zeu 2-line distinction (`comissao_20` vs `fixo_mensal`) so Zeu lines NEVER collide.
 */
export function normalizeStoreSlug(
  description: string,
  options?: { tipoLinhaZeu?: ZeuSaidaLineType; repasseZeuId?: string }
): string {
  const raw = (description || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // Normalize legacy Lene / Zelu to canonical Zeu
    .replace(/\b(lene|zelu)\b/g, 'zeu')
    // Strip installment markers in descriptions before hashing
    .replace(/\(?\s*parc(?:ela)?\.?\s*\d{1,2}\s*(?:de|\/|-)\s*\d{1,2}\s*\)?/gi, ' ')
    .replace(/[-–—]?\s*\d{1,2}\s*[-]?\s*\/\s*\d{1,2}\b/g, ' ')
    // Strip masked card numbers (e.g. 5497****2042)
    .replace(/\b\d{4}\*+\d{4}\b/g, ' ')
    // Strip branch / store / PDV / checkout suffixes (LJ01, LJ 142, LOJA 3, FILIAL 02, FL 05, UNID 2)
    .replace(/\b(?:lj|loja|filial|fl|unid(?:ade)?|pdv|cx|box|num|nr?)\s*[-#:.]?\s*\d+\b/gi, ' ')
    .replace(/\blj\d+\b/gi, ' ')
    // Strip multi-word city names
    .replace(/\b(?:lauro\s+de\s+freitas|feira\s+de\s+santana|simoes\s+filho|sao\s+paulo|rio\s+de\s+janeiro|belo\s+horizonte|stella\s+maris)\b/gi, ' ');

  // Detect Zeu 2-line component to guarantee zero collision between Comissão 20% and Fixo Mensal
  const inferredZeuSuffix =
    options?.tipoLinhaZeu === 'comissao_20' || (/\bzeu\b/.test(raw) && /(comiss|20%)/.test(raw))
      ? 'zeu_comissao20'
      : options?.tipoLinhaZeu === 'fixo_mensal' ||
          (/\bzeu\b/.test(raw) && /(fixo|mensal|pro[-\s]?labore|monitoramento)/.test(raw))
        ? 'zeu_fixomensal'
        : null;
  if (inferredZeuSuffix) {
    return inferredZeuSuffix;
  }

  // Seasonal Picolé canonical slug
  if (/\bpicole(?:s)?\b/.test(raw) || /\bpicole\b/.test(raw.replace(/[^a-z0-9]+/g, ' '))) {
    return 'picole';
  }

  // Known wholesale canonical aliases
  if (/\batacadao\b/.test(raw)) return 'atacadao';
  if (/\b(?:assai|sendas)\b/.test(raw)) return 'assai';
  if (/\batakarejo\b/.test(raw)) return 'atakarejo';
  if (/\b(?:lojas\s+)?americanas\b/.test(raw)) return 'americanas';
  if (/\bmix\s*mateus\b/.test(raw)) return 'mixmateus';
  if (/\bsam'?s\s*club\b/.test(raw)) return 'samsclub';

  const tokens = raw
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((tok) => {
      if (!tok) return false;
      if (STORE_CITY_UF_TOKENS.has(tok)) return false;
      // Drop pure trailing store numbers (2 to 5 digits) like "142", "0012"
      if (/^\d{2,5}$/.test(tok)) return false;
      return true;
    });

  const slug = tokens.join('').slice(0, 36);
  if (slug) return slug;

  // Fallback if all tokens were stripped
  return raw.replace(/[^a-z0-9]/g, '').slice(0, 36) || 'item';
}

export function normalizeDescriptionForKey(description: string): string {
  return normalizeStoreSlug(description);
}

export function normalizeChannelSlug(cardName?: string): string {
  const norm = (cardName || 'fixo')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
  if (!norm) return 'fixo';
  if (norm.includes('atacadao')) return 'cartaoatacadao';
  if (norm.includes('inter')) return 'bancointer';
  if (norm.includes('evandro')) return 'cartaoevandro';
  if (norm.includes('boleto')) return 'boleto';
  if (norm.includes('pix')) return 'pix';
  return norm;
}

export function normalizeInstallmentToken(
  installmentNumber?: number,
  totalInstallments?: number
): string {
  const instNum = Math.max(1, Math.round(installmentNumber || 1));
  const instTotal = Math.max(instNum, Math.round(totalInstallments || 1));
  return instTotal <= 1 ? 'avista' : `${instNum}/${instTotal}`;
}

export interface ParsedCanonicalKeyParts {
  channelSlug: string;
  cycleKey: string;
  storeSlug: string;
  installment: string;
  amountBucket: number; // signed integer cents
  dateBucket: string; // YYYY-MM-DD (or '' if legacy key without date)
}

/**
 * Normalized Canonical Key (Upsert & Tombstone identity):
 * channelSlug|cycleKey|storeSlug|installment|amountBucket|dateBucket
 *
 * - storeSlug: lowercase, accent-free, strips branch/city/UF suffixes (LJ\d+, SALVADOR, PITUBA, PALMAS...)
 * - installment: normalized k/N or 'avista' (when 1/1)
 * - amountBucket: signed integer cents (±1 cent tolerance evaluated on collision)
 * - dateBucket: ISO YYYY-MM-DD (±1 day tolerance evaluated on collision within same cycle + channel)
 */
export function buildCanonicalKey(params: {
  cardName?: string;
  competencia: string;
  description: string;
  installmentNumber: number;
  totalInstallments: number;
  amount: number;
  purchaseDate?: string;
  tipoLinhaZeu?: ZeuSaidaLineType;
  repasseZeuId?: string;
}): string {
  const channelSlug = normalizeChannelSlug(params.cardName);
  const cycleKey = (params.competencia || '').trim();
  const storeSlug = normalizeStoreSlug(params.description, {
    tipoLinhaZeu: params.tipoLinhaZeu,
    repasseZeuId: params.repasseZeuId,
  });
  const installment = normalizeInstallmentToken(
    params.installmentNumber,
    params.totalInstallments
  );
  const signedCents = Math.round(Number(params.amount || 0) * 100);
  const dateBucket =
    (params.purchaseDate ? normalizeToISODate(params.purchaseDate) : '') ||
    (/^\d{4}-\d{2}$/.test(cycleKey) ? `${cycleKey}-01` : '0000-00-00');

  return `${channelSlug}|${cycleKey}|${storeSlug}|${installment}|${signedCents}|${dateBucket}`;
}

export function parseCanonicalKey(key: string): ParsedCanonicalKeyParts | null {
  if (!key || !key.includes('|')) return null;
  const parts = key.split('|');
  // New 6-part format: channelSlug|cycleKey|storeSlug|installment|amountBucket|dateBucket
  if (parts.length === 6 && (parts[3] === 'avista' || /^\d+\/\d+$/.test(parts[3]))) {
    const amountBucket = Number.parseInt(parts[4], 10);
    if (!Number.isFinite(amountBucket)) return null;
    return {
      channelSlug: parts[0],
      cycleKey: parts[1],
      storeSlug: parts[2],
      installment: parts[3],
      amountBucket,
      dateBucket: parts[5] || '',
    };
  }
  // Legacy 6-part format: normCard|competencia|normDesc|instNum|instTotal|absCents
  if (parts.length === 6 && /^\d+$/.test(parts[3]) && /^\d+$/.test(parts[4])) {
    const instNum = Number.parseInt(parts[3], 10) || 1;
    const instTotal = Number.parseInt(parts[4], 10) || 1;
    const amountBucket = Number.parseInt(parts[5], 10);
    if (!Number.isFinite(amountBucket)) return null;
    return {
      channelSlug: normalizeChannelSlug(parts[0]),
      cycleKey: parts[1],
      storeSlug: parts[2],
      installment: normalizeInstallmentToken(instNum, instTotal),
      amountBucket,
      dateBucket: '',
    };
  }
  return null;
}

export function canonicalKeysCollide(keyA: string, keyB: string): boolean {
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;
  const a = parseCanonicalKey(keyA);
  const b = parseCanonicalKey(keyB);
  if (!a || !b) return false;
  if (a.cycleKey !== b.cycleKey) return false;
  if (a.channelSlug !== b.channelSlug) return false;
  if (a.installment !== b.installment) return false;
  // Never collide Zeu comissao_20 with Zeu fixo_mensal
  if (
    (a.storeSlug === 'zeu_comissao20' && b.storeSlug === 'zeu_fixomensal') ||
    (a.storeSlug === 'zeu_fixomensal' && b.storeSlug === 'zeu_comissao20')
  ) {
    return false;
  }
  const sameStore =
    a.storeSlug === b.storeSlug ||
    (a.storeSlug.length >= 5 &&
      b.storeSlug.length >= 5 &&
      (a.storeSlug.includes(b.storeSlug) || b.storeSlug.includes(a.storeSlug)));
  if (!sameStore) return false;
  // Amount tolerance: ±1 centavo
  if (Math.abs(a.amountBucket - b.amountBucket) > 1) return false;
  // Date tolerance: ±1 day (if both keys carry valid dates)
  if (
    /^\d{4}-\d{2}-\d{2}$/.test(a.dateBucket) &&
    /^\d{4}-\d{2}-\d{2}$/.test(b.dateBucket) &&
    isoDateDiffDays(a.dateBucket, b.dateBucket) > 1
  ) {
    return false;
  }
  return true;
}

export function buildFingerprint(params: {
  cardName?: CardName;
  description: string;
  amount: number;
  competencia: string;
  installmentNumber: number;
  totalInstallments: number;
  purchaseDate?: string;
  tipoLinhaZeu?: ZeuSaidaLineType;
  repasseZeuId?: string;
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
    purchaseDate: tx.purchaseDate || tx.dueDate,
    tipoLinhaZeu: tx.tipoLinhaZeu,
    repasseZeuId: tx.repasseZeuId,
  });
}

function isInvoiceImportedOrigin(tx: FinanceTransaction): boolean {
  return (
    tx.origemLancamento === 'fatura_importada' ||
    tx.origem === 'importado_fatura' ||
    tx.source === 'import'
  );
}

/**
 * Merges two colliding transactions into a single canonical record on Upsert:
 * - Preserves `checked = true` (status = Pago) if either side is paid
 * - Prioritizes `origem = fatura_importada` metadata (cardMask, invoiceDueDate, antiDuplicateKey, grupoParcelamentoId)
 * - Enforces Picolé seasonal rule (`isRecurring = false`)
 * - Preserves existing stable ID to prevent duplicate rows
 */
export function mergeCollidingTransactions(
  existing: FinanceTransaction,
  incoming: FinanceTransaction
): FinanceTransaction {
  const existingIsInvoice = isInvoiceImportedOrigin(existing);
  const incomingIsInvoice = isInvoiceImportedOrigin(incoming);
  const preferIncomingBase = incomingIsInvoice && !existingIsInvoice;
  const primary = preferIncomingBase ? incoming : existing;
  const secondary = preferIncomingBase ? existing : incoming;

  const isPaid = Boolean(existing.checked || incoming.checked);
  const paidSource = existing.checked ? existing : incoming.checked ? incoming : primary;
  const resolvedAmount = preferIncomingBase ? incoming.amount : existing.amount;
  const nowIso = new Date().toISOString();
  const latestUpdatedAt = [existing.updatedAt, incoming.updatedAt, nowIso]
    .filter((v): v is string => Boolean(v))
    .sort()
    .pop();

  const mergedBase: FinanceTransaction = {
    ...secondary,
    ...primary,
    id: existing.id, // Always keep existing ID for true in-place Upsert
    groupId: primary.groupId || secondary.groupId,
    grupoParcelamentoId: primary.grupoParcelamentoId || secondary.grupoParcelamentoId,
    description: primary.description || secondary.description,
    amount: resolvedAmount,
    checked: isPaid,
    paidAmount: isPaid
      ? Number((paidSource.paidAmount || resolvedAmount).toFixed(2))
      : primary.paidAmount ?? 0,
    checkedAt: isPaid
      ? paidSource.checkedAt || primary.checkedAt || secondary.checkedAt
      : undefined,
    projectedStatus:
      primary.projectedStatus === 'Realizado' || secondary.projectedStatus === 'Realizado' || isPaid
        ? 'Realizado'
        : primary.projectedStatus || secondary.projectedStatus,
    origemLancamento:
      existingIsInvoice || incomingIsInvoice
        ? 'fatura_importada'
        : primary.origemLancamento || secondary.origemLancamento,
    origem:
      existingIsInvoice || incomingIsInvoice
        ? 'importado_fatura'
        : primary.origem || secondary.origem,
    source:
      existingIsInvoice || incomingIsInvoice ? 'import' : primary.source || secondary.source,
    cardMask: primary.cardMask || secondary.cardMask,
    invoiceDueDate: primary.invoiceDueDate || secondary.invoiceDueDate,
    antiDuplicateKey: primary.antiDuplicateKey || secondary.antiDuplicateKey,
    evandroConferenciaStatus:
      existing.evandroConferenciaStatus === 'aprovado_pix' ||
      incoming.evandroConferenciaStatus === 'aprovado_pix'
        ? 'aprovado_pix'
        : primary.evandroConferenciaStatus || secondary.evandroConferenciaStatus,
    evandroNatureza: primary.evandroNatureza || secondary.evandroNatureza,
    isPartnerAdvance: existing.isPartnerAdvance || incoming.isPartnerAdvance ? true : undefined,
    repasseZeuId: primary.repasseZeuId || secondary.repasseZeuId,
    tipoLinhaZeu: primary.tipoLinhaZeu || secondary.tipoLinhaZeu,
    note: primary.note || secondary.note,
    updatedAt: latestUpdatedAt,
  };

  // Domain invariant: Picolé is ALWAYS seasonal/avulso (never recurring)
  if (isPicoleSeasonalTransaction(mergedBase)) {
    mergedBase.isRecurring = false;
    mergedBase.recurringRuleId = undefined;
    mergedBase.serieRecorrenciaId = undefined;
  }

  mergedBase.fingerprint = getTransactionCanonicalKey(mergedBase);
  return mergedBase;
}

/**
 * Checks if two transactions belong to the same Zeu linked payout block with distinct line types
 * (`comissao_20` vs `fixo_mensal`). Such pairs MUST NEVER collide.
 */
function isDistinctZeuPair(a: FinanceTransaction, b: FinanceTransaction): boolean {
  const aIsZeu = Boolean(a.repasseZeuId || a.tipoLinhaZeu);
  const bIsZeu = Boolean(b.repasseZeuId || b.tipoLinhaZeu);
  if (!aIsZeu || !bIsZeu) return false;
  if (a.tipoLinhaZeu && b.tipoLinhaZeu && a.tipoLinhaZeu !== b.tipoLinhaZeu) return true;
  if (a.repasseZeuId && b.repasseZeuId && a.repasseZeuId === b.repasseZeuId && a.id !== b.id) {
    return a.tipoLinhaZeu !== b.tipoLinhaZeu;
  }
  return false;
}

/**
 * Finds an existing transaction colliding with `incoming` via exact ID or normalized canonical key
 * (storeSlug + ±1 centavo + ±1 dia + installment k/N or avista + same cycle + same card/channel).
 * Never collides distinct Zeu 2-line components (`comissao_20` vs `fixo_mensal`).
 */
export function findCanonicalCollisionIndex(
  incoming: FinanceTransaction,
  existingList: FinanceTransaction[]
): number {
  const byIdIdx = existingList.findIndex((tx) => tx.id === incoming.id);
  if (byIdIdx !== -1) return byIdIdx;

  // Explicit user override ("Importar mesmo assim") bypasses canonical merge
  if (incoming.antiDupOverride) return -1;

  const incomingKey = getTransactionCanonicalKey(incoming);
  for (let i = 0; i < existingList.length; i += 1) {
    const existing = existingList[i];
    if (existing.competencia !== incoming.competencia) continue;
    if (isDistinctZeuPair(existing, incoming)) continue;
    const existingKey = getTransactionCanonicalKey(existing);
    if (canonicalKeysCollide(existingKey, incomingKey)) {
      return i;
    }
  }
  return -1;
}

/**
 * Canonical Upsert engine for transaction ingestion (manual, quick entry, invoice import, sheets sync).
 * On collision, performs in-place metadata merge (prioritizing `Pago` and `fatura_importada`) instead of insert.
 */
export function upsertTransactionsWithCanonicalMerge(
  existingTransactions: FinanceTransaction[],
  incomingTransactions: FinanceTransaction[],
  options?: { lockedCompetencias?: Set<string> }
): {
  transactions: FinanceTransaction[];
  insertedCount: number;
  mergedCount: number;
  skippedLockedCount: number;
} {
  const result = [...existingTransactions];
  let insertedCount = 0;
  let mergedCount = 0;
  let skippedLockedCount = 0;
  const nowIso = new Date().toISOString();

  for (const rawIncoming of incomingTransactions) {
    if (options?.lockedCompetencias?.has(rawIncoming.competencia)) {
      skippedLockedCount += 1;
      continue;
    }

    const incoming: FinanceTransaction = {
      ...rawIncoming,
      updatedAt: rawIncoming.updatedAt || nowIso,
    };
    if (isPicoleSeasonalTransaction(incoming)) {
      incoming.isRecurring = false;
      incoming.recurringRuleId = undefined;
      incoming.serieRecorrenciaId = undefined;
    }
    incoming.fingerprint = getTransactionCanonicalKey(incoming);

    const collisionIdx = findCanonicalCollisionIndex(incoming, result);
    if (collisionIdx !== -1) {
      result[collisionIdx] = mergeCollidingTransactions(result[collisionIdx], incoming);
      mergedCount += 1;
    } else {
      result.push(incoming);
      insertedCount += 1;
    }
  }

  return { transactions: result, insertedCount, mergedCount, skippedLockedCount };
}

/**
 * Exact anti-duplicity key requested for card invoice imports & structured backup:
 * Cartao|Data|Valor|Parcela (e.g. "cartao_atacadao|2026-11-28|150.00|1/1")
 * Avoids false positives on purchases made on different days (e.g. 28/11 vs 22/11).
 */
export function buildExactAntiDuplicateKey(params: {
  cardName?: string;
  purchaseDate: string;
  amount: number;
  installmentNumber: number;
  totalInstallments: number;
}): string {
  const normCard = (params.cardName || 'geral')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  const isoDate = normalizeToISODate(params.purchaseDate) || params.purchaseDate || '0000-00-00';
  const valFixed = Math.abs(Number(params.amount) || 0).toFixed(2);
  const instNum = Math.max(1, Math.round(params.installmentNumber || 1));
  const instTotal = Math.max(instNum, Math.round(params.totalInstallments || 1));
  return `${normCard}|${isoDate}|${valFixed}|${instNum}/${instTotal}`;
}

export function getTransactionAntiDuplicateKey(tx: FinanceTransaction): string {
  if (tx.antiDuplicateKey && tx.antiDuplicateKey.includes('|')) {
    return tx.antiDuplicateKey;
  }
  return buildExactAntiDuplicateKey({
    cardName: tx.kind === 'cartao' ? tx.cardName || 'Cartão' : tx.paymentMethod,
    purchaseDate: tx.purchaseDate,
    amount: tx.amount,
    installmentNumber: tx.installmentNumber,
    totalInstallments: tx.totalInstallments,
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
  ignoreTxId?: string,
  toleranceBRL = DEFAULT_RECONCILIATION_TOLERANCE_BRL
): DuplicateCheckMatch | null {
  const candidateKey = buildCanonicalKey(candidate);
  const candidateNormDesc = normalizeDescriptionForKey(candidate.description);
  const candidateCents = Math.abs(Math.round(candidate.amount * 100));
  const tolCents = Math.max(0, Math.round(normalizeReconciliationToleranceBRL(toleranceBRL) * 100));
  const maxCentsWindow = Math.max(tolCents, 10);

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
    if (centsDiff > maxCentsWindow) continue;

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
      compDiff <= 1 &&
      centsDiff <= Math.max(tolCents, 10)
    ) {
      return {
        reason: 'projected_conflict',
        matchedTx: tx,
        summary: `Parcela ${tx.installmentNumber}/${tx.totalInstallments} já projetada em ${tx.competencia} (${txCard || 'Cartão'})`,
      };
    }

    // Distinct sequential installments of the same k/N purchase in different cycles (e.g. 2/3 in 2026-11 vs 3/3 in 2026-12) are NEVER duplicates
    if (
      !sameComp &&
      candidate.totalInstallments > 1 &&
      tx.totalInstallments === candidate.totalInstallments &&
      tx.installmentNumber !== candidate.installmentNumber
    ) {
      continue;
    }

    // 3. Adjacent closing-month / period conflict for same purchase date & amount
    if (!sameComp && compDiff === 1 && dayDiff <= 2 && centsDiff <= tolCents) {
      return {
        reason: 'period_conflict',
        matchedTx: tx,
        summary: `Conflito de fechamento/período (${txCard}): mesmo lançamento já está em ${tx.competencia} (${tx.purchaseDate})`,
      };
    }

    // 4. Fuzzy check in same month or ±1 day within configured cent tolerance
    if (centsDiff <= tolCents && (dayDiff <= 1 || (sameComp && tx.installmentNumber === candidate.installmentNumber))) {
      const tolLabel = (tolCents / 100).toFixed(2).replace('.', ',');
      return {
        reason: 'fuzzy',
        matchedTx: tx,
        summary: `Similar (±1 dia / ±R$ ${tolLabel}): ${tx.description} em ${tx.purchaseDate}`,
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
  txs: FinanceTransaction[],
  toleranceBRL = DEFAULT_RECONCILIATION_TOLERANCE_BRL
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
      tx.id,
      toleranceBRL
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

export function parseCategoryCell(raw: unknown): { category: string; subcategory?: string } {
  if (typeof raw !== 'string') return { category: '' };
  const trimmed = raw.trim();
  if (!trimmed) return { category: '' };
  if (trimmed.includes('>')) {
    const [cat, ...subParts] = trimmed.split('>');
    const category = cat.trim();
    const subcategory = subParts.join('>').trim();
    return { category, subcategory: subcategory || undefined };
  }
  return { category: trimmed };
}

export function formatCategoryCell(category?: string, subcategory?: string): string {
  const cat = (category || '').trim();
  const sub = (subcategory || '').trim();
  if (!cat) return 'Compras de Reposição > Outros';
  return sub ? `${cat} > ${sub}` : cat;
}

export function inferCategoryAndSubcategory(
  description: string,
  kind?: FinanceTransaction['kind'],
  invoiceCategory?: InvoiceItemCategory,
  categories?: CategoryConfig[]
): { category: string; subcategory: string } {
  const norm = (description || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const available = categories && categories.length > 0 ? categories : DEFAULT_CATEGORIES;
  const pick = (catName: string, subName: string): { category: string; subcategory: string } => {
    const foundCat = available.find((c) => c.name.toLowerCase() === catName.toLowerCase());
    if (foundCat) {
      const foundSub = foundCat.subcategories.find(
        (s) => s.toLowerCase() === subName.toLowerCase()
      );
      return {
        category: foundCat.name,
        subcategory: foundSub || foundCat.subcategories[0] || subName,
      };
    }
    return { category: catName, subcategory: subName };
  };

  if (kind === 'combustivel') {
    return pick('Combustível e Deslocamento', 'Combustível');
  }
  if (invoiceCategory === 'tarifa_anuidade' || invoiceCategory === 'encargo') {
    return pick('Impostos, Taxas e Bancos', 'Anuidade / Tarifa de cartão');
  }

  // Combustível e Deslocamento
  if (/posto|combust|gasolina|etanol|diesel|abastec|ipiranga|shell|petrobras|br\s+distrib|gnv/.test(norm)) {
    return pick('Combustível e Deslocamento', 'Combustível');
  }
  if (/estacionamento|pedagio|zona\s+azul|estapar|sem\s+parar/.test(norm)) {
    return pick('Combustível e Deslocamento', 'Estacionamento / Pedágio');
  }
  if (/oficina|borracharia|oleo\s+motor|pneu|uber|99pop|transporte|frete/.test(norm)) {
    return pick('Combustível e Deslocamento', 'Manutenção / Transporte');
  }

  // Retiradas e Acertos
  if (/pro[\s-]?labore|lucro|70\/30|retirada/.test(norm)) {
    return pick('Retiradas e Acertos', 'Pró-labore / Lucro (70/30)');
  }
  if (/acerto\s+evandro|evandro\s+acerto|adiantamento\s+evandro/.test(norm)) {
    return pick('Retiradas e Acertos', 'Acerto Evandro');
  }
  if (/comissao\s+zeu|recuperacao\s+zeu|\bzeu\b/.test(norm)) {
    return pick('Retiradas e Acertos', 'Comissão Zeu');
  }

  // Impostos, Taxas e Bancos
  if (/\bdas\b|\bmei\b|imposto|simples\s+nacional|receita\s+federal|alvara|tributo/.test(norm)) {
    return pick('Impostos, Taxas e Bancos', 'DAS / MEI / Impostos');
  }
  if (/anuidade|tarifa|iof|encargo|juros|multa|banco|manutencao\s+de\s+conta/.test(norm)) {
    return pick('Impostos, Taxas e Bancos', 'Anuidade / Tarifa de cartão');
  }
  if (/maquininha|pagseguro|pagbank\s+taxa|stone|cielo|rede|getnet|aluguel\s+maquina/.test(norm)) {
    return pick('Impostos, Taxas e Bancos', 'Taxas de maquininha');
  }

  // Serviços e Infraestrutura
  if (/internet|fibra|wifi|vivo|claro|\btim\b|telecom|oi\s+fibra/.test(norm)) {
    return pick('Serviços e Infraestrutura', 'Internet');
  }
  if (/energia|luz|coelba|enel|cemig|embasa|sabesp|\bagua\b|saneamento|condominio/.test(norm)) {
    return pick('Serviços e Infraestrutura', 'Energia / Água');
  }
  if (/inhouse|palm|totem|sistema|mensalidade|licenca|software|assinatura|shoppbud/.test(norm)) {
    return pick('Serviços e Infraestrutura', 'Sistema / Mensalidade');
  }
  if (/manutencao|reparo|conserto|freezer|geladeira|refrigeracao|ar\s+condicionado|eletricista|pecas|ferragem/.test(norm)) {
    return pick('Serviços e Infraestrutura', 'Manutenção / Reparos');
  }

  // Compras de Reposição
  if (/sorvet|picole|kibon|gelato|acai|pote\s+de\s+sorvete/.test(norm)) {
    return pick('Compras de Reposição', 'Sorvetes e Picolés');
  }
  if (
    /atacadao|atacado|assai|mix\s+mateus|atakarejo|sam\s*s|makro|supermercado|mercado|distribuidora|mercearia|marmita|biscoito|alimento|estoque|padaria|acougue|hortifruti|bebida|ambev|coca|heineken|cerveja|refriger|suco|embalag|sacola|limpeza/.test(
      norm
    )
  ) {
    return pick('Compras de Reposição', 'Supermercado / Atacado');
  }

  if (kind === 'cartao') {
    return pick('Compras de Reposição', 'Outros');
  }
  return pick('Serviços e Infraestrutura', 'Sistema / Mensalidade');
}

export function mapLegacyCategoryToTaxonomy(
  rawCategory: unknown,
  rawSubcategory?: string,
  description = '',
  kind?: FinanceTransaction['kind'],
  categories?: CategoryConfig[]
): { category: string; subcategory: string } {
  const available = categories && categories.length > 0 ? categories : DEFAULT_CATEGORIES;
  const parsed = parseCategoryCell(rawCategory);
  const catStr = parsed.category;
  const subStr = (rawSubcategory || parsed.subcategory || '').trim();

  if (catStr) {
    const exact = available.find((c) => c.name.toLowerCase() === catStr.toLowerCase());
    if (exact) {
      const matchedSub = subStr
        ? exact.subcategories.find((s) => s.toLowerCase() === subStr.toLowerCase()) || subStr
        : inferCategoryAndSubcategory(description, kind, undefined, available).subcategory;
      const finalSub = exact.subcategories.includes(matchedSub)
        ? matchedSub
        : exact.subcategories[0] || matchedSub || 'Outros';
      return { category: exact.name, subcategory: finalSub };
    }

    // Legacy category name migration
    const norm = catStr
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    if (/atacad|estoque|bebida|embalag|limpeza|reposicao|mercadoria/.test(norm)) {
      if (/sorvet|picole/.test((description || '').toLowerCase())) {
        return { category: 'Compras de Reposição', subcategory: 'Sorvetes e Picolés' };
      }
      return { category: 'Compras de Reposição', subcategory: 'Supermercado / Atacado' };
    }
    if (/combust|deslocamento/.test(norm)) {
      return { category: 'Combustível e Deslocamento', subcategory: 'Combustível' };
    }
    if (/energia|agua|internet/.test(norm)) {
      const sub = /internet|fibra/i.test(description) ? 'Internet' : 'Energia / Água';
      return { category: 'Serviços e Infraestrutura', subcategory: sub };
    }
    if (/manut|reparo|infra/.test(norm)) {
      return { category: 'Serviços e Infraestrutura', subcategory: 'Manutenção / Reparos' };
    }
    if (/tarifa|anuidade|imposto|taxa|banco/.test(norm)) {
      if (/\bmei\b|\bdas\b|imposto/i.test(description)) {
        return { category: 'Impostos, Taxas e Bancos', subcategory: 'DAS / MEI / Impostos' };
      }
      if (/inhouse|palm|totem|licenca|sistema/i.test(description)) {
        return { category: 'Serviços e Infraestrutura', subcategory: 'Sistema / Mensalidade' };
      }
      return { category: 'Impostos, Taxas e Bancos', subcategory: 'Anuidade / Tarifa de cartão' };
    }
    if (/retirada|acerto|pro[\s-]?labore|zeu/.test(norm)) {
      return { category: 'Retiradas e Acertos', subcategory: 'Pró-labore / Lucro (70/30)' };
    }
  }

  return inferCategoryAndSubcategory(description, kind, undefined, available);
}

export function normalizeExpenseCategory(
  raw: unknown,
  fallback: ExpenseCategory = 'Compras de Reposição'
): ExpenseCategory {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const parsed = parseCategoryCell(raw);
  const exact = EXPENSE_CATEGORIES.find(
    (cat) => cat.toLowerCase() === parsed.category.toLowerCase()
  );
  if (exact) return exact;
  return mapLegacyCategoryToTaxonomy(raw).category || fallback;
}

export function inferExpenseCategory(
  description: string,
  kind?: FinanceTransaction['kind'],
  invoiceCategory?: InvoiceItemCategory
): ExpenseCategory {
  return inferCategoryAndSubcategory(description, kind, invoiceCategory).category;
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
 * - 'adiantamento' (partner personal withdrawal / advance / Evandro settlement — outside operational cost)
 * - 'combustivel' (when mentioning posto/gasolina/etanol/diesel/abastecimento or category Combustível e Deslocamento)
 * - 'esporadica' (punctual store purchases)
 */
export function classifyEvandroCardTx(
  tx: Pick<
    FinanceTransaction,
    'kind' | 'cardName' | 'category' | 'subcategory' | 'description' | 'note' | 'isPartnerAdvance'
  >
): EvandroCardSubType {
  if (tx.isPartnerAdvance) return 'adiantamento';
  const cat = (tx.category || '').trim().toLowerCase();
  const sub = (tx.subcategory || '').trim().toLowerCase();
  const descAndNote = `${tx.description || ''} ${tx.note || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (
    sub === 'acerto evandro' ||
    sub === 'pro-labore / lucro (70/30)' ||
    sub === 'pró-labore / lucro (70/30)' ||
    sub.includes('adiantamento') ||
    (cat === 'retiradas e acertos' && !/comiss|zeu/.test(descAndNote)) ||
    /\b(adiantamento|acerto\s+evandro|retirada\s+evandro|retirada\s+socio|consumo\s+pessoal|uso\s+pessoal)\b/.test(
      descAndNote
    )
  ) {
    return 'adiantamento';
  }
  if (tx.kind === 'combustivel') return 'combustivel';
  if (
    tx.category === 'Combustível' ||
    tx.category === 'Combustível e Deslocamento' ||
    tx.subcategory === 'Combustível'
  ) {
    return 'combustivel';
  }
  if (isFuelText(`${tx.description || ''} ${tx.note || ''}`)) return 'combustivel';
  return 'esporadica';
}

/**
 * Separates Partner Advances / Withdrawals (`Adiantamentos_Socio_Ciclo`) from Operational Costs (`Custo_Operacional_Saidas`).
 * Partner advances are EXCLUDED from `Custo_Operacional_Saidas` and `Liquido_Total`,
 * and deducted ONLY after computing the 30% Evandro share!
 */
export function isPartnerAdvanceTransaction(tx: FinanceTransaction): boolean {
  // Explicit Evandro nature takes precedence for unambiguous classification
  if (tx.evandroNatureza === 'pro_labore_evandro') return true;
  if (tx.evandroNatureza === 'custo_operacional_evandro') return false;
  if (tx.evandroNatureza === 'liquidacao_pix_evandro') return false;
  if (tx.isPartnerAdvance) return true;
  // Zeu commission / fixed fee are ALWAYS operational expenses, never partner advances
  if (inferZeuLineType(tx) !== null) return false;

  const sub = getTransactionSubcategory(tx).trim().toLowerCase();
  const cat = getTransactionCategory(tx).trim().toLowerCase();
  const text = `${tx.description || ''} ${tx.note || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (tx.cardName === 'Cartão Evandro' && classifyEvandroCardTx(tx) === 'adiantamento') {
    return true;
  }
  if (
    sub === 'acerto evandro' ||
    sub === 'pró-labore / lucro (70/30)' ||
    sub === 'pro-labore / lucro (70/30)' ||
    sub.includes('adiantamento')
  ) {
    return true;
  }
  if (
    cat === 'retiradas e acertos' &&
    /\b(evandro|adiantamento|socio|pro[\s-]?labore|retirada|lucro|acerto)\b/.test(text)
  ) {
    return true;
  }
  return false;
}

export function getTransactionCategory(tx: FinanceTransaction): ExpenseCategory {
  if (tx.category && tx.category.trim()) {
    return tx.category.trim();
  }
  if (tx.cardName === 'Cartão Evandro' && classifyEvandroCardTx(tx) === 'combustivel') {
    return 'Combustível e Deslocamento';
  }
  return inferExpenseCategory(tx.description, tx.kind);
}

export function getTransactionSubcategory(tx: FinanceTransaction): string {
  if (tx.subcategory && tx.subcategory.trim()) return tx.subcategory.trim();
  return inferCategoryAndSubcategory(tx.description, tx.kind).subcategory;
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
  startInstallment?: number;
  forcedCompetencia?: string;
  closingDay: number;
  dueDay?: number;
  category?: ExpenseCategory;
  subcategory?: string;
  attachmentNote?: string;
  urgentRestock?: boolean;
  captureOrigin?: 'manual' | 'foto' | 'audio';
  origem?: LancamentoOrigem;
  cardMask?: string;
  evandroNatureza?: EvandroNatureza;
  evandroConferenciaStatus?: EvandroConferenciaStatus;
  isPartnerAdvance?: boolean;
  chaveNormalizadaBuilder?: (args: {
    competencia: string;
    paymentOrCard: string;
    cardMask?: string;
    purchaseDate: string;
    amount: number;
    installmentNumber: number;
    totalInstallments: number;
    description: string;
  }) => string;
  createdBy?: string;
  existingTransactions?: FinanceTransaction[];
}): FinanceTransaction[] {
  const count = Math.max(1, Math.min(99, Math.round(params.totalInstallments)));
  const startInst = Math.max(1, Math.min(count, Math.round(params.startInstallment || 1)));
  const remainingCount = count - startInst + 1;
  const totalAmount =
    params.amountMode === 'parcela'
      ? Number((params.inputAmount * count).toFixed(2))
      : Number(params.inputAmount.toFixed(2));
  const amounts =
    params.amountMode === 'parcela'
      ? Array.from({ length: remainingCount }, () => Number(params.inputAmount.toFixed(2)))
      : startInst === 1
        ? splitInstallmentsExact(totalAmount, count)
        : splitInstallmentsExact(totalAmount, remainingCount);

  const firstComp =
    params.forcedCompetencia && /^\d{4}-\d{2}$/.test(params.forcedCompetencia)
      ? params.forcedCompetencia
      : computeCardFirstCompetencia(params.purchaseDate, params.closingDay);
  const groupId = generateId('GRP');
  const deterministicGroupId =
    count > 1
      ? computeGrupoParcelamentoId(
          params.cardName,
          params.purchaseDate,
          params.description.trim(),
          count
        )
      : undefined;
  const inferred = inferCategoryAndSubcategory(params.description.trim(), 'cartao');
  const resolvedCategory = params.category || inferred.category;
  const resolvedSubcategory = params.subcategory || inferred.subcategory;
  const existingPool = params.existingTransactions || [];
  const existingKeys = new Set(existingPool.map((tx) => getTransactionAntiDuplicateKey(tx)));
  const existingCanonKeys = new Set(existingPool.map((tx) => getTransactionCanonicalKey(tx)));
  const safeDueDay = clampDay(params.dueDay, 20);
  const nowIso = new Date().toISOString();

  const generated: FinanceTransaction[] = [];

  amounts.forEach((amount, idx) => {
    const installmentNumber = startInst + idx;
    const competencia = addMonthsToCompetencia(firstComp, idx);
    const antiDupKey = buildExactAntiDuplicateKey({
      cardName: params.cardName,
      purchaseDate: params.purchaseDate,
      amount,
      installmentNumber,
      totalInstallments: count,
    });
    const canonKey = buildCanonicalKey({
      cardName: params.cardName,
      description: params.description.trim(),
      amount,
      competencia,
      installmentNumber,
      totalInstallments: count,
    });

    // For future installments (idx > 0), propagate ONLY months not yet created in the series
    if (idx > 0 && (existingKeys.has(antiDupKey) || existingCanonKeys.has(canonKey))) {
      return;
    }

    const chaveNormalizada = params.chaveNormalizadaBuilder
      ? params.chaveNormalizadaBuilder({
          competencia,
          paymentOrCard: params.cardName,
          cardMask: params.cardMask,
          purchaseDate: params.purchaseDate,
          amount,
          installmentNumber,
          totalInstallments: count,
          description: params.description.trim(),
        })
      : `${competencia}|${normalizeDescriptionForKey(params.cardName).replace(/\s+/g, '_')}|${params.purchaseDate}|${Math.round(amount * 100)}|${installmentNumber}/${count}|${normalizeDescriptionForKey(params.description.trim()).replace(/\s+/g, '_').slice(0, 40)}`;

    const resolvedEvandroNatureza =
      params.evandroNatureza ||
      (params.cardName === 'Cartão Evandro' && !params.isPartnerAdvance
        ? 'custo_operacional_evandro'
        : undefined);

    generated.push({
      id: `${groupId}-P${String(installmentNumber).padStart(2, '0')}`,
      groupId,
      grupoParcelamentoId: deterministicGroupId,
      kind: 'cartao',
      sheetType: 'Cartão',
      category: resolvedCategory,
      subcategory: resolvedSubcategory,
      cardName: params.cardName,
      cardMask: params.cardMask,
      paymentMethod: 'Crédito',
      description: params.description.trim(),
      attachmentNote: params.attachmentNote?.trim() || undefined,
      note: params.attachmentNote?.trim() || undefined,
      purchaseDate: params.purchaseDate,
      invoiceDueDate: clampDateInCompetencia(competencia, safeDueDay),
      competencia,
      amount,
      originalAmount: count > 1 && idx > 0 ? amount : undefined,
      paidAmount: 0,
      totalPurchaseAmount: totalAmount,
      installmentNumber,
      totalInstallments: count,
      isRecurring: false,
      isPartnerAdvance:
        Boolean(params.isPartnerAdvance) || resolvedEvandroNatureza === 'pro_labore_evandro',
      checked: false,
      urgentRestock: Boolean(params.urgentRestock),
      projectedStatus: idx > 0 || competencia > getCurrentCompetencia() ? 'Previsto' : 'Realizado',
      createdBy: params.createdBy,
      source: 'manual',
      origemLancamento: 'manual',
      origem: params.origem || (params.captureOrigin === 'audio' ? 'voz' : params.captureOrigin === 'foto' ? 'foto' : 'manual'),
      chaveNormalizada,
      evandroNatureza: resolvedEvandroNatureza,
      evandroConferenciaStatus: params.evandroConferenciaStatus,
      importOrigin: 'Manual',
      statementType: 'Debito',
      antiDuplicateKey: antiDupKey,
      importedAt: nowIso,
      captureOrigin: params.captureOrigin || 'manual',
      fingerprint: canonKey,
    });
  });

  return generated;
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
    category: params.category || 'Combustível e Deslocamento',
    subcategory: 'Combustível',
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
  purchaseDate?: string;
  totalInstallments: number;
  isRecurring: boolean;
  category?: ExpenseCategory;
  subcategory?: string;
  note?: string;
  createdBy?: string;
  forcedCompetencia?: string;
  isPartnerAdvance?: boolean;
  excludedFromMonthCost?: boolean;
  recurringRuleId?: string;
}): {
  transactions: FinanceTransaction[];
  recurringRule?: RecurringExpenseRule;
} {
  const normalizedDesc = normalizeLeneToZeuText(params.description.trim());
  const cleanDescription = normalizedDesc.normalized || params.description.trim();
  const normalizedDate = normalizeToISODate(params.dueDate) || getTodayISO();
  const normalizedPurchaseDate = params.purchaseDate
    ? normalizeToISODate(params.purchaseDate)
    : '';
  const rawDay = Number.parseInt(normalizedDate.slice(8, 10), 10) || 10;
  const startCompetencia =
    params.forcedCompetencia && /^\d{4}-\d{2}$/.test(params.forcedCompetencia)
      ? params.forcedCompetencia
      : normalizedDate.slice(0, 7);
  const dayOfMonth = clampDay(rawDay, 10);
  const inferred = inferCategoryAndSubcategory(cleanDescription, 'fixo');
  const resolvedCategory = params.category || inferred.category;
  const resolvedSubcategory = params.subcategory || inferred.subcategory;
  const boletoPixType: 'Boleto' | 'Pix' = params.paymentMethod === 'Boleto' ? 'Boleto' : 'Pix';

  if (params.isRecurring) {
    const ruleId = params.recurringRuleId || generateId('REC');
    const rule: RecurringExpenseRule = {
      id: ruleId,
      description: cleanDescription,
      paymentMethod: params.paymentMethod,
      category: resolvedCategory,
      subcategory: resolvedSubcategory,
      note: params.note?.trim() || undefined,
      amount: Number(params.amount.toFixed(2)),
      valorPadrao: Number(params.amount.toFixed(2)),
      dayOfMonth,
      diaVencimentoPadrao: dayOfMonth,
      startCompetencia,
      active: true,
      inMonthCostDefault: !params.excludedFromMonthCost,
      skippedCompetencias: [],
    };
    const txDate = clampDateInCompetencia(startCompetencia, rule.dayOfMonth);
    const firstTx: FinanceTransaction = {
      id: generateId('FIX'),
      groupId: ruleId,
      kind: 'fixo',
      sheetType: params.paymentMethod === 'Boleto' ? 'Boleto' : 'Fixo',
      category: resolvedCategory,
      subcategory: resolvedSubcategory,
      paymentMethod: params.paymentMethod,
      boletoPixType,
      dueDate: txDate,
      description: rule.description,
      originalDescriptionAudit: normalizedDesc.originalAudit,
      note: params.note?.trim() || undefined,
      purchaseDate: normalizedPurchaseDate || txDate,
      competencia: startCompetencia,
      amount: rule.amount,
      paidAmount: 0,
      totalPurchaseAmount: rule.amount,
      installmentNumber: 1,
      totalInstallments: 1,
      isRecurring: true,
      recurringRuleId: ruleId,
      serieRecorrenciaId: ruleId,
      origemLancamento: 'recorrente',
      isPartnerAdvance: params.isPartnerAdvance ? true : undefined,
      excludedFromMonthCost: params.excludedFromMonthCost ? true : undefined,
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
    return {
      transactions: [firstTx],
      recurringRule: params.recurringRuleId ? undefined : rule,
    };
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
    const txDate =
      idx === 0 && normalizedDate.slice(0, 7) === competencia
        ? normalizedDate
        : clampDateInCompetencia(competencia, dayOfMonth);
    return {
      id: `${groupId}-P${String(installmentNumber).padStart(2, '0')}`,
      groupId,
      grupoParcelamentoId: count > 1 ? groupId : undefined,
      kind: 'fixo',
      sheetType,
      category: resolvedCategory,
      subcategory: resolvedSubcategory,
      paymentMethod: params.paymentMethod,
      boletoPixType,
      dueDate: params.paymentMethod === 'Boleto' || params.dueDate ? txDate : undefined,
      description: cleanDescription,
      originalDescriptionAudit: normalizedDesc.originalAudit,
      note: params.note?.trim() || undefined,
      purchaseDate: normalizedPurchaseDate || txDate,
      competencia,
      amount: eachAmount,
      paidAmount: 0,
      totalPurchaseAmount: totalAmount,
      installmentNumber,
      totalInstallments: count,
      isRecurring: false,
      recurringRuleId: params.recurringRuleId,
      serieRecorrenciaId: params.recurringRuleId,
      isPartnerAdvance: params.isPartnerAdvance ? true : undefined,
      excludedFromMonthCost: params.excludedFromMonthCost ? true : undefined,
      checked: false,
      createdBy: params.createdBy,
      source: 'manual',
      fingerprint: buildCanonicalKey({
        cardName: params.paymentMethod,
        competencia,
        description: cleanDescription,
        installmentNumber,
        totalInstallments: count,
        amount: eachAmount,
      }),
    };
  });

  return { transactions };
}

function normalizeCardIdentity(cardName?: string): string {
  return String(cardName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Gera um identificador determinístico para cada compra parcelada:
 * grupoParcelamentoId = hash(cartao + dataCompra + descricaoNormalizada + totalParcelasN).
 */
export function computeGrupoParcelamentoId(
  cardName: string,
  purchaseDate: string,
  description: string,
  totalInstallments: number
): string {
  const normCard = normalizeCardIdentity(cardName);
  const normDate = normalizeToISODate(purchaseDate) || String(purchaseDate || '').trim();
  const normDesc = normalizeDescriptionForKey(description);
  const totalN = Math.max(1, Math.round(totalInstallments || 1));
  const payload = `${normCard}|${normDate}|${normDesc}|${totalN}`;

  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < payload.length; i += 1) {
    const code = payload.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `GPARC-${hex1}${hex2}`;
}

/**
 * Retorna o grupoParcelamentoId determinístico (GPARC-...) de um lançamento.
 * Para registros legados com ID aleatório (IMP-/GRP-), recalcula on-the-fly de forma determinística.
 */
export function getTransactionGrupoParcelamentoId(tx: FinanceTransaction): string | undefined {
  if (tx.grupoParcelamentoId && tx.grupoParcelamentoId.startsWith('GPARC-')) {
    return tx.grupoParcelamentoId;
  }
  if ((tx.totalInstallments || 1) > 1) {
    return computeGrupoParcelamentoId(
      tx.cardName || tx.paymentMethod || '',
      tx.purchaseDate,
      tx.description,
      tx.totalInstallments || 1
    );
  }
  return tx.grupoParcelamentoId;
}

/**
 * Generates transactions for selected imported statement lines AND remaining installments (k+1..n).
 * - Computes every installment cycle strictly as cicloDaFatura + (m - k) months.
 * - Uses deterministic grupoParcelamentoId = hash(cartao + dataCompra + descricaoNormalizada + totalParcelasN).
 * - Idempotently replaces/reconciles existing Previsto projections of the same (cartao + grupoParcelamentoId).
 * - Removes stale future Previsto projections when k === N (last installment), never touching locked cycles.
 */
export interface ManualInvoiceLinkPatch {
  txId: string;
  antiDuplicateKey: string;
  invoiceDueDate?: string;
  importOrigin: 'PDF' | 'XLSX' | 'CSV' | 'Manual';
  noteAppend: string;
}

export function buildTransactionsFromImportedInvoice(
  items: ParsedInvoiceItem[],
  existingTransactions: FinanceTransaction[],
  includeCurrentStatementLine: boolean,
  createdBy?: string,
  forceDuplicateIds?: Set<string>,
  importOrigin: 'PDF' | 'XLSX' | 'CSV' | 'Manual' = 'PDF',
  lockedCompetencias?: Set<string>,
  includeFutureInstallments = true
): {
  transactions: FinanceTransaction[];
  skippedDuplicates: number;
  projectedFutureCount: number;
  manualLinksToApply: ManualInvoiceLinkPatch[];
  skippedLockedFutureCycles: string[];
  replaceTransactionIds: string[];
  reconciledProjectedCount: number;
  cleanedStaleProjectionsCount: number;
} {
  const created: FinanceTransaction[] = [];
  const createdIdsSet = new Set<string>();
  const manualLinksToApply: ManualInvoiceLinkPatch[] = [];
  const skippedLockedSet = new Set<string>();
  const replaceIdsSet = new Set<string>();
  const workingPool: FinanceTransaction[] = [...existingTransactions];
  const existingExactKeys = new Set(workingPool.map((tx) => getTransactionAntiDuplicateKey(tx)));
  let skippedDuplicates = 0;
  let projectedFutureCount = 0;
  let reconciledProjectedCount = 0;
  let cleanedStaleProjectionsCount = 0;
  const nowIso = new Date().toISOString();

  const evictProjectedFromWorkingPool = (txId: string) => {
    const idx = workingPool.findIndex((t) => t.id === txId);
    if (idx === -1) return;
    const [removed] = workingPool.splice(idx, 1);
    replaceIdsSet.add(txId);
    const removedKey = getTransactionAntiDuplicateKey(removed);
    const stillHasKey = workingPool.some((t) => getTransactionAntiDuplicateKey(t) === removedKey);
    if (!stillHasKey) {
      existingExactKeys.delete(removedKey);
    }
  };

  for (const item of items) {
    if (!item.selected) continue;

    // Never auto-overwrite or silently duplicate manual matches — require explicit user resolution
    if (item.importClassification === 'possivel_match_manual') {
      if (!item.manualMatchResolution || item.manualMatchResolution === 'ignorar') {
        skippedDuplicates += 1;
        continue;
      }
      if (item.manualMatchResolution === 'vincular' && item.manualMatchTxId) {
        manualLinksToApply.push({
          txId: item.manualMatchTxId,
          antiDuplicateKey: item.antiDuplicateKey,
          invoiceDueDate: item.dueDate,
          importOrigin,
          noteAppend: `Vinculado à fatura (${importOrigin} · ${item.invoiceCompetencia})`,
        });
      }
    }

    const isRecognizedDiscount =
      (item.category === 'desconto' && !item.possiblePdfDoubleRead) ||
      (item.category === 'credito_pagamento' && Boolean(item.isPartialPaymentCredit));

    // Never import Saldo Anterior or regular Pagamento de Fatura / double-read discounts as cycle purchases
    if (
      item.category === 'saldo_anterior' ||
      (item.category === 'credito_pagamento' && !item.isPartialPaymentCredit) ||
      (item.category === 'desconto' && item.possiblePdfDoubleRead)
    ) {
      continue;
    }

    // Never import duplicate items unless explicitly forced
    const isForced = Boolean(item.forceImportDuplicate || forceDuplicateIds?.has(item.tempId));
    if (item.isDuplicate && !isForced) {
      skippedDuplicates += 1;
      continue;
    }

    // Recognized invoice discounts (Camada 2) are imported ONLY on the active cycle as negative abatements
    const effectiveInstallmentAmount = isRecognizedDiscount
      ? -Math.abs(item.installmentAmount)
      : item.installmentAmount;
    const effectiveCurrentInst = isRecognizedDiscount ? 1 : item.currentInstallment;
    const effectiveTotalInst = isRecognizedDiscount ? 1 : item.totalInstallments;

    const groupId = generateId('IMP');
    const deterministicGroupId =
      effectiveTotalInst > 1
        ? item.grupoParcelamentoId ||
          computeGrupoParcelamentoId(
            item.cardName,
            item.purchaseDate,
            item.description,
            effectiveTotalInst
          )
        : undefined;
    const itemNormCard = normalizeCardIdentity(item.cardName);
    const totalPurchaseAmount = Number(
      (effectiveInstallmentAmount * effectiveTotalInst).toFixed(2)
    );

    // Regra crítica: se k === N (última parcela na fatura atual), remover qualquer projeção Previsto
    // pendente em meses futuros abertos (ex.: 2027-01+) deste mesmo cartao + grupoParcelamentoId.
    if (deterministicGroupId && effectiveCurrentInst >= effectiveTotalInst) {
      const staleFutureIds = workingPool
        .filter(
          (tx) =>
            !createdIdsSet.has(tx.id) &&
            tx.kind === 'cartao' &&
            normalizeCardIdentity(tx.cardName) === itemNormCard &&
            getTransactionGrupoParcelamentoId(tx) === deterministicGroupId &&
            tx.competencia > item.invoiceCompetencia &&
            tx.projectedStatus === 'Previsto' &&
            !tx.checked &&
            !lockedCompetencias?.has(tx.competencia)
        )
        .map((tx) => tx.id);

      for (const staleId of staleFutureIds) {
        evictProjectedFromWorkingPool(staleId);
        cleanedStaleProjectionsCount += 1;
      }
    }

    const linkedExistingCurrent =
      item.importClassification === 'possivel_match_manual' &&
      item.manualMatchResolution === 'vincular' &&
      Boolean(item.manualMatchTxId);

    const startIdx =
      includeCurrentStatementLine && !linkedExistingCurrent
        ? effectiveCurrentInst
        : effectiveCurrentInst + 1;

    const statementType: FinanceTransaction['statementType'] =
      item.category === 'desconto' || item.category === 'encargo' || item.category === 'tarifa_anuidade'
        ? 'Encargo'
        : 'Debito';

    const endIdx = includeFutureInstallments
      ? effectiveTotalInst
      : Math.min(effectiveTotalInst, effectiveCurrentInst);

    // If k === n (last installment) and includeCurrentStatementLine is false (or linked), loop runs 0 times
    for (let k = startIdx; k <= endIdx; k += 1) {
      const monthOffset = k - effectiveCurrentInst;
      const competencia = addMonthsToCompetencia(item.invoiceCompetencia, monthOffset);
      const isFuture = k > effectiveCurrentInst;

      if (isFuture && lockedCompetencias?.has(competencia)) {
        skippedLockedSet.add(competencia);
        continue;
      }

      const exactKey = buildExactAntiDuplicateKey({
        cardName: item.cardName,
        purchaseDate: item.purchaseDate,
        amount: effectiveInstallmentAmount,
        installmentNumber: k,
        totalInstallments: effectiveTotalInst,
      });

      // Reconciliação idempotente: substitui projeções Previsto abertas do mesmo (cartao + grupoParcelamentoId)
      // ou mesma chave exata (evitando empilhamento/duplicação ou deslocamento antigo de mês).
      // Precedência: lançamentos manuais prevalecem e NÃO são sobrescritos pela importação.
      const reconcilableProjectedIds = workingPool
        .filter((tx) => {
          if (createdIdsSet.has(tx.id)) return false;
          if (tx.kind !== 'cartao') return false;
          if (tx.projectedStatus !== 'Previsto' || tx.checked) return false;
          if (tx.origemLancamento === 'manual' || tx.source === 'manual') return false;
          if (lockedCompetencias?.has(tx.competencia)) return false;
          if (normalizeCardIdentity(tx.cardName) !== itemNormCard) return false;

          if (deterministicGroupId) {
            const txGroupId = getTransactionGrupoParcelamentoId(tx);
            if (
              txGroupId === deterministicGroupId &&
              (tx.installmentNumber === k || tx.competencia === competencia)
            ) {
              return true;
            }
          }
          return getTransactionAntiDuplicateKey(tx) === exactKey;
        })
        .map((tx) => tx.id);

      for (const projId of reconcilableProjectedIds) {
        evictProjectedFromWorkingPool(projId);
        reconciledProjectedCount += 1;
      }

      const normItemDesc = normalizeLeneToZeuText(item.description);
      const cleanItemDesc = normItemDesc.normalized || item.description;

      const canonicalKey = buildCanonicalKey({
        cardName: item.cardName,
        competencia,
        description: cleanItemDesc,
        installmentNumber: k,
        totalInstallments: effectiveTotalInst,
        amount: effectiveInstallmentAmount,
      });

      const exactExists = existingExactKeys.has(exactKey);
      const futureDupCheck = isFuture
        ? findDuplicateTransaction(
            {
              cardName: item.cardName,
              competencia,
              purchaseDate: item.purchaseDate,
              description: cleanItemDesc,
              installmentNumber: k,
              totalInstallments: effectiveTotalInst,
              amount: effectiveInstallmentAmount,
            },
            workingPool
          )
        : null;

      // For future installments (k+1..n), ALWAYS block duplicates against Realizado/checked/same-batch items
      if ((exactExists || futureDupCheck) && (isFuture || !isForced)) {
        skippedDuplicates += 1;
        continue;
      }

      const noteParts: string[] = [];
      if (item.cardMask) noteParts.push(`Cartão ${item.cardMask}`);
      if (isRecognizedDiscount) noteParts.push('Desconto/abatimento reconhecido na fatura');
      if (isForced && !isFuture) {
        noteParts.push(
          `[Importado mesmo assim em ${formatISOToBR(nowIso.slice(0, 10))} — chave ${exactKey}]`
        );
      }

      const isInvoiceFeeOrCharge =
        item.category === 'encargo' || item.category === 'tarifa_anuidade';
      const resolvedSubcategory = isRecognizedDiscount
        ? 'Descontos / Abatimentos de Fatura'
        : item.category === 'encargo'
          ? /ajuste\s*\/?\s*(?:encargos|abatimento)/i.test(cleanItemDesc)
            ? 'Ajustes / Encargos de Fatura'
            : 'Encargos / IOF / Rotativo'
          : item.category === 'tarifa_anuidade'
            ? 'Anuidade / Tarifas de Cartão'
            : undefined;

      const tx: FinanceTransaction = {
        id: `${groupId}-P${String(k).padStart(2, '0')}`,
        groupId,
        grupoParcelamentoId: deterministicGroupId,
        kind: 'cartao',
        sheetType: 'Cartão',
        category:
          isRecognizedDiscount || isInvoiceFeeOrCharge
            ? 'Impostos, Taxas e Bancos'
            : item.expenseCategory ||
              inferExpenseCategory(cleanItemDesc, 'cartao', item.category),
        subcategory: resolvedSubcategory,
        cardName: item.cardName,
        cardMask: item.cardMask,
        paymentMethod: 'Crédito',
        description: cleanItemDesc,
        originalDescriptionAudit: normItemDesc.originalAudit,
        note: noteParts.length > 0 ? noteParts.join(' · ') : undefined,
        purchaseDate: item.purchaseDate,
        invoiceDueDate: item.dueDate,
        competencia,
        amount: Number(effectiveInstallmentAmount.toFixed(2)),
        paidAmount: 0,
        totalPurchaseAmount,
        installmentNumber: k,
        totalInstallments: effectiveTotalInst,
        isRecurring: false,
        checked: false,
        projectedStatus: isFuture ? 'Previsto' : 'Realizado',
        flowClassification: isRecognizedDiscount || effectiveInstallmentAmount < 0 ? 'saida' : undefined,
        origemLancamento: 'fatura_importada',
        origem: 'importado_fatura',
        chaveNormalizada: `${competencia}|${normalizeCardIdentity(item.cardName)}${item.cardMask ? `_${item.cardMask.replace(/\D/g, '').slice(-4)}` : ''}|${item.purchaseDate}|${Math.round(Math.abs(effectiveInstallmentAmount) * 100)}|${k}/${effectiveTotalInst}|${normalizeDescriptionForKey(cleanItemDesc).replace(/\s+/g, '_').slice(0, 40)}`,
        isInvoiceAdjustment:
          isRecognizedDiscount ||
          (item.category === 'encargo' && /ajuste\s*\/?\s*(?:encargos|abatimento)/i.test(cleanItemDesc))
            ? true
            : undefined,
        createdBy,
        source: 'import',
        importOrigin,
        statementType,
        antiDuplicateKey: exactKey,
        importedAt: nowIso,
        fingerprint: canonicalKey,
      };

      created.push(tx);
      createdIdsSet.add(tx.id);
      workingPool.push(tx);
      existingExactKeys.add(exactKey);
      if (isFuture) projectedFutureCount += 1;
    }
  }

  return {
    transactions: created,
    skippedDuplicates,
    projectedFutureCount,
    manualLinksToApply,
    skippedLockedFutureCycles: Array.from(skippedLockedSet).sort(),
    replaceTransactionIds: Array.from(replaceIdsSet),
    reconciledProjectedCount,
    cleanedStaleProjectionsCount,
  };
}

export function buildRecurringDedupKey(
  description: string,
  dueDay: number,
  competencia: string
): string {
  const normDesc = normalizeDescriptionForKey(description);
  const safeDay = String(clampDay(dueDay, 10)).padStart(2, '0');
  return `${normDesc}|${safeDay}|${competencia}`;
}

export function getEffectiveTransactionsForCompetencia(
  db: LocalFinanceDB,
  competencia: string
): FinanceTransaction[] {
  const direct = db.transactions.filter((t) => t.competencia === competencia);
  const existingRuleIds = new Set(
    direct.map((t) => t.recurringRuleId).filter((id): id is string => Boolean(id))
  );

  // Deduplicate materialized non-card bills/Pix against inherited recurring rules by (description + dueDay + cycle)
  const materializedBillKeys = new Set<string>();
  for (const tx of direct) {
    if (tx.kind === 'cartao' || tx.cardName) continue;
    const rawDate = tx.dueDate || tx.purchaseDate || `${competencia}-10`;
    const day = Number.parseInt(rawDate.slice(8, 10), 10) || 10;
    const key = buildRecurringDedupKey(tx.description, day, competencia);
    if (key) materializedBillKeys.add(key);
  }

  const emittedVirtualKeys = new Set<string>();
  const virtualRecurring: FinanceTransaction[] = [];
  for (const rule of db.recurringRules) {
    if (!rule.active) continue;
    if (competencia < rule.startCompetencia) continue;
    if (rule.endCompetencia && competencia > rule.endCompetencia) continue;
    if (rule.skippedCompetencias?.includes(competencia)) continue;
    if (existingRuleIds.has(rule.id)) continue;

    const txDate = clampDateInCompetencia(competencia, rule.dayOfMonth);
    const resolvedDay = Number.parseInt(txDate.slice(8, 10), 10) || rule.dayOfMonth;
    const ruleDedupKey = buildRecurringDedupKey(rule.description, resolvedDay, competencia);
    if (materializedBillKeys.has(ruleDedupKey) || emittedVirtualKeys.has(ruleDedupKey)) continue;
    emittedVirtualKeys.add(ruleDedupKey);

    const inferred = inferCategoryAndSubcategory(rule.description, 'fixo', undefined, db.categories);
    virtualRecurring.push({
      id: `VIRTUAL-${rule.id}-${competencia}`,
      groupId: rule.id,
      kind: 'fixo',
      sheetType: rule.paymentMethod === 'Boleto' ? 'Boleto' : 'Fixo',
      category: rule.category || inferred.category,
      subcategory: rule.subcategory || inferred.subcategory,
      paymentMethod: rule.paymentMethod,
      boletoPixType: rule.paymentMethod === 'Boleto' ? 'Boleto' : 'Pix',
      dueDate: txDate,
      description: rule.description,
      note: rule.note,
      purchaseDate: txDate,
      competencia,
      amount: rule.amount,
      originalAmount: rule.amount,
      paidAmount: 0,
      totalPurchaseAmount: rule.amount,
      installmentNumber: 1,
      totalInstallments: 1,
      isRecurring: true,
      recurringRuleId: rule.id,
      serieRecorrenciaId: rule.id,
      origemLancamento: 'recorrente',
      excludedFromMonthCost: rule.inMonthCostDefault === false ? true : undefined,
      projectedStatus: 'Previsto',
      checked: false,
      source: 'recurring',
    });
  }

  return [...direct, ...virtualRecurring];
}

export function isBillPartOfSeries(db: LocalFinanceDB, tx: FinanceTransaction): boolean {
  if (tx.isRecurring || Boolean(tx.recurringRuleId)) return true;
  if ((tx.totalInstallments || 1) > 1) return true;
  if (tx.groupId) {
    const siblings = db.transactions.filter((item) => item.groupId === tx.groupId);
    if (siblings.length > 1) return true;
  }
  return false;
}

export function getLockedCyclesForBillEdit(
  db: LocalFinanceDB,
  tx: FinanceTransaction,
  scope: BillEditScope,
  targetDueDate?: string
): string[] {
  const affected = new Set<string>();
  if (tx.competencia) affected.add(tx.competencia);

  const normalizedDate = targetDueDate ? normalizeToISODate(targetDueDate) : '';
  const targetComp = normalizedDate ? normalizedDate.slice(0, 7) : tx.competencia;
  if (scope === 'single' && targetComp) {
    affected.add(targetComp);
  }

  const rule = tx.recurringRuleId
    ? db.recurringRules.find((r) => r.id === tx.recurringRuleId)
    : undefined;

  if (scope === 'future' || scope === 'all') {
    for (const item of db.transactions) {
      const sameSeries = tx.recurringRuleId
        ? item.recurringRuleId === tx.recurringRuleId ||
          (Boolean(tx.groupId) && item.groupId === tx.groupId)
        : Boolean(tx.groupId) && item.groupId === tx.groupId;
      if (!sameSeries) continue;
      if (scope === 'future' && item.competencia < tx.competencia) continue;
      affected.add(item.competencia);
    }

    if (rule) {
      const candidateLockedComps = new Set<string>([
        ...Object.keys(db.lockedCycles || {}),
        ...Object.entries(db.monthlyClosings || {})
          .filter(([, rec]) => Boolean(rec?.cycleLocked))
          .map(([comp]) => comp),
      ]);
      for (const comp of candidateLockedComps) {
        if (!isCycleLocked(db, comp)) continue;
        if (comp < rule.startCompetencia) continue;
        if (rule.endCompetencia && comp > rule.endCompetencia) continue;
        if (rule.skippedCompetencias?.includes(comp)) continue;
        if (scope === 'future' && comp < tx.competencia) continue;
        affected.add(comp);
      }
    }
  }

  return Array.from(affected)
    .filter((comp) => isCycleLocked(db, comp))
    .sort((a, b) => a.localeCompare(b));
}

export interface BillOrPixEditResult {
  nextDb: LocalFinanceDB;
  updatedCount: number;
  ruleChanged: boolean;
  blockedCycles: string[];
  preservedLockedCycles: string[];
}

export function applyBillOrPixEdit(
  db: LocalFinanceDB,
  originalTx: FinanceTransaction,
  updates: BillOrPixEditPayload,
  scope: BillEditScope,
  actorEmail?: string
): BillOrPixEditResult {
  const normalizedDate =
    normalizeToISODate(updates.dueDate) ||
    normalizeToISODate(originalTx.dueDate || originalTx.purchaseDate) ||
    getTodayISO();
  const targetCompCheck = normalizedDate.slice(0, 7);

  // Only hard-block if the currently edited cycle (or target cycle for 'single') is locked.
  // For 'future' and 'all', locked cycles in the series are automatically preserved untouched and reported in preservedLockedCycles.
  const directBlocked: string[] = [];
  if (isCycleLocked(db, originalTx.competencia)) {
    directBlocked.push(originalTx.competencia);
  }
  if (scope === 'single' && targetCompCheck !== originalTx.competencia && isCycleLocked(db, targetCompCheck)) {
    directBlocked.push(targetCompCheck);
  }
  if (directBlocked.length > 0) {
    return {
      nextDb: db,
      updatedCount: 0,
      ruleChanged: false,
      blockedCycles: directBlocked,
      preservedLockedCycles: [],
    };
  }

  const preservedLockedCycles =
    scope === 'future' || scope === 'all'
      ? getLockedCyclesForBillEdit(db, originalTx, scope, normalizedDate).filter(
          (c) => c !== originalTx.competencia
        )
      : [];

  const cleanDescription = updates.description.trim();
  const safeAmount = Number(Math.max(0.01, updates.amount).toFixed(2));
  const rawNote = updates.note?.trim() || '';
  const shouldAppendRecurringChangeLog =
    (scope === 'future' || scope === 'all') &&
    (isBillPartOfSeries(db, originalTx) || updates.isRecurring);
  const todayBR = formatISOToBR(getTodayISO());
  const changeLogEntry = shouldAppendRecurringChangeLog
    ? `Alterado em ${todayBR}: de ${formatBRL(originalTx.amount)} para ${formatBRL(safeAmount)}`
    : '';
  const cleanNote = changeLogEntry
    ? rawNote.includes(changeLogEntry)
      ? rawNote
      : rawNote
        ? `${rawNote} · ${changeLogEntry}`
        : changeLogEntry
    : rawNote || undefined;
  const paymentMethod: BillPaymentMethod = updates.boletoPixType === 'Boleto' ? 'Boleto' : 'Pix';
  const targetCompetencia = normalizedDate.slice(0, 7);
  const targetDay = clampDay(Number.parseInt(normalizedDate.slice(8, 10), 10) || 10, 10);
  const baseSheetType: SheetExpenseType =
    paymentMethod === 'Boleto' ? 'Boleto' : updates.isRecurring ? 'Fixo' : 'Variável';

  const buildUpdatedTx = (
    base: FinanceTransaction,
    opts: {
      id?: string;
      competencia: string;
      dueDate: string;
      isRecurring: boolean;
      recurringRuleId?: string;
      groupId?: string;
      source?: FinanceTransaction['source'];
      excecaoManual?: boolean;
    }
  ): FinanceTransaction => {
    const nextGroupId = opts.groupId ?? base.groupId;
    const nextSheetType: SheetExpenseType =
      paymentMethod === 'Boleto' ? 'Boleto' : opts.isRecurring ? 'Fixo' : 'Variável';
    const nextTotalPurchase =
      (base.totalInstallments || 1) > 1
        ? Number((safeAmount * base.totalInstallments).toFixed(2))
        : safeAmount;
    const effectiveSeriesId = opts.recurringRuleId || base.serieRecorrenciaId;
    return {
      ...base,
      id: opts.id ?? base.id,
      groupId: nextGroupId,
      sheetType: nextSheetType,
      category: updates.category,
      subcategory: updates.subcategory,
      paymentMethod,
      boletoPixType: updates.boletoPixType,
      dueDate: opts.dueDate,
      purchaseDate: opts.dueDate,
      competencia: opts.competencia,
      description: cleanDescription,
      note: cleanNote,
      amount: safeAmount,
      originalAmount:
        base.originalAmount !== undefined
          ? base.originalAmount
          : Math.abs(safeAmount - base.amount) > 0.005 &&
              (base.isRecurring ||
                Boolean(base.recurringRuleId) ||
                base.projectedStatus === 'Previsto' ||
                (base.totalInstallments || 1) > 1)
            ? Number(base.amount.toFixed(2))
            : undefined,
      paidAmount: base.checked ? safeAmount : 0,
      totalPurchaseAmount: nextTotalPurchase,
      isRecurring: opts.isRecurring,
      recurringRuleId: opts.recurringRuleId,
      serieRecorrenciaId: effectiveSeriesId,
      excecaoManual: opts.excecaoManual !== undefined ? opts.excecaoManual : base.excecaoManual,
      origemLancamento: opts.isRecurring ? 'recorrente' : base.origemLancamento || 'manual',
      source: opts.source ?? base.source,
      createdBy: base.createdBy || actorEmail,
      fingerprint: buildCanonicalKey({
        cardName: paymentMethod,
        competencia: opts.competencia,
        description: cleanDescription,
        installmentNumber: base.installmentNumber || 1,
        totalInstallments: base.totalInstallments || 1,
        amount: safeAmount,
      }),
    };
  };

  let nextTransactions = [...db.transactions];
  let nextRules = [...db.recurringRules];
  let updatedCount = 0;
  let ruleChanged = false;
  const isVirtual = originalTx.id.startsWith('VIRTUAL-');

  if (scope === 'single') {
    const movedMonth = targetCompetencia !== originalTx.competencia;
    const hadRuleId = originalTx.recurringRuleId;

    if (hadRuleId) {
      const detachFromRule = !updates.isRecurring || movedMonth;
      if (detachFromRule) {
        nextRules = nextRules.map((rule) =>
          rule.id === hadRuleId
            ? {
                ...rule,
                skippedCompetencias: Array.from(
                  new Set([...(rule.skippedCompetencias || []), originalTx.competencia])
                ),
              }
            : rule
        );
        ruleChanged = true;
      }

      const updatedSingle = buildUpdatedTx(originalTx, {
        id: isVirtual ? generateId('FIX') : originalTx.id,
        competencia: targetCompetencia,
        dueDate: normalizedDate,
        isRecurring: detachFromRule ? false : updates.isRecurring,
        recurringRuleId: detachFromRule ? undefined : hadRuleId,
        source: detachFromRule ? 'manual' : 'recurring',
        excecaoManual: true,
      });

      if (isVirtual) {
        nextTransactions.push(updatedSingle);
      } else {
        nextTransactions = nextTransactions.map((item) =>
          item.id === originalTx.id ? updatedSingle : item
        );
      }
      updatedCount = 1;
    } else if (updates.isRecurring) {
      const newRuleId = generateId('REC');
      const newRule: RecurringExpenseRule = {
        id: newRuleId,
        description: cleanDescription,
        paymentMethod,
        category: updates.category,
        subcategory: updates.subcategory,
        note: cleanNote,
        amount: safeAmount,
        dayOfMonth: targetDay,
        startCompetencia: targetCompetencia,
        active: true,
        skippedCompetencias: [],
      };
      nextRules.push(newRule);
      ruleChanged = true;

      const updatedSingle = buildUpdatedTx(originalTx, {
        id: isVirtual ? generateId('FIX') : originalTx.id,
        competencia: targetCompetencia,
        dueDate: normalizedDate,
        isRecurring: true,
        recurringRuleId: newRuleId,
        groupId: newRuleId,
        source: 'recurring',
      });
      if (isVirtual) {
        nextTransactions.push(updatedSingle);
      } else {
        nextTransactions = nextTransactions.map((item) =>
          item.id === originalTx.id ? updatedSingle : item
        );
      }
      updatedCount = 1;
    } else {
      const updatedSingle = buildUpdatedTx(originalTx, {
        competencia: targetCompetencia,
        dueDate: normalizedDate,
        isRecurring: false,
        recurringRuleId: undefined,
      });
      nextTransactions = nextTransactions.map((item) =>
        item.id === originalTx.id ? updatedSingle : item
      );
      updatedCount = 1;
    }
  } else if (scope === 'future') {
    const anchorComp = originalTx.competencia;
    const prevComp = addMonthsToCompetencia(anchorComp, -1);

    if (originalTx.recurringRuleId) {
      const existingRule = nextRules.find((r) => r.id === originalTx.recurringRuleId);

      if (updates.isRecurring) {
        let targetRuleId = originalTx.recurringRuleId;

        if (existingRule && existingRule.startCompetencia < anchorComp) {
          const newRuleId = generateId('REC');
          const inheritedSkips = (existingRule.skippedCompetencias || []).filter(
            (c) => c >= anchorComp
          );
          const historicalSkips = (existingRule.skippedCompetencias || []).filter(
            (c) => c < anchorComp
          );
          const newRule: RecurringExpenseRule = {
            id: newRuleId,
            description: cleanDescription,
            paymentMethod,
            category: updates.category,
            subcategory: updates.subcategory,
            note: cleanNote,
            amount: safeAmount,
            dayOfMonth: targetDay,
            startCompetencia: anchorComp,
            endCompetencia: existingRule.endCompetencia,
            active: true,
            skippedCompetencias: inheritedSkips,
          };
          nextRules = nextRules.map((r) =>
            r.id === existingRule.id
              ? {
                  ...r,
                  endCompetencia: prevComp,
                  skippedCompetencias: historicalSkips,
                }
              : r
          );
          nextRules.push(newRule);
          targetRuleId = newRuleId;
          ruleChanged = true;
        } else if (existingRule) {
          nextRules = nextRules.map((r) =>
            r.id === existingRule.id
              ? {
                  ...r,
                  description: cleanDescription,
                  paymentMethod,
                  category: updates.category,
                  subcategory: updates.subcategory,
                  note: cleanNote,
                  amount: safeAmount,
                  dayOfMonth: targetDay,
                  active: true,
                }
              : r
          );
          ruleChanged = true;
        } else {
          const newRule: RecurringExpenseRule = {
            id: targetRuleId,
            description: cleanDescription,
            paymentMethod,
            category: updates.category,
            subcategory: updates.subcategory,
            note: cleanNote,
            amount: safeAmount,
            dayOfMonth: targetDay,
            startCompetencia: anchorComp,
            active: true,
            skippedCompetencias: [],
          };
          nextRules.push(newRule);
          ruleChanged = true;
        }

        nextTransactions = nextTransactions.map((item) => {
          if (
            item.recurringRuleId === originalTx.recurringRuleId &&
            item.competencia >= anchorComp &&
            !isCycleLocked(db, item.competencia)
          ) {
            updatedCount += 1;
            const d = clampDateInCompetencia(item.competencia, targetDay);
            return buildUpdatedTx(item, {
              competencia: item.competencia,
              dueDate: d,
              isRecurring: true,
              recurringRuleId: targetRuleId,
              groupId: targetRuleId,
              source: 'recurring',
              excecaoManual: false,
            });
          }
          return item;
        });

        if (isVirtual) {
          const d = clampDateInCompetencia(anchorComp, targetDay);
          nextTransactions.push(
            buildUpdatedTx(originalTx, {
              id: generateId('FIX'),
              competencia: anchorComp,
              dueDate: d,
              isRecurring: true,
              recurringRuleId: targetRuleId,
              groupId: targetRuleId,
              source: 'recurring',
            })
          );
          updatedCount += 1;
        }
      } else {
        // User unchecked "Recorrente mensal" from this month onward
        if (existingRule) {
          nextRules = nextRules.map((r) =>
            r.id === existingRule.id
              ? existingRule.startCompetencia < anchorComp
                ? { ...r, endCompetencia: prevComp }
                : { ...r, active: false }
              : r
          );
          ruleChanged = true;
        }

        nextTransactions = nextTransactions.map((item) => {
          const sameSeries =
            item.recurringRuleId === originalTx.recurringRuleId ||
            (Boolean(originalTx.serieRecorrenciaId) &&
              item.serieRecorrenciaId === originalTx.serieRecorrenciaId);
          if (sameSeries && item.competencia >= anchorComp && !isCycleLocked(db, item.competencia)) {
            updatedCount += 1;
            const d = clampDateInCompetencia(item.competencia, targetDay);
            return buildUpdatedTx(item, {
              competencia: item.competencia,
              dueDate: d,
              isRecurring: false,
              recurringRuleId: undefined,
              source: 'manual',
            });
          }
          return item;
        });

        if (isVirtual) {
          const d = clampDateInCompetencia(anchorComp, targetDay);
          nextTransactions.push(
            buildUpdatedTx(originalTx, {
              id: generateId('FIX'),
              competencia: anchorComp,
              dueDate: d,
              isRecurring: false,
              recurringRuleId: undefined,
              source: 'manual',
            })
          );
          updatedCount += 1;
        }
      }
    } else {
      // Non-recurring series matched by groupId (this month and future)
      let createdRuleId: string | undefined;
      if (updates.isRecurring) {
        createdRuleId = generateId('REC');
        nextRules.push({
          id: createdRuleId,
          description: cleanDescription,
          paymentMethod,
          category: updates.category,
          subcategory: updates.subcategory,
          note: cleanNote,
          amount: safeAmount,
          dayOfMonth: targetDay,
          startCompetencia: anchorComp,
          active: true,
          skippedCompetencias: [],
        });
        ruleChanged = true;
      }

      nextTransactions = nextTransactions.map((item) => {
        if (
          item.groupId === originalTx.groupId &&
          item.competencia >= anchorComp &&
          !isCycleLocked(db, item.competencia)
        ) {
          updatedCount += 1;
          const d = clampDateInCompetencia(item.competencia, targetDay);
          return buildUpdatedTx(item, {
            competencia: item.competencia,
            dueDate: d,
            isRecurring: Boolean(createdRuleId),
            recurringRuleId: createdRuleId,
            groupId: createdRuleId ?? item.groupId,
            source: createdRuleId ? 'recurring' : item.source,
          });
        }
        return item;
      });
    }
  } else {
    // scope === 'all' (Todos os meses: histórico e futuros, sem reabrir Travado)
    const seriesId = originalTx.recurringRuleId || originalTx.serieRecorrenciaId;
    if (seriesId) {
      const existingRule = nextRules.find((r) => r.id === seriesId);
      if (updates.isRecurring) {
        if (existingRule) {
          nextRules = nextRules.map((r) =>
            r.id === existingRule.id
              ? {
                  ...r,
                  description: cleanDescription,
                  paymentMethod,
                  category: updates.category,
                  subcategory: updates.subcategory,
                  note: cleanNote,
                  amount: safeAmount,
                  dayOfMonth: targetDay,
                  active: true,
                }
              : r
          );
          ruleChanged = true;
        } else {
          nextRules.push({
            id: seriesId,
            description: cleanDescription,
            paymentMethod,
            category: updates.category,
            subcategory: updates.subcategory,
            note: cleanNote,
            amount: safeAmount,
            dayOfMonth: targetDay,
            startCompetencia: originalTx.competencia,
            active: true,
            skippedCompetencias: [],
          });
          ruleChanged = true;
        }

        nextTransactions = nextTransactions.map((item) => {
          const sameSeries =
            item.recurringRuleId === seriesId || item.serieRecorrenciaId === seriesId;
          if (sameSeries && !isCycleLocked(db, item.competencia)) {
            updatedCount += 1;
            const d = clampDateInCompetencia(item.competencia, targetDay);
            return buildUpdatedTx(item, {
              competencia: item.competencia,
              dueDate: d,
              isRecurring: true,
              recurringRuleId: seriesId,
              source: 'recurring',
              excecaoManual: false,
            });
          }
          return item;
        });

        if (isVirtual) {
          const d = clampDateInCompetencia(originalTx.competencia, targetDay);
          nextTransactions.push(
            buildUpdatedTx(originalTx, {
              id: generateId('FIX'),
              competencia: originalTx.competencia,
              dueDate: d,
              isRecurring: true,
              recurringRuleId: seriesId,
              source: 'recurring',
            })
          );
          updatedCount += 1;
        }
      } else {
        if (existingRule) {
          nextRules = nextRules.map((r) =>
            r.id === existingRule.id ? { ...r, active: false } : r
          );
          ruleChanged = true;
        }

        nextTransactions = nextTransactions.map((item) => {
          const sameSeries =
            item.recurringRuleId === seriesId || item.serieRecorrenciaId === seriesId;
          if (sameSeries && !isCycleLocked(db, item.competencia)) {
            updatedCount += 1;
            const d = clampDateInCompetencia(item.competencia, targetDay);
            return buildUpdatedTx(item, {
              competencia: item.competencia,
              dueDate: d,
              isRecurring: false,
              recurringRuleId: undefined,
              source: 'manual',
            });
          }
          return item;
        });

        if (isVirtual) {
          const d = clampDateInCompetencia(originalTx.competencia, targetDay);
          nextTransactions.push(
            buildUpdatedTx(originalTx, {
              id: generateId('FIX'),
              competencia: originalTx.competencia,
              dueDate: d,
              isRecurring: false,
              recurringRuleId: undefined,
              source: 'manual',
            })
          );
          updatedCount += 1;
        }
      }
    } else {
      // Non-recurring series matched by groupId (all months)
      const seriesItems = nextTransactions.filter((item) => item.groupId === originalTx.groupId);
      const minComp =
        seriesItems.map((i) => i.competencia).sort((a, b) => a.localeCompare(b))[0] ||
        originalTx.competencia;

      let createdRuleId: string | undefined;
      if (updates.isRecurring) {
        createdRuleId = generateId('REC');
        nextRules.push({
          id: createdRuleId,
          description: cleanDescription,
          paymentMethod,
          category: updates.category,
          subcategory: updates.subcategory,
          note: cleanNote,
          amount: safeAmount,
          dayOfMonth: targetDay,
          startCompetencia: minComp,
          active: true,
          skippedCompetencias: [],
        });
        ruleChanged = true;
      }

      nextTransactions = nextTransactions.map((item) => {
        if (item.groupId === originalTx.groupId && !isCycleLocked(db, item.competencia)) {
          updatedCount += 1;
          const d = clampDateInCompetencia(item.competencia, targetDay);
          return buildUpdatedTx(item, {
            competencia: item.competencia,
            dueDate: d,
            isRecurring: Boolean(createdRuleId),
            recurringRuleId: createdRuleId,
            groupId: createdRuleId ?? item.groupId,
            source: createdRuleId ? 'recurring' : item.source,
          });
        }
        return item;
      });
    }
  }

  // Keep reference to baseSheetType unused lint-free (handled inside buildUpdatedTx)
  void baseSheetType;

  return {
    nextDb: {
      ...db,
      transactions: nextTransactions,
      recurringRules: nextRules,
    },
    updatedCount: Math.max(1, updatedCount),
    ruleChanged,
    blockedCycles: [],
    preservedLockedCycles,
  };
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

export interface CycleBillsOriginBreakdown {
  competencia: string;
  items: FinanceTransaction[];
  avulsosMesTotal: number;
  avulsosMesCount: number;
  recorrentesHerdadosTotal: number;
  recorrentesHerdadosCount: number;
  recorrentesConfirmadosTotal: number;
  recorrentesConfirmadosCount: number;
  total: number;
  paid: number;
  pending: number;
  originSummaryText: string;
}

/**
 * Single unified engine for "Boletos / Pix / Fixos" per cycle.
 * Shared by BoletosPixTab, FechamentoConfigTab, computeMonthTotals and Restock Ceiling
 * so totals match down to the exact cent across all tabs and expose exact origin breakdown.
 */
export function computeCycleBillsBreakdown(
  db: LocalFinanceDB,
  competencia: string
): CycleBillsOriginBreakdown {
  const items = getEffectiveTransactionsForCompetencia(db, competencia)
    .filter((tx) => tx.kind !== 'cartao' && !tx.cardName)
    .sort((a, b) => {
      const dA = a.dueDate || a.purchaseDate;
      const dB = b.dueDate || b.purchaseDate;
      return dA.localeCompare(dB);
    });

  let avulsosMesTotal = 0;
  let avulsosMesCount = 0;
  let recorrentesHerdadosTotal = 0;
  let recorrentesHerdadosCount = 0;
  let recorrentesConfirmadosTotal = 0;
  let recorrentesConfirmadosCount = 0;
  let paid = 0;

  for (const tx of items) {
    if (classifyTransactionFlow(tx, competencia).isNaoSaida) continue;
    if (isPartnerAdvanceTransaction(tx)) continue;
    const val = Number(tx.amount) || 0;
    if (tx.checked) {
      paid += tx.paidAmount && tx.paidAmount > 0 ? tx.paidAmount : val;
    }
    if (tx.isRecurring && tx.id.startsWith('VIRTUAL-')) {
      recorrentesHerdadosTotal += val;
      recorrentesHerdadosCount += 1;
    } else if (tx.isRecurring) {
      recorrentesConfirmadosTotal += val;
      recorrentesConfirmadosCount += 1;
    } else {
      avulsosMesTotal += val;
      avulsosMesCount += 1;
    }
  }

  const total = Number(
    (avulsosMesTotal + recorrentesHerdadosTotal + recorrentesConfirmadosTotal).toFixed(2)
  );
  const safePaid = Number(paid.toFixed(2));
  const pending = Number(Math.max(0, total - safePaid).toFixed(2));

  const parts: string[] = [];
  if (avulsosMesCount > 0) {
    parts.push(`${avulsosMesCount} do mês (${formatBRL(avulsosMesTotal)})`);
  }
  if (recorrentesConfirmadosCount > 0) {
    parts.push(
      `${recorrentesConfirmadosCount} recorrente(s) salvo(s) (${formatBRL(recorrentesConfirmadosTotal)})`
    );
  }
  if (recorrentesHerdadosCount > 0) {
    parts.push(
      `${recorrentesHerdadosCount} recorrente(s) herdado(s) (${formatBRL(recorrentesHerdadosTotal)})`
    );
  }

  return {
    competencia,
    items,
    avulsosMesTotal: Number(avulsosMesTotal.toFixed(2)),
    avulsosMesCount,
    recorrentesHerdadosTotal: Number(recorrentesHerdadosTotal.toFixed(2)),
    recorrentesHerdadosCount,
    recorrentesConfirmadosTotal: Number(recorrentesConfirmadosTotal.toFixed(2)),
    recorrentesConfirmadosCount,
    total,
    paid: safePaid,
    pending,
    originSummaryText:
      parts.length > 0 ? parts.join(' + ') : 'Nenhum boleto, Pix ou recorrente neste ciclo',
  };
}

export interface MonthTotals {
  competencia: string;
  salesCompetencia: string; // Previous month whose sales pay this cycle (ex: Nov/2026 -> Dez/2026)
  faturamento: number; // Líquido recebido no extrato no ciclo
  atacadaoTotal: number;
  interTotal: number;
  mainCardsTotal: number; // Atacadão + Inter
  evandroCardTotal: number; // Separate operational subtotal (excludes partner advances)
  evandroFuelTotal: number; // Cartão Evandro -> Combustível
  evandroSporadicTotal: number; // Cartão Evandro -> Compras Esporádicas
  totalCartoes: number; // Atacadão + Inter + Evandro (apenas operacional)
  combustivelTotal: number; // Combustível fora do Cartão Evandro (Pix/Débito/Dinheiro/outros)
  allFuelTotal: number; // Combustível total (avulso + Cartão Evandro Combustível)
  fixosChecklistTotal: number;
  zeuMonitoringFixed: number;
  extraBillsTotal: number;
  fixosOutrosTotal: number;
  boletosPixFixosTotal: number; // Unified total matching BoletosPixTab 100% (operacional)
  boletosOriginBreakdown: CycleBillsOriginBreakdown;
  custoOperacionalSaidas: number; // Saídas operacionais reais (exclui Não saída e Adiantamentos_Socio_Ciclo)
  adiantamentosSocioCiclo: number; // Adiantamentos / retiradas de sócio (deduzidos somente após 30%)
  totalSaidasComAdiantamentos: number; // Informativo: operacional + adiantamentos de sócio
  totalContasPagarSemZeu: number;
  totalContasPagar: number; // Igual a custoOperacionalSaidas (usado no Liquido_Total)
  totalPago: number;
  faltaPagar: number;
  totalPagoSemZeu: number;
  faltaPagarSemZeu: number;
  // Cash Coverage Thermometer & Zeu Portfolio
  zeuRecoveredMonthTotal: number; // 100% Bruto recuperado no mês (referência)
  zeuNetCash80: number; // Referência informativa: 50% Reposição + 30% Sobra (NÃO deduzido das Entradas)
  zeuPendingPortfolioTotal: number; // Saldo pendente de cobrança (não entra no rateio)
  zeuPendingCount: number;
  cashAvailableForCycle: number; // Entradas Brutas 100% (inclui Zeu bruto sem desconto de 20% nas Entradas)
  faltaCobrirCaixa: number; // Quanto ainda falta de caixa para cobrir 100% do ciclo
  sobraCoberturaCaixa: number; // Excedente de caixa acima dos compromissos do ciclo
  cashCoveragePct: number; // 0..100
  saldoLivre: number;
  itemCount: number;
}

export function computeMonthTotals(db: LocalFinanceDB, competencia: string): MonthTotals {
  const txs = getEffectiveTransactionsForCompetencia(db, competencia);
  const billsBreakdown = computeCycleBillsBreakdown(db, competencia);
  const faturamento = getMonthRevenueTotal(db, competencia);
  const savedClosing = db.monthlyClosings[competencia];
  const salesCompetencia =
    savedClosing?.salesCompetencia || addMonthsToCompetencia(competencia, -1);

  let atacadaoTotal = 0;
  let interTotal = 0;
  let evandroCardTotal = 0;
  let otherConsolidatedCardsTotal = 0;
  let otherSeparateCardsTotal = 0;
  let evandroFuelTotal = 0;
  let evandroSporadicTotal = 0;
  let cardsPaidTotal = 0;

  let combustivelAvulsoTotal = 0;
  let zeuMonitoringFixed = 0;
  let adiantamentosSocioCiclo = 0;

  const cardsByName = new Map(getAllCards(db).map((c) => [c.name, c]));

  for (const tx of txs) {
    if (classifyTransactionFlow(tx, competencia).isNaoSaida) continue;
    const val = Number(tx.amount) || 0;
    const paidVal = tx.checked ? (tx.paidAmount && tx.paidAmount > 0 ? tx.paidAmount : val) : 0;

    // Separate Adiantamentos_Socio_Ciclo from Custo_Operacional_Saidas (deducted ONLY after 30%!)
    if (isPartnerAdvanceTransaction(tx)) {
      adiantamentosSocioCiclo += val;
      continue;
    }

    if (tx.kind === 'cartao' || Boolean(tx.cardName)) {
      cardsPaidTotal += paidVal;
      if (tx.cardName === 'Cartão Atacadão') {
        atacadaoTotal += val;
      } else if (tx.cardName === 'Banco Inter') {
        interTotal += val;
      } else if (tx.cardName === 'Cartão Evandro') {
        evandroCardTotal += val;
        if (classifyEvandroCardTx(tx) === 'combustivel') {
          evandroFuelTotal += val;
        } else {
          evandroSporadicTotal += val;
        }
      } else if (tx.cardName) {
        const cfg = cardsByName.get(tx.cardName);
        if (cfg?.mode === 'separado') {
          otherSeparateCardsTotal += val;
        } else {
          otherConsolidatedCardsTotal += val;
        }
      } else {
        interTotal += val;
      }
    } else {
      // Non-card operational item (already included inside billsBreakdown.total — do NOT double-count!)
      if (
        tx.kind === 'combustivel' ||
        getTransactionCategory(tx) === 'Combustível e Deslocamento'
      ) {
        combustivelAvulsoTotal += val;
      }
      if (
        tx.tipoLinhaZeu === 'fixo_mensal' ||
        /monitoramento|pr[oó][\s-]?labore\s+zeu|zeu\s*[—–-]\s*fixo/i.test(tx.description)
      ) {
        zeuMonitoringFixed += val;
      }
    }
  }

  const mainCardsTotal = Number(
    (atacadaoTotal + interTotal + otherConsolidatedCardsTotal).toFixed(2)
  );
  const totalCartoes = Number(
    (mainCardsTotal + evandroCardTotal + otherSeparateCardsTotal).toFixed(2)
  );
  const boletosPixFixosTotal = billsBreakdown.total;
  const fixosOutrosTotal = Number(
    Math.max(0, boletosPixFixosTotal - zeuMonitoringFixed - combustivelAvulsoTotal).toFixed(2)
  );

  // Custo_Operacional_Saidas = Cartões operacionais + Boletos/Pix/Fixos operacionais (sem Não saída e sem Adiantamentos de Sócio)
  const custoOperacionalSaidas = Number((totalCartoes + boletosPixFixosTotal).toFixed(2));
  const safeAdiantamentosSocio = Number(adiantamentosSocioCiclo.toFixed(2));
  const totalSaidasComAdiantamentos = Number(
    (custoOperacionalSaidas + safeAdiantamentosSocio).toFixed(2)
  );
  const totalContasPagar = custoOperacionalSaidas;
  const totalContasPagarSemZeu = Number(
    Math.max(0, totalContasPagar - zeuMonitoringFixed).toFixed(2)
  );

  const totalPago = Number((cardsPaidTotal + billsBreakdown.paid).toFixed(2));
  const zeuMonitoringPaid = billsBreakdown.items
    .filter(
      (tx) =>
        tx.checked &&
        !isPartnerAdvanceTransaction(tx) &&
        (tx.tipoLinhaZeu === 'fixo_mensal' ||
          /monitoramento|pr[oó][\s-]?labore\s+zeu|zeu\s*[—–-]\s*fixo/i.test(tx.description))
    )
    .reduce((acc, tx) => acc + (tx.paidAmount && tx.paidAmount > 0 ? tx.paidAmount : tx.amount), 0);
  const totalPagoSemZeu = Number(Math.max(0, totalPago - zeuMonitoringPaid).toFixed(2));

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

  // Canonical Source of Entradas: 100% gross of channels (NEVER subtract 20% of Zeu inside Entradas!)
  const effectiveNetReceived = faturamento > 0 ? faturamento : savedClosing?.netReceived || 0;
  const otherReceiptsTotal = Number((savedClosing?.otherReceiptsTotal || 0).toFixed(2));
  const cashAvailableForCycle = Number(
    (effectiveNetReceived + otherReceiptsTotal + zeuRecoveredMonthTotal).toFixed(2)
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
  const allFuelTotal = Number((combustivelAvulsoTotal + evandroFuelTotal).toFixed(2));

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
    combustivelTotal: Number(combustivelAvulsoTotal.toFixed(2)),
    allFuelTotal,
    fixosChecklistTotal: Number(
      (billsBreakdown.recorrentesHerdadosTotal + billsBreakdown.recorrentesConfirmadosTotal).toFixed(
        2
      )
    ),
    zeuMonitoringFixed: Number(zeuMonitoringFixed.toFixed(2)),
    extraBillsTotal: billsBreakdown.avulsosMesTotal,
    fixosOutrosTotal,
    boletosPixFixosTotal,
    boletosOriginBreakdown: billsBreakdown,
    custoOperacionalSaidas,
    adiantamentosSocioCiclo: safeAdiantamentosSocio,
    totalSaidasComAdiantamentos,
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

/**
 * Reconciles Bloco Zeu between Entradas (100% gross + 50/20/30 reference) and Saídas
 * (`repasseZeuId` lines: `comissao_20` and `fixo_mensal`).
 * When a Saída line has `overrideManual === true`, its manual value is NEVER overwritten;
 * instead `hasManualOverrideDivergence` is exposed so Fechamento displays the exact divergence badge.
 */
export function computeCycleZeuReconciliation(
  db: LocalFinanceDB,
  competencia: string,
  zeuGrossOverride?: number
): CycleZeuReconciliation {
  const inter = computeInterCashSummary(db, competencia);
  const zeuGrossEntradas = Number(
    Math.max(0, zeuGrossOverride ?? inter.zeuGrossToInter).toFixed(2)
  );
  const refSplit = computeZeuRecoverySplit(zeuGrossEntradas);
  const txs = getEffectiveTransactionsForCompetencia(db, competencia).filter(
    (tx) => !classifyTransactionFlow(tx, competencia).isNaoSaida
  );

  const commissionTxs = txs.filter((tx) => inferZeuLineType(tx) === 'comissao_20');
  const fixedTxs = txs.filter((tx) => inferZeuLineType(tx) === 'fixo_mensal');

  const confirmedCommissionTx = commissionTxs[0];
  const confirmedFixedTx = fixedTxs[0];
  const confirmedCommissionAmount = Number(
    commissionTxs.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0).toFixed(2)
  );
  const confirmedFixedAmount = Number(
    fixedTxs.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0).toFixed(2)
  );

  const hasManualOverride = commissionTxs.some((tx) => Boolean(tx.overrideManual));
  const commissionDivergenceBRL = Number(
    (confirmedCommissionAmount - refSplit.zeuCommission20).toFixed(2)
  );
  const hasManualOverrideDivergence =
    hasManualOverride && Math.abs(commissionDivergenceBRL) > 0.01;

  return {
    competencia,
    zeuGrossEntradas,
    suggestedCommission20: refSplit.zeuCommission20,
    restock50Ref: refSplit.restock50,
    surplus30Ref: refSplit.surplus30,
    confirmedCommissionTx,
    confirmedCommissionAmount,
    confirmedFixedTx,
    confirmedFixedAmount,
    hasManualOverride,
    hasManualOverrideDivergence,
    commissionDivergenceBRL,
  };
}

/**
 * Updates the Zeu 20% commission line in Saídas when Entradas changes,
 * STRICTLY respecting `overrideManual === true` (never overwrites manual edits)
 * and locked cycles (`Travado`).
 */
export function syncZeuCommissionSaida(
  db: LocalFinanceDB,
  competencia: string,
  zeuGrossEntradas: number,
  actorEmail?: string
): {
  nextDb: LocalFinanceDB;
  updated: boolean;
  preservedManualOverride: boolean;
  divergenceBRL: number;
} {
  if (isCycleLocked(db, competencia)) {
    return { nextDb: db, updated: false, preservedManualOverride: false, divergenceBRL: 0 };
  }
  const suggested = computeZeuRecoverySplit(zeuGrossEntradas).zeuCommission20;
  const repasseZeuId = `ZEU-${competencia}`;
  const existingIdx = db.transactions.findIndex(
    (tx) =>
      tx.competencia === competencia &&
      !tx.id.startsWith('VIRTUAL-') &&
      inferZeuLineType(tx) === 'comissao_20'
  );

  if (existingIdx >= 0) {
    const existing = db.transactions[existingIdx];
    const diff = Number((existing.amount - suggested).toFixed(2));
    if (existing.overrideManual) {
      return {
        nextDb: db,
        updated: false,
        preservedManualOverride: true,
        divergenceBRL: diff,
      };
    }
    if (Math.abs(diff) <= 0.005) {
      return { nextDb: db, updated: false, preservedManualOverride: false, divergenceBRL: 0 };
    }
    const nextTransactions = db.transactions.map((tx, idx) =>
      idx === existingIdx
        ? {
            ...tx,
            amount: suggested,
            totalPurchaseAmount: suggested,
            paidAmount: tx.checked ? suggested : 0,
            repasseZeuId: tx.repasseZeuId || repasseZeuId,
            tipoLinhaZeu: 'comissao_20' as const,
          }
        : tx
    );
    return {
      nextDb: { ...db, transactions: nextTransactions },
      updated: true,
      preservedManualOverride: false,
      divergenceBRL: 0,
    };
  }

  if (suggested <= 0) {
    return { nextDb: db, updated: false, preservedManualOverride: false, divergenceBRL: 0 };
  }

  const dueDate = clampDateInCompetencia(competencia, 12);
  const newTx: FinanceTransaction = {
    id: generateId('ZEU'),
    groupId: repasseZeuId,
    kind: 'fixo',
    sheetType: 'Variável',
    category: 'Retiradas e Acertos',
    subcategory: 'Comissão Zeu',
    paymentMethod: 'Pix',
    boletoPixType: 'Pix',
    dueDate,
    purchaseDate: dueDate,
    competencia,
    description: 'Zeu — Comissão 20%',
    amount: suggested,
    paidAmount: 0,
    totalPurchaseAmount: suggested,
    installmentNumber: 1,
    totalInstallments: 1,
    isRecurring: false,
    repasseZeuId,
    tipoLinhaZeu: 'comissao_20',
    overrideManual: false,
    checked: false,
    source: 'manual',
    origemLancamento: 'manual',
    createdBy: actorEmail || db.masterEmail,
    antiDuplicateKey: buildZeuAntiDuplicateKey(competencia, repasseZeuId, 'comissao_20'),
  };

  return {
    nextDb: { ...db, transactions: [...db.transactions, newTx] },
    updated: true,
    preservedManualOverride: false,
    divergenceBRL: 0,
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

// ============================================================
// CHECKPOINTS, TETO DE REPOSIÇÃO, ANTI-DUPLICIDADE, VENCIMENTOS E MIGRAÇÃO SEGURA
// ============================================================

export function getCategories(db: LocalFinanceDB): CategoryConfig[] {
  return Array.isArray(db.categories) && db.categories.length > 0
    ? db.categories
    : DEFAULT_CATEGORIES;
}

export function doesTransactionConsumeRestockCeiling(
  tx: FinanceTransaction,
  categories: CategoryConfig[]
): boolean {
  const txCat = getTransactionCategory(tx).trim().toLowerCase();
  const matched = categories.find((c) => c.name.trim().toLowerCase() === txCat);
  if (matched) {
    return Boolean(matched.consumesRestockCeiling);
  }
  return txCat === 'compras de reposição';
}

export function getCheckpointsForCompetencia(
  db: LocalFinanceDB,
  competencia: string
): CashflowCheckpoint[] {
  return (db.checkpoints || [])
    .filter((cp) => cp.competencia === competencia)
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
}

export function getLatestCheckpointForCompetencia(
  db: LocalFinanceDB,
  competencia: string
): CashflowCheckpoint | null {
  const list = getCheckpointsForCompetencia(db, competencia);
  return list.length > 0 ? list[0] : null;
}

export function createCashflowCheckpoint(params: {
  competencia: string;
  grossSalesShoppbud: number;
  availableShoppbud: number;
  pagbankBalance: number;
  recordedAt?: string;
  recordedBy?: string;
}): CashflowCheckpoint {
  const gross = Math.max(0, Number(params.grossSalesShoppbud) || 0);
  const avail = Math.max(0, Number(params.availableShoppbud) || 0);
  const pagbank = Math.max(0, Number(params.pagbankBalance) || 0);
  const totalNetCycle = Number((avail + pagbank).toFixed(2));
  // CRITICAL: Retenção Shoppbud (%) = 1 - (Disponível Shoppbud / Venda Bruta Shoppbud), sem misturar PagBank nem Zeu!
  const retentionAmount = Number(Math.max(0, gross - avail).toFixed(2));
  const retentionPct =
    gross > 0 ? Number(((1 - avail / gross) * 100).toFixed(2)) : 0;

  return {
    id: generateId('CHK'),
    competencia: params.competencia,
    recordedAt: params.recordedAt || new Date().toISOString(),
    grossSalesShoppbud: Number(gross.toFixed(2)),
    availableShoppbud: Number(avail.toFixed(2)),
    pagbankBalance: Number(pagbank.toFixed(2)),
    totalNetCycle,
    retentionAmount,
    retentionPct,
    recordedBy: params.recordedBy,
  };
}

// ============================================================
// BANCO INTER TRANSFERS LEDGER, SHOPPBUD DROP ALERT & EVOLUTION
// ============================================================

export function getInterTransfersForCompetencia(
  db: LocalFinanceDB,
  competencia: string
): InterTransferEntry[] {
  return (db.interTransfers || [])
    .filter((t) => t.competencia === competencia)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export function createInterTransferEntry(params: {
  id?: string;
  competencia: string;
  date: string;
  origin: InterTransferOrigin;
  grossAmount: number;
  status?: InterTransferStatus;
  confirmedAt?: string;
  confirmedBy?: string;
  note?: string;
  createdBy?: string;
}): InterTransferEntry {
  const cleanDate = normalizeToISODate(params.date) || `${params.competencia}-01`;
  const resolvedStatus: InterTransferStatus =
    params.status === 'pendente' ? 'pendente' : 'confirmada';
  const nowISO = new Date().toISOString();
  return {
    id: params.id || generateId('TRF'),
    competencia: params.competencia,
    date: cleanDate,
    origin: params.origin,
    grossAmount: Number(Math.max(0, Number(params.grossAmount) || 0).toFixed(2)),
    status: resolvedStatus,
    confirmedAt:
      resolvedStatus === 'confirmada' ? params.confirmedAt || nowISO : undefined,
    confirmedBy:
      resolvedStatus === 'confirmada' ? params.confirmedBy || params.createdBy : undefined,
    note: params.note?.trim() || undefined,
    createdBy: params.createdBy,
    updatedAt: nowISO,
  };
}

export interface ShoppbudDropAlert {
  droppedFrom: number;
  droppedTo: number;
  dropAmount: number;
  previousAt: string;
  currentAt: string;
}

export interface PreviousCheckpointDivergence {
  hasPreviousCheckpoint: boolean;
  prevCompetencia: string;
  prevExpectedDispPlusPagbank: number; // Disp. Shoppbud + PagBank do Checkpoint do mês anterior
  confirmedInterTotal: number; // Soma das entradas confirmadas no Inter no ciclo atual
  diffBRL: number; // confirmedInterTotal - prevExpectedDispPlusPagbank
  absDiffBRL: number;
  matches: boolean; // dentro da tolerância configurada
  toleranceBRL: number;
}

export interface InterCashSummary {
  competencia: string;
  transfers: InterTransferEntry[];
  pendingTransfers: InterTransferEntry[];
  confirmedTransfers: InterTransferEntry[];
  pendingCount: number;
  pendingTotalGross: number;
  pendingZeuCount: number;
  pendingZeuGross: number;
  pwaInhouseToInter: number;
  pagbankToInter: number;
  shoppbudToInter: number;
  zeuGrossToInter: number;
  zeuRestock50: number;
  zeuCommission20: number;
  zeuSurplus30: number;
  zeuNetCompany80: number;
  interGrossDeposited: number;
  interTotalAvailable: number; // PWA InHouse->Inter + PagBank->Inter + Shoppbud->Inter + Zeu 80% empresa (apenas entradas CONFIRMADAS)
  shoppbudPendingWithdrawal: number; // Disponível no Shoppbud ainda não sacado para o Inter
  pagbankPendingTransfer: number; // Saldo PagBank ainda não transferido para o Inter
  totalCycleCashAvailable: number; // Inter confirmado + pendências a sacar/transferir
  grossSalesShoppbud: number;
  shoppbudReferenceNet: number; // Resgate Shoppbud->Inter (quando já sacado) ou Disponível Shoppbud
  shoppbudRetentionBRL: number;
  shoppbudRetentionPct: number; // 1 - (Disponível ou Resgate Shoppbud / Venda Bruta Shoppbud) — NUNCA mistura PagBank/Zeu
  shoppbudDropAlert: ShoppbudDropAlert | null;
  previousCheckpointComparison: PreviousCheckpointDivergence;
}

export function computeInterCashSummary(
  db: LocalFinanceDB,
  competencia: string
): InterCashSummary {
  const transfers = getInterTransfersForCompetencia(db, competencia);
  const pendingTransfers = transfers.filter((t) => t.status === 'pendente');
  const confirmedTransfers = transfers.filter((t) => t.status !== 'pendente');
  const pendingTotalGross = Number(
    pendingTransfers.reduce((acc, t) => acc + (Number(t.grossAmount) || 0), 0).toFixed(2)
  );
  const pendingZeuList = pendingTransfers.filter((t) => t.origin === 'Zeu -> Inter');
  const pendingZeuCount = pendingZeuList.length;
  const pendingZeuGross = Number(
    pendingZeuList.reduce((acc, t) => acc + (Number(t.grossAmount) || 0), 0).toFixed(2)
  );
  const latestCheckpoint = getLatestCheckpointForCompetencia(db, competencia);
  const savedClosing = db.monthlyClosings?.[competencia];

  let pwaInhouseToInter = 0;
  let pagbankToInter = 0;
  let shoppbudToInter = 0;
  let zeuGrossToInter = 0;

  for (const t of confirmedTransfers) {
    if (t.origin === 'PWA InHouse -> Inter') pwaInhouseToInter += t.grossAmount;
    else if (t.origin === 'PagBank -> Inter') pagbankToInter += t.grossAmount;
    else if (t.origin === 'Shoppbud -> Inter') shoppbudToInter += t.grossAmount;
    else if (t.origin === 'Zeu -> Inter') zeuGrossToInter += t.grossAmount;
  }

  pwaInhouseToInter = Number(pwaInhouseToInter.toFixed(2));
  pagbankToInter = Number(pagbankToInter.toFixed(2));
  shoppbudToInter = Number(shoppbudToInter.toFixed(2));
  zeuGrossToInter = Number(zeuGrossToInter.toFixed(2));

  const zeuSplit = computeZeuRecoverySplit(zeuGrossToInter);
  const zeuNetCompany80 = Number((zeuSplit.restock50 + zeuSplit.surplus30).toFixed(2));

  // Canonical Source of Entradas: 100% of all channels (PWA + PagBank + Shoppbud + Zeu bruto).
  // NEVER subtract 20% of Zeu inside Entradas (Zeu commission/fixed are counted in Saídas!).
  const interGrossDeposited = Number(
    (pwaInhouseToInter + pagbankToInter + shoppbudToInter + zeuGrossToInter).toFixed(2)
  );
  const interTotalAvailable = interGrossDeposited;

  const grossSalesShoppbud = Number(
    (latestCheckpoint?.grossSalesShoppbud ?? savedClosing?.grossSales ?? 0).toFixed(2)
  );
  const checkpointShoppbudAvail = Number(
    (latestCheckpoint?.availableShoppbud ?? savedClosing?.shoppbudAvailable ?? 0).toFixed(2)
  );
  const checkpointPagbank = Number(
    (latestCheckpoint?.pagbankBalance ?? savedClosing?.pagbankBalance ?? 0).toFixed(2)
  );

  const shoppbudPendingWithdrawal =
    shoppbudToInter > 0 ? 0 : checkpointShoppbudAvail;
  const pagbankPendingTransfer =
    pagbankToInter > 0 ? 0 : checkpointPagbank;

  const totalCycleCashAvailable = Number(
    (interTotalAvailable + shoppbudPendingWithdrawal + pagbankPendingTransfer).toFixed(2)
  );

  // Pure Shoppbud retention: 1 - (Disponível ou Resgate Shoppbud / Venda Bruta Shoppbud)
  const shoppbudReferenceNet =
    shoppbudToInter > 0 ? shoppbudToInter : checkpointShoppbudAvail;
  const shoppbudRetentionBRL = Number(
    Math.max(0, grossSalesShoppbud - shoppbudReferenceNet).toFixed(2)
  );
  const shoppbudRetentionPct =
    grossSalesShoppbud > 0
      ? Number(((1 - shoppbudReferenceNet / grossSalesShoppbud) * 100).toFixed(2))
      : 0;

  // Visual-only divergence check: Confirmed Inter sum vs Previous Month Checkpoint (Disp. + PagBank)
  const prevCompetencia = addMonthsToCompetencia(competencia, -1);
  const prevCheckpoint = getLatestCheckpointForCompetencia(db, prevCompetencia);
  const toleranceBRL = getReconciliationToleranceBRL(db);
  const prevExpectedDispPlusPagbank = prevCheckpoint
    ? Number(
        ((prevCheckpoint.availableShoppbud || 0) + (prevCheckpoint.pagbankBalance || 0)).toFixed(2)
      )
    : 0;
  const prevDiffBRL = prevCheckpoint
    ? Number((interGrossDeposited - prevExpectedDispPlusPagbank).toFixed(2))
    : 0;
  const prevAbsDiffBRL = Number(Math.abs(prevDiffBRL).toFixed(2));
  const previousCheckpointComparison: PreviousCheckpointDivergence = {
    hasPreviousCheckpoint: Boolean(prevCheckpoint),
    prevCompetencia,
    prevExpectedDispPlusPagbank,
    confirmedInterTotal: interGrossDeposited,
    diffBRL: prevDiffBRL,
    absDiffBRL: prevAbsDiffBRL,
    matches: Boolean(prevCheckpoint) && prevAbsDiffBRL <= toleranceBRL + 0.0001,
    toleranceBRL,
  };

  // Detect unexpected drop in "Disponível para saque (Shoppbud)" without a day-01 Shoppbud -> Inter withdrawal
  const chronoCheckpoints = getCheckpointsForCompetencia(db, competencia).slice().reverse();
  let shoppbudDropAlert: ShoppbudDropAlert | null = null;
  if (chronoCheckpoints.length >= 2) {
    const hasDay1ShoppbudWithdrawal = confirmedTransfers.some((t) => {
      if (t.origin !== 'Shoppbud -> Inter') return false;
      const day = Number.parseInt(t.date.slice(8, 10), 10);
      return day === 1;
    });
    for (let i = chronoCheckpoints.length - 1; i >= 1; i -= 1) {
      const curr = chronoCheckpoints[i];
      const prev = chronoCheckpoints[i - 1];
      if (curr.availableShoppbud < prev.availableShoppbud - 0.01) {
        const dropAmount = Number((prev.availableShoppbud - curr.availableShoppbud).toFixed(2));
        const hasMatchingWithdrawalBetween = confirmedTransfers.some(
          (t) =>
            t.origin === 'Shoppbud -> Inter' &&
            t.date >= prev.recordedAt.slice(0, 10) &&
            t.grossAmount >= dropAmount * 0.8
        );
        if (!hasDay1ShoppbudWithdrawal && !hasMatchingWithdrawalBetween) {
          shoppbudDropAlert = {
            droppedFrom: prev.availableShoppbud,
            droppedTo: curr.availableShoppbud,
            dropAmount,
            previousAt: prev.recordedAt,
            currentAt: curr.recordedAt,
          };
          break;
        }
      }
    }
  }

  return {
    competencia,
    transfers,
    pendingTransfers,
    confirmedTransfers,
    pendingCount: pendingTransfers.length,
    pendingTotalGross,
    pendingZeuCount,
    pendingZeuGross,
    pwaInhouseToInter,
    pagbankToInter,
    shoppbudToInter,
    zeuGrossToInter,
    zeuRestock50: zeuSplit.restock50,
    zeuCommission20: zeuSplit.zeuCommission20,
    zeuSurplus30: zeuSplit.surplus30,
    zeuNetCompany80,
    interGrossDeposited,
    interTotalAvailable,
    shoppbudPendingWithdrawal,
    pagbankPendingTransfer,
    totalCycleCashAvailable,
    grossSalesShoppbud,
    shoppbudReferenceNet,
    shoppbudRetentionBRL,
    shoppbudRetentionPct,
    shoppbudDropAlert,
    previousCheckpointComparison,
  };
}

/**
 * Anti-duplicity check for Inter transfer entries (PagBank -> Inter, Shoppbud -> Inter, Zeu -> Inter).
 * Compares date (±1 day), value (±R$ 0,05), origin, and normalized note/competencia.
 */
export function findPotentialTransferDuplicates(
  existingTransfers: InterTransferEntry[],
  incoming: InterTransferEntry,
  toleranceBRL = DEFAULT_RECONCILIATION_TOLERANCE_BRL
): InterTransferDuplicatePair[] {
  const conflicts: InterTransferDuplicatePair[] = [];
  const incCents = Math.abs(Math.round(incoming.grossAmount * 100));
  const incNote = normalizeDescriptionForKey(incoming.note || '');
  const tolCents = Math.max(0, Math.round(normalizeReconciliationToleranceBRL(toleranceBRL) * 100));
  const tolLabel = (tolCents / 100).toFixed(2).replace('.', ',');

  for (const existing of existingTransfers) {
    if (existing.id === incoming.id) continue;
    if (existing.origin !== incoming.origin) continue;

    const exCents = Math.abs(Math.round(existing.grossAmount * 100));
    const centsDiff = Math.abs(incCents - exCents);
    if (centsDiff > tolCents) continue;

    const dayDiff = isoDateDiffDays(incoming.date, existing.date);
    if (dayDiff > 1) continue;

    const exNote = normalizeDescriptionForKey(existing.note || '');
    const noteSimilar =
      (!incNote && !exNote) ||
      descriptionsLookEquivalent(incNote, exNote) ||
      existing.competencia === incoming.competencia;

    if (!noteSimilar) continue;

    const reasons: string[] = [];
    if (dayDiff === 0) reasons.push('Mesma data');
    else reasons.push('Data com diferença de ±1 dia');

    if (centsDiff === 0) reasons.push('Valor idêntico');
    else reasons.push(`Valor aproximado (±R$ ${tolLabel})`);

    reasons.push(`Origem: ${existing.origin}`);
    if (incNote && exNote && descriptionsLookEquivalent(incNote, exNote)) {
      reasons.push('Observação equivalente');
    }

    conflicts.push({
      id: `${incoming.id}__${existing.id}`,
      incoming,
      existing,
      reasons,
    });
    break;
  }

  return conflicts;
}

export function computeEvandroAdvancesForCompetencia(
  db: LocalFinanceDB,
  competencia: string
): number {
  const txs = getEffectiveTransactionsForCompetencia(db, competencia);
  const sum = txs
    .filter(
      (tx) =>
        !classifyTransactionFlow(tx, competencia).isNaoSaida &&
        isPartnerAdvanceTransaction(tx)
    )
    .reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0);
  return Number(sum.toFixed(2));
}

export function computeMasterEvolutionSeries(
  db: LocalFinanceDB,
  upToCompetencia: string,
  count = 6
): EvandroReportCyclePoint[] {
  // Collect known historical cycles <= upToCompetencia + ensure recent window
  const compSet = new Set<string>();
  for (const k of Object.keys(db.monthlyClosings || {})) {
    if (/^\d{4}-\d{2}$/.test(k) && k <= upToCompetencia) compSet.add(k);
  }
  for (const cp of db.checkpoints || []) {
    if (/^\d{4}-\d{2}$/.test(cp.competencia) && cp.competencia <= upToCompetencia) {
      compSet.add(cp.competencia);
    }
  }
  for (const trf of db.interTransfers || []) {
    if (/^\d{4}-\d{2}$/.test(trf.competencia) && trf.competencia <= upToCompetencia) {
      compSet.add(trf.competencia);
    }
  }
  compSet.add(upToCompetencia);

  // If fewer than count, pad backwards chronologically so the chart always has clean history slots
  const sorted = Array.from(compSet).sort((a, b) => a.localeCompare(b));
  while (sorted.length < Math.min(count, 3)) {
    const earliest = sorted[0] || upToCompetencia;
    sorted.unshift(addMonthsToCompetencia(earliest, -1));
  }

  const sliced = sorted.slice(-count);

  return sliced.map((comp) => {
    const saved = db.monthlyClosings?.[comp];
    const inter = computeInterCashSummary(db, comp);
    const totals = computeMonthTotals(db, comp);
    const locked = isCycleLocked(db, comp);

    const grossSales = saved?.grossSales || inter.grossSalesShoppbud || 0;
    const hasCheckpoint = Boolean(
      getLatestCheckpointForCompetencia(db, comp) || (saved && saved.grossSales > 0)
    );
    const shoppbudRetentionPct =
      grossSales > 0
        ? inter.grossSalesShoppbud > 0
          ? inter.shoppbudRetentionPct
          : saved?.shoppbudAvailable !== undefined
            ? Number(((1 - saved.shoppbudAvailable / grossSales) * 100).toFixed(2))
            : saved?.franchiseCostPct ?? 0
        : 0;

    let netProfit: number;
    if (saved) {
      netProfit = saved.netProfit;
    } else {
      const zeuGross = Math.max(inter.zeuGrossToInter, totals.zeuRecoveredMonthTotal);
      const pwaIn = inter.pwaInhouseToInter;
      const shoppbudIn = inter.shoppbudToInter > 0 ? inter.shoppbudToInter : inter.shoppbudPendingWithdrawal;
      const pagbankIn = inter.pagbankToInter > 0 ? inter.pagbankToInter : inter.pagbankPendingTransfer;
      const entriesGross = pwaIn + shoppbudIn + pagbankIn + zeuGross;
      netProfit = Number((entriesGross - totals.custoOperacionalSaidas).toFixed(2));
    }

    const split = computePartnership7030Split(comp, netProfit);
    const masterShare70 = saved?.masterShare70 ?? split.retidoLoja70;
    const evandroShare30 = saved ? (netProfit > 0 ? saved.evandroProLabore30 : 0) : split.repasseEvandro30;

    return {
      competencia: comp,
      label: formatCompetenciaShort(comp),
      grossSales: Number(grossSales.toFixed(2)),
      shoppbudRetentionPct,
      hasCheckpoint,
      netProfit: Number(netProfit.toFixed(2)),
      masterShare70: Number(masterShare70.toFixed(2)),
      evandroShare30: Number(evandroShare30.toFixed(2)),
      status: locked ? 'Consolidado' : 'Prévia',
    };
  });
}

export function formatEvandroWhatsAppReport(snap: Omit<EvandroReportSnapshot, 'whatsappText'>): string {
  const periodTitle = formatCompetenciaLong(snap.competencia);
  const salesComp = snap.salesCompetencia || addMonthsToCompetencia(snap.competencia, -1);
  const salesPeriodTitle = formatCompetenciaLong(salesComp);
  const emittedBR = formatISOToBR(snap.emittedAt.slice(0, 10));
  const hasProfit = snap.netProfit > 0;
  const pwaEntry = snap.pwaInhouseEntry || 0;
  const totalEntradasCiclo = Number(
    (snap.totalEntradasCiclo ?? snap.interShoppbudPlusPagbank + snap.zeuGross).toFixed(2)
  );
  const notaConciliacaoZeu = montarNotaConciliacaoZeu({
    entradasInter: snap.interShoppbudPlusPagbank,
    blocoZeu: snap.zeuGross,
    totalEntradasCiclo,
  });

  const lines: string[] = [
    `📊 *Relatório Fechamento Palm Ville — ${formatCompetenciaMMYYYY(snap.competencia)}*`,
    `🗓️ Ciclo de Caixa/Pagamentos: *${periodTitle}* (${snap.status === 'Consolidado' ? 'Consolidado' : 'PRÉVIA'})`,
    `📌 *Referência / Defasagem:* Venda bruta, Retenção e Entradas no Inter refletem as vendas de *${salesPeriodTitle}* recebidas no caixa de ${periodTitle}. ${notaConciliacaoZeu}`,
    `📅 Emissão: ${emittedBR}`,
    ``,
    `💰 *Entradas no Banco Inter & Conciliação*`,
    `• Venda bruta (ref. ${salesPeriodTitle} / Shoppbud): *${formatBRL(snap.grossSalesShoppbud)}*`,
    `• Retenção Shoppbud (ref. ${salesPeriodTitle}): ${snap.shoppbudRetentionPct.toFixed(1).replace('.', ',')}%`,
    `• Entradas no Inter (${pwaEntry > 0 ? 'PWA + ' : ''}Shoppbud + PagBank): *${formatBRL(snap.interShoppbudPlusPagbank)}*`,
  ];

  if (pwaEntry > 0) {
    lines.push(`  ◦ PWA InHouse (dia 01) → Inter: ${formatBRL(pwaEntry)}`);
  }
  lines.push(
    `  ◦ Shoppbud → Inter: ${formatBRL(snap.shoppbudEntry)}`,
    `  ◦ PagBank → Inter: ${formatBRL(snap.pagbankEntry)}`
  );

  if (snap.zeuGross > 0) {
    lines.push(
      `• (+) Bloco Zeu confirmado (Bruto no ciclo): *${formatBRL(snap.zeuGross)}*`,
      `  ◦ Rateio ref.: 50% Reposição ${formatBRL(snap.zeuRestock50)} | 20% Comissão Zeu ${formatBRL(snap.zeuCommission20)} (nas Saídas) | 30% Saldo ${formatBRL(snap.zeuSurplus30)}`
    );
  } else {
    lines.push(`• (+) Bloco Zeu confirmado (Bruto no ciclo): R$ 0,00`);
  }

  lines.push(
    `• (=) *Total de Entradas do ciclo (Inter + Bloco Zeu):* *${formatBRL(totalEntradasCiclo)}*`,
    ``,
    `🧾 *Compromissos & Resultado*`,
    `• (−) Compromissos / Saídas do ciclo: *${formatBRL(snap.totalCommitments)}* (Pago: ${formatBRL(snap.totalPaid)} | Pendente: ${formatBRL(snap.totalPending)})`,
    `• (=) *Líquido Total do ciclo:* *${formatBRL(snap.netProfit)}*`,
    ``,
    `🤝 *Divisão 70/30 e Pró-labore*`
  );

  if (snap.balanceAuditBlocked) {
    lines.push(
      `• ⛔ *Divisão 70/30 BLOQUEADA por auditoria de saldo:* ${
        snap.balanceAuditReason || 'Divergência > R$ 0,01 entre Líquido Calculado e Saldo de Referência.'
      }`,
      `• 70% Loja (InHouse Palm Ville): R$ 0,00 (bloqueado)`,
      `• 30% Evandro: R$ 0,00 (bloqueado)`
    );
  } else if (!hasProfit) {
    lines.push(
      `• ⚠️ *Sem distribuição por déficit (Líquido ≤ R$ 0,00) — pró-labore R$ 0,00*`,
      `• 70% Loja (InHouse Palm Ville): R$ 0,00`,
      `• 30% Evandro: R$ 0,00`
    );
  } else {
    lines.push(
      `• 70% Loja (InHouse Palm Ville): *${formatBRL(snap.masterShare70)}*`,
      `• 30% Evandro (Pró-labore): *${formatBRL(snap.evandroShare30)}*`
    );
  }

  if (snap.evandroAdvances > 0) {
    lines.push(
      `• (−) Adiantamentos / acertos já pagos ao Evandro (registrado à parte): ${formatBRL(snap.evandroAdvances)}`
    );
  }
  lines.push(`• ✅ *Valor final a receber (Evandro):* *${formatBRL(snap.evandroFinalToReceive)}*`);

  lines.push(
    ``,
    `🛒 *Operacional*`,
    snap.restockCeilingActive > 0
      ? `• Teto de Compras (Reposição): ${formatBRL(snap.restockUsed)} usado de ${formatBRL(snap.restockCeilingActive)} (${snap.restockPctUsed}% · Disponível: ${formatBRL(snap.restockAvailable)})`
      : `• Teto de Compras (Reposição): Usado ${formatBRL(snap.restockUsed)} (Aguardando definição do teto)`,
    `• Cartão Evandro: *${formatBRL(snap.evandroCardTotal)}* (Combustível e Deslocamento: ${formatBRL(snap.evandroCardFuel)} | Outras compras: ${formatBRL(snap.evandroCardSporadic)})`
  );

  return lines.join('\n');
}

export function buildEvandroAccountabilitySnapshot(
  db: LocalFinanceDB,
  competencia: string,
  overrides?: {
    grossSalesShoppbud?: number;
    pwaInhouseEntry?: number;
    shoppbudEntry?: number;
    pagbankEntry?: number;
    zeuGross?: number;
    evandroAdvances?: number;
    includeEvolution3Cycles?: boolean;
    emittedBy?: string;
    unifiedTotalEntradas?: number;
    unifiedTotalCommitments?: number;
    unifiedNetProfit?: number;
    unifiedMasterShare70?: number;
    unifiedEvandroShare30?: number;
    balanceAuditBlocked?: boolean;
    balanceAuditDivergenceBRL?: number;
    balanceAuditReason?: string;
  }
): EvandroReportSnapshot {
  const inter = computeInterCashSummary(db, competencia);
  const totals = computeMonthTotals(db, competencia);
  const restock = computeRestockCeilingSummary(db, competencia);
  const savedClosing = db.monthlyClosings?.[competencia];
  const locked = isCycleLocked(db, competencia);
  const salesCompetencia = savedClosing?.salesCompetencia || addMonthsToCompetencia(competencia, -1);

  const grossSalesShoppbud = Number(
    (overrides?.grossSalesShoppbud ?? inter.grossSalesShoppbud ?? savedClosing?.grossSales ?? 0).toFixed(2)
  );
  const pwaInhouseEntry = Number(
    (overrides?.pwaInhouseEntry ?? inter.pwaInhouseToInter ?? savedClosing?.interPwaInhouseTotal ?? 0).toFixed(2)
  );
  const shoppbudEntry = Number(
    (
      overrides?.shoppbudEntry ??
      (inter.shoppbudToInter > 0
        ? inter.shoppbudToInter
        : inter.shoppbudPendingWithdrawal)
    ).toFixed(2)
  );
  const pagbankEntry = Number(
    (
      overrides?.pagbankEntry ??
      (inter.pagbankToInter > 0
        ? inter.pagbankToInter
        : inter.pagbankPendingTransfer)
    ).toFixed(2)
  );
  const interShoppbudPlusPagbank = Number((pwaInhouseEntry + shoppbudEntry + pagbankEntry).toFixed(2));

  // Pure Shoppbud retention: 1 - (Shoppbud entry / Venda Bruta Shoppbud)
  const shoppbudRetentionPct =
    grossSalesShoppbud > 0
      ? Number(((1 - shoppbudEntry / grossSalesShoppbud) * 100).toFixed(2))
      : 0;

  // Bloco Zeu: only confirmed Inter inflows or explicitly justified closing adjustment
  const zeuGross = Number(
    (
      overrides?.zeuGross ??
      (savedClosing?.zeuManualAdjustmentReason?.trim()
        ? savedClosing.extraRecoveredByZeu
        : inter.zeuGrossToInter)
    ).toFixed(2)
  );
  const zeuSplit = computeZeuRecoverySplit(zeuGross);

  const totalCommitments =
    overrides?.unifiedTotalCommitments !== undefined
      ? Number(overrides.unifiedTotalCommitments.toFixed(2))
      : totals.custoOperacionalSaidas;
  const totalPaid = totals.totalPago;
  const totalPending = totals.faltaPagar;

  // Company inflows: 100% gross of channels (PWA + Shoppbud + PagBank + Zeu bruto) — NEVER subtract 20% inside Entradas
  const totalCompanyInflows =
    overrides?.unifiedTotalEntradas !== undefined
      ? Number(overrides.unifiedTotalEntradas.toFixed(2))
      : Number((interShoppbudPlusPagbank + zeuGross).toFixed(2));
  const netProfit =
    overrides?.unifiedNetProfit !== undefined
      ? Number(overrides.unifiedNetProfit.toFixed(2))
      : Number((totalCompanyInflows - totalCommitments).toFixed(2));
  const balanceAuditBlocked = Boolean(overrides?.balanceAuditBlocked);
  const hasProfit = netProfit > 0 && !balanceAuditBlocked;
  const split = computePartnership7030Split(competencia, netProfit);
  const masterShare70 = balanceAuditBlocked
    ? 0
    : overrides?.unifiedMasterShare70 !== undefined
      ? Number(overrides.unifiedMasterShare70.toFixed(2))
      : split.retidoLoja70;
  const evandroShare30 = balanceAuditBlocked
    ? 0
    : overrides?.unifiedEvandroShare30 !== undefined
      ? Number(overrides.unifiedEvandroShare30.toFixed(2))
      : split.repasseEvandro30;

  const autoAdvances = computeEvandroAdvancesForCompetencia(db, competencia);
  const evandroAdvances = Number(
    Math.max(
      0,
      overrides?.evandroAdvances ??
        (savedClosing?.evandroAdvances !== undefined ? savedClosing.evandroAdvances : autoAdvances)
    ).toFixed(2)
  );
  const evandroFinalToReceive = balanceAuditBlocked
    ? 0
    : Number(Math.max(0, evandroShare30 - evandroAdvances).toFixed(2));

  const last3Cycles = computeMasterEvolutionSeries(db, competencia, 3);
  const baseSnapshot: Omit<EvandroReportSnapshot, 'whatsappText'> = {
    competencia,
    salesCompetencia,
    status: locked ? 'Consolidado' : 'Prévia',
    emittedAt: new Date().toISOString(),
    emittedBy: overrides?.emittedBy,
    grossSalesShoppbud,
    shoppbudRetentionPct,
    pwaInhouseEntry,
    shoppbudEntry,
    pagbankEntry,
    interShoppbudPlusPagbank,
    zeuGross,
    zeuRestock50: zeuSplit.restock50,
    zeuCommission20: zeuSplit.zeuCommission20,
    zeuSurplus30: zeuSplit.surplus30,
    totalEntradasCiclo: totalCompanyInflows,
    totalCommitments,
    totalPaid,
    totalPending,
    netProfit,
    semDistribuicaoDeficit: !hasProfit,
    masterShare70,
    evandroShare30,
    evandroAdvances,
    evandroFinalToReceive,
    restockCeilingActive: restock.tetoAtivo,
    restockUsed: restock.consumidoReposicao,
    restockAvailable: restock.disponivelReposicao,
    restockPctUsed: restock.percentUsed,
    evandroCardTotal: totals.evandroCardTotal,
    evandroCardFuel: totals.evandroFuelTotal,
    evandroCardSporadic: totals.evandroSporadicTotal,
    includeEvolution3Cycles: Boolean(overrides?.includeEvolution3Cycles),
    last3Cycles,
    balanceAuditBlocked,
    balanceAuditDivergenceBRL: overrides?.balanceAuditDivergenceBRL,
    balanceAuditReason: overrides?.balanceAuditReason,
  };

  return {
    ...baseSnapshot,
    whatsappText: formatEvandroWhatsAppReport(baseSnapshot),
  };
}

export function isCycleLocked(db: LocalFinanceDB, competencia: string): boolean {
  const histStatus = (db.historicoFechamento?.[competencia]?.status || '').trim().toLowerCase();
  const histLocked = histStatus === 'travado' || histStatus === 'fechado';
  return Boolean(
    db.lockedCycles?.[competencia] ||
      db.monthlyClosings?.[competencia]?.cycleLocked ||
      histLocked
  );
}

/**
 * Cycle closing lock is naturally unlocked starting day 30 of the sales month or day 1st of the closing month (or past months).
 */
export function isCycleCloseWindowOpen(competencia: string, todayISO = getTodayISO()): boolean {
  const currentComp = todayISO.slice(0, 7);
  if (competencia < currentComp) return true;
  if (competencia === currentComp) {
    const day = Number.parseInt(todayISO.slice(8, 10), 10) || 1;
    return day >= 1;
  }
  const prevOfTarget = addMonthsToCompetencia(competencia, -1);
  if (prevOfTarget === currentComp) {
    const day = Number.parseInt(todayISO.slice(8, 10), 10) || 1;
    return day >= 30;
  }
  return false;
}

export interface RestockCeilingSummary {
  competencia: string;
  latestCheckpoint: CashflowCheckpoint | null;
  hasCheckpointData: boolean; // True only when a checkpoint or Shoppbud gross sales exists for this cycle
  hasActiveCeiling: boolean; // True only when tetoAtivo > 0 (checkpoint/entradas OR manual limit > 0)
  totalLiquidoCiclo: number; // Caixa total disponível do ciclo (Inter + pendências a sacar/transferir)
  retencaoEfetivaPct: number; // Retenção Shoppbud pura (%) — sem PagBank/Zeu (0 se sem checkpoint)
  retencaoEfetivaBRL: number; // Retenção Shoppbud pura (R$)
  compromissosNaoReposicao: number; // Parcelas antigas + Boletos/Pix/Fixos + Combustível/outros
  totalParcelasBoletosFixos: number; // Total compromissos do ciclo (p/ Gráfico 1)
  tetoSugerido: number;
  tetoAtivo: number;
  isManualTeto: boolean;
  consumidoReposicao: number; // SOMENTE lançamentos na categoria "Compras de Reposição"
  disponivelReposicao: number;
  percentUsed: number; // 0..999 (always 0 when !hasActiveCeiling)
  isWarning80: boolean; // Never true when !hasActiveCeiling
  isExceeded: boolean; // Never true when !hasActiveCeiling
  faltaPagarNoCiclo: number; // Gráfico 2: o que falta pagar no ciclo
  caixaDisponivelReceber: number; // Gráfico 2: caixa disponível no Inter + pendente a resgatar
  coberturaPct: number;
}

export function computeRestockCeilingSummary(
  db: LocalFinanceDB,
  competencia: string
): RestockCeilingSummary {
  const categories = getCategories(db);
  const latestCheckpoint = getLatestCheckpointForCompetencia(db, competencia);
  const interSummary = computeInterCashSummary(db, competencia);
  const monthTotals = computeMonthTotals(db, competencia);
  const shoppbud = computeShoppbudProjection(db, competencia);
  const tracker = db.shoppbudByMonth?.[competencia];
  const txs = getEffectiveTransactionsForCompetencia(db, competencia);

  const hasCheckpointData = Boolean(latestCheckpoint) || interSummary.grossSalesShoppbud > 0;

  const totalLiquidoCiclo =
    interSummary.totalCycleCashAvailable > 0
      ? interSummary.totalCycleCashAvailable
      : latestCheckpoint
        ? latestCheckpoint.totalNetCycle
        : shoppbud.baseNetForCeiling > 0
          ? shoppbud.baseNetForCeiling
          : monthTotals.cashAvailableForCycle;

  // Trava sem checkpoint: NUNCA inventar retenção percentual falsa (ex.: 18%) quando não há checkpoint/venda bruta
  const retencaoEfetivaPct =
    interSummary.grossSalesShoppbud > 0
      ? interSummary.shoppbudRetentionPct
      : latestCheckpoint && latestCheckpoint.grossSalesShoppbud > 0
        ? latestCheckpoint.retentionPct
        : 0;

  const retencaoEfetivaBRL =
    interSummary.grossSalesShoppbud > 0
      ? interSummary.shoppbudRetentionBRL
      : latestCheckpoint && latestCheckpoint.grossSalesShoppbud > 0
        ? latestCheckpoint.retentionAmount
        : 0;

  // SOMENTE a categoria "Compras de Reposição" consome o teto de reposição!
  let consumidoReposicao = 0;
  let compromissosNaoReposicao = 0;

  for (const tx of txs) {
    if (doesTransactionConsumeRestockCeiling(tx, categories)) {
      consumidoReposicao += tx.amount;
    } else {
      compromissosNaoReposicao += tx.amount;
    }
  }

  const totalCompromissosNaoReposicao = Number(compromissosNaoReposicao.toFixed(2));
  const totalParcelasBoletosFixos = Number(
    Math.max(monthTotals.totalContasPagar, totalCompromissosNaoReposicao + consumidoReposicao).toFixed(2)
  );

  const safetyMarginPct =
    typeof tracker?.safetyMarginPct === 'number' && Number.isFinite(tracker.safetyMarginPct)
      ? Math.max(0, Math.min(50, tracker.safetyMarginPct))
      : 10;
  const safetyBRL = Number(((totalLiquidoCiclo * safetyMarginPct) / 100).toFixed(2));
  const tetoSugerido = Number(
    Math.max(0, totalLiquidoCiclo - totalCompromissosNaoReposicao - safetyBRL).toFixed(2)
  );

  const isManualTeto =
    typeof tracker?.manualBudgetLimit === 'number' &&
    Number.isFinite(tracker.manualBudgetLimit) &&
    tracker.manualBudgetLimit > 0;

  const tetoAtivo = isManualTeto
    ? Number((tracker?.manualBudgetLimit || 0).toFixed(2))
    : tetoSugerido;

  const hasActiveCeiling = tetoAtivo > 0;
  const safeConsumido = Number(consumidoReposicao.toFixed(2));

  // Trava de Teto sem Checkpoint: sem teto ativo, não marcar 100% estourado em vermelho!
  const disponivelReposicao = hasActiveCeiling
    ? Number((tetoAtivo - safeConsumido).toFixed(2))
    : 0;
  const percentUsed = hasActiveCeiling ? Math.round((safeConsumido / tetoAtivo) * 100) : 0;

  const caixaDisponivelReceber = Number(
    Math.max(totalLiquidoCiclo, monthTotals.cashAvailableForCycle).toFixed(2)
  );
  const faltaPagarNoCiclo = monthTotals.faltaPagar;
  const coberturaPct =
    faltaPagarNoCiclo > 0
      ? Math.min(100, Math.round((caixaDisponivelReceber / faltaPagarNoCiclo) * 100))
      : caixaDisponivelReceber > 0
        ? 100
        : 0;

  return {
    competencia,
    latestCheckpoint,
    hasCheckpointData,
    hasActiveCeiling,
    totalLiquidoCiclo: Number(totalLiquidoCiclo.toFixed(2)),
    retencaoEfetivaPct,
    retencaoEfetivaBRL,
    compromissosNaoReposicao: totalCompromissosNaoReposicao,
    totalParcelasBoletosFixos,
    tetoSugerido,
    tetoAtivo,
    isManualTeto,
    consumidoReposicao: safeConsumido,
    disponivelReposicao,
    percentUsed,
    isWarning80: hasActiveCeiling && percentUsed >= 80,
    isExceeded: hasActiveCeiling && (percentUsed >= 100 || disponivelReposicao < 0),
    faltaPagarNoCiclo,
    caixaDisponivelReceber,
    coberturaPct,
  };
}

/**
 * Classifies due dates for Boletos e Pix:
 * - 'pago' if already checked
 * - 'vencido' if dueDate < today
 * - 'hoje' if dueDate === today (D-0)
 * - 'proximos_3_dias' if dueDate is 1..5 days ahead (D-5 / D-2 soft alert window)
 * - 'futuro' if > 5 days ahead
 */
export function classifyDueDateStatus(
  dueDateISO?: string,
  checked?: boolean,
  todayISO = getTodayISO()
): DueDateAlertStatus {
  if (checked) return 'pago';
  const norm = normalizeToISODate(dueDateISO);
  const mDue = /^(\d{4})-(\d{2})-(\d{2})$/.exec(norm);
  const mToday = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayISO);
  if (!mDue || !mToday) return 'sem_vencimento';

  const tDue = Date.UTC(Number(mDue[1]), Number(mDue[2]) - 1, Number(mDue[3]));
  const tToday = Date.UTC(Number(mToday[1]), Number(mToday[2]) - 1, Number(mToday[3]));
  const diffDays = Math.round((tDue - tToday) / 86400000);

  if (diffDays < 0) return 'vencido';
  if (diffDays === 0) return 'hoje';
  if (diffDays <= 5) return 'proximos_3_dias';
  return 'futuro';
}

export interface DueDateAlertTierResult {
  tier: 'pago' | 'vencido' | 'hoje' | 'd2' | 'd5' | 'futuro' | 'sem_vencimento';
  diffDays: number | null;
  label: string;
  isDueSoonOrOverdue: boolean;
  severity: 'none' | 'soft' | 'highlight';
}

/**
 * Granular due-date alert helper for open boletos/bills:
 * - D-5 / D-2 => soft visual alert
 * - D-0 / Vencido => highlight visual alert
 */
export function getDueDateAlertTier(
  dueDateISO?: string,
  checked?: boolean,
  todayISO = getTodayISO()
): DueDateAlertTierResult {
  if (checked) {
    return {
      tier: 'pago',
      diffDays: null,
      label: 'Pago',
      isDueSoonOrOverdue: false,
      severity: 'none',
    };
  }
  const norm = normalizeToISODate(dueDateISO);
  const mDue = /^(\d{4})-(\d{2})-(\d{2})$/.exec(norm);
  const mToday = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayISO);
  if (!mDue || !mToday) {
    return {
      tier: 'sem_vencimento',
      diffDays: null,
      label: 'Sem vencimento',
      isDueSoonOrOverdue: false,
      severity: 'none',
    };
  }

  const tDue = Date.UTC(Number(mDue[1]), Number(mDue[2]) - 1, Number(mDue[3]));
  const tToday = Date.UTC(Number(mToday[1]), Number(mToday[2]) - 1, Number(mToday[3]));
  const diffDays = Math.round((tDue - tToday) / 86400000);

  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    return {
      tier: 'vencido',
      diffDays,
      label: overdueDays === 1 ? 'Vencido há 1d' : `Vencido há ${overdueDays}d`,
      isDueSoonOrOverdue: true,
      severity: 'highlight',
    };
  }
  if (diffDays === 0) {
    return {
      tier: 'hoje',
      diffDays: 0,
      label: 'Vence hoje',
      isDueSoonOrOverdue: true,
      severity: 'highlight',
    };
  }
  if (diffDays <= 2) {
    return {
      tier: 'd2',
      diffDays,
      label: diffDays === 1 ? 'Vence amanhã (D-1)' : `Vence em ${diffDays}d (D-${diffDays})`,
      isDueSoonOrOverdue: true,
      severity: 'soft',
    };
  }
  if (diffDays <= 5) {
    return {
      tier: 'd5',
      diffDays,
      label: `Vence em ${diffDays}d (D-${diffDays})`,
      isDueSoonOrOverdue: true,
      severity: 'soft',
    };
  }
  return {
    tier: 'futuro',
    diffDays,
    label: 'Em aberto',
    isDueSoonOrOverdue: false,
    severity: 'none',
  };
}

export function getPaymentChannelLabel(tx: Pick<FinanceTransaction, 'kind' | 'cardName' | 'paymentMethod' | 'boletoPixType'>): string {
  if (tx.kind === 'cartao' || tx.cardName) {
    return tx.cardName || 'Cartão';
  }
  if (tx.boletoPixType) return tx.boletoPixType;
  return tx.paymentMethod || 'Pix';
}

export function looksLikeConsolidatedInvoiceTx(tx: FinanceTransaction): boolean {
  if (!(tx.kind === 'cartao' || Boolean(tx.cardName))) return false;
  if (tx.isClosedInvoice) return true;
  if ((tx.totalInstallments || 1) > 1) return false;
  const desc = normalizeDescriptionForKey(tx.description);
  return (
    /\b(fatura|pagto\s*fatura|pagamento\s*fatura|total\s*fatura|fechamento\s*fatura|resumo\s*fatura)\b/.test(
      desc
    ) || desc.startsWith('fatura ')
  );
}

/**
 * Mandatory Anti-Duplicity Engine:
 * 1. Hard-blocks identical grupoParcelamentoId/groupId + installment k/N in the same cycle.
 * 2. Detects Fatura vs. Itens Avulsos overlap on the same card + cycle (Diferenca = Valor_Fatura - Soma_Itens_Vinculados).
 * 3. Flags similarity by Cartão/Meio + Data (±1 day) + Valor (within cent tolerance).
 */
export interface TransactionFlowClassification {
  kind: 'saida' | 'nao_saida';
  isSaida: boolean;
  isNaoSaida: boolean;
  reason?: string;
}

/**
 * Deterministic Saídas vs. Não saída classifier:
 * - Saídas: realized operational outflows counted in cycle totals, Liquido_Total, and 70/30.
 * - Não saída: excludedFromMonthCost, linkedInvoiceId (covered by closed invoice),
 *   credits/refunds/internal invoice payments, or future k/N projections (e.g. 2027-01+).
 */
export function classifyTransactionFlow(
  tx: FinanceTransaction,
  referenceCompetencia?: string
): TransactionFlowClassification {
  if (tx.evandroNatureza === 'liquidacao_pix_evandro') {
    return {
      kind: 'nao_saida',
      isSaida: false,
      isNaoSaida: true,
      reason: 'Liquidação Pix Evandro (vínculo sem duplicidade)',
    };
  }
  if (tx.flowClassification === 'nao_saida') {
    return { kind: 'nao_saida', isSaida: false, isNaoSaida: true, reason: 'Marcado como Não saída' };
  }
  if (tx.excludedFromMonthCost) {
    return { kind: 'nao_saida', isSaida: false, isNaoSaida: true, reason: 'Fora do custo do mês' };
  }
  if (tx.linkedInvoiceId) {
    return {
      kind: 'nao_saida',
      isSaida: false,
      isNaoSaida: true,
      reason: 'Vinculado à fatura fechada',
    };
  }
  if (tx.linkedToId) {
    return {
      kind: 'nao_saida',
      isSaida: false,
      isNaoSaida: true,
      reason: 'Vinculado via anti-duplicidade (sem duplicar totais)',
    };
  }
  const isInvoiceDiscountOrAbatement =
    tx.kind === 'cartao' &&
    tx.amount < 0 &&
    (tx.subcategory === 'Descontos / Abatimentos de Fatura' ||
      tx.subcategory === 'Ajustes / Encargos de Fatura' ||
      tx.flowClassification === 'saida');

  if (!isInvoiceDiscountOrAbatement && (tx.amount < 0 || tx.statementType === 'Credito/Pagamento')) {
    return {
      kind: 'nao_saida',
      isSaida: false,
      isNaoSaida: true,
      reason: 'Estorno / Pagamento interno',
    };
  }
  const refComp = referenceCompetencia || getCurrentCompetencia();
  if (
    tx.projectedStatus === 'Previsto' &&
    tx.competencia > refComp &&
    (tx.kind === 'cartao' || Boolean(tx.cardName))
  ) {
    return {
      kind: 'nao_saida',
      isSaida: false,
      isNaoSaida: true,
      reason: 'Projeção futura k/N',
    };
  }
  return { kind: 'saida', isSaida: true, isNaoSaida: false };
}

export interface EvandroAccountSummary {
  competencia: string;
  operacionalItems: FinanceTransaction[];
  informadoEvandroItems: FinanceTransaction[];
  informadoEvandroTotal: number;
  conferidoMasterItems: FinanceTransaction[];
  conferidoMasterTotal: number;
  pendenteConferenciaItems: FinanceTransaction[];
  pendenteConferenciaTotal: number;
  ajusteSolicitadoItems: FinanceTransaction[];
  ajusteSolicitadoTotal: number;
  diferencaConferencia: number;
  proLaboreItems: FinanceTransaction[];
  proLaboreLancadoTotal: number;
  proLaboreReferenciaCiclo: number;
  reembolsoCartaoOperacional: number;
  totalPrevistoPix: number;
  liquidacaoPixItems: FinanceTransaction[];
  totalTransferidoPix: number;
  saldoPixPendente: number;
}

/**
 * Consolidates Evandro's collaborative conference and account breakdown for a cycle:
 * - Cartão Evandro — Custo Operacional (reimbursement/cycle operational cost)
 * - Pró-labore Evandro (partner distribution, strictly outside operational costs & Restock Ceiling)
 * - Liquidação Pix Evandro (settlement transfer linked without duplicating purchases)
 * Formula: Reembolso Cartão (Operacional) + Pró-labore = Total Transferido via Pix
 */
export function computeEvandroAccountSummary(
  db: LocalFinanceDB,
  competencia: string
): EvandroAccountSummary {
  const allCycleTxs = getEffectiveTransactionsForCompetencia(db, competencia);
  const totals = computeMonthTotals(db, competencia);
  const savedClosing = db.monthlyClosings?.[competencia];

  const operacionalItems: FinanceTransaction[] = [];
  const proLaboreItems: FinanceTransaction[] = [];
  const liquidacaoPixItems: FinanceTransaction[] = [];

  for (const tx of allCycleTxs) {
    if (tx.evandroNatureza === 'liquidacao_pix_evandro') {
      liquidacaoPixItems.push(tx);
      continue;
    }
    if (classifyTransactionFlow(tx, competencia).isNaoSaida) continue;

    if (tx.evandroNatureza === 'pro_labore_evandro' || isPartnerAdvanceTransaction(tx)) {
      proLaboreItems.push(tx);
      continue;
    }

    if (tx.evandroNatureza === 'custo_operacional_evandro' || tx.cardName === 'Cartão Evandro') {
      operacionalItems.push(tx);
    }
  }

  const informadoEvandroItems = operacionalItems.filter(
    (tx) => tx.origem === 'operador_evandro' || Boolean(tx.evandroConferenciaStatus)
  );
  const pendenteConferenciaItems = operacionalItems.filter(
    (tx) => tx.evandroConferenciaStatus === 'pendente_conferencia'
  );
  const ajusteSolicitadoItems = operacionalItems.filter(
    (tx) => tx.evandroConferenciaStatus === 'ajuste_solicitado'
  );
  const conferidoMasterItems = operacionalItems.filter(
    (tx) =>
      tx.evandroConferenciaStatus === 'aprovado_pix' ||
      (tx.origem !== 'operador_evandro' &&
        tx.evandroConferenciaStatus !== 'pendente_conferencia' &&
        tx.evandroConferenciaStatus !== 'ajuste_solicitado')
  );

  const sumTx = (list: FinanceTransaction[]) =>
    Number(list.reduce((acc, tx) => acc + Math.abs(Number(tx.amount) || 0), 0).toFixed(2));

  const informadoEvandroTotal = sumTx(informadoEvandroItems);
  const conferidoMasterTotal = sumTx(conferidoMasterItems);
  const pendenteConferenciaTotal = sumTx(pendenteConferenciaItems);
  const ajusteSolicitadoTotal = sumTx(ajusteSolicitadoItems);
  const diferencaConferencia = Number((informadoEvandroTotal - conferidoMasterTotal).toFixed(2));

  const proLaboreLancadoTotal = sumTx(proLaboreItems);
  const split = computePartnership7030Split(competencia, totals.saldoLivre);
  const proLaboreReferenciaCiclo =
    proLaboreLancadoTotal > 0
      ? proLaboreLancadoTotal
      : Number(
          Math.max(
            0,
            savedClosing?.evandroFinalToReceive ??
              savedClosing?.evandroProLabore30 ??
              split.repasseEvandro30
          ).toFixed(2)
        );

  const reembolsoCartaoOperacional = conferidoMasterTotal;
  const totalPrevistoPix = Number(
    (reembolsoCartaoOperacional + proLaboreReferenciaCiclo).toFixed(2)
  );
  const totalTransferidoPix = sumTx(liquidacaoPixItems);
  const saldoPixPendente = Number(Math.max(0, totalPrevistoPix - totalTransferidoPix).toFixed(2));

  return {
    competencia,
    operacionalItems,
    informadoEvandroItems,
    informadoEvandroTotal,
    conferidoMasterItems,
    conferidoMasterTotal,
    pendenteConferenciaItems,
    pendenteConferenciaTotal,
    ajusteSolicitadoItems,
    ajusteSolicitadoTotal,
    diferencaConferencia,
    proLaboreItems,
    proLaboreLancadoTotal,
    proLaboreReferenciaCiclo,
    reembolsoCartaoOperacional,
    totalPrevistoPix,
    liquidacaoPixItems,
    totalTransferidoPix,
    saldoPixPendente,
  };
}

/**
 * Creates a Pix settlement transaction for Evandro that links operational card reimbursement
 * + pró-labore without duplicating any underlying operational costs or partner advances.
 */
export function createEvandroPixSettlementTransaction(params: {
  competencia: string;
  date: string;
  reembolsoCartaoOperacional: number;
  proLaboreAmount: number;
  totalPixAmount?: number;
  settledTransactionIds?: string[];
  note?: string;
  createdBy?: string;
  origem?: LancamentoOrigem;
}): FinanceTransaction {
  const safeReembolso = Number(Math.max(0, params.reembolsoCartaoOperacional).toFixed(2));
  const safeProLabore = Number(Math.max(0, params.proLaboreAmount).toFixed(2));
  const totalPix = Number(
    (
      params.totalPixAmount !== undefined && params.totalPixAmount > 0
        ? params.totalPixAmount
        : safeReembolso + safeProLabore
    ).toFixed(2)
  );
  const id = generateId('PIX-EV');
  const isoDate = normalizeToISODate(params.date) || getTodayISO();
  const comp = (params.competencia || isoDate.slice(0, 7)).slice(0, 7);
  const nowIso = new Date().toISOString();

  return {
    id,
    groupId: id,
    kind: 'fixo',
    sheetType: 'Variável',
    category: 'Retiradas e Acertos',
    subcategory: 'Liquidação Pix Evandro',
    paymentMethod: 'Pix',
    boletoPixType: 'Pix',
    dueDate: isoDate,
    purchaseDate: isoDate,
    competencia: comp,
    description: `Liquidação Pix Evandro (Reembolso ${formatBRL(safeReembolso)} + Pró-labore ${formatBRL(safeProLabore)})`,
    note:
      params.note?.trim() ||
      `Transferência Pix consolidada sem duplicidade: Reembolso Cartão Operacional ${formatBRL(safeReembolso)} + Pró-labore ${formatBRL(safeProLabore)} = ${formatBRL(totalPix)}.`,
    amount: totalPix,
    paidAmount: totalPix,
    totalPurchaseAmount: totalPix,
    installmentNumber: 1,
    totalInstallments: 1,
    isRecurring: false,
    checked: true,
    checkedAt: isoDate,
    projectedStatus: 'Realizado',
    source: 'manual',
    origemLancamento: 'manual',
    origem: params.origem || 'manual',
    flowClassification: 'nao_saida',
    evandroNatureza: 'liquidacao_pix_evandro',
    evandroConferenciaStatus: 'aprovado_pix',
    settledTransactionIds: params.settledTransactionIds || [],
    chaveNormalizada: `${comp}|pix|${isoDate}|${Math.round(totalPix * 100)}|1/1|liquidacao_pix_evandro`,
    createdBy: params.createdBy,
    importedAt: nowIso,
  };
}

export function findPotentialDuplicates(
  existingTxs: FinanceTransaction[],
  incomingTxs: FinanceTransaction[],
  toleranceBRL = DEFAULT_RECONCILIATION_TOLERANCE_BRL
): DuplicateConflictPair[] {
  const conflicts: DuplicateConflictPair[] = [];
  const tolCents = Math.max(0, Math.round(normalizeReconciliationToleranceBRL(toleranceBRL) * 100));
  const tolLabel = (tolCents / 100).toFixed(2).replace('.', ',');

  for (const incoming of incomingTxs) {
    const incChannel = getPaymentChannelLabel(incoming).toLowerCase();
    const incDesc = normalizeDescriptionForKey(incoming.description);
    const incCents = Math.abs(Math.round(incoming.amount * 100));
    const incDate = incoming.dueDate || incoming.purchaseDate;
    const incGroupKey = (incoming.grupoParcelamentoId || incoming.groupId || '').trim();
    const incInstNum = Math.max(1, incoming.installmentNumber || 1);
    const incInstTotal = Math.max(1, incoming.totalInstallments || 1);
    const incZeuType = inferZeuLineType(incoming);
    const incZeuKey = getTransactionZeuAntiDupKey(incoming);

    // Rule 0 (Zeu Anti-Duplicity): exact key `ciclo + repasseZeuId + tipoLinhaZeu` (comissao_20 | fixo_mensal).
    // NEVER blocks or warns comparing legacy "Lene" vs "Zeu", and NEVER cross-flags comissao_20 vs fixo_mensal.
    if (incZeuKey && incZeuType) {
      const sameZeuLine = existingTxs.find((existing) => {
        if (existing.id === incoming.id) return false;
        const exZeuKey = getTransactionZeuAntiDupKey(existing);
        return Boolean(exZeuKey && exZeuKey === incZeuKey);
      });
      if (sameZeuLine) {
        const lineLabel =
          incZeuType === 'comissao_20' ? 'Zeu — Comissão 20%' : 'Zeu — Fixo mensal';
        conflicts.push({
          id: `${incoming.id}__${sameZeuLine.id}`,
          incomingTx: incoming,
          existingTx: sameZeuLine,
          conflictType: 'similarity',
          severity: 'conflict',
          hardBlock: false,
          reasons: [
            `Chave anti-duplicidade Zeu (${incZeuKey}): linha "${lineLabel}" já lançada no ciclo ${incoming.competencia}`,
          ],
        });
        continue;
      }
    }

    // Rule 1 (Hard Block): same grupoParcelamentoId/groupId + installment k/N in the same cycle
    if (incGroupKey && incInstTotal > 1) {
      const sameInstallmentBlock = existingTxs.find((existing) => {
        if (existing.id === incoming.id) return false;
        const exGroupKey = (existing.grupoParcelamentoId || existing.groupId || '').trim();
        if (!exGroupKey || exGroupKey !== incGroupKey) return false;
        return (
          existing.competencia === incoming.competencia &&
          Math.max(1, existing.installmentNumber || 1) === incInstNum &&
          Math.max(1, existing.totalInstallments || 1) === incInstTotal
        );
      });
      if (sameInstallmentBlock) {
        conflicts.push({
          id: `${incoming.id}__${sameInstallmentBlock.id}`,
          incomingTx: incoming,
          existingTx: sameInstallmentBlock,
          conflictType: 'installment_block',
          severity: 'hard_block',
          hardBlock: true,
          reasons: [
            `Bloqueio obrigatório: parcela ${incInstNum}/${incInstTotal} do grupo ${incGroupKey} já lançada no ciclo ${incoming.competencia}`,
          ],
        });
        continue;
      }
    }

    // Rule 2 (Fatura vs. Itens Avulsos overlap on same card + cycle)
    const isCardTx = incoming.kind === 'cartao' || Boolean(incoming.cardName);
    if (isCardTx) {
      const sameCardCycleExisting = existingTxs.filter(
        (ex) =>
          ex.id !== incoming.id &&
          ex.competencia === incoming.competencia &&
          (ex.kind === 'cartao' || Boolean(ex.cardName)) &&
          getPaymentChannelLabel(ex).toLowerCase() === incChannel
      );
      if (sameCardCycleExisting.length > 0) {
        const incomingIsInvoice = looksLikeConsolidatedInvoiceTx(incoming);
        const existingInvoices = sameCardCycleExisting.filter(looksLikeConsolidatedInvoiceTx);
        const existingIndividualItems = sameCardCycleExisting.filter(
          (ex) => !looksLikeConsolidatedInvoiceTx(ex) && !ex.linkedInvoiceId
        );

        if (incomingIsInvoice && existingIndividualItems.length > 0) {
          const linkedItemsSum = Number(
            existingIndividualItems.reduce((sum, item) => sum + item.amount, 0).toFixed(2)
          );
          const invoiceTotal = Number(incoming.amount.toFixed(2));
          const difference = Number((invoiceTotal - linkedItemsSum).toFixed(2));
          conflicts.push({
            id: `${incoming.id}__${existingIndividualItems[0].id}`,
            incomingTx: incoming,
            existingTx: existingIndividualItems[0],
            conflictType: 'invoice_overlap',
            hardBlock: false,
            invoiceOverlapSummary: {
              invoiceTotal,
              linkedItemsSum,
              difference,
              cardName: getPaymentChannelLabel(incoming),
              competencia: incoming.competencia,
            },
            reasons: [
              `Sobreposição Fatura vs. Itens Avulsos (${existingIndividualItems.length} item(ns) já lançado(s) em ${getPaymentChannelLabel(incoming)})`,
            ],
          });
          continue;
        }

        if (!incomingIsInvoice && existingInvoices.length > 0) {
          const existingInv = existingInvoices[0];
          const linkedItemsSum = Number(
            (
              existingIndividualItems.reduce((sum, item) => sum + item.amount, 0) + incoming.amount
            ).toFixed(2)
          );
          const invoiceTotal = Number(existingInv.amount.toFixed(2));
          const difference = Number((invoiceTotal - linkedItemsSum).toFixed(2));
          conflicts.push({
            id: `${incoming.id}__${existingInv.id}`,
            incomingTx: incoming,
            existingTx: existingInv,
            conflictType: 'invoice_overlap',
            hardBlock: false,
            invoiceOverlapSummary: {
              invoiceTotal,
              linkedItemsSum,
              difference,
              cardName: getPaymentChannelLabel(incoming),
              competencia: incoming.competencia,
            },
            reasons: [
              `Sobreposição Itens Avulsos vs. Fatura Consolidada já registrada em ${getPaymentChannelLabel(incoming)}`,
            ],
          });
          continue;
        }
      }
    }

    // Rule 3 (Similarity: Cartão/Meio + Data + Valor)
    for (const existing of existingTxs) {
      if (existing.id === incoming.id) continue;

      // Never raise Lene vs Zeu duplicate warnings, and never cross-flag distinct Zeu line types (comissao_20 vs fixo_mensal)
      const exZeuType = inferZeuLineType(existing);
      if (incZeuType && exZeuType && incZeuType !== exZeuType) continue;
      const incomingRawHadLene = /\blene\b/i.test(
        `${incoming.description || ''} ${incoming.originalDescriptionAudit || ''}`
      );
      const existingRawHadLene = /\blene\b/i.test(
        `${existing.description || ''} ${existing.originalDescriptionAudit || ''}`
      );
      if (incomingRawHadLene !== existingRawHadLene && (incZeuType || exZeuType)) {
        continue;
      }

      const exChannel = getPaymentChannelLabel(existing).toLowerCase();
      if (incChannel !== exChannel) continue;

      const exCents = Math.abs(Math.round(existing.amount * 100));
      const centsDiff = Math.abs(incCents - exCents);
      if (centsDiff > tolCents) continue;

      const exDate = existing.dueDate || existing.purchaseDate;
      const dayDiff = isoDateDiffDays(incDate, exDate);
      const sameComp = existing.competencia === incoming.competencia;
      if (
        dayDiff > 1 &&
        !(
          sameComp &&
          existing.installmentNumber === incoming.installmentNumber &&
          existing.totalInstallments === incoming.totalInstallments
        )
      ) {
        continue;
      }

      const exDesc = normalizeDescriptionForKey(existing.description);
      const isDescEquivalent = descriptionsLookEquivalent(incDesc, exDesc);
      const descMatches =
        isDescEquivalent ||
        (dayDiff <= 1 && centsDiff === 0 && incChannel === exChannel);
      if (!descMatches) continue;

      const incMainCat = getTransactionCategory(incoming).trim().toLowerCase();
      const exMainCat = getTransactionCategory(existing).trim().toLowerCase();
      const isSoftWarning = !isDescEquivalent && incMainCat !== exMainCat;

      const reasons: string[] = [];
      if (isSoftWarning) {
        reasons.push('Aviso leve (descrição e categoria diferentes — provável lançamento distinto)');
      }
      if (dayDiff === 0) reasons.push('Mesma data');
      else if (dayDiff === 1) reasons.push('Data com diferença de ±1 dia');
      else reasons.push(`Mesma competência (${existing.competencia})`);

      if (centsDiff === 0) reasons.push('Valor idêntico');
      else reasons.push(`Valor aproximado (±R$ ${tolLabel})`);

      reasons.push(`Meio: ${getPaymentChannelLabel(existing)}`);
      if (isDescEquivalent) {
        reasons.push('Descrição equivalente');
      }

      conflicts.push({
        id: `${incoming.id}__${existing.id}`,
        incomingTx: incoming,
        existingTx: existing,
        conflictType: 'similarity',
        severity: isSoftWarning ? 'soft_warning' : 'conflict',
        hardBlock: false,
        reasons,
      });
      break; // Report the strongest match per incoming tx
    }
  }

  return conflicts;
}

/**
 * Clones fixed/recurring expenses (Boletos, Pix, Contas Fixas) from the previous month
 * into targetCompetencia as "Em aberto" (checked: false) without altering prior-month history
 * and skipping items already present in targetCompetencia.
 */
export function buildClonedFixedExpensesFromPreviousMonth(
  db: LocalFinanceDB,
  targetCompetencia: string,
  createdBy?: string
): {
  cloned: FinanceTransaction[];
  skippedAlreadyPresent: number;
  prevCompetencia: string;
} {
  const prevCompetencia = addMonthsToCompetencia(targetCompetencia, -1);
  const prevEffective = getEffectiveTransactionsForCompetencia(db, prevCompetencia);
  const prevFixedCandidates = prevEffective.filter(
    (tx) =>
      tx.kind !== 'cartao' &&
      !tx.cardName &&
      (tx.isRecurring || tx.kind === 'fixo')
  );

  // Deduplicate source candidates by normalized description + channel
  const uniqueSources = new Map<string, FinanceTransaction>();
  for (const tx of prevFixedCandidates) {
    const key = `${normalizeDescriptionForKey(tx.description)}|${getPaymentChannelLabel(tx).toLowerCase()}`;
    if (!uniqueSources.has(key)) {
      uniqueSources.set(key, tx);
    }
  }

  // Check items already materialized in targetCompetencia (stored non-virtual transactions)
  const existingTargetStored = db.transactions.filter(
    (tx) => tx.competencia === targetCompetencia && tx.kind !== 'cartao' && !tx.cardName
  );
  const existingTargetKeys = new Set(
    existingTargetStored.map(
      (tx) => `${normalizeDescriptionForKey(tx.description)}|${getPaymentChannelLabel(tx).toLowerCase()}`
    )
  );

  const cloned: FinanceTransaction[] = [];
  let skippedAlreadyPresent = 0;
  const nowIso = new Date().toISOString();

  for (const [key, src] of uniqueSources.entries()) {
    if (existingTargetKeys.has(key)) {
      skippedAlreadyPresent += 1;
      continue;
    }

    const srcDate = src.dueDate || src.purchaseDate || `${prevCompetencia}-10`;
    const dayNum = Number(srcDate.slice(8, 10)) || 10;
    const nextDate = clampDateInCompetencia(targetCompetencia, dayNum);
    const id = generateId('FIX');
    const groupId = generateId('GRPFIX');

    cloned.push({
      id,
      groupId,
      kind: 'fixo',
      sheetType: src.sheetType || (src.boletoPixType === 'Boleto' ? 'Boleto' : 'Fixo'),
      category: src.category,
      subcategory: src.subcategory,
      paymentMethod: src.paymentMethod || 'Pix',
      boletoPixType: src.boletoPixType,
      dueDate: src.dueDate ? nextDate : undefined,
      description: src.description,
      note: src.note || `Puxado de ${prevCompetencia}`,
      purchaseDate: nextDate,
      competencia: targetCompetencia,
      amount: Number(src.amount.toFixed(2)),
      originalAmount: Number(src.amount.toFixed(2)),
      paidAmount: 0,
      totalPurchaseAmount: Number(src.amount.toFixed(2)),
      installmentNumber: 1,
      totalInstallments: 1,
      isRecurring: true,
      recurringRuleId: src.recurringRuleId,
      projectedStatus: 'Previsto',
      checked: false,
      checkedAt: undefined,
      createdBy: createdBy || src.createdBy,
      source: 'recurring',
      importOrigin: 'Recorrente',
      importedAt: nowIso,
      fingerprint: buildCanonicalKey({
        cardName: getPaymentChannelLabel(src),
        competencia: targetCompetencia,
        description: src.description,
        installmentNumber: 1,
        totalInstallments: 1,
        amount: src.amount,
      }),
    });
  }

  return {
    cloned,
    skippedAlreadyPresent,
    prevCompetencia,
  };
}

/**
 * Finds suspected duplicate pairs already inside a cycle (for closing audit)
 * using the exact key: Cartão/Meio + Data exata + Valor exato + Parcela.
 */
export function findCycleDuplicatePairs(
  txs: FinanceTransaction[],
  ignoredPairIds?: string[]
): DuplicateConflictPair[] {
  const ignoredSet = new Set(ignoredPairIds || []);
  const groups = new Map<string, FinanceTransaction[]>();

  for (const tx of txs) {
    if (tx.id.startsWith('REC_')) continue;
    const exactKey = buildExactAntiDuplicateKey({
      cardName: getPaymentChannelLabel(tx),
      purchaseDate: tx.purchaseDate || tx.dueDate || '',
      amount: tx.amount,
      installmentNumber: tx.installmentNumber,
      totalInstallments: tx.totalInstallments,
    });
    const list = groups.get(exactKey) || [];
    list.push(tx);
    groups.set(exactKey, list);
  }

  const pairs: DuplicateConflictPair[] = [];
  for (const [, group] of groups.entries()) {
    if (group.length < 2) continue;
    // Prefer keeping the checked (paid) entry as primary; otherwise first entry by ID
    const sorted = [...group].sort((a, b) => {
      if (a.checked !== b.checked) return a.checked ? -1 : 1;
      return a.id.localeCompare(b.id);
    });
    const primary = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
      const copy = sorted[i];
      const canonicalPairId = [primary.id, copy.id].sort().join('__');
      if (ignoredSet.has(canonicalPairId)) continue;
      const instLabel = `${Math.max(1, copy.installmentNumber || 1)}/${Math.max(1, copy.totalInstallments || 1)}`;
      pairs.push({
        id: canonicalPairId,
        existingTx: primary,
        incomingTx: copy,
        reasons: [
          `Cartão/Meio: ${getPaymentChannelLabel(copy)}`,
          `Data exata: ${copy.purchaseDate || copy.dueDate || ''}`,
          'Valor exato',
          `Parcela ${instLabel}`,
        ],
      });
    }
  }

  return pairs;
}

/**
 * Safe Category/Subcategory Migration Impact Counter.
 */
export function getCategoryImpact(
  db: LocalFinanceDB,
  categoryName: string,
  subcategoryName?: string
): {
  transactions: FinanceTransaction[];
  recurringRules: RecurringExpenseRule[];
  totalCount: number;
} {
  const targetCat = categoryName.trim().toLowerCase();
  const targetSub = subcategoryName ? subcategoryName.trim().toLowerCase() : null;

  const affectedTxs = db.transactions.filter((tx) => {
    const catMatch = getTransactionCategory(tx).trim().toLowerCase() === targetCat;
    if (!catMatch) return false;
    if (!targetSub) return true;
    return getTransactionSubcategory(tx).trim().toLowerCase() === targetSub;
  });

  const affectedRules = db.recurringRules.filter((r) => {
    const catMatch = (r.category || '').trim().toLowerCase() === targetCat;
    if (!catMatch) return false;
    if (!targetSub) return true;
    return (r.subcategory || '').trim().toLowerCase() === targetSub;
  });

  return {
    transactions: affectedTxs,
    recurringRules: affectedRules,
    totalCount: affectedTxs.length + affectedRules.length,
  };
}

/**
 * Atomically migrates affected transactions & recurring rules from an old category/subcategory
 * to a target category/subcategory, ensuring zero broken data in App & Google Sheets.
 */
export function migrateCategoryRecords(
  db: LocalFinanceDB,
  params: {
    sourceCategory: string;
    sourceSubcategory?: string;
    targetCategory: string;
    targetSubcategory: string;
    nextCategories: CategoryConfig[];
  }
): { nextDb: LocalFinanceDB; migratedTxCount: number; migratedRuleCount: number } {
  const srcCat = params.sourceCategory.trim().toLowerCase();
  const srcSub = params.sourceSubcategory ? params.sourceSubcategory.trim().toLowerCase() : null;

  let migratedTxCount = 0;
  const nextTransactions = db.transactions.map((tx) => {
    const catMatch = getTransactionCategory(tx).trim().toLowerCase() === srcCat;
    const subMatch = !srcSub || getTransactionSubcategory(tx).trim().toLowerCase() === srcSub;
    if (catMatch && subMatch) {
      migratedTxCount += 1;
      return {
        ...tx,
        category: params.targetCategory,
        subcategory: params.targetSubcategory,
      };
    }
    return tx;
  });

  let migratedRuleCount = 0;
  const nextRules = db.recurringRules.map((rule) => {
    const catMatch = (rule.category || '').trim().toLowerCase() === srcCat;
    const subMatch = !srcSub || (rule.subcategory || '').trim().toLowerCase() === srcSub;
    if (catMatch && subMatch) {
      migratedRuleCount += 1;
      return {
        ...rule,
        category: params.targetCategory,
        subcategory: params.targetSubcategory,
      };
    }
    return rule;
  });

  return {
    nextDb: {
      ...db,
      categories: params.nextCategories,
      transactions: nextTransactions,
      recurringRules: nextRules,
    },
    migratedTxCount,
    migratedRuleCount,
  };
}

/**
 * Creates a dated 1-click JSON backup snapshot ready for immediate download.
 */
export function createDatedBackupSnapshot(db: LocalFinanceDB): {
  filename: string;
  json: string;
} {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  return {
    filename: `backup-inhouse-${yyyy}-${mm}-${dd}-${hh}${min}.json`,
    json: exportDBToJSON(db),
  };
}

/**
 * Returns a descending-sorted list of selectable YYYY-MM cycles covering
 * 18 historical months through +6 future months around the anchor cycle,
 * plus any historical cycle already present in checkpoints, transfers, closings, or transactions.
 */
export function buildSelectableCycles(
  db: LocalFinanceDB,
  anchorCompetencia: string
): string[] {
  const set = new Set<string>();
  const validAnchor = /^\d{4}-\d{2}$/.test(anchorCompetencia)
    ? anchorCompetencia
    : getCurrentCompetencia();
  const todayComp = getCurrentCompetencia();

  for (let offset = -18; offset <= 6; offset += 1) {
    set.add(addMonthsToCompetencia(validAnchor, offset));
    set.add(addMonthsToCompetencia(todayComp, offset));
  }

  for (const cp of db.checkpoints || []) {
    if (/^\d{4}-\d{2}$/.test(cp.competencia)) set.add(cp.competencia);
  }
  for (const trf of db.interTransfers || []) {
    if (/^\d{4}-\d{2}$/.test(trf.competencia)) set.add(trf.competencia);
  }
  for (const comp of Object.keys(db.monthlyClosings || {})) {
    if (/^\d{4}-\d{2}$/.test(comp)) set.add(comp);
  }
  for (const comp of Object.keys(db.historicoFechamento || {})) {
    if (/^\d{4}-\d{2}$/.test(comp)) set.add(comp);
  }
  for (const tx of db.transactions || []) {
    if (/^\d{4}-\d{2}$/.test(tx.competencia)) set.add(tx.competencia);
  }

  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export interface NextCycleOperationalSummary {
  currentCompetencia: string;
  nextCompetencia: string;
  futureCardInstallmentsTotal: number;
  futureCardInstallmentsCount: number;
  nextCycleRecurringTotal: number;
  nextCycleRecurringCount: number;
  totalNextCycleCommitments: number;
}

/**
 * Operational-safe aggregated summary of the NEXT cycle for Usuário / Evandro:
 * ONLY exposes 2 aggregated totals — (1) future card installments (N vezes) and
 * (2) expected monthly recurring Boletos/Pix total. Never leaks store bills list,
 * cash balances, gross sales, retention, or 70/30.
 */
export function computeNextCycleOperationalSummary(
  db: LocalFinanceDB,
  currentCompetencia: string
): NextCycleOperationalSummary {
  const nextCompetencia = addMonthsToCompetencia(currentCompetencia, 1);

  const nextCardTxs = getEffectiveTransactionsForCompetencia(db, nextCompetencia).filter(
    (tx) => (tx.kind === 'cartao' || Boolean(tx.cardName)) && tx.totalInstallments > 1
  );
  const futureCardInstallmentsTotal = Number(
    nextCardTxs.reduce((acc, tx) => acc + tx.amount, 0).toFixed(2)
  );
  const futureCardInstallmentsCount = nextCardTxs.length;

  const nextBills = computeCycleBillsBreakdown(db, nextCompetencia);
  const recurringItems = nextBills.items.filter((tx) => tx.isRecurring);
  const nextCycleRecurringTotal = Number(
    recurringItems.reduce((acc, tx) => acc + tx.amount, 0).toFixed(2)
  );
  const nextCycleRecurringCount = recurringItems.length;

  return {
    currentCompetencia,
    nextCompetencia,
    futureCardInstallmentsTotal,
    futureCardInstallmentsCount,
    nextCycleRecurringTotal,
    nextCycleRecurringCount,
    totalNextCycleCommitments: Number(
      (futureCardInstallmentsTotal + nextCycleRecurringTotal).toFixed(2)
    ),
  };
}

export interface CardsAndRecurringComparisonRow {
  key: string;
  label: string;
  shortLabel: string;
  currentAmount: number;
  currentCount: number;
  nextAmount: number;
  nextCount: number;
  unitSingular: string;
  unitPlural: string;
}

export interface CardsAndRecurringComparisonSummary {
  currentCompetencia: string;
  nextCompetencia: string;
  rows: CardsAndRecurringComparisonRow[];
  currentCardsTotal: number;
  nextCardsTotal: number;
  currentRecurringTotal: number;
  nextRecurringTotal: number;
  currentGrandTotal: number;
  nextGrandTotal: number;
  currentItemsCount: number;
  nextItemsCount: number;
}

/**
 * Master-only comparison between current cycle and next cycle for:
 * Cartão Atacadão, Banco Inter, Cartão Evandro, and Recorrentes mensais (Boletos/Pix).
 */
export function computeCardsAndRecurringComparison(
  db: LocalFinanceDB,
  currentCompetencia: string
): CardsAndRecurringComparisonSummary {
  const nextCompetencia = addMonthsToCompetencia(currentCompetencia, 1);

  const currentTxs = getEffectiveTransactionsForCompetencia(db, currentCompetencia);
  const nextTxs = getEffectiveTransactionsForCompetencia(db, nextCompetencia);

  const officialCards: Array<{ name: string; shortLabel: string }> = [
    { name: 'Cartão Atacadão', shortLabel: 'Atacadão' },
    { name: 'Banco Inter', shortLabel: 'Inter' },
    { name: 'Cartão Evandro', shortLabel: 'Evandro' },
  ];

  const rows: CardsAndRecurringComparisonRow[] = officialCards.map((card) => {
    const curMatches = currentTxs.filter(
      (tx) => (tx.kind === 'cartao' || Boolean(tx.cardName)) && tx.cardName === card.name
    );
    const nxtMatches = nextTxs.filter(
      (tx) => (tx.kind === 'cartao' || Boolean(tx.cardName)) && tx.cardName === card.name
    );
    return {
      key: card.name,
      label: card.name,
      shortLabel: card.shortLabel,
      currentAmount: Number(curMatches.reduce((sum, tx) => sum + tx.amount, 0).toFixed(2)),
      currentCount: curMatches.length,
      nextAmount: Number(nxtMatches.reduce((sum, tx) => sum + tx.amount, 0).toFixed(2)),
      nextCount: nxtMatches.length,
      unitSingular: 'parcela',
      unitPlural: 'parcelas',
    };
  });

  const curBills = computeCycleBillsBreakdown(db, currentCompetencia).items.filter(
    (tx) => tx.isRecurring
  );
  const nxtBills = computeCycleBillsBreakdown(db, nextCompetencia).items.filter(
    (tx) => tx.isRecurring
  );

  const currentRecurringTotal = Number(curBills.reduce((s, tx) => s + tx.amount, 0).toFixed(2));
  const nextRecurringTotal = Number(nxtBills.reduce((s, tx) => s + tx.amount, 0).toFixed(2));

  rows.push({
    key: 'Recorrentes mensais',
    label: 'Recorrentes mensais',
    shortLabel: 'Recorrentes',
    currentAmount: currentRecurringTotal,
    currentCount: curBills.length,
    nextAmount: nextRecurringTotal,
    nextCount: nxtBills.length,
    unitSingular: 'recorrente',
    unitPlural: 'recorrentes',
  });

  const currentCardsTotal = Number(
    rows
      .slice(0, 3)
      .reduce((s, r) => s + r.currentAmount, 0)
      .toFixed(2)
  );
  const nextCardsTotal = Number(
    rows
      .slice(0, 3)
      .reduce((s, r) => s + r.nextAmount, 0)
      .toFixed(2)
  );

  return {
    currentCompetencia,
    nextCompetencia,
    rows,
    currentCardsTotal,
    nextCardsTotal,
    currentRecurringTotal,
    nextRecurringTotal,
    currentGrandTotal: Number((currentCardsTotal + currentRecurringTotal).toFixed(2)),
    nextGrandTotal: Number((nextCardsTotal + nextRecurringTotal).toFixed(2)),
    currentItemsCount: rows.reduce((s, r) => s + r.currentCount, 0),
    nextItemsCount: rows.reduce((s, r) => s + r.nextCount, 0),
  };
}

export const DEFAULT_RECONCILIATION_TOLERANCE_BRL = 0.05;

export function normalizeReconciliationToleranceBRL(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return DEFAULT_RECONCILIATION_TOLERANCE_BRL;
  return Number(Math.min(1, Math.max(0, num)).toFixed(2));
}

export function getReconciliationToleranceBRL(db?: Pick<LocalFinanceDB, 'reconciliationToleranceBRL'>): number {
  return normalizeReconciliationToleranceBRL(db?.reconciliationToleranceBRL);
}

export interface CardInstallmentImpactPreview {
  firstCompetencia: string;
  currentCompetencia: string;
  nextCompetencia: string;
  totalInstallments: number;
  installmentAmount: number;
  totalPurchaseAmount: number;
  inCurrentCycleCount: number;
  inCurrentCycleTotal: number;
  inNextCycleCount: number;
  inNextCycleTotal: number;
  inLaterCyclesCount: number;
  inLaterCyclesTotal: number;
  inEarlierCyclesCount: number;
  inEarlierCyclesTotal: number;
  schedule: {
    installmentNumber: number;
    competencia: string;
    amount: number;
  }[];
}

/**
 * Computes a pre-save 1/N impact breakdown showing how many installments fall into
 * the currently viewed cycle vs. the next cycle (and subsequent cycles), strictly based
 * on the card closing/due date without altering any Checkpoint competence.
 */
export function computeCardInstallmentImpactPreview(params: {
  purchaseDate: string;
  closingDay: number;
  totalInstallments: number;
  inputAmount: number;
  amountMode: 'total' | 'parcela';
  currentCompetencia: string;
}): CardInstallmentImpactPreview {
  const count = Math.max(1, Math.min(24, Math.floor(params.totalInstallments) || 1));
  const firstCompetencia = computeCardFirstCompetencia(params.purchaseDate, params.closingDay);
  const nextCompetencia = addMonthsToCompetencia(params.currentCompetencia, 1);

  const safeInput = Math.max(0, Number(params.inputAmount) || 0);
  const totalPurchaseAmount =
    params.amountMode === 'total'
      ? Number(safeInput.toFixed(2))
      : Number((safeInput * count).toFixed(2));

  const perInstallmentBase =
    params.amountMode === 'total'
      ? Math.floor((totalPurchaseAmount / count) * 100) / 100
      : Number(safeInput.toFixed(2));

  const remainderCents =
    params.amountMode === 'total'
      ? Math.round(totalPurchaseAmount * 100) - Math.round(perInstallmentBase * 100) * count
      : 0;

  let inCurrentCycleCount = 0;
  let inCurrentCycleTotal = 0;
  let inNextCycleCount = 0;
  let inNextCycleTotal = 0;
  let inLaterCyclesCount = 0;
  let inLaterCyclesTotal = 0;
  let inEarlierCyclesCount = 0;
  let inEarlierCyclesTotal = 0;

  const schedule: CardInstallmentImpactPreview['schedule'] = [];

  for (let idx = 0; idx < count; idx += 1) {
    const installmentNumber = idx + 1;
    const comp = addMonthsToCompetencia(firstCompetencia, idx);
    const extraCent = idx < remainderCents ? 0.01 : 0;
    const amount = Number((perInstallmentBase + extraCent).toFixed(2));
    schedule.push({ installmentNumber, competencia: comp, amount });

    if (comp === params.currentCompetencia) {
      inCurrentCycleCount += 1;
      inCurrentCycleTotal += amount;
    } else if (comp === nextCompetencia) {
      inNextCycleCount += 1;
      inNextCycleTotal += amount;
    } else if (comp > nextCompetencia) {
      inLaterCyclesCount += 1;
      inLaterCyclesTotal += amount;
    } else {
      inEarlierCyclesCount += 1;
      inEarlierCyclesTotal += amount;
    }
  }

  return {
    firstCompetencia,
    currentCompetencia: params.currentCompetencia,
    nextCompetencia,
    totalInstallments: count,
    installmentAmount: Number((perInstallmentBase + (remainderCents > 0 ? 0.01 : 0)).toFixed(2)),
    totalPurchaseAmount,
    inCurrentCycleCount,
    inCurrentCycleTotal: Number(inCurrentCycleTotal.toFixed(2)),
    inNextCycleCount,
    inNextCycleTotal: Number(inNextCycleTotal.toFixed(2)),
    inLaterCyclesCount,
    inLaterCyclesTotal: Number(inLaterCyclesTotal.toFixed(2)),
    inEarlierCyclesCount,
    inEarlierCyclesTotal: Number(inEarlierCyclesTotal.toFixed(2)),
    schedule,
  };
}

export interface CycleConsolidationOriginInfo {
  origin: CycleConsolidationOrigin;
  label: string;
  detail: string;
  hasCheckpoint: boolean;
  hasInterTransfers: boolean;
  isManualRetroactive: boolean;
}

/**
 * Determines how a cycle's balance in RESUMO / Fechamento was consolidated:
 * Checkpoint + Inter, Somente Inter (Caixa), Somente Checkpoint (Referência),
 * or Carga manual retroativa (when closing values were manually entered/imported without Checkpoint/Inter logs).
 */
export function determineCycleConsolidationOrigin(
  db: LocalFinanceDB,
  competencia: string,
  liveOverrides?: { grossSales?: number; shoppbudEntry?: number; pagbankEntry?: number }
): CycleConsolidationOriginInfo {
  const latestCp = getLatestCheckpointForCompetencia(db, competencia);
  const interSummary = computeInterCashSummary(db, competencia);
  const savedClosing = db.monthlyClosings?.[competencia];

  const hasCheckpoint = Boolean(latestCp);
  const hasInterTransfers = interSummary.transfers.length > 0;

  if (hasCheckpoint && hasInterTransfers) {
    return {
      origin: 'checkpoint_inter',
      label: 'Checkpoint + Inter',
      detail: 'Consolidado com fotografia de competência (Checkpoint) e entradas reais de caixa (Banco Inter).',
      hasCheckpoint,
      hasInterTransfers,
      isManualRetroactive: false,
    };
  }

  if (hasInterTransfers && !hasCheckpoint) {
    return {
      origin: 'inter_only',
      label: 'Somente Inter (Caixa)',
      detail: 'Consolidado por transferências de caixa no Banco Inter (sem Checkpoint de competência vinculado).',
      hasCheckpoint,
      hasInterTransfers,
      isManualRetroactive: false,
    };
  }

  if (hasCheckpoint && !hasInterTransfers) {
    return {
      origin: 'checkpoint_only',
      label: 'Somente Checkpoint (Referência)',
      detail: 'Baseado apenas na fotografia Shoppbud/PagBank; registre as transferências no Inter quando o caixa cair.',
      hasCheckpoint,
      hasInterTransfers,
      isManualRetroactive: false,
    };
  }

  const hasManualValues =
    Boolean(savedClosing && (savedClosing.grossSales > 0 || savedClosing.netReceived > 0)) ||
    Boolean(
      liveOverrides &&
        ((liveOverrides.grossSales || 0) > 0 ||
          (liveOverrides.shoppbudEntry || 0) > 0 ||
          (liveOverrides.pagbankEntry || 0) > 0)
    );

  if (hasManualValues || savedClosing?.consolidationOrigin === 'manual_retroactive') {
    return {
      origin: 'manual_retroactive',
      label: 'Carga manual retroativa',
      detail: 'Valores consolidados manualmente no Fechamento/Planilha sem registros automáticos de Checkpoint ou Inter.',
      hasCheckpoint: false,
      hasInterTransfers: false,
      isManualRetroactive: true,
    };
  }

  return {
    origin: 'empty',
    label: 'Aguardando entradas',
    detail: 'Nenhuma entrada de caixa (Inter), Checkpoint ou carga manual lançada neste ciclo ainda.',
    hasCheckpoint: false,
    hasInterTransfers: false,
    isManualRetroactive: false,
  };
}

// ============================================================================
// HISTORICO_FECHAMENTO — FALLBACK SOMENTE LEITURA & ANÁLISE HISTÓRICA (2022–2026+)
// ============================================================================

export const PARTNERSHIP_START_COMPETENCIA = '2026-03';
export const PRE_PARTNERSHIP_START_COMPETENCIA = '2026-01';
export const PRE_PARTNERSHIP_END_COMPETENCIA = '2026-02';

export type HistoricalPhaseKey = 'legado' | 'pre_parceria' | 'parceria';

export function classifyHistoricalPhase(competencia: string): HistoricalPhaseKey {
  if (competencia >= PARTNERSHIP_START_COMPETENCIA) return 'parceria';
  if (competencia >= PRE_PARTNERSHIP_START_COMPETENCIA) return 'pre_parceria';
  return 'legado';
}

/**
 * Official 70/30 partnership rule (effective from 2026-03 onwards):
 * - Ciclo < "2026-03": Legacy (Retido_Loja_70 = 0, Repasse_Evandro_30 = 0)
 * - Ciclo >= "2026-03": 70/30 applied ONLY when Liquido_Total > 0 (deficits = 0)
 */
export function computePartnership7030Split(
  competencia: string,
  liquidoTotal: number
): {
  isPartnership: boolean;
  retidoLoja70: number;
  repasseEvandro30: number;
  semDistribuicaoDeficit: boolean;
} {
  const isPartnership = competencia >= PARTNERSHIP_START_COMPETENCIA;
  const isPositive = liquidoTotal > 0.0001;
  if (!isPartnership || !isPositive) {
    return {
      isPartnership,
      retidoLoja70: 0,
      repasseEvandro30: 0,
      semDistribuicaoDeficit: !isPositive,
    };
  }
  const repasseEvandro30 = Number((liquidoTotal * 0.3).toFixed(2));
  const retidoLoja70 = Number((liquidoTotal - repasseEvandro30).toFixed(2));
  return {
    isPartnership: true,
    retidoLoja70,
    repasseEvandro30,
    semDistribuicaoDeficit: false,
  };
}

/**
 * Balance Audit gate:
 * Liquido_Total = Entradas_Brutas - Custo_Operacional_Saidas (excluding Não saída & Adiantamentos_Socio_Ciclo).
 * If `|Liquido_Calculado - Saldo_Referencia| > 0.01`, blocks the 70/30 distribution and reports exact divergence.
 */
export function computeCycleBalanceAudit(params: {
  totalBrutoEntradas: number;
  custoOperacionalSaidas: number;
  saldoReferencia?: number | null;
}): CycleBalanceAuditResult {
  const liquidoCalculado = Number(
    (params.totalBrutoEntradas - params.custoOperacionalSaidas).toFixed(2)
  );
  const hasRef =
    typeof params.saldoReferencia === 'number' && Number.isFinite(params.saldoReferencia);
  if (!hasRef) {
    return {
      liquidoCalculado,
      saldoReferencia: null,
      divergenciaBRL: 0,
      isBlocked: false,
    };
  }
  const refVal = Number((params.saldoReferencia as number).toFixed(2));
  const divergenciaBRL = Number((liquidoCalculado - refVal).toFixed(2));
  const isBlocked = Math.abs(divergenciaBRL) > 0.01;
  return {
    liquidoCalculado,
    saldoReferencia: refVal,
    divergenciaBRL,
    isBlocked,
    reason: isBlocked
      ? `Auditoria de saldo bloqueou a divisão 70/30: Líquido calculado (${formatBRL(
          liquidoCalculado
        )}) difere do saldo de referência (${formatBRL(refVal)}) em ${formatBRL(
          divergenciaBRL
        )} (> R$ 0,01).`
      : undefined,
  };
}

/**
 * Deterministic cleanup of stale k/N projections:
 * If a card installment is completed (k === N, Realizado/imported/paid) in cycle C (e.g. 2026-12 3/3),
 * removes any lingering open `Previsto` projection of the same `cartao + grupoParcelamentoId`
 * (or equivalent card + normalized description + N + amount) in future open cycles > C (e.g. 2027-01).
 * NEVER touches locked (`Travado`) cycles or manual transactions.
 */
export function cleanupStaleCompletedInstallmentProjections(db: LocalFinanceDB): {
  nextDb: LocalFinanceDB;
  removedCount: number;
  removedIds: string[];
  affectedCycles: string[];
} {
  const completedGroups = new Map<
    string,
    {
      cardNorm: string;
      groupId: string;
      descNorm: string;
      totalInstallments: number;
      amountCents: number;
      completedCompetencia: string;
    }
  >();

  for (const tx of db.transactions) {
    if (tx.kind !== 'cartao' && !tx.cardName) continue;
    const totalN = Math.max(1, tx.totalInstallments || 1);
    const currK = Math.max(1, tx.installmentNumber || 1);
    if (totalN <= 1 || currK < totalN) continue;
    if (tx.projectedStatus === 'Previsto' && !tx.checked) continue;

    const cardNorm = normalizeCardIdentity(tx.cardName);
    const groupId = getTransactionGrupoParcelamentoId(tx) || '';
    const key = `${cardNorm}|${groupId}`;
    const existing = completedGroups.get(key);
    if (!existing || tx.competencia < existing.completedCompetencia) {
      completedGroups.set(key, {
        cardNorm,
        groupId,
        descNorm: normalizeDescriptionForKey(tx.description),
        totalInstallments: totalN,
        amountCents: Math.abs(Math.round((tx.amount || 0) * 100)),
        completedCompetencia: tx.competencia,
      });
    }
  }

  if (completedGroups.size === 0) {
    return { nextDb: db, removedCount: 0, removedIds: [], affectedCycles: [] };
  }

  const completedList = Array.from(completedGroups.values());
  const removedIds: string[] = [];
  const affectedCyclesSet = new Set<string>();

  const nextTransactions = db.transactions.filter((tx) => {
    if (tx.kind !== 'cartao' && !tx.cardName) return true;
    if (tx.projectedStatus !== 'Previsto' || tx.checked) return true;
    if (tx.origemLancamento === 'manual' || tx.source === 'manual') return true;
    if (isCycleLocked(db, tx.competencia)) return true;

    const cardNorm = normalizeCardIdentity(tx.cardName);
    const groupId = getTransactionGrupoParcelamentoId(tx);
    const descNorm = normalizeDescriptionForKey(tx.description);
    const totalN = Math.max(1, tx.totalInstallments || 1);
    const amountCents = Math.abs(Math.round((tx.amount || 0) * 100));

    const matchesCompleted = completedList.some((cg) => {
      if (cg.cardNorm !== cardNorm) return false;
      if (tx.competencia <= cg.completedCompetencia) return false;
      if (cg.groupId && groupId === cg.groupId) return true;
      return (
        cg.totalInstallments === totalN &&
        cg.descNorm === descNorm &&
        Math.abs(cg.amountCents - amountCents) <= 5
      );
    });

    if (matchesCompleted) {
      removedIds.push(tx.id);
      affectedCyclesSet.add(tx.competencia);
      return false;
    }
    return true;
  });

  if (removedIds.length === 0) {
    return { nextDb: db, removedCount: 0, removedIds: [], affectedCycles: [] };
  }

  return {
    nextDb: { ...db, transactions: nextTransactions },
    removedCount: removedIds.length,
    removedIds,
    affectedCycles: Array.from(affectedCyclesSet).sort(),
  };
}

/**
 * Returns invoice Resumo vs. Lancamentos reconciliations for a cycle that still have
 * an unconfirmed divergence > R$ 0,01 (blocking cycle lock until Adjustment/Encargos is added or confirmed).
 */
export function getUnresolvedInvoiceReconciliationsForCycle(
  db: LocalFinanceDB,
  competencia: string
): InvoiceReconciliationRecord[] {
  const list = db.invoiceReconciliationByCycle?.[competencia] || [];
  return list.filter(
    (rec) => Math.abs(rec.diffBRL) > 0.01 && !rec.adjustmentLineAdded && !rec.adjustmentConfirmed
  );
}

export function buildHistoricalSummaryFromClosing(
  rec: MonthlyClosingRecord,
  isLocked: boolean
): HistoricalClosingSummary {
  const zeuGross = Number((rec.interZeuGrossTotal ?? rec.totalRecoveredByZeu ?? 0).toFixed(2));
  const pwaIn = rec.interPwaInhouseTotal ?? 0;
  const shoppbudIn = rec.interShoppbudTotal ?? rec.shoppbudAvailable ?? rec.netReceived ?? 0;
  const pagbankIn = rec.interPagBankTotal ?? rec.pagbankBalance ?? 0;
  const totalEntradas = Number((pwaIn + shoppbudIn + pagbankIn + zeuGross).toFixed(2));
  const totalCompromissos = Number(
    (
      (rec.totalCards || 0) +
      (rec.totalBillsFixed || 0) +
      (rec.zeuMonitoringAmount || 0) +
      (rec.fuelTotal || 0)
    ).toFixed(2)
  );
  // If individual cost fields are 0 but netProfit and totalEntradas imply commitments, derive cleanly
  const derivedCompromissos =
    totalCompromissos > 0
      ? totalCompromissos
      : totalEntradas > 0 && Number.isFinite(rec.netProfit)
        ? Number(Math.max(0, totalEntradas - rec.netProfit).toFixed(2))
        : 0;
  const liquidoTotal = Number((rec.netProfit ?? totalEntradas - derivedCompromissos).toFixed(2));
  const split = computePartnership7030Split(rec.competencia, liquidoTotal);
  const isDeficit = liquidoTotal <= 0;
  const isPartnership = rec.competencia >= PARTNERSHIP_START_COMPETENCIA;
  const retido70 =
    isDeficit || !isPartnership
      ? 0
      : Number((rec.masterShare70 ?? split.retidoLoja70).toFixed(2));
  const repasse30 =
    isDeficit || !isPartnership
      ? 0
      : Number((rec.evandroProLabore30 ?? split.repasseEvandro30).toFixed(2));

  return {
    ciclo: rec.competencia,
    dataFechamento: rec.closedAt ? rec.closedAt.slice(0, 10) : '',
    status: isLocked || rec.cycleLocked || rec.status === 'Fechado' ? 'Travado' : 'Aberto',
    vendaBrutaRefMesAnt: Number((rec.grossSales || 0).toFixed(2)),
    retencaoShoppbudPct: Number((rec.franchiseCostPct || 0).toFixed(2)),
    entradaShoppbudInter: Number(shoppbudIn.toFixed(2)),
    entradaPagBankInter: Number(pagbankIn.toFixed(2)),
    entradaZeuConfirmada: Number((rec.interZeuGrossTotal ?? rec.totalRecoveredByZeu ?? 0).toFixed(2)),
    totalEntradasInter: totalEntradas,
    totalCompromissos: derivedCompromissos,
    pagoNoCiclo: derivedCompromissos,
    pendenteNoCiclo: 0,
    liquidoTotal,
    retidoLoja70: retido70,
    repasseEvandro30: repasse30,
    adiantamentosEvandro: Number((rec.evandroAdvances || 0).toFixed(2)),
    semDistribuicaoDeficit: isDeficit,
    observacoes: rec.notes,
    source: 'monthly_closing',
  };
}

export interface CycleHistoricalFallbackInfo {
  isHistoricalConsolidatedFallback: boolean;
  hasDetailedSaidas: boolean;
  hasDetailedEntradas: boolean;
  hasDetailedData: boolean;
  isTravado: boolean;
  record: HistoricalClosingSummary | null;
}

/**
 * Checks whether a cycle lacks individual entries in Lancamentos_Entradas / Lancamentos_Saidas
 * and should fall back (read-only) to consolidated figures from Historico_Fechamento.
 */
export function getCycleHistoricalFallback(
  db: LocalFinanceDB,
  competencia: string
): CycleHistoricalFallbackInfo {
  const hasDetailedSaidas = (db.transactions || []).some(
    (tx) => tx.competencia === competencia && !tx.id.startsWith('REC_')
  );
  const hasDetailedEntradas = (db.interTransfers || []).some(
    (trf) => trf.competencia === competencia
  );
  const hasDetailedData = hasDetailedSaidas || hasDetailedEntradas;

  const directHist = db.historicoFechamento?.[competencia] || null;
  let record: HistoricalClosingSummary | null = directHist;

  if (!record && db.monthlyClosings?.[competencia]) {
    const rec = db.monthlyClosings[competencia];
    const hasMeaningfulNumbers =
      Math.abs(rec.grossSales || 0) > 0.005 ||
      Math.abs(rec.netReceived || 0) > 0.005 ||
      Math.abs(rec.netProfit || 0) > 0.005 ||
      Math.abs(rec.totalCards || 0) > 0.005 ||
      Math.abs(rec.totalBillsFixed || 0) > 0.005;
    if (hasMeaningfulNumbers) {
      record = buildHistoricalSummaryFromClosing(rec, Boolean(db.lockedCycles?.[competencia]));
    }
  }

  const statusLower = (record?.status || '').trim().toLowerCase();
  const isTravado =
    statusLower === 'travado' ||
    statusLower === 'fechado' ||
    isCycleLocked(db, competencia);

  return {
    isHistoricalConsolidatedFallback: Boolean(!hasDetailedData && record),
    hasDetailedSaidas,
    hasDetailedEntradas,
    hasDetailedData,
    isTravado,
    record,
  };
}

/**
 * Returns chronological list of all navigable cycles covering Historico_Fechamento
 * (e.g., 2022-09 up to current/future cycles) plus current/future horizon.
 */
export function getNavigableCycles(
  db: LocalFinanceDB,
  selectedCompetencia: string
): string[] {
  const todayComp = getCurrentCompetencia();
  const known = new Set<string>([selectedCompetencia, todayComp]);

  Object.keys(db.historicoFechamento || {}).forEach((c) => /^\d{4}-\d{2}$/.test(c) && known.add(c));
  Object.keys(db.monthlyClosings || {}).forEach((c) => /^\d{4}-\d{2}$/.test(c) && known.add(c));
  (db.checkpoints || []).forEach((cp) => /^\d{4}-\d{2}$/.test(cp.competencia) && known.add(cp.competencia));
  (db.interTransfers || []).forEach((t) => /^\d{4}-\d{2}$/.test(t.competencia) && known.add(t.competencia));
  (db.transactions || []).forEach((tx) => /^\d{4}-\d{2}$/.test(tx.competencia) && known.add(tx.competencia));

  const sortedKnown = Array.from(known).sort((a, b) => a.localeCompare(b));
  const minComp = sortedKnown[0] || selectedCompetencia;
  const maxBase = sortedKnown[sortedKnown.length - 1] || todayComp;
  const maxComp = addMonthsToCompetencia(maxBase > todayComp ? maxBase : todayComp, 3);

  const continuous: string[] = [];
  let cursor = minComp;
  let guard = 0;
  while (cursor <= maxComp && guard < 180) {
    continuous.push(cursor);
    cursor = addMonthsToCompetencia(cursor, 1);
    guard += 1;
  }
  return continuous;
}

export interface HistoricalCyclePoint {
  competencia: string;
  label: string;
  year: string;
  phase: HistoricalPhaseKey;
  status: string;
  isHistoricalFallback: boolean;
  vendaBruta: number;
  entradasInter: number;
  debitos: number;
  /** Active displayed net result (Liquido_Total in caixa_real, Liquido_Operacional in operacional_limpa) */
  saldoLiquido: number;
  /** Real cash net result (Liquido_Total) */
  saldoLiquidoReal: number;
  /** Clean operational net result (Liquido_Total + Retirada_Investimento_Crystian) */
  saldoOperacionalLimpo: number;
  /** Retirada_Investimento_Crystian recorded in Historico_Fechamento */
  retiradaCrystian: number;
  retidoLoja70: number;
  repasseEvandro30: number;
  /** Used in the 70/30 chart: only cycles >= 2026-03 (0 on deficit, null prior to partnership) */
  partnershipNetProfit: number | null;
  partnershipRepasse30: number | null;
  retencaoPct: number;
}

export interface HistoricalPhaseMetrics {
  key: HistoricalPhaseKey;
  title: string;
  periodLabel: string;
  monthsCount: number;
  avgVendaBruta: number;
  avgEntradas: number;
  avgDebitos: number;
  avgSaldo: number;
  minSaldo: number;
  minSaldoCiclo: string | null;
  maxSaldo: number;
  maxSaldoCiclo: string | null;
  totalVendaBruta: number;
  totalEntradas: number;
  totalDebitos: number;
  totalSaldoAcumulado: number;
}

export interface HistoricalYearMetrics {
  year: string;
  monthsCount: number;
  faturamentoBruto: number;
  entradas: number;
  debitos: number;
  saldo: number;
}

export interface HistoricalBusinessAnalysis {
  totalCycles: number;
  earliestCycle: string | null;
  latestCycle: string | null;
  series: HistoricalCyclePoint[];
  partnershipSeries: HistoricalCyclePoint[];
  phases: Record<HistoricalPhaseKey, HistoricalPhaseMetrics>;
  years: HistoricalYearMetrics[];
  // 1. Crescimento de receita (Parceria vs. Legado e vs. Pré-Parceria)
  growthVsLegadoBRL: number;
  growthVsLegadoPct: number | null;
  growthVsPreParceriaBRL: number;
  growthVsPreParceriaPct: number | null;
  growthBasisLabel: 'Venda Bruta' | 'Entradas Inter';
  // 2. Eficiência de caixa
  entradasSobreBrutaPct: number | null;
  debitosSobreEntradasPct: number | null;
  parceriaEntradasSobreBrutaPct: number | null;
  parceriaDebitosSobreEntradasPct: number | null;
  // 3. Consistência de lucro
  positiveMonthsCount: number;
  negativeMonthsCount: number;
  zeroMonthsCount: number;
  positiveRatePct: number;
  worstDeficitBRL: number;
  worstDeficitCiclo: string | null;
  bestSurplusBRL: number;
  bestSurplusCiclo: string | null;
  // 4. Governança 70/30 (Parceria >= 2026-03)
  parceriaRepasses30Total: number;
  parceriaRetido70Total: number;
  parceriaDeficitsTotal: number; // positive magnitude of accumulated deficits in >= 2026-03
  parceriaDeficitMonthsCount: number;
  parceriaLiquidoAcumulado: number;
  governanceAlertLevel: 'ok' | 'atencao' | 'critico';
  governanceRecommendation: string;
  cashViewMode: HistoricalCashViewMode;
  totalRetiradaCrystian: number;
  crystianMonthsCount: number;
}

/**
 * Builds the unified chronological historical series combining Historico_Fechamento
 * (consolidated fallback for historical cycles) with live detailed cycles.
 */
export function getConsolidatedHistoricalSeries(
  db: LocalFinanceDB,
  cashViewMode: HistoricalCashViewMode = 'caixa_real'
): HistoricalCyclePoint[] {
  const cycleSet = new Set<string>();
  Object.keys(db.historicoFechamento || {}).forEach((c) => /^\d{4}-\d{2}$/.test(c) && cycleSet.add(c));
  Object.keys(db.monthlyClosings || {}).forEach((c) => /^\d{4}-\d{2}$/.test(c) && cycleSet.add(c));
  (db.checkpoints || []).forEach((cp) => /^\d{4}-\d{2}$/.test(cp.competencia) && cycleSet.add(cp.competencia));
  (db.interTransfers || []).forEach((t) => /^\d{4}-\d{2}$/.test(t.competencia) && cycleSet.add(t.competencia));
  (db.transactions || []).forEach((tx) => /^\d{4}-\d{2}$/.test(tx.competencia) && cycleSet.add(tx.competencia));

  const sorted = Array.from(cycleSet).sort((a, b) => a.localeCompare(b));
  const points: HistoricalCyclePoint[] = [];

  for (const comp of sorted) {
    const fallback = getCycleHistoricalFallback(db, comp);
    let vendaBruta = 0;
    let entradasInter = 0;
    let debitos = 0;
    let saldoLiquido = 0;
    let retidoLoja70 = 0;
    let repasseEvandro30 = 0;
    let retencaoPct = 0;
    let status = 'Aberto';

    const manualEditedRecord =
      db.historicoFechamento?.[comp]?.source === 'manual_history_edit'
        ? db.historicoFechamento[comp]
        : null;

    if (
      manualEditedRecord ||
      (fallback.isHistoricalConsolidatedFallback && fallback.record)
    ) {
      const r = (manualEditedRecord || fallback.record)!;
      vendaBruta = r.vendaBrutaRefMesAnt;
      entradasInter = r.totalEntradasInter;
      debitos = r.totalCompromissos;
      saldoLiquido = r.liquidoTotal;
      const rule7030 = computePartnership7030Split(comp, saldoLiquido);
      if (rule7030.isPartnership && saldoLiquido > 0) {
        if (manualEditedRecord) {
          retidoLoja70 = rule7030.retidoLoja70;
          repasseEvandro30 = rule7030.repasseEvandro30;
        } else {
          const hasStoredSplit = r.retidoLoja70 > 0 || r.repasseEvandro30 > 0;
          retidoLoja70 = hasStoredSplit ? r.retidoLoja70 : rule7030.retidoLoja70;
          repasseEvandro30 = hasStoredSplit ? r.repasseEvandro30 : rule7030.repasseEvandro30;
        }
      } else {
        retidoLoja70 = 0;
        repasseEvandro30 = 0;
      }
      retencaoPct = r.retencaoShoppbudPct;
      status = r.status || (fallback.isTravado ? 'Travado' : 'Aberto');
    } else {
      const saved = db.monthlyClosings?.[comp];
      const inter = computeInterCashSummary(db, comp);
      const totals = computeMonthTotals(db, comp);
      const locked = isCycleLocked(db, comp);

      vendaBruta = Number((inter.grossSalesShoppbud || saved?.grossSales || 0).toFixed(2));
      const zeuGross = Math.max(inter.zeuGrossToInter, totals.zeuRecoveredMonthTotal);
      const liveEntradas =
        inter.interTotalAvailable > 0
          ? inter.interTotalAvailable
          : Number(
              (
                (saved?.interPwaInhouseTotal || 0) +
                (saved?.interShoppbudTotal ?? saved?.shoppbudAvailable ?? saved?.netReceived ?? 0) +
                (saved?.interPagBankTotal ?? saved?.pagbankBalance ?? 0) +
                zeuGross
              ).toFixed(2)
            );
      entradasInter = Number(liveEntradas.toFixed(2));
      debitos = Number(totals.custoOperacionalSaidas.toFixed(2));
      saldoLiquido =
        saved && locked
          ? Number(saved.netProfit.toFixed(2))
          : Number((entradasInter - debitos).toFixed(2));

      const liveSplit = computePartnership7030Split(comp, saldoLiquido);
      if (liveSplit.isPartnership && saldoLiquido > 0) {
        retidoLoja70 =
          saved && locked && saved.masterShare70 !== undefined
            ? Number(saved.masterShare70.toFixed(2))
            : liveSplit.retidoLoja70;
        repasseEvandro30 =
          saved && locked && saved.evandroProLabore30 !== undefined
            ? Number(saved.evandroProLabore30.toFixed(2))
            : liveSplit.repasseEvandro30;
      } else {
        retidoLoja70 = 0;
        repasseEvandro30 = 0;
      }

      retencaoPct =
        inter.grossSalesShoppbud > 0
          ? inter.shoppbudRetentionPct
          : saved?.franchiseCostPct ?? 0;
      status = locked ? 'Travado' : saved?.status || 'Aberto';
    }

    const retiradaCrystian = Number(
      Math.max(
        0,
        manualEditedRecord?.retiradaInvestimentoCrystian ??
          db.historicoFechamento?.[comp]?.retiradaInvestimentoCrystian ??
          0
      ).toFixed(2)
    );
    const saldoLiquidoReal = Number(saldoLiquido.toFixed(2));
    const saldoOperacionalLimpo = Number((saldoLiquidoReal + retiradaCrystian).toFixed(2));
    const activeSaldoLiquido =
      cashViewMode === 'operacional_limpa' ? saldoOperacionalLimpo : saldoLiquidoReal;

    // Skip completely zeroed future cycles that have no historical record
    const hasAnyValue =
      Math.abs(vendaBruta) > 0.005 ||
      Math.abs(entradasInter) > 0.005 ||
      Math.abs(debitos) > 0.005 ||
      Math.abs(saldoLiquidoReal) > 0.005 ||
      Math.abs(retiradaCrystian) > 0.005;
    if (!hasAnyValue && !fallback.record && !manualEditedRecord) continue;

    const isPartnership = comp >= PARTNERSHIP_START_COMPETENCIA;
    points.push({
      competencia: comp,
      label: formatCompetenciaShort(comp),
      year: comp.slice(0, 4),
      phase: classifyHistoricalPhase(comp),
      status,
      isHistoricalFallback: fallback.isHistoricalConsolidatedFallback,
      vendaBruta: Number(vendaBruta.toFixed(2)),
      entradasInter: Number(entradasInter.toFixed(2)),
      debitos: Number(debitos.toFixed(2)),
      saldoLiquido: activeSaldoLiquido,
      saldoLiquidoReal,
      saldoOperacionalLimpo,
      retiradaCrystian,
      retidoLoja70: Number(retidoLoja70.toFixed(2)),
      repasseEvandro30: Number(repasseEvandro30.toFixed(2)),
      partnershipNetProfit: isPartnership ? activeSaldoLiquido : null,
      partnershipRepasse30: isPartnership
        ? saldoLiquidoReal > 0
          ? Number(repasseEvandro30.toFixed(2))
          : 0
        : null,
      retencaoPct: Number(retencaoPct.toFixed(2)),
    });
  }

  return points;
}

function summarizePhase(
  key: HistoricalPhaseKey,
  title: string,
  periodLabel: string,
  items: HistoricalCyclePoint[]
): HistoricalPhaseMetrics {
  const count = items.length;
  if (count === 0) {
    return {
      key,
      title,
      periodLabel,
      monthsCount: 0,
      avgVendaBruta: 0,
      avgEntradas: 0,
      avgDebitos: 0,
      avgSaldo: 0,
      minSaldo: 0,
      minSaldoCiclo: null,
      maxSaldo: 0,
      maxSaldoCiclo: null,
      totalVendaBruta: 0,
      totalEntradas: 0,
      totalDebitos: 0,
      totalSaldoAcumulado: 0,
    };
  }
  let totalVendaBruta = 0;
  let totalEntradas = 0;
  let totalDebitos = 0;
  let totalSaldo = 0;
  let minItem = items[0];
  let maxItem = items[0];

  for (const pt of items) {
    totalVendaBruta += pt.vendaBruta;
    totalEntradas += pt.entradasInter;
    totalDebitos += pt.debitos;
    totalSaldo += pt.saldoLiquido;
    if (pt.saldoLiquido < minItem.saldoLiquido) minItem = pt;
    if (pt.saldoLiquido > maxItem.saldoLiquido) maxItem = pt;
  }

  return {
    key,
    title,
    periodLabel,
    monthsCount: count,
    avgVendaBruta: Number((totalVendaBruta / count).toFixed(2)),
    avgEntradas: Number((totalEntradas / count).toFixed(2)),
    avgDebitos: Number((totalDebitos / count).toFixed(2)),
    avgSaldo: Number((totalSaldo / count).toFixed(2)),
    minSaldo: Number(minItem.saldoLiquido.toFixed(2)),
    minSaldoCiclo: minItem.competencia,
    maxSaldo: Number(maxItem.saldoLiquido.toFixed(2)),
    maxSaldoCiclo: maxItem.competencia,
    totalVendaBruta: Number(totalVendaBruta.toFixed(2)),
    totalEntradas: Number(totalEntradas.toFixed(2)),
    totalDebitos: Number(totalDebitos.toFixed(2)),
    totalSaldoAcumulado: Number(totalSaldo.toFixed(2)),
  };
}

/**
 * Executive business analysis dynamically calculated from Historico_Fechamento + active cycles.
 */
export function computeHistoricalBusinessAnalysis(
  db: LocalFinanceDB,
  cashViewMode: HistoricalCashViewMode = 'caixa_real',
  options?: { minCompetencia?: string }
): HistoricalBusinessAnalysis {
  const fullSeries = getConsolidatedHistoricalSeries(db, cashViewMode);
  const series = options?.minCompetencia
    ? fullSeries.filter((pt) => pt.competencia >= options.minCompetencia!)
    : fullSeries;
  const totalRetiradaCrystian = Number(
    series.reduce((acc, p) => acc + p.retiradaCrystian, 0).toFixed(2)
  );
  const crystianMonthsCount = series.filter((p) => p.retiradaCrystian > 0.005).length;
  const legadoItems = series.filter((p) => p.phase === 'legado');
  const preItems = series.filter((p) => p.phase === 'pre_parceria');
  const parceriaItems = series.filter((p) => p.phase === 'parceria');

  const phases: Record<HistoricalPhaseKey, HistoricalPhaseMetrics> = {
    legado: summarizePhase('legado', 'Legado', '2022-09 a 2025-12', legadoItems),
    pre_parceria: summarizePhase('pre_parceria', 'Pré-Parceria', '2026-01 a 2026-02', preItems),
    parceria: summarizePhase('parceria', 'Parceria 70/30', '2026-03+', parceriaItems),
  };

  // Year-by-year aggregation (2023, 2024, 2025, 2026+ and 2022 if present)
  const yearMap = new Map<string, HistoricalYearMetrics>();
  for (const pt of series) {
    const existing = yearMap.get(pt.year) || {
      year: pt.year,
      monthsCount: 0,
      faturamentoBruto: 0,
      entradas: 0,
      debitos: 0,
      saldo: 0,
    };
    existing.monthsCount += 1;
    existing.faturamentoBruto = Number((existing.faturamentoBruto + pt.vendaBruta).toFixed(2));
    existing.entradas = Number((existing.entradas + pt.entradasInter).toFixed(2));
    existing.debitos = Number((existing.debitos + pt.debitos).toFixed(2));
    existing.saldo = Number((existing.saldo + pt.saldoLiquido).toFixed(2));
    yearMap.set(pt.year, existing);
  }
  const years = Array.from(yearMap.values()).sort((a, b) => a.year.localeCompare(b.year));

  // 1. Revenue growth: prefer Venda Bruta when populated across phases, fallback to Entradas Inter
  const useGrossForGrowth =
    phases.parceria.avgVendaBruta > 0 &&
    (phases.legado.avgVendaBruta > 0 || phases.pre_parceria.avgVendaBruta > 0);
  const growthBasisLabel: 'Venda Bruta' | 'Entradas Inter' = useGrossForGrowth
    ? 'Venda Bruta'
    : 'Entradas Inter';
  const parcRev = useGrossForGrowth ? phases.parceria.avgVendaBruta : phases.parceria.avgEntradas;
  const legRev = useGrossForGrowth ? phases.legado.avgVendaBruta : phases.legado.avgEntradas;
  const preRev = useGrossForGrowth
    ? phases.pre_parceria.avgVendaBruta
    : phases.pre_parceria.avgEntradas;

  const growthVsLegadoBRL = Number((parcRev - legRev).toFixed(2));
  const growthVsLegadoPct =
    legRev > 0 && phases.parceria.monthsCount > 0
      ? Number((((parcRev - legRev) / legRev) * 100).toFixed(1))
      : null;

  const growthVsPreParceriaBRL = Number((parcRev - preRev).toFixed(2));
  const growthVsPreParceriaPct =
    preRev > 0 && phases.parceria.monthsCount > 0
      ? Number((((parcRev - preRev) / preRev) * 100).toFixed(1))
      : null;

  // 2. Cash efficiency (overall & partnership)
  const grossValidCycles = series.filter((p) => p.vendaBruta > 0);
  const sumBrutaValid = grossValidCycles.reduce((acc, p) => acc + p.vendaBruta, 0);
  const sumEntradasForBruta = grossValidCycles.reduce((acc, p) => acc + p.entradasInter, 0);
  const entradasSobreBrutaPct =
    sumBrutaValid > 0 ? Number(((sumEntradasForBruta / sumBrutaValid) * 100).toFixed(1)) : null;

  const sumEntradasAll = series.reduce((acc, p) => acc + p.entradasInter, 0);
  const sumDebitosAll = series.reduce((acc, p) => acc + p.debitos, 0);
  const debitosSobreEntradasPct =
    sumEntradasAll > 0 ? Number(((sumDebitosAll / sumEntradasAll) * 100).toFixed(1)) : null;

  const parcGrossValid = parceriaItems.filter((p) => p.vendaBruta > 0);
  const parcBrutaSum = parcGrossValid.reduce((acc, p) => acc + p.vendaBruta, 0);
  const parcEntradasGrossSum = parcGrossValid.reduce((acc, p) => acc + p.entradasInter, 0);
  const parceriaEntradasSobreBrutaPct =
    parcBrutaSum > 0 ? Number(((parcEntradasGrossSum / parcBrutaSum) * 100).toFixed(1)) : null;

  const parceriaDebitosSobreEntradasPct =
    phases.parceria.totalEntradas > 0
      ? Number(((phases.parceria.totalDebitos / phases.parceria.totalEntradas) * 100).toFixed(1))
      : null;

  // 3. Profit consistency
  let positiveMonthsCount = 0;
  let negativeMonthsCount = 0;
  let zeroMonthsCount = 0;
  let worstDeficitBRL = 0;
  let worstDeficitCiclo: string | null = null;
  let bestSurplusBRL = 0;
  let bestSurplusCiclo: string | null = null;

  for (const pt of series) {
    if (pt.saldoLiquido > 0.005) {
      positiveMonthsCount += 1;
      if (pt.saldoLiquido > bestSurplusBRL) {
        bestSurplusBRL = pt.saldoLiquido;
        bestSurplusCiclo = pt.competencia;
      }
    } else if (pt.saldoLiquido < -0.005) {
      negativeMonthsCount += 1;
      if (pt.saldoLiquido < worstDeficitBRL) {
        worstDeficitBRL = pt.saldoLiquido;
        worstDeficitCiclo = pt.competencia;
      }
    } else {
      zeroMonthsCount += 1;
    }
  }
  const positiveRatePct =
    series.length > 0 ? Number(((positiveMonthsCount / series.length) * 100).toFixed(1)) : 0;

  // 4. 70/30 Governance Alert (Partnership >= 2026-03) — 70/30 distribution stays strictly on real Liquido_Total
  const parceriaRepasses30Total = Number(
    parceriaItems.reduce((acc, p) => acc + (p.saldoLiquidoReal > 0 ? p.repasseEvandro30 : 0), 0).toFixed(2)
  );
  const parceriaRetido70Total = Number(
    parceriaItems.reduce((acc, p) => acc + (p.saldoLiquidoReal > 0 ? p.retidoLoja70 : 0), 0).toFixed(2)
  );
  const parceriaDeficitItems = parceriaItems.filter((p) => p.saldoLiquido < -0.005);
  const parceriaDeficitsTotal = Number(
    parceriaDeficitItems.reduce((acc, p) => acc + Math.abs(p.saldoLiquido), 0).toFixed(2)
  );
  const parceriaDeficitMonthsCount = parceriaDeficitItems.length;
  const parceriaLiquidoAcumulado = phases.parceria.totalSaldoAcumulado;

  let governanceAlertLevel: 'ok' | 'atencao' | 'critico' = 'ok';
  let governanceRecommendation =
    'Operação equilibrada na parceria 70/30. Mantenha reserva técnica de 10% a 15% na loja para absorver meses de reposição mais alta.';

  if (parceriaItems.length === 0) {
    governanceRecommendation =
      'Sincronize o histórico a partir de Mar/2026 para monitorar repasses 30% frente a eventuais déficits da parceria.';
  } else if (parceriaDeficitsTotal > 0 && parceriaRepasses30Total >= parceriaDeficitsTotal * 0.5) {
    governanceAlertLevel = parceriaDeficitsTotal > parceriaRetido70Total ? 'critico' : 'atencao';
    governanceRecommendation =
      parceriaDeficitsTotal > parceriaRetido70Total
        ? 'Déficits da parceria superam o retido 70% da loja: adote regra de compensação acumulada (abater déficit antes do próximo repasse 30%) e crie reserva de caixa.'
        : 'Houve repasse 30% em meses positivos enquanto a loja absorveu déficits em outros ciclos: recomenda-se compensar déficits acumulados ou reter 15% como fundo de reserva antes da distribuição.';
  } else if (parceriaDeficitsTotal > 0) {
    governanceAlertLevel = 'atencao';
    governanceRecommendation =
      'Existem meses deficitários na parceria: valide se a reserva retida pela loja (70%) cobre a reposição futura antes de liberar novos repasses.';
  }

  return {
    totalCycles: series.length,
    earliestCycle: series[0]?.competencia || null,
    latestCycle: series[series.length - 1]?.competencia || null,
    series,
    partnershipSeries: parceriaItems,
    phases,
    years,
    growthVsLegadoBRL,
    growthVsLegadoPct,
    growthVsPreParceriaBRL,
    growthVsPreParceriaPct,
    growthBasisLabel,
    entradasSobreBrutaPct,
    debitosSobreEntradasPct,
    parceriaEntradasSobreBrutaPct,
    parceriaDebitosSobreEntradasPct,
    positiveMonthsCount,
    negativeMonthsCount,
    zeroMonthsCount,
    positiveRatePct,
    worstDeficitBRL: Number(worstDeficitBRL.toFixed(2)),
    worstDeficitCiclo,
    bestSurplusBRL: Number(bestSurplusBRL.toFixed(2)),
    bestSurplusCiclo,
    parceriaRepasses30Total,
    parceriaRetido70Total,
    parceriaDeficitsTotal,
    parceriaDeficitMonthsCount,
    parceriaLiquidoAcumulado,
    governanceAlertLevel,
    governanceRecommendation,
    cashViewMode,
    totalRetiradaCrystian,
    crystianMonthsCount,
  };
}

/**
 * Classifies a transaction into its explicit origin badge for UI display & filtering.
 */
export function getTransactionOriginBadge(tx: FinanceTransaction): TransactionOriginBadge {
  if (looksLikeConsolidatedInvoiceTx(tx)) return 'Fatura Fechada';
  if ((tx.totalInstallments || 1) > 1) return 'Parcela k/N';
  if (tx.isRecurring || Boolean(tx.recurringRuleId) || tx.source === 'recurring') {
    return 'Recorrente Herdado';
  }
  return 'Manual';
}

export function matchesPurchaseOriginFilter(
  tx: FinanceTransaction,
  filter: PurchaseOriginFilter
): boolean {
  if (filter === 'todos') return true;
  const badge = getTransactionOriginBadge(tx);
  const isAdvance = isPartnerAdvanceTransaction(tx);
  const isNaoSaida = classifyTransactionFlow(tx, tx.competencia).isNaoSaida;
  if (filter === 'faturas_fechadas') return badge === 'Fatura Fechada';
  if (filter === 'parcelas') return badge === 'Parcela k/N';
  if (filter === 'recorrentes') return isRecurringMonthlySeriesBill(tx);
  if (filter === 'avulsos_pix') return isAvulsoPixBill(tx);
  if (filter === 'manuais') return badge === 'Manual';
  if (filter === 'adiantamento_socio') return isAdvance && !isNaoSaida;
  if (filter === 'saidas') return !isNaoSaida && !isAdvance;
  if (filter === 'nao_saida') return isNaoSaida;
  return true;
}

export interface CardOrProjectionEditResult {
  nextDb: LocalFinanceDB;
  updatedCount: number;
  blockedCycles: string[];
}

/**
 * Edits a card purchase, future installment (k/N), or projected transaction on an open/future cycle.
 * NEVER modifies any locked cycle and NEVER writes a reopen log on historical locked cycles.
 * Preserves `originalAmount` whenever a projected/inherited amount is manually adjusted.
 */
export function applyCardOrProjectionEdit(
  db: LocalFinanceDB,
  originalTx: FinanceTransaction,
  updates: CardOrProjectionEditPayload,
  scope: 'single' | 'future',
  actorEmail?: string
): CardOrProjectionEditResult {
  const normalizedDate =
    normalizeToISODate(updates.purchaseDate) ||
    normalizeToISODate(originalTx.purchaseDate) ||
    getTodayISO();
  const targetCompetencia = /^\d{4}-\d{2}$/.test(updates.competencia)
    ? updates.competencia
    : normalizedDate.slice(0, 7);

  if (isCycleLocked(db, originalTx.competencia)) {
    return { nextDb: db, updatedCount: 0, blockedCycles: [originalTx.competencia] };
  }
  if (isCycleLocked(db, targetCompetencia)) {
    return { nextDb: db, updatedCount: 0, blockedCycles: [targetCompetencia] };
  }

  const cleanDescription = updates.description.trim() || originalTx.description;
  const safeAmount = Number(Math.max(0.01, updates.amount).toFixed(2));
  const cleanNote = updates.note?.trim() || undefined;
  const cleanAttachment = updates.attachmentNote?.trim() || undefined;
  const nowIso = new Date().toISOString();

  let updatedCount = 0;
  const nextTransactions = db.transactions.map((item) => {
    const isTarget =
      scope === 'single'
        ? item.id === originalTx.id
        : item.id === originalTx.id ||
          (Boolean(originalTx.groupId) &&
            item.groupId === originalTx.groupId &&
            item.competencia >= originalTx.competencia &&
            !isCycleLocked(db, item.competencia));

    if (!isTarget) return item;
    if (isCycleLocked(db, item.competencia)) return item;

    updatedCount += 1;
    const isPrimary = item.id === originalTx.id;
    const nextComp = isPrimary ? targetCompetencia : item.competencia;
    const nextDate = isPrimary ? normalizedDate : item.purchaseDate;
    const wasProjectedOrSeries =
      item.projectedStatus === 'Previsto' ||
      (item.totalInstallments || 1) > 1 ||
      item.isRecurring ||
      Boolean(item.recurringRuleId);
    const nextOriginalAmount =
      item.originalAmount !== undefined
        ? item.originalAmount
        : Math.abs(safeAmount - item.amount) > 0.005 && wasProjectedOrSeries
          ? Number(item.amount.toFixed(2))
          : undefined;

    const promoted = Boolean(updates.promoteToPaid && isPrimary);
    const nextChecked = promoted ? true : item.checked;
    const nextProjectedStatus: 'Previsto' | 'Realizado' | undefined = promoted
      ? 'Realizado'
      : item.projectedStatus;

    return {
      ...item,
      description: cleanDescription,
      amount: safeAmount,
      originalAmount: nextOriginalAmount,
      paidAmount: nextChecked ? safeAmount : item.paidAmount || 0,
      totalPurchaseAmount:
        (item.totalInstallments || 1) > 1
          ? Number((safeAmount * item.totalInstallments).toFixed(2))
          : safeAmount,
      purchaseDate: nextDate,
      competencia: nextComp,
      category: updates.category,
      subcategory: updates.subcategory,
      note: cleanNote,
      attachmentNote: cleanAttachment,
      isClosedInvoice: isPrimary ? (updates.isClosedInvoice ?? item.isClosedInvoice) : item.isClosedInvoice,
      checked: nextChecked,
      checkedAt: promoted ? nowIso : item.checkedAt,
      projectedStatus: nextProjectedStatus,
      createdBy: item.createdBy || actorEmail,
      fingerprint: buildCanonicalKey({
        cardName: getPaymentChannelLabel(item),
        competencia: nextComp,
        description: cleanDescription,
        installmentNumber: item.installmentNumber || 1,
        totalInstallments: item.totalInstallments || 1,
        amount: safeAmount,
      }),
    };
  });

  return {
    nextDb: { ...db, transactions: nextTransactions },
    updatedCount,
    blockedCycles: [],
  };
}

export interface InvoiceReconciliationCandidate {
  cardName: string;
  competencia: string;
  invoiceTx: FinanceTransaction;
  unlinkedItems: FinanceTransaction[];
  unlinkedSum: number;
  difference: number;
}

/**
 * Detects closed card invoices in a cycle that have unlinked projected installments or
 * individual items on the same card + cycle, enabling 1-click "Conciliar Fatura com Parcelas".
 */
export function detectInvoiceReconciliationCandidates(
  db: LocalFinanceDB,
  competencia: string,
  cardFilter?: string
): InvoiceReconciliationCandidate[] {
  const cycleCardTxs = db.transactions.filter(
    (tx) =>
      tx.competencia === competencia &&
      (tx.kind === 'cartao' || Boolean(tx.cardName)) &&
      (!cardFilter || cardFilter === 'Todos' || tx.cardName === cardFilter)
  );

  const byCard = new Map<string, FinanceTransaction[]>();
  for (const tx of cycleCardTxs) {
    const key = tx.cardName || 'Cartão';
    const arr = byCard.get(key) || [];
    arr.push(tx);
    byCard.set(key, arr);
  }

  const candidates: InvoiceReconciliationCandidate[] = [];
  for (const [cardName, list] of byCard.entries()) {
    const closedInvoices = list.filter((tx) => looksLikeConsolidatedInvoiceTx(tx));
    if (closedInvoices.length === 0) continue;
    const primaryInvoice = closedInvoices[0];
    const unlinkedItems = list.filter(
      (tx) =>
        tx.id !== primaryInvoice.id &&
        !looksLikeConsolidatedInvoiceTx(tx) &&
        !tx.linkedInvoiceId
    );
    if (unlinkedItems.length === 0) continue;

    const unlinkedSum = Number(unlinkedItems.reduce((acc, t) => acc + t.amount, 0).toFixed(2));
    candidates.push({
      cardName,
      competencia,
      invoiceTx: primaryInvoice,
      unlinkedItems,
      unlinkedSum,
      difference: Number((primaryInvoice.amount - unlinkedSum).toFixed(2)),
    });
  }

  return candidates;
}

/**
 * Reconciles unlinked installments/avulsos into a closed invoice in 1 click so they
 * remain visible for traceability without ever adding on top of the closed invoice total.
 */
export function reconcileInvoiceWithInstallments(
  db: LocalFinanceDB,
  invoiceId: string,
  itemIds: string[],
  actorEmail?: string
): { nextDb: LocalFinanceDB; linkedCount: number; linkedSum: number; cardName: string } {
  const invoiceTx = db.transactions.find((t) => t.id === invoiceId);
  if (!invoiceTx || itemIds.length === 0) {
    return { nextDb: db, linkedCount: 0, linkedSum: 0, cardName: '' };
  }

  const idSet = new Set(itemIds);
  let linkedCount = 0;
  let linkedSum = 0;

  const nextTransactions = db.transactions.map((tx) => {
    if (tx.id === invoiceId) {
      const mergedLinks = Array.from(new Set([...(tx.linkedTransactionIds || []), ...itemIds]));
      return {
        ...tx,
        isClosedInvoice: true,
        linkedTransactionIds: mergedLinks,
      };
    }
    if (idSet.has(tx.id) && !tx.linkedInvoiceId) {
      linkedCount += 1;
      linkedSum += tx.amount;
      const tag = `Conciliado na fatura (${invoiceTx.description})`;
      return {
        ...tx,
        linkedInvoiceId: invoiceId,
        checked: true,
        projectedStatus: 'Realizado' as const,
        note: tx.note?.includes(tag) ? tx.note : tx.note ? `${tx.note} · ${tag}` : tag,
      };
    }
    return tx;
  });

  const cleanSum = Number(linkedSum.toFixed(2));
  const cardName = invoiceTx.cardName || 'Cartão';
  let nextDb: LocalFinanceDB = { ...db, transactions: nextTransactions };
  if (linkedCount > 0) {
    nextDb = appendAuditLog(
      nextDb,
      actorEmail || 'master',
      'Conciliou Fatura com Parcelas',
      `${cardName} (${invoiceTx.competencia}): ${linkedCount} item(ns) (${formatBRL(cleanSum)}) vinculados à fatura "${invoiceTx.description}"`
    );
    nextDb = enqueuePendingSync(
      nextDb,
      'tx',
      `Conciliação fatura ${cardName} (${linkedCount} parcela(s))`
    );
  }

  return { nextDb, linkedCount, linkedSum: cleanSum, cardName };
}

export interface ThreeMonthImpactSlot {
  competencia: string;
  label: string;
  monthName: string;
  beforeTotal: number;
  addedAmount: number;
  afterTotal: number;
  ceilingBaseline: number;
  exceedsCeiling: boolean;
  pctAfter: number;
}

export interface ThreeMonthInstallmentImpactSummary {
  slots: ThreeMonthImpactSlot[];
  hasAnyExceeding: boolean;
  ceilingBaseline: number;
  baselineLabel: string;
}

/**
 * Computes real-time 3-month card commitment impact when registering a new installment purchase (1/N),
 * e.g. "Janeiro sobe de R$ 1.920,40 para R$ 2.150,40", flagging months above the ceiling.
 */
export function computeThreeMonthInstallmentImpact(
  db: LocalFinanceDB,
  currentCompetencia: string,
  params: {
    purchaseDate: string;
    closingDay: number;
    totalInstallments: number;
    inputAmount: number;
    amountMode: 'total' | 'parcela';
  }
): ThreeMonthInstallmentImpactSummary {
  const restock = computeRestockCeilingSummary(db, currentCompetencia);
  const series = getConsolidatedHistoricalSeries(db);
  const recentWithEntries = series
    .filter((p) => p.competencia <= currentCompetencia && p.entradasInter > 0)
    .slice(-3);
  const avgEntradas =
    recentWithEntries.length > 0
      ? recentWithEntries.reduce((acc, p) => acc + p.entradasInter, 0) / recentWithEntries.length
      : 0;

  let ceilingBaseline = 0;
  let baselineLabel = 'teto estimado';
  if (restock.hasActiveCeiling && restock.tetoAtivo > 0) {
    ceilingBaseline = restock.tetoAtivo;
    baselineLabel = 'teto de reposição';
  } else if (avgEntradas > 0) {
    ceilingBaseline = Number((avgEntradas * 0.55).toFixed(2));
    baselineLabel = '55% da média de entradas (3m)';
  }

  const count = Math.max(1, Math.min(24, Math.round(params.totalInstallments || 1)));
  const firstComp = computeCardFirstCompetencia(params.purchaseDate, params.closingDay);
  const perParcela =
    params.inputAmount > 0
      ? params.amountMode === 'parcela'
        ? Number(params.inputAmount.toFixed(2))
        : Number((params.inputAmount / count).toFixed(2))
      : 0;

  const addedByComp = new Map<string, number>();
  if (perParcela > 0) {
    for (let i = 0; i < count; i += 1) {
      const comp = addMonthsToCompetencia(firstComp, i);
      addedByComp.set(comp, Number(((addedByComp.get(comp) || 0) + perParcela).toFixed(2)));
    }
  }

  const targetMonths = [1, 2, 3].map((offset) => addMonthsToCompetencia(currentCompetencia, offset));
  const MONTH_NAMES = [
    'Janeiro',
    'Fevereiro',
    'Março',
    'Abril',
    'Maio',
    'Junho',
    'Julho',
    'Agosto',
    'Setembro',
    'Outubro',
    'Novembro',
    'Dezembro',
  ];

  const slots: ThreeMonthImpactSlot[] = targetMonths.map((comp) => {
    const beforeTotal = Number(
      db.transactions
        .filter(
          (tx) =>
            tx.competencia === comp &&
            (tx.kind === 'cartao' || Boolean(tx.cardName)) &&
            !tx.linkedInvoiceId
        )
        .reduce((acc, tx) => acc + tx.amount, 0)
        .toFixed(2)
    );
    const addedAmount = addedByComp.get(comp) || 0;
    const afterTotal = Number((beforeTotal + addedAmount).toFixed(2));
    const exceedsCeiling = ceilingBaseline > 0 && afterTotal > ceilingBaseline;
    const pctAfter = ceilingBaseline > 0 ? Math.round((afterTotal / ceilingBaseline) * 100) : 0;
    const mIdx = Math.max(0, Math.min(11, (Number(comp.slice(5, 7)) || 1) - 1));

    return {
      competencia: comp,
      label: formatCompetenciaShort(comp),
      monthName: MONTH_NAMES[mIdx],
      beforeTotal,
      addedAmount,
      afterTotal,
      ceilingBaseline,
      exceedsCeiling,
      pctAfter,
    };
  });

  return {
    slots,
    hasAnyExceeding: slots.some((s) => s.exceedsCeiling && s.addedAmount > 0),
    ceilingBaseline,
    baselineLabel,
  };
}

export interface FutureCycleCashRadarSummary {
  competencia: string;
  isFutureOrOpenProjection: boolean;
  prevCompetencia: string;
  estimatedInflow: number;
  inflowBasisLabel: string;
  projectedFixedTotal: number;
  projectedFixedCount: number;
  projectedInstallmentsTotal: number;
  projectedInstallmentsCount: number;
  otherProjectedTotal: number;
  manualAvulsoCount: number;
  totalProjectedCommitments: number;
  breathingRoom: number; // Sobra / Fôlego para reposição e novas compras
  commitmentPct: number;
  status: 'confortavel' | 'atencao' | 'apertado';
}

/**
 * Computes the "Sobra / Fôlego do Ciclo" (Radar de Caixa) for future/open projection cycles
 * (e.g., 2027-01+), comparing estimated inflow (from previous month's sales/inflows)
 * against Contas Fixas Recorrentes + Parcelas Projetadas (k/N) + Compras Manuais Avulsas.
 */
export function computeFutureCycleCashRadar(
  db: LocalFinanceDB,
  competencia: string
): FutureCycleCashRadarSummary {
  const prevCompetencia = addMonthsToCompetencia(competencia, -1);
  const currentComp = getCurrentCompetencia();
  const effectiveTxs = getEffectiveTransactionsForCompetencia(db, competencia).filter(
    (tx) => !tx.linkedInvoiceId && !tx.excludedFromMonthCost
  );
  const confirmedInflows = computeInterCashSummary(db, competencia).interTotalAvailable;
  const isFutureOrOpenProjection =
    !isCycleLocked(db, competencia) &&
    (competencia > currentComp || (confirmedInflows <= 0.01 && effectiveTxs.length > 0));

  const prevHist = db.historicoFechamento?.[prevCompetencia];
  const prevClosing = db.monthlyClosings?.[prevCompetencia];
  const prevInter = computeInterCashSummary(db, prevCompetencia);
  const prevShoppbudSales = db.shoppbudByMonth?.[prevCompetencia]?.accumulatedSales || 0;
  const prevGross =
    prevClosing?.grossSales || prevHist?.vendaBrutaRefMesAnt || prevShoppbudSales || 0;
  const prevInflow =
    prevInter.interTotalAvailable > 0
      ? prevInter.interTotalAvailable
      : prevHist?.totalEntradasInter || prevClosing?.netReceived || 0;

  let estimatedInflow = 0;
  let inflowBasisLabel = `Sem referência em ${formatCompetenciaShort(prevCompetencia)}`;

  if (prevGross > 0 && prevInflow > 0) {
    estimatedInflow = Number(prevInflow.toFixed(2));
    inflowBasisLabel = `Base: Venda Bruta ${formatBRL(prevGross)} / Caixa de ${formatCompetenciaShort(prevCompetencia)}`;
  } else if (prevGross > 0) {
    estimatedInflow = Number((prevGross * 0.88).toFixed(2));
    inflowBasisLabel = `Estimado sobre Venda Bruta de ${formatCompetenciaShort(prevCompetencia)} (${formatBRL(prevGross)})`;
  } else if (prevInflow > 0) {
    estimatedInflow = Number(prevInflow.toFixed(2));
    inflowBasisLabel = `Base: Entradas de ${formatCompetenciaShort(prevCompetencia)}`;
  } else {
    const recent = getConsolidatedHistoricalSeries(db)
      .filter((p) => p.competencia < competencia && p.entradasInter > 0)
      .slice(-3);
    if (recent.length > 0) {
      estimatedInflow = Number(
        (recent.reduce((acc, p) => acc + p.entradasInter, 0) / recent.length).toFixed(2)
      );
      inflowBasisLabel = `Média dos últimos ${recent.length} ciclos com entradas`;
    }
  }

  let projectedFixedTotal = 0;
  let projectedFixedCount = 0;
  let projectedInstallmentsTotal = 0;
  let projectedInstallmentsCount = 0;
  let otherProjectedTotal = 0;
  let manualAvulsoCount = 0;

  for (const tx of effectiveTxs) {
    const badge = getTransactionOriginBadge(tx);
    if (badge === 'Recorrente Herdado') {
      projectedFixedTotal += tx.amount;
      projectedFixedCount += 1;
    } else if (badge === 'Parcela k/N') {
      projectedInstallmentsTotal += tx.amount;
      projectedInstallmentsCount += 1;
    } else {
      otherProjectedTotal += tx.amount;
      manualAvulsoCount += 1;
    }
  }

  projectedFixedTotal = Number(projectedFixedTotal.toFixed(2));
  projectedInstallmentsTotal = Number(projectedInstallmentsTotal.toFixed(2));
  otherProjectedTotal = Number(otherProjectedTotal.toFixed(2));

  const totalProjectedCommitments = Number(
    (projectedFixedTotal + projectedInstallmentsTotal + otherProjectedTotal).toFixed(2)
  );
  const breathingRoom = Number((estimatedInflow - totalProjectedCommitments).toFixed(2));
  const commitmentPct =
    estimatedInflow > 0
      ? Math.round((totalProjectedCommitments / estimatedInflow) * 100)
      : totalProjectedCommitments > 0
        ? 100
        : 0;

  const status: FutureCycleCashRadarSummary['status'] =
    breathingRoom < 0 || commitmentPct >= 85
      ? 'apertado'
      : commitmentPct >= 65
        ? 'atencao'
        : 'confortavel';

  return {
    competencia,
    isFutureOrOpenProjection,
    prevCompetencia,
    estimatedInflow,
    inflowBasisLabel,
    projectedFixedTotal,
    projectedFixedCount,
    projectedInstallmentsTotal,
    projectedInstallmentsCount,
    otherProjectedTotal,
    manualAvulsoCount,
    totalProjectedCommitments,
    breathingRoom,
    commitmentPct,
    status,
  };
}

/**
 * Finds the last paid (or most recent) amount for a recurring rule so the batch launcher
 * pre-fills the "Valor de costume / último valor pago" automatically.
 */
export function getLastPaidAmountForRule(db: LocalFinanceDB, rule: RecurringExpenseRule): number {
  const normDesc = normalizeDescriptionForKey(rule.description);
  const matches = db.transactions
    .filter(
      (tx) =>
        tx.recurringRuleId === rule.id ||
        tx.serieRecorrenciaId === rule.id ||
        (tx.kind !== 'cartao' && normalizeDescriptionForKey(tx.description) === normDesc)
    )
    .sort((a, b) => {
      if (a.checked !== b.checked) return a.checked ? -1 : 1;
      return b.competencia.localeCompare(a.competencia);
    });
  if (matches.length > 0 && matches[0].amount > 0) {
    return Number(matches[0].amount.toFixed(2));
  }
  return Number((rule.valorPadrao ?? rule.amount ?? 0).toFixed(2));
}

export interface BillDomainExceptionNotice {
  kind: 'zeu' | 'evandro' | 'picole';
  title: string;
  message: string;
  suggestedActionLabel?: string;
}

/**
 * Detects domain-specific recurring/entry exceptions (Zeu, Evandro, Picolé)
 * before saving so the user receives short, actionable guidance.
 */
export function detectBillDomainException(
  description: string,
  isRecurring?: boolean
): BillDomainExceptionNotice | null {
  const norm = description
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!norm) return null;

  if (/\b(zeu|lene|zelu)\b/.test(norm)) {
    return {
      kind: 'zeu',
      title: 'Regra de domínio · Zeu',
      message:
        'Para a Zeu, utilize o vínculo de 2 linhas (repasseZeuId: comissão 20% + fixo mensal) para evitar duplicidade ou divergência no fechamento.',
    };
  }

  if (/\bevandro\b/.test(norm)) {
    return {
      kind: 'evandro',
      title: 'Regra de domínio · Evandro (Sócio)',
      message:
        'Use a trilha de acerto/adiantamento do sócio (fora de Custo_Operacional_Saidas) para não descontar duas vezes antes da divisão 70/30.',
      suggestedActionLabel: 'Marcar como Adiantamento Sócio',
    };
  }

  if (/\bpicol[e]s?\b/.test(norm)) {
    return {
      kind: 'picole',
      title: 'Regra de domínio · Picolé (Sazonal)',
      message:
        'Picolé é reposição sazonal/variável — prefira lançamento avulso em Saídas em vez de série recorrente fixa.',
      suggestedActionLabel: isRecurring ? 'Lançar como avulso' : undefined,
    };
  }

  return null;
}

/**
 * Finds an existing non-card transaction in the active cycle that matches by
 * recurringRuleId/serieRecorrenciaId or normalized Lene->Zeu description.
 */
export function findSameMonthRecurringDuplicate(
  db: LocalFinanceDB,
  competencia: string,
  description: string,
  recurringRuleId?: string
): FinanceTransaction | null {
  const targetNorm = normalizeDescriptionForKey(normalizeLeneToZeuText(description).normalized);
  const candidates = db.transactions.filter(
    (tx) =>
      tx.competencia === competencia &&
      tx.kind !== 'cartao' &&
      !tx.cardName &&
      !tx.id.startsWith('VIRTUAL-')
  );
  for (const tx of candidates) {
    if (
      recurringRuleId &&
      (tx.recurringRuleId === recurringRuleId || tx.serieRecorrenciaId === recurringRuleId)
    ) {
      return tx;
    }
    const txNorm = normalizeDescriptionForKey(normalizeLeneToZeuText(tx.description).normalized);
    if (targetNorm && txNorm && txNorm === targetNorm) {
      return tx;
    }
  }
  return null;
}

export interface HistoricalRecurringSeriesItem {
  key: string;
  ruleId: string;
  displayName: string;
  legacyAlias?: string;
  category: string;
  subcategory?: string;
  paymentMethod: BillPaymentMethod;
  usualDayOfMonth: number;
  lastPaidAmount: number;
  lastPaidCompetencia?: string;
  inMonthCostDefault: boolean;
  sourceType: 'catalogo' | 'historico';
  rule?: RecurringExpenseRule;
  existingInActiveMonth: FinanceTransaction | null;
}

/**
 * Builds the unified "Puxar do Histórico / Série" list combining active recurringRules
 * and historical recurring/fixed bills across all cycles, normalizing "Lene" -> "Zeu"
 * and flagging items that already exist in the active cycle.
 */
export function buildHistoricalRecurringCatalog(
  db: LocalFinanceDB,
  activeCompetencia: string
): HistoricalRecurringSeriesItem[] {
  const itemsByNormKey = new Map<string, HistoricalRecurringSeriesItem>();

  const nonCardRealTxs = db.transactions.filter(
    (tx) => tx.kind !== 'cartao' && !tx.cardName && !tx.id.startsWith('VIRTUAL-')
  );

  const findLastPaidMeta = (
    ruleId: string | undefined,
    normKey: string
  ): { amount: number; competencia?: string; day?: number } => {
    const matching = nonCardRealTxs
      .filter((tx) => {
        if (ruleId && (tx.recurringRuleId === ruleId || tx.serieRecorrenciaId === ruleId)) {
          return true;
        }
        const txNorm = normalizeDescriptionForKey(normalizeLeneToZeuText(tx.description).normalized);
        return Boolean(normKey && txNorm === normKey);
      })
      .sort((a, b) => {
        if (a.checked !== b.checked) return a.checked ? -1 : 1;
        return b.competencia.localeCompare(a.competencia);
      });

    if (matching.length === 0) return { amount: 0 };
    const preferred = matching.find((m) => m.amount > 0) || matching[0];
    const dateStr = preferred.dueDate || preferred.purchaseDate || '';
    const parsedDay = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? Number.parseInt(dateStr.slice(8, 10), 10)
      : undefined;
    return {
      amount: Number((preferred.amount || 0).toFixed(2)),
      competencia: preferred.competencia,
      day: parsedDay && parsedDay >= 1 && parsedDay <= 31 ? parsedDay : undefined,
    };
  };

  // 1. Seed from active recurring rules
  for (const rule of db.recurringRules) {
    if (rule.active === false) continue;
    const normLabel = normalizeLeneToZeuText(rule.description);
    const displayName = normLabel.normalized || rule.description;
    const normKey = normalizeDescriptionForKey(displayName);
    if (!normKey) continue;

    const lastMeta = findLastPaidMeta(rule.id, normKey);
    const lastPaidAmount =
      lastMeta.amount > 0
        ? lastMeta.amount
        : Number((rule.valorPadrao ?? rule.amount ?? 0).toFixed(2));
    const existing = findSameMonthRecurringDuplicate(db, activeCompetencia, displayName, rule.id);

    itemsByNormKey.set(normKey, {
      key: rule.id,
      ruleId: rule.id,
      displayName,
      legacyAlias: normLabel.originalAudit,
      category: rule.category || 'Despesas Fixas',
      subcategory: rule.subcategory,
      paymentMethod: rule.paymentMethod === 'Pix' ? 'Pix' : 'Boleto',
      usualDayOfMonth: clampDay(
        rule.diaVencimentoPadrao ?? rule.dayOfMonth ?? lastMeta.day ?? 10,
        10
      ),
      lastPaidAmount,
      lastPaidCompetencia: lastMeta.competencia,
      inMonthCostDefault: rule.inMonthCostDefault !== false,
      sourceType: 'catalogo',
      rule,
      existingInActiveMonth: existing,
    });
  }

  // 2. Discover historical recurring/fixed bills from transactions not yet in recurringRules
  const txGroups = new Map<string, FinanceTransaction[]>();
  for (const tx of nonCardRealTxs) {
    if (tx.isPartnerAdvance || tx.isInvoiceAdjustment) continue;
    const normLabel = normalizeLeneToZeuText(tx.description);
    const normKey = normalizeDescriptionForKey(normLabel.normalized);
    if (!normKey || itemsByNormKey.has(normKey)) continue;
    const arr = txGroups.get(normKey) || [];
    arr.push(tx);
    txGroups.set(normKey, arr);
  }

  for (const [normKey, group] of txGroups.entries()) {
    const distinctMonths = new Set(group.map((g) => g.competencia));
    const hasRecurringFlag = group.some(
      (g) => g.isRecurring || g.source === 'recurring' || g.origemLancamento === 'recorrente'
    );
    // Include if explicitly marked recurring OR appeared in >= 2 distinct months in history
    if (!hasRecurringFlag && distinctMonths.size < 2) continue;

    const sorted = [...group].sort((a, b) => {
      if (a.checked !== b.checked) return a.checked ? -1 : 1;
      return b.competencia.localeCompare(a.competencia);
    });
    const latest = sorted.find((t) => t.amount > 0) || sorted[0];
    const normLabel = normalizeLeneToZeuText(latest.description);
    const displayName = normLabel.normalized || latest.description;
    const dateStr = latest.dueDate || latest.purchaseDate || '';
    const parsedDay = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? Number.parseInt(dateStr.slice(8, 10), 10)
      : 10;
    const inferredRuleId =
      latest.recurringRuleId || latest.serieRecorrenciaId || `HIST-${normKey.slice(0, 24)}`;
    const existing = findSameMonthRecurringDuplicate(
      db,
      activeCompetencia,
      displayName,
      latest.recurringRuleId || latest.serieRecorrenciaId
    );

    itemsByNormKey.set(normKey, {
      key: inferredRuleId,
      ruleId: inferredRuleId,
      displayName,
      legacyAlias: normLabel.originalAudit,
      category: getTransactionCategory(latest),
      subcategory: getTransactionSubcategory(latest),
      paymentMethod:
        latest.boletoPixType === 'Pix' || latest.paymentMethod === 'Pix' ? 'Pix' : 'Boleto',
      usualDayOfMonth: clampDay(parsedDay, 10),
      lastPaidAmount: Number((latest.amount || 0).toFixed(2)),
      lastPaidCompetencia: latest.competencia,
      inMonthCostDefault: !latest.excludedFromMonthCost,
      sourceType: 'historico',
      existingInActiveMonth: existing,
    });
  }

  return Array.from(itemsByNormKey.values()).sort((a, b) => {
    // Pending (not yet in active month) first, then alphabetical
    const aExists = Boolean(a.existingInActiveMonth);
    const bExists = Boolean(b.existingInActiveMonth);
    if (aExists !== bExists) return aExists ? 1 : -1;
    return a.displayName.localeCompare(b.displayName, 'pt-BR');
  });
}

export type AvulsoSubcategoryGroup =
  | 'Picolé / Sorvetes'
  | 'Marmitas'
  | 'Manutenção'
  | 'Diversos';

/**
 * Domain rule: Picolé / Sorvetes is ALWAYS treated as a manual/seasonal purchase,
 * never as a fixed monthly recurring series.
 */
export function isPicoleSeasonalTransaction(tx: FinanceTransaction): boolean {
  const hay = `${tx.description || ''} ${tx.subcategory || ''} ${tx.note || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return /\b(picoles?|sorvetes?)\b/.test(hay);
}

/**
 * Guards against internal cash transfers (e.g. PagBank -> Inter, Zeu -> Inter, Shoppbud -> Inter)
 * ever leaking into Avulsos / Pix operational outflows.
 */
export function isInternalTransferMirrorTransaction(tx: FinanceTransaction): boolean {
  const hay = `${tx.description || ''} ${tx.note || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return (
    /(pagbank|zeu|lene|shoppbud|pwa\s*inhouse)\s*(->|→|para|p\/)\s*inter/.test(hay) ||
    /transferencia\s+interna/.test(hay)
  );
}

/**
 * Monthly recurring series bills (Fixos/Pix) — strictly monthly series and the 2-line Zeu
 * link (`repasseZeuId`: comissão 20% + fixo mensal). Excludes cards, partner advances,
 * internal transfers, and seasonal Picolé entries.
 */
export function isRecurringMonthlySeriesBill(tx: FinanceTransaction): boolean {
  if (tx.kind === 'cartao' || Boolean(tx.cardName)) return false;
  if (isPartnerAdvanceTransaction(tx)) return false;
  if (isInternalTransferMirrorTransaction(tx)) return false;
  if (isPicoleSeasonalTransaction(tx)) return false;
  if (inferZeuLineType(tx) !== null || Boolean(tx.repasseZeuId)) return true;
  return Boolean(
    tx.isRecurring ||
      tx.recurringRuleId ||
      tx.serieRecorrenciaId ||
      tx.source === 'recurring' ||
      tx.origemLancamento === 'recorrente'
  );
}

/**
 * Manual / seasonal Avulsos & Pix operational outflows (e.g. Picolé, Marmitas, Manutenção,
 * Diversos). Excludes cards, monthly recurring series, partner advances, Não saída, and
 * internal transfers (PagBank -> Inter, Zeu -> Inter, etc.).
 */
export function isAvulsoPixBill(tx: FinanceTransaction): boolean {
  if (tx.kind === 'cartao' || Boolean(tx.cardName)) return false;
  if (isPartnerAdvanceTransaction(tx)) return false;
  if (isInternalTransferMirrorTransaction(tx)) return false;
  if (classifyTransactionFlow(tx, tx.competencia).isNaoSaida) return false;
  return !isRecurringMonthlySeriesBill(tx);
}

export function classifyAvulsoSubcategory(tx: FinanceTransaction): AvulsoSubcategoryGroup {
  const hay = `${tx.description || ''} ${tx.subcategory || ''} ${tx.category || ''} ${tx.note || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/\b(picoles?|sorvetes?|geladinhos?|acai)\b/.test(hay)) {
    return 'Picolé / Sorvetes';
  }
  if (/\b(marmitas?|almocos?|refeic|lanches?|quentinhas?)\b/.test(hay)) {
    return 'Marmitas';
  }
  if (
    /\b(manutenc|reparos?|consertos?|eletric|hidraul|pintur|limpez|pedreir|freezer|geladeira|equipament|oficina)\b/.test(
      hay
    )
  ) {
    return 'Manutenção';
  }
  return 'Diversos';
}

export interface CyclePayableSliceItem {
  id: string;
  label: string;
  amount: number;
  sublabel: string;
  cardName?: string;
  avulsoGroup?: AvulsoSubcategoryGroup;
  isZeuLinked?: boolean;
}

export interface CyclePayableSlice {
  key: 'cartoes' | 'recorrentes' | 'avulsos_pix';
  label: string;
  total: number;
  count: number;
  pct: number;
  items: CyclePayableSliceItem[];
}

export interface CyclePayableBreakdown {
  competencia: string;
  totalToPay: number;
  totalToPayGross: number;
  cartoesGross: number;
  cartoesDiscounts: number;
  cartoes: CyclePayableSlice;
  recorrentes: CyclePayableSlice;
  avulsosPix: CyclePayableSlice;
  adiantamentoSocioTotal: number;
  adiantamentoSocioCount: number;
  avulsoGroupTotals: Record<AvulsoSubcategoryGroup, { total: number; count: number }>;
  historicalFallbackTotal: number | null;
}

/**
 * Computes the single unified "Total a Pagar no Ciclo" 3-slice breakdown
 * (Cartões líquido + Recorrentes + Avulsos / Pix), deducting recognized invoice discounts/credits
 * (e.g. -R$ 17,10 on Cartão Atacadão) and keeping gross debits as secondary reference.
 */
export function computeCyclePayableBreakdown(
  db: LocalFinanceDB,
  competencia: string
): CyclePayableBreakdown {
  const effectiveTxs = getEffectiveTransactionsForCompetencia(db, competencia);

  const cartoesItems: CyclePayableSliceItem[] = [];
  const recorrentesItems: CyclePayableSliceItem[] = [];
  const avulsosItems: CyclePayableSliceItem[] = [];

  const avulsoGroupTotals: Record<AvulsoSubcategoryGroup, { total: number; count: number }> = {
    'Picolé / Sorvetes': { total: 0, count: 0 },
    Marmitas: { total: 0, count: 0 },
    Manutenção: { total: 0, count: 0 },
    Diversos: { total: 0, count: 0 },
  };

  let cartoesTotal = 0;
  let cartoesGross = 0;
  let cartoesDiscounts = 0;
  let recorrentesTotal = 0;
  let avulsosTotal = 0;
  let adiantamentoSocioTotal = 0;
  let adiantamentoSocioCount = 0;

  for (const tx of effectiveTxs) {
    if (classifyTransactionFlow(tx, competencia).isNaoSaida) continue;
    if (isInternalTransferMirrorTransaction(tx)) continue;

    const val = Number(tx.amount) || 0;
    if (val === 0) continue;

    if (isPartnerAdvanceTransaction(tx)) {
      if (val > 0) {
        adiantamentoSocioTotal += val;
        adiantamentoSocioCount += 1;
      }
      continue;
    }

    if (tx.kind === 'cartao' || Boolean(tx.cardName)) {
      if (tx.linkedInvoiceId) continue;
      cartoesTotal += val;
      if (val >= 0) {
        cartoesGross += val;
      } else {
        cartoesDiscounts += Math.abs(val);
      }
      const cardLabel = tx.cardName || 'Cartão';
      const parcLabel =
        (tx.totalInstallments || 1) > 1
          ? ` · ${tx.installmentNumber}/${tx.totalInstallments}`
          : '';
      const discountTag = val < 0 ? ' · Desconto/Abatimento' : '';
      cartoesItems.push({
        id: tx.id,
        label: normalizeLeneToZeuText(tx.description).normalized || tx.description,
        amount: Number(val.toFixed(2)),
        sublabel: `${cardLabel.replace('Cartão ', '').replace('Banco ', '')}${parcLabel}${discountTag}`,
        cardName: cardLabel,
      });
      continue;
    }

    if (val <= 0) continue;

    if (isRecurringMonthlySeriesBill(tx)) {
      recorrentesTotal += val;
      const isZeuLinked = inferZeuLineType(tx) !== null || Boolean(tx.repasseZeuId);
      const zeuSuffix =
        inferZeuLineType(tx) === 'comissao_20'
          ? 'Zeu · Comissão 20%'
          : inferZeuLineType(tx) === 'fixo_mensal'
            ? 'Zeu · Fixo mensal'
            : tx.boletoPixType || tx.paymentMethod || 'Recorrente';
      recorrentesItems.push({
        id: tx.id,
        label: normalizeLeneToZeuText(tx.description).normalized || tx.description,
        amount: Number(val.toFixed(2)),
        sublabel: zeuSuffix,
        isZeuLinked,
      });
      continue;
    }

    const group = classifyAvulsoSubcategory(tx);
    avulsosTotal += val;
    avulsoGroupTotals[group].total = Number((avulsoGroupTotals[group].total + val).toFixed(2));
    avulsoGroupTotals[group].count += 1;
    avulsosItems.push({
      id: tx.id,
      label: normalizeLeneToZeuText(tx.description).normalized || tx.description,
      amount: Number(val.toFixed(2)),
      sublabel: `${group} · ${tx.boletoPixType || tx.paymentMethod || 'Pix'}`,
      avulsoGroup: group,
    });
  }

  cartoesItems.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  recorrentesItems.sort((a, b) => b.amount - a.amount);
  avulsosItems.sort((a, b) => b.amount - a.amount);

  const safeCartoes = Number(cartoesTotal.toFixed(2));
  const safeCartoesGross = Number(cartoesGross.toFixed(2));
  const safeCartoesDiscounts = Number(cartoesDiscounts.toFixed(2));
  const safeRecorrentes = Number(recorrentesTotal.toFixed(2));
  const safeAvulsos = Number(avulsosTotal.toFixed(2));
  const totalToPay = Number((safeCartoes + safeRecorrentes + safeAvulsos).toFixed(2));
  const totalToPayGross = Number((safeCartoesGross + safeRecorrentes + safeAvulsos).toFixed(2));

  const pctBase = Math.max(0, safeCartoes) + safeRecorrentes + safeAvulsos;
  const pctOf = (v: number) =>
    pctBase > 0 ? Math.round((Math.max(0, v) / pctBase) * 1000) / 10 : 0;
  const histRec = getCycleHistoricalFallback(db, competencia).record;

  return {
    competencia,
    totalToPay,
    totalToPayGross,
    cartoesGross: safeCartoesGross,
    cartoesDiscounts: safeCartoesDiscounts,
    cartoes: {
      key: 'cartoes',
      label: 'Cartões',
      total: safeCartoes,
      count: cartoesItems.length,
      pct: pctOf(safeCartoes),
      items: cartoesItems,
    },
    recorrentes: {
      key: 'recorrentes',
      label: 'Recorrentes',
      total: safeRecorrentes,
      count: recorrentesItems.length,
      pct: pctOf(safeRecorrentes),
      items: recorrentesItems,
    },
    avulsosPix: {
      key: 'avulsos_pix',
      label: 'Avulsos / Boleto / Pix',
      total: safeAvulsos,
      count: avulsosItems.length,
      pct: pctOf(safeAvulsos),
      items: avulsosItems,
    },
    adiantamentoSocioTotal: Number(adiantamentoSocioTotal.toFixed(2)),
    adiantamentoSocioCount,
    avulsoGroupTotals,
    historicalFallbackTotal:
      totalToPay <= 0.005 && histRec && histRec.totalCompromissos > 0
        ? Number(histRec.totalCompromissos.toFixed(2))
        : null,
  };
}

/**
 * Returns discreet non-summing trails of post-dated Boletos purchased in `competencia`
 * whose dueDate / real competence lands in another month (e.g., Picolé bought in Nov
 * with +20d boleto maturing in Dez). Never summed in the origin month totals.
 */
export function getOriginMonthPostDatedBoletoTrails(
  db: LocalFinanceDB,
  competencia: string
): FinanceTransaction[] {
  return (db.transactions || [])
    .filter((tx) => {
      if (tx.kind === 'cartao' || Boolean(tx.cardName)) return false;
      if (tx.excludedFromMonthCost) return false;
      if (isInternalTransferMirrorTransaction(tx)) return false;
      const pDate = normalizeToISODate(tx.purchaseDate);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(pDate)) return false;
      return pDate.slice(0, 7) === competencia && tx.competencia !== competencia;
    })
    .sort((a, b) => (a.purchaseDate || '').localeCompare(b.purchaseDate || ''));
}








