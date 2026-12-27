import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckSquare,
  Edit3,
  History,
  Link2,
  Lock,
  Plus,
  Repeat,
  Save,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BillPaymentMethod,
  CategoryConfig,
  FinanceTransaction,
  LocalFinanceDB,
  RecurringExpenseRule,
} from '../types/finance';
import {
  clampDateInCompetencia,
  formatBRL,
  formatCompetenciaLong,
  formatCompetenciaShort,
  generateId,
  parseBRL,
} from '../utils/format';
import {
  buildHistoricalRecurringCatalog,
  detectBillDomainException,
  normalizeDescriptionForKey,
  normalizeLeneToZeuText,
  type HistoricalRecurringSeriesItem,
} from '../storage/localDb';

export interface RecurringBatchItemPayload {
  ruleId: string;
  description: string;
  category: string;
  subcategory?: string;
  paymentMethod: BillPaymentMethod;
  dueDate: string;
  amount: number;
  excludedFromMonthCost: boolean;
  isPartnerAdvance?: boolean;
  isRecurring?: boolean;
  allowDuplicateInCycle?: boolean;
}

interface RecurringBatchLauncherProps {
  isOpen: boolean;
  onClose: () => void;
  db: LocalFinanceDB;
  competencia: string;
  categories: CategoryConfig[];
  isMonthLocked: boolean;
  canEditCatalog: boolean;
  onBatchInsert: (items: RecurringBatchItemPayload[]) => void;
  onSaveRecurringRules: (rules: RecurringExpenseRule[], logSummary?: string) => void;
  onOpenExistingTransaction?: (tx: FinanceTransaction) => void;
  onOpenAuditDrawer?: () => void;
}

interface RowDraft {
  itemKey: string;
  selected: boolean;
  inMonthCost: boolean;
  isPartnerAdvance: boolean;
  asOneOff: boolean;
  paymentMethod: BillPaymentMethod;
  dueDate: string;
  amountText: string;
  alreadyLaunched: boolean;
  lastPaidHint: number;
}

const DEFAULT_MINIMERCADO_CATALOG: Array<{
  description: string;
  category: string;
  subcategory: string;
  paymentMethod: BillPaymentMethod;
  dayOfMonth: number;
  amount: number;
}> = [
  {
    description: 'Inhouse (Aluguel / Franquia)',
    category: 'Despesas Fixas',
    subcategory: 'Aluguel / Taxas Fixas',
    paymentMethod: 'Boleto',
    dayOfMonth: 10,
    amount: 0,
  },
  {
    description: 'Palm (Sistema / Mensalidade)',
    category: 'Despesas Fixas',
    subcategory: 'Software / Licenças',
    paymentMethod: 'Boleto',
    dayOfMonth: 10,
    amount: 0,
  },
  {
    description: 'MEI (DAS Mensal)',
    category: 'Impostos / Contabilidade',
    subcategory: 'MEI / DAS',
    paymentMethod: 'Boleto',
    dayOfMonth: 20,
    amount: 76.9,
  },
  {
    description: 'Internet Loja',
    category: 'Despesas Fixas',
    subcategory: 'Internet / Telefonia',
    paymentMethod: 'Boleto',
    dayOfMonth: 15,
    amount: 0,
  },
  {
    description: 'Totem Licença',
    category: 'Despesas Fixas',
    subcategory: 'Software / Licenças',
    paymentMethod: 'Boleto',
    dayOfMonth: 10,
    amount: 0,
  },
  {
    description: 'Zeu (Fixo Mensal)',
    category: 'Compras de Reposição',
    subcategory: 'Fornecedor Fixo',
    paymentMethod: 'Pix',
    dayOfMonth: 12,
    amount: 0,
  },
  {
    description: 'Marmitas (Fornecedor)',
    category: 'Compras de Reposição',
    subcategory: 'Refeições / Marmitas',
    paymentMethod: 'Pix',
    dayOfMonth: 15,
    amount: 0,
  },
];

function clampRawDateToCompetencia(rawDate: string, competencia: string, fallbackDay = 10): string {
  const parsedDay = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? Number.parseInt(rawDate.slice(8, 10), 10)
    : fallbackDay;
  return clampDateInCompetencia(competencia, parsedDay || fallbackDay);
}

function formatMoneyInput(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '';
  return val.toFixed(2).replace('.', ',');
}

export const RecurringBatchLauncher: React.FC<RecurringBatchLauncherProps> = ({
  isOpen,
  onClose,
  db,
  competencia,
  categories,
  isMonthLocked,
  canEditCatalog,
  onBatchInsert,
  onSaveRecurringRules,
  onOpenExistingTransaction,
  onOpenAuditDrawer,
}) => {
  const catalogItems = useMemo<HistoricalRecurringSeriesItem[]>(
    () => buildHistoricalRecurringCatalog(db, competencia),
    [db, competencia]
  );

  const monthMinDate = `${competencia}-01`;
  const monthMaxDate = clampDateInCompetencia(competencia, 31);

  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [pendingDuplicateConflict, setPendingDuplicateConflict] = useState<{
    conflictingItems: HistoricalRecurringSeriesItem[];
    allSelectedPayloads: RecurringBatchItemPayload[];
    nonDuplicatePayloads: RecurringBatchItemPayload[];
  } | null>(null);

  // Catalog Add/Edit form states
  const [catName, setCatName] = useState('');
  const [catCategory, setCatCategory] = useState(categories[0]?.name || 'Despesas Fixas');
  const [catSubcategory, setCatSubcategory] = useState('');
  const [catMethod, setCatMethod] = useState<BillPaymentMethod>('Boleto');
  const [catDay, setCatDay] = useState('10');
  const [catAmount, setCatAmount] = useState('');
  const [catInCost, setCatInCost] = useState(true);

  useEffect(() => {
    if (!isOpen) return;
    setPendingDuplicateConflict(null);
    setSearchQuery('');
    const nextDrafts: Record<string, RowDraft> = {};
    for (const item of catalogItems) {
      const already = Boolean(item.existingInActiveMonth);
      nextDrafts[item.key] = {
        itemKey: item.key,
        selected: !already && item.sourceType === 'catalogo',
        inMonthCost: item.inMonthCostDefault,
        isPartnerAdvance: false,
        asOneOff: false,
        paymentMethod: item.paymentMethod,
        dueDate: clampDateInCompetencia(competencia, item.usualDayOfMonth),
        amountText: formatMoneyInput(item.lastPaidAmount),
        alreadyLaunched: already,
        lastPaidHint: item.lastPaidAmount,
      };
    }
    setDrafts(nextDrafts);
  }, [isOpen, catalogItems, competencia]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const subcategoriesForSelected = useMemo(() => {
    const found = categories.find((c) => c.name === catCategory);
    return found?.subcategories || [];
  }, [categories, catCategory]);

  const visibleCatalogItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return catalogItems;
    return catalogItems.filter((item) => {
      const hay = `${item.displayName} ${item.legacyAlias || ''} ${item.category} ${item.subcategory || ''} ${item.paymentMethod}`.toLowerCase();
      return hay.includes(q);
    });
  }, [catalogItems, searchQuery]);

  if (!isOpen) return null;

  const updateDraft = (itemKey: string, patch: Partial<RowDraft>) => {
    setPendingDuplicateConflict(null);
    setDrafts((prev) => {
      const curr = prev[itemKey];
      if (!curr) return prev;
      return { ...prev, [itemKey]: { ...curr, ...patch } };
    });
  };

  const toggleAllPending = () => {
    const eligible = visibleCatalogItems.filter((item) => !drafts[item.key]?.alreadyLaunched);
    const allSelected =
      eligible.length > 0 && eligible.every((item) => drafts[item.key]?.selected);
    setDrafts((prev) => {
      const next = { ...prev };
      for (const item of eligible) {
        if (next[item.key]) {
          next[item.key] = { ...next[item.key], selected: !allSelected };
        }
      }
      return next;
    });
  };

  const resetCatalogForm = () => {
    setEditingRuleId(null);
    setCatName('');
    setCatCategory(categories[0]?.name || 'Despesas Fixas');
    setCatSubcategory('');
    setCatMethod('Boleto');
    setCatDay('10');
    setCatAmount('');
    setCatInCost(true);
    setShowAddForm(false);
  };

  const openEditRule = (rule: RecurringExpenseRule) => {
    setEditingRuleId(rule.id);
    setCatName(normalizeLeneToZeuText(rule.description).normalized);
    setCatCategory(rule.category || categories[0]?.name || 'Despesas Fixas');
    setCatSubcategory(rule.subcategory || '');
    setCatMethod(rule.paymentMethod === 'Pix' ? 'Pix' : 'Boleto');
    setCatDay(String(rule.diaVencimentoPadrao ?? rule.dayOfMonth ?? 10));
    setCatAmount(formatMoneyInput(rule.valorPadrao ?? rule.amount ?? 0));
    setCatInCost(rule.inMonthCostDefault !== false);
    setShowAddForm(true);
  };

  const handleSaveCatalogItem = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanDesc = normalizeLeneToZeuText(catName.trim()).normalized;
    if (!cleanDesc) return;
    const dayNum = Math.max(1, Math.min(31, Number.parseInt(catDay, 10) || 10));
    const parsedVal = Math.max(0, parseBRL(catAmount) || 0);

    if (editingRuleId) {
      const nextRules = db.recurringRules.map((r) =>
        r.id === editingRuleId
          ? {
              ...r,
              description: cleanDesc,
              category: catCategory,
              subcategory: catSubcategory.trim() || undefined,
              paymentMethod: catMethod,
              dayOfMonth: dayNum,
              diaVencimentoPadrao: dayNum,
              amount: parsedVal,
              valorPadrao: parsedVal,
              inMonthCostDefault: catInCost,
            }
          : r
      );
      onSaveRecurringRules(nextRules, `Editou conta fixa recorrente "${cleanDesc}" no catálogo.`);
    } else {
      const newRule: RecurringExpenseRule = {
        id: generateId('REC'),
        description: cleanDesc,
        category: catCategory,
        subcategory: catSubcategory.trim() || undefined,
        paymentMethod: catMethod,
        amount: parsedVal,
        valorPadrao: parsedVal,
        dayOfMonth: dayNum,
        diaVencimentoPadrao: dayNum,
        startCompetencia: competencia,
        active: true,
        inMonthCostDefault: catInCost,
      };
      onSaveRecurringRules(
        [...db.recurringRules, newRule],
        `Adicionou conta fixa recorrente "${cleanDesc}" ao catálogo.`
      );
    }
    resetCatalogForm();
  };

  const handleDeleteRule = (rule: RecurringExpenseRule) => {
    const nextRules = db.recurringRules.filter((r) => r.id !== rule.id);
    onSaveRecurringRules(nextRules, `Removeu conta fixa recorrente "${rule.description}" do catálogo.`);
  };

  const handleSeedDefaultCatalog = () => {
    const existingNorms = new Set(
      db.recurringRules.map((r) =>
        normalizeDescriptionForKey(normalizeLeneToZeuText(r.description).normalized)
      )
    );
    const additions: RecurringExpenseRule[] = [];
    for (const tpl of DEFAULT_MINIMERCADO_CATALOG) {
      if (existingNorms.has(normalizeDescriptionForKey(tpl.description))) continue;
      additions.push({
        id: generateId('REC'),
        description: tpl.description,
        category: tpl.category,
        subcategory: tpl.subcategory,
        paymentMethod: tpl.paymentMethod,
        amount: tpl.amount,
        valorPadrao: tpl.amount,
        dayOfMonth: tpl.dayOfMonth,
        diaVencimentoPadrao: tpl.dayOfMonth,
        startCompetencia: competencia,
        active: true,
        inMonthCostDefault: true,
      });
    }
    if (additions.length > 0) {
      onSaveRecurringRules(
        [...db.recurringRules, ...additions],
        `Carregou ${additions.length} conta(s) padrão no catálogo de recorrentes.`
      );
    }
  };

  const selectedRows = catalogItems
    .map((item) => ({ item, draft: drafts[item.key] }))
    .filter((entry): entry is { item: HistoricalRecurringSeriesItem; draft: RowDraft } =>
      Boolean(entry.draft?.selected)
    );

  const selectedCount = selectedRows.length;
  const selectedTotalInCost = selectedRows.reduce((sum, { draft }) => {
    const val = Math.max(0, parseBRL(draft.amountText) || 0);
    return draft.inMonthCost && !draft.isPartnerAdvance ? sum + val : sum;
  }, 0);
  const selectedTotalGross = selectedRows.reduce(
    (sum, { draft }) => sum + Math.max(0, parseBRL(draft.amountText) || 0),
    0
  );
  const hasExcludedFromCost = selectedRows.some(
    ({ draft }) => !draft.inMonthCost || draft.isPartnerAdvance
  );
  const validSelectedToInsert = selectedRows.filter(
    ({ draft }) => (parseBRL(draft.amountText) || 0) > 0
  );

  // Domain notices for currently selected items (Zeu / Evandro / Picolé)
  const activeDomainWarnings = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{
      item: HistoricalRecurringSeriesItem;
      draft: RowDraft;
      notice: NonNullable<ReturnType<typeof detectBillDomainException>>;
    }> = [];
    for (const row of selectedRows) {
      const notice = detectBillDomainException(row.item.displayName, !row.draft.asOneOff);
      if (notice && !seen.has(`${notice.kind}-${row.item.key}`)) {
        seen.add(`${notice.kind}-${row.item.key}`);
        list.push({ item: row.item, draft: row.draft, notice });
      }
    }
    return list;
  }, [selectedRows]);

  const catNameDomainNotice = useMemo(
    () => detectBillDomainException(catName, true),
    [catName]
  );

  const buildPayloadFromRow = (
    item: HistoricalRecurringSeriesItem,
    draft: RowDraft,
    allowDuplicateInCycle = false
  ): RecurringBatchItemPayload => ({
    ruleId: item.ruleId,
    description: item.displayName,
    category: item.category || 'Despesas Fixas',
    subcategory: item.subcategory,
    paymentMethod: draft.paymentMethod,
    dueDate: clampRawDateToCompetencia(draft.dueDate, competencia, item.usualDayOfMonth),
    amount: Number((parseBRL(draft.amountText) || 0).toFixed(2)),
    excludedFromMonthCost: !draft.inMonthCost,
    isPartnerAdvance: draft.isPartnerAdvance,
    isRecurring: !draft.asOneOff,
    allowDuplicateInCycle,
  });

  const finalizeInsert = (payloads: RecurringBatchItemPayload[]) => {
    if (isMonthLocked || payloads.length === 0) return;

    // Update base rule defaults if user filled a value on a 0-default catalog rule
    let rulesUpdated = false;
    const updatedRules = db.recurringRules.map((r) => {
      const d = drafts[r.id];
      if (!d || !d.selected) return r;
      const val = Math.max(0, parseBRL(d.amountText) || 0);
      if (val > 0 && (!r.valorPadrao || r.valorPadrao <= 0)) {
        rulesUpdated = true;
        return { ...r, amount: val, valorPadrao: val, paymentMethod: d.paymentMethod };
      }
      return r;
    });
    if (rulesUpdated) {
      onSaveRecurringRules(updatedRules);
    }

    onBatchInsert(payloads);
    setPendingDuplicateConflict(null);
    onClose();
  };

  const handleConfirmBatchInsert = () => {
    if (isMonthLocked || validSelectedToInsert.length === 0) return;

    const conflicting = validSelectedToInsert
      .filter(({ item }) => Boolean(item.existingInActiveMonth))
      .map(({ item }) => item);

    if (conflicting.length > 0) {
      const allPayloads = validSelectedToInsert.map(({ item, draft }) =>
        buildPayloadFromRow(item, draft, true)
      );
      const nonDupPayloads = validSelectedToInsert
        .filter(({ item }) => !item.existingInActiveMonth)
        .map(({ item, draft }) => buildPayloadFromRow(item, draft, false));
      setPendingDuplicateConflict({
        conflictingItems: conflicting,
        allSelectedPayloads: allPayloads,
        nonDuplicatePayloads: nonDupPayloads,
      });
      return;
    }

    const payloads = validSelectedToInsert.map(({ item, draft }) =>
      buildPayloadFromRow(item, draft, false)
    );
    finalizeInsert(payloads);
  };

  const handleLinkOrEditExisting = (existingTx: FinanceTransaction) => {
    onClose();
    onOpenExistingTransaction?.(existingTx);
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Puxar do Histórico / Série"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] shrink-0">
              <History className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                Puxar do Histórico / Série — {formatCompetenciaLong(competencia)}
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Contas recorrentes do catálogo e do histórico (Lene normalizado → Zeu), vencimentos travados em{' '}
                <strong>{formatCompetenciaShort(competencia)}</strong>.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canEditCatalog && (
              <button
                type="button"
                onClick={() => {
                  if (showAddForm) {
                    resetCatalogForm();
                  } else {
                    setEditingRuleId(null);
                    setShowAddForm(true);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] px-3 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
              >
                <Plus className="h-3.5 w-3.5" />
                {showAddForm ? 'Fechar formulário' : 'Nova série fixa'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="rounded-lg p-1.5 text-[#475569] dark:text-[#94A3B8] hover:bg-[#E2E8F0]/70 dark:hover:bg-[#1D273B]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Locked cycle explicit 1-line feedback with Audit shortcut */}
        {isMonthLocked && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#B45309]/35 bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/15 px-5 py-2.5 text-xs font-semibold text-[#92400E] dark:text-[#FCD34D]">
            <span className="inline-flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0" />
              <span>
                Ciclo <strong>{formatCompetenciaLong(competencia)}</strong> está{' '}
                <strong>Travado</strong> — inserção bloqueada para preservar o histórico.
              </span>
            </span>
            {onOpenAuditDrawer && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAuditDrawer();
                }}
                className="px-2.5 py-1 rounded-lg bg-white/90 dark:bg-[#141B29] border border-[#B45309]/35 text-[11px] font-bold text-[#92400E] dark:text-[#FCD34D] hover:underline shrink-0"
              >
                Ver Auditoria
              </button>
            )}
          </div>
        )}

        {/* Duplicate Conflict Resolution Banner (never fails silently!) */}
        {pendingDuplicateConflict && (
          <div className="border-b border-[#B45309]/40 bg-[#FEF3C7]/80 dark:bg-[#F59E0B]/15 px-5 py-3.5 space-y-2.5 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B] shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-bold text-[#92400E] dark:text-[#FCD34D]">
                    {pendingDuplicateConflict.conflictingItems.length === 1
                      ? `"${pendingDuplicateConflict.conflictingItems[0].displayName}" já existe em ${formatCompetenciaLong(competencia)}.`
                      : `${pendingDuplicateConflict.conflictingItems.length} conta(s) selecionada(s) já existe(m) em ${formatCompetenciaLong(competencia)}.`}
                  </p>
                  <p className="text-[11px] text-[#78350F] dark:text-[#FDE68A]">
                    Escolha abaixo se deseja vincular/editar o lançamento existente ou adicionar mesmo assim.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingDuplicateConflict(null)}
                className="p-1 text-[#92400E] dark:text-[#FCD34D] hover:opacity-75"
                aria-label="Fechar aviso de duplicidade"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {pendingDuplicateConflict.conflictingItems[0]?.existingInActiveMonth &&
                onOpenExistingTransaction && (
                  <button
                    type="button"
                    onClick={() =>
                      handleLinkOrEditExisting(
                        pendingDuplicateConflict.conflictingItems[0].existingInActiveMonth!
                      )
                    }
                    className="min-h-[34px] px-3 rounded-lg bg-[#0057B8] hover:bg-[#004694] text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>
                      Vincular / Editar existente ({pendingDuplicateConflict.conflictingItems[0].displayName})
                    </span>
                  </button>
                )}
              {pendingDuplicateConflict.nonDuplicatePayloads.length > 0 && (
                <button
                  type="button"
                  onClick={() => finalizeInsert(pendingDuplicateConflict.nonDuplicatePayloads)}
                  className="min-h-[34px] px-3 rounded-lg bg-[#047857] hover:bg-[#065F46] text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    Inserir só os novos ({pendingDuplicateConflict.nonDuplicatePayloads.length})
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => finalizeInsert(pendingDuplicateConflict.allSelectedPayloads)}
                className="min-h-[34px] px-3 rounded-lg border border-[#B45309]/50 bg-white dark:bg-[#141B29] text-[#92400E] dark:text-[#FCD34D] hover:bg-[#FEF3C7] text-xs font-bold"
              >
                Adicionar mesmo assim ({pendingDuplicateConflict.allSelectedPayloads.length})
              </button>
            </div>
          </div>
        )}

        {/* Inline Catalog Add/Edit Form */}
        {showAddForm && canEditCatalog && (
          <form
            onSubmit={handleSaveCatalogItem}
            className="border-b border-[#E2E8F0] dark:border-[#243044] bg-[#047857]/5 dark:bg-[#10B981]/10 px-5 py-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wide text-[#047857] dark:text-[#34D399]">
                {editingRuleId ? 'Editar série fixa do catálogo' : 'Adicionar nova série fixa ao catálogo'}
              </p>
              <button
                type="button"
                onClick={resetCatalogForm}
                className="text-xs font-medium text-[#475569] dark:text-[#94A3B8] hover:underline"
              >
                Cancelar
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-6">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Nome da conta
                </label>
                <input
                  type="text"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="Ex.: Internet Loja, MEI, Palm..."
                  className="w-full rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs text-[#0F172A] dark:text-[#F8FAFC] focus:border-[#047857] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Categoria
                </label>
                <select
                  value={catCategory}
                  onChange={(e) => {
                    setCatCategory(e.target.value);
                    setCatSubcategory('');
                  }}
                  className="w-full rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] px-2 py-1.5 text-xs text-[#0F172A] dark:text-[#F8FAFC] focus:border-[#047857] focus:outline-none"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                  {!categories.some((c) => c.name === catCategory) && (
                    <option value={catCategory}>{catCategory}</option>
                  )}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Subcategoria
                </label>
                {subcategoriesForSelected.length > 0 ? (
                  <select
                    value={catSubcategory}
                    onChange={(e) => setCatSubcategory(e.target.value)}
                    className="w-full rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] px-2 py-1.5 text-xs text-[#0F172A] dark:text-[#F8FAFC] focus:border-[#047857] focus:outline-none"
                  >
                    <option value="">Opcional</option>
                    {subcategoriesForSelected.map((sub) => (
                      <option key={sub} value={sub}>
                        {sub}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={catSubcategory}
                    onChange={(e) => setCatSubcategory(e.target.value)}
                    placeholder="Opcional"
                    className="w-full rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs text-[#0F172A] dark:text-[#F8FAFC] focus:border-[#047857] focus:outline-none"
                  />
                )}
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Tipo / Dia venc.
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={catMethod}
                    onChange={(e) => setCatMethod(e.target.value as BillPaymentMethod)}
                    className="w-1/2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] px-1.5 py-1.5 text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    <option value="Boleto">Boleto</option>
                    <option value="Pix">Pix</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={catDay}
                    onChange={(e) => setCatDay(e.target.value)}
                    className="w-1/2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] px-2 py-1.5 text-xs tabular-nums text-[#0F172A] dark:text-[#F8FAFC]"
                    title="Dia habitual de vencimento"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Valor padrão (R$)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={catAmount}
                  onChange={(e) => setCatAmount(e.target.value)}
                  placeholder="0,00"
                  className="w-full rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs tabular-nums text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
            </div>

            {catNameDomainNotice && (
              <div className="rounded-lg border border-[#B45309]/35 bg-[#FEF3C7]/65 dark:bg-[#F59E0B]/15 px-3 py-2 text-[11px] text-[#92400E] dark:text-[#FCD34D] flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  <strong>{catNameDomainNotice.title}:</strong> {catNameDomainNotice.message}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#0F172A] dark:text-[#F8FAFC]">
                <input
                  type="checkbox"
                  checked={catInCost}
                  onChange={(e) => setCatInCost(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#047857]"
                />
                Incluir no custo do mês por padrão
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] hover:bg-[#065F46] px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <Save className="h-3.5 w-3.5" />
                {editingRuleId ? 'Salvar alterações' : 'Salvar no catálogo'}
              </button>
            </div>
          </form>
        )}

        {/* Domain Exception Warnings for Selected Rows (Zeu / Evandro / Picolé) */}
        {activeDomainWarnings.length > 0 && (
          <div className="border-b border-[#E2E8F0] dark:border-[#243044] bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10 px-5 py-2.5 space-y-1.5">
            {activeDomainWarnings.map(({ item, draft, notice }) => (
              <div
                key={`${notice.kind}-${item.key}`}
                className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#92400E] dark:text-[#FCD34D]"
              >
                <span className="inline-flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    <strong>{notice.title} ({item.displayName}):</strong> {notice.message}
                  </span>
                </span>
                {notice.kind === 'evandro' && !draft.isPartnerAdvance && (
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft(item.key, { isPartnerAdvance: true, inMonthCost: false })
                    }
                    className="px-2 py-0.5 rounded-md bg-white dark:bg-[#141B29] border border-[#B45309]/40 font-bold text-[#92400E] dark:text-[#FCD34D] shrink-0"
                  >
                    Marcar Adiantamento Sócio
                  </button>
                )}
                {notice.kind === 'picole' && !draft.asOneOff && (
                  <button
                    type="button"
                    onClick={() => updateDraft(item.key, { asOneOff: true })}
                    className="px-2 py-0.5 rounded-md bg-white dark:bg-[#141B29] border border-[#B45309]/40 font-bold text-[#92400E] dark:text-[#FCD34D] shrink-0"
                  >
                    Lançar como avulso
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Body Table */}
        <div className="flex-1 overflow-auto px-5 py-4">
          {catalogItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0B0F17] px-6 py-10 text-center">
              <Repeat className="mb-2 h-8 w-8 text-[#94A3B8]" />
              <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Nenhuma conta recorrente encontrada no catálogo ou histórico
              </p>
              <p className="mt-1 max-w-md text-xs text-[#475569] dark:text-[#94A3B8]">
                Carregue o modelo base do minimercado (Inhouse, Palm, MEI, Internet, Totem, Zeu e Marmitas) ou adicione uma nova série fixa.
              </p>
              {canEditCatalog && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleSeedDefaultCatalog}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] hover:bg-[#065F46] px-3.5 py-2 text-xs font-semibold text-white"
                  >
                    <Plus className="h-4 w-4" />
                    Carregar catálogo base (7 contas)
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddForm(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] px-3.5 py-2 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    Criar manualmente
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="mb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={toggleAllPending}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A] dark:hover:text-white"
                  >
                    <CheckSquare className="h-4 w-4 text-[#047857] dark:text-[#10B981]" />
                    Alternar pendentes
                  </button>
                  {canEditCatalog && db.recurringRules.length < 5 && (
                    <button
                      type="button"
                      onClick={handleSeedDefaultCatalog}
                      className="text-xs font-semibold text-[#047857] dark:text-[#34D399] hover:underline"
                    >
                      + Completar com contas padrão
                    </button>
                  )}
                </div>

                <div className="relative sm:w-64">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filtrar conta ou categoria..."
                    className="w-full min-h-[34px] pl-8 pr-2.5 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] dark:border-[#243044]">
                <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] text-[11px] font-semibold uppercase tracking-wide text-[#64748B] dark:text-[#94A3B8]">
                      <th className="w-10 px-3 py-2.5 text-center">Sel.</th>
                      <th className="px-3 py-2.5">Conta / Último Pago</th>
                      <th className="w-24 px-2 py-2.5">Meio</th>
                      <th className="w-36 px-2 py-2.5">Vencimento ({formatCompetenciaShort(competencia)})</th>
                      <th className="w-32 px-2 py-2.5">Valor (R$)</th>
                      <th className="w-28 px-2 py-2.5 text-center">No custo</th>
                      <th className="w-28 px-2.5 py-2.5 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
                    {visibleCatalogItems.map((item) => {
                      const d = drafts[item.key];
                      if (!d) return null;
                      return (
                        <tr
                          key={item.key}
                          className={
                            d.alreadyLaunched
                              ? 'bg-[#F8FAFC]/80 dark:bg-[#0B0F17]/50'
                              : d.selected
                                ? 'bg-white dark:bg-[#141B29]'
                                : 'bg-[#F8FAFC]/40 dark:bg-[#0B0F17]/25 opacity-85'
                          }
                        >
                          <td className="px-3 py-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => updateDraft(item.key, { selected: !d.selected })}
                              className="inline-flex items-center justify-center text-[#475569] hover:text-[#047857]"
                              title={d.selected ? 'Desmarcar' : 'Selecionar para inserir'}
                            >
                              {d.selected ? (
                                <CheckSquare className="h-4 w-4 text-[#047857] dark:text-[#10B981]" />
                              ) : (
                                <Square className="h-4 w-4 text-[#94A3B8]" />
                              )}
                            </button>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                                {item.displayName}
                              </span>
                              <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#F1F5F9] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1]">
                                {item.sourceType === 'catalogo' ? 'Série' : 'Histórico'}
                              </span>
                              {item.existingInActiveMonth && (
                                <span className="inline-flex items-center gap-1 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#92400E] dark:text-[#FCD34D]">
                                  Já existe neste mês
                                </span>
                              )}
                              {d.isPartnerAdvance && (
                                <span className="rounded bg-[#0057B8]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#0057B8] dark:text-[#60A5FA]">
                                  Adiantamento Sócio
                                </span>
                              )}
                              {d.asOneOff && (
                                <span className="rounded bg-[#F1F5F9] dark:bg-[#1E293B] px-1.5 py-0.5 text-[10px] font-semibold text-[#475569]">
                                  Avulso
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8] flex flex-wrap items-center gap-x-2">
                              <span>
                                {item.category}
                                {item.subcategory ? ` › ${item.subcategory}` : ''}
                              </span>
                              <span className="font-semibold text-[#047857] dark:text-[#34D399] num-value">
                                Último: {item.lastPaidAmount > 0 ? formatBRL(item.lastPaidAmount) : 'R$ 0,00'}
                                {item.lastPaidCompetencia
                                  ? ` (${formatCompetenciaShort(item.lastPaidCompetencia)})`
                                  : ''}
                              </span>
                            </div>
                          </td>
                          <td className="px-2 py-2.5">
                            <select
                              value={d.paymentMethod}
                              onChange={(e) =>
                                updateDraft(item.key, {
                                  paymentMethod: e.target.value as BillPaymentMethod,
                                })
                              }
                              className="w-full rounded-md border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] px-1.5 py-1 text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                            >
                              <option value="Boleto">Boleto</option>
                              <option value="Pix">Pix</option>
                            </select>
                          </td>
                          <td className="px-2 py-2.5">
                            <input
                              type="date"
                              min={monthMinDate}
                              max={monthMaxDate}
                              value={d.dueDate}
                              onChange={(e) =>
                                updateDraft(item.key, {
                                  dueDate: clampRawDateToCompetencia(
                                    e.target.value,
                                    competencia,
                                    item.usualDayOfMonth
                                  ),
                                })
                              }
                              className="w-full rounded-md border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] px-2 py-1 text-xs tabular-nums text-[#0F172A] dark:text-[#F8FAFC]"
                            />
                          </td>
                          <td className="px-2 py-2.5">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={d.amountText}
                              onChange={(e) =>
                                updateDraft(item.key, { amountText: e.target.value })
                              }
                              placeholder="0,00"
                              className="w-full rounded-md border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] px-2 py-1 text-right text-xs font-semibold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]"
                            />
                          </td>
                          <td className="px-2 py-2.5 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft(item.key, { inMonthCost: !d.inMonthCost })
                              }
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors ${
                                d.inMonthCost && !d.isPartnerAdvance
                                  ? 'border-[#047857]/35 bg-[#047857]/10 text-[#047857] dark:text-[#34D399]'
                                  : 'border-[#CBD5E1] dark:border-[#334155] bg-[#F1F5F9] dark:bg-[#1E293B] text-[#64748B]'
                              }`}
                              title="Define se entra no Custo Operacional do mês"
                            >
                              {d.inMonthCost && !d.isPartnerAdvance ? (
                                <>
                                  <Check className="h-3 w-3" /> Sim
                                </>
                              ) : (
                                'Fora'
                              )}
                            </button>
                          </td>
                          <td className="px-2.5 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              {item.existingInActiveMonth && onOpenExistingTransaction && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleLinkOrEditExisting(item.existingInActiveMonth!)
                                  }
                                  className="px-2 py-1 rounded-md border border-[#0057B8]/35 bg-[#0057B8]/8 text-[#0057B8] dark:text-[#60A5FA] text-[10px] font-bold hover:bg-[#0057B8]/15"
                                  title="Abrir / editar o lançamento existente neste mês"
                                >
                                  Editar mês
                                </button>
                              )}
                              {canEditCatalog && item.rule && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditRule(item.rule!)}
                                    className="rounded p-1 text-[#64748B] hover:bg-[#E2E8F0]/70 dark:hover:bg-[#1E293B]"
                                    title="Editar série no catálogo"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteRule(item.rule!)}
                                    className="rounded p-1 text-[#94A3B8] hover:bg-[#FEE2E2] hover:text-[#B91C1C]"
                                    title="Remover série do catálogo"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] px-5 py-3.5">
          <div className="text-xs text-[#475569] dark:text-[#CBD5E1]">
            <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {selectedCount} {selectedCount === 1 ? 'item selecionado' : 'itens selecionados'}
            </span>
            <span className="mx-2 text-[#94A3B8]">•</span>
            <span>
              No custo do mês:{' '}
              <strong className="tabular-nums text-[#047857] dark:text-[#34D399]">
                {formatBRL(selectedTotalInCost)}
              </strong>
            </span>
            {hasExcludedFromCost && selectedTotalGross !== selectedTotalInCost && (
              <span className="ml-2 text-[11px] text-[#64748B]">
                (Bruto: {formatBRL(selectedTotalGross)})
              </span>
            )}
            {selectedCount > validSelectedToInsert.length && (
              <span className="ml-2 text-[11px] font-medium text-[#B45309] dark:text-[#FCD34D]">
                · {selectedCount - validSelectedToInsert.length} sem valor preenchido serão ignorados
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] px-3.5 py-2 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={isMonthLocked || validSelectedToInsert.length === 0}
              onClick={handleConfirmBatchInsert}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] dark:text-[#0B0F17] px-4 py-2 text-xs font-bold text-white shadow-xs disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              Inserir em {formatCompetenciaShort(competencia)} ({validSelectedToInsert.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
