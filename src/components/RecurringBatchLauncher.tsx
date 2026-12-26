import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckSquare,
  Edit3,
  Plus,
  Repeat,
  Save,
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
  formatBRL,
  formatCompetenciaLong,
  generateId,
  parseBRL,
} from '../utils/format';
import {
  getLastPaidAmountForRule,
  normalizeDescriptionForKey,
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
}

interface RowDraft {
  ruleId: string;
  selected: boolean;
  inMonthCost: boolean;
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
    description: 'Zeu (Fornecedor)',
    category: 'Compras de Reposição',
    subcategory: 'Fornecedor Fixo',
    paymentMethod: 'Pix',
    dayOfMonth: 12,
    amount: 0,
  },
  {
    description: 'Picolé (Fornecedor)',
    category: 'Compras de Reposição',
    subcategory: 'Sorvetes / Picolés',
    paymentMethod: 'Pix',
    dayOfMonth: 15,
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

function buildDueDateForCompetencia(competencia: string, dayOfMonth: number): string {
  const [yStr, mStr] = competencia.split('-');
  const y = Number.parseInt(yStr, 10) || new Date().getFullYear();
  const m = Number.parseInt(mStr, 10) || 1;
  const lastDay = new Date(y, m, 0).getDate();
  const safeDay = Math.max(1, Math.min(lastDay, Math.round(dayOfMonth || 10)));
  return `${y}-${String(m).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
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
}) => {
  const activeRules = useMemo(
    () => db.recurringRules.filter((r) => r.active !== false),
    [db.recurringRules]
  );

  // Real materialized transactions already existing in this cycle (excluding virtual placeholders)
  const existingCycleTxs = useMemo<FinanceTransaction[]>(
    () =>
      db.transactions.filter(
        (tx) =>
          tx.competencia === competencia &&
          tx.kind !== 'cartao' &&
          !tx.cardName &&
          !tx.id.startsWith('VIRTUAL-')
      ),
    [db.transactions, competencia]
  );

  const isRuleAlreadyLaunched = (rule: RecurringExpenseRule): boolean => {
    const ruleDescNorm = normalizeDescriptionForKey(rule.description);
    return existingCycleTxs.some((tx) => {
      if (tx.recurringRuleId === rule.id || tx.serieRecorrenciaId === rule.id) return true;
      const txDescNorm = normalizeDescriptionForKey(tx.description);
      return Boolean(ruleDescNorm && txDescNorm && txDescNorm === ruleDescNorm);
    });
  };

  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);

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
    const nextDrafts: Record<string, RowDraft> = {};
    for (const rule of activeRules) {
      const already = isRuleAlreadyLaunched(rule);
      const lastPaid = getLastPaidAmountForRule(db, rule);
      const resolvedAmount = lastPaid > 0 ? lastPaid : rule.valorPadrao ?? rule.amount ?? 0;
      const dueDay = rule.diaVencimentoPadrao ?? rule.dayOfMonth ?? 10;
      nextDrafts[rule.id] = {
        ruleId: rule.id,
        selected: !already,
        inMonthCost: rule.inMonthCostDefault !== false,
        paymentMethod: rule.paymentMethod === 'Pix' ? 'Pix' : 'Boleto',
        dueDate: buildDueDateForCompetencia(competencia, dueDay),
        amountText: formatMoneyInput(resolvedAmount),
        alreadyLaunched: already,
        lastPaidHint: lastPaid,
      };
    }
    setDrafts(nextDrafts);
  }, [isOpen, activeRules, competencia, existingCycleTxs]);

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

  if (!isOpen) return null;

  const updateDraft = (ruleId: string, patch: Partial<RowDraft>) => {
    setDrafts((prev) => {
      const curr = prev[ruleId];
      if (!curr) return prev;
      return { ...prev, [ruleId]: { ...curr, ...patch } };
    });
  };

  const toggleAllPending = () => {
    const eligible = activeRules.filter((r) => !drafts[r.id]?.alreadyLaunched);
    const allSelected =
      eligible.length > 0 && eligible.every((r) => drafts[r.id]?.selected);
    setDrafts((prev) => {
      const next = { ...prev };
      for (const r of eligible) {
        if (next[r.id]) {
          next[r.id] = { ...next[r.id], selected: !allSelected };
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
    setCatName(rule.description);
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
    const desc = catName.trim();
    if (!desc) return;
    const dayNum = Math.max(1, Math.min(31, Number.parseInt(catDay, 10) || 10));
    const parsedVal = Math.max(0, parseBRL(catAmount) || 0);

    if (editingRuleId) {
      const nextRules = db.recurringRules.map((r) =>
        r.id === editingRuleId
          ? {
              ...r,
              description: desc,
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
      onSaveRecurringRules(nextRules, `Editou conta fixa recorrente "${desc}" no catálogo.`);
    } else {
      const newRule: RecurringExpenseRule = {
        id: generateId('REC'),
        description: desc,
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
        `Adicionou conta fixa recorrente "${desc}" ao catálogo.`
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
      db.recurringRules.map((r) => normalizeDescriptionForKey(r.description))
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

  const selectedRows = activeRules
    .map((rule) => ({ rule, draft: drafts[rule.id] }))
    .filter((entry): entry is { rule: RecurringExpenseRule; draft: RowDraft } =>
      Boolean(entry.draft?.selected)
    );

  const selectedCount = selectedRows.length;
  const selectedTotalInCost = selectedRows.reduce((sum, { draft }) => {
    const val = Math.max(0, parseBRL(draft.amountText) || 0);
    return draft.inMonthCost ? sum + val : sum;
  }, 0);
  const selectedTotalGross = selectedRows.reduce(
    (sum, { draft }) => sum + Math.max(0, parseBRL(draft.amountText) || 0),
    0
  );
  const hasExcludedFromCost = selectedRows.some(({ draft }) => !draft.inMonthCost);
  const validSelectedToInsert = selectedRows.filter(
    ({ draft }) => (parseBRL(draft.amountText) || 0) > 0
  );

  const handleConfirmBatchInsert = () => {
    if (isMonthLocked || validSelectedToInsert.length === 0) return;

    // Also update base rule defaults (valorPadrao / diaVencimentoPadrao) if user filled a value on a 0-default rule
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

    const payloads: RecurringBatchItemPayload[] = validSelectedToInsert.map(
      ({ rule, draft }) => ({
        ruleId: rule.id,
        description: rule.description,
        category: rule.category || 'Despesas Fixas',
        subcategory: rule.subcategory,
        paymentMethod: draft.paymentMethod,
        dueDate: draft.dueDate,
        amount: Number((parseBRL(draft.amountText) || 0).toFixed(2)),
        excludedFromMonthCost: !draft.inMonthCost,
      })
    );

    onBatchInsert(payloads);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/55 p-3 sm:p-5">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <Repeat className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Lançar Recorrentes do Mês — {formatCompetenciaLong(competencia)}
              </h2>
              <p className="text-xs text-slate-500">
                Marque as contas fixas do ciclo, ajuste vencimento ou valor inline e insira tudo em lote como Em aberto.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Plus className="h-3.5 w-3.5" />
                {showAddForm ? 'Fechar formulário' : 'Nova conta fixa'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Locked cycle banner */}
        {isMonthLocked && (
          <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-xs font-medium text-amber-800">
            <AlertCircle className="h-4 w-4 shrink-0" />
            Este ciclo está <strong>Travado</strong>. Você pode consultar ou gerenciar o catálogo base, mas não inserir lançamentos neste mês.
          </div>
        )}

        {/* Inline Catalog Add/Edit Form */}
        {showAddForm && canEditCatalog && (
          <form
            onSubmit={handleSaveCatalogItem}
            className="border-b border-slate-200 bg-emerald-50/40 px-5 py-4"
          >
            <div className="mb-2.5 flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wide text-emerald-900">
                {editingRuleId ? 'Editar conta fixa do catálogo' : 'Adicionar nova conta fixa ao catálogo'}
              </p>
              <button
                type="button"
                onClick={resetCatalogForm}
                className="text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                Cancelar
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-6">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Nome da conta
                </label>
                <input
                  type="text"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="Ex.: Internet Loja, MEI, Palm..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Categoria
                </label>
                <select
                  value={catCategory}
                  onChange={(e) => {
                    setCatCategory(e.target.value);
                    setCatSubcategory('');
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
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
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Subcategoria
                </label>
                {subcategoriesForSelected.length > 0 ? (
                  <select
                    value={catSubcategory}
                    onChange={(e) => setCatSubcategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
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
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                  />
                )}
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Tipo / Dia venc.
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={catMethod}
                    onChange={(e) => setCatMethod(e.target.value as BillPaymentMethod)}
                    className="w-1/2 rounded-lg border border-slate-300 bg-white px-1.5 py-1.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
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
                    className="w-1/2 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs tabular-nums text-slate-900 focus:border-emerald-500 focus:outline-none"
                    title="Dia habitual de vencimento"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Valor padrão (R$)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={catAmount}
                  onChange={(e) => setCatAmount(e.target.value)}
                  placeholder="0,00"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={catInCost}
                  onChange={(e) => setCatInCost(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                Incluir no custo do mês por padrão
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Save className="h-3.5 w-3.5" />
                {editingRuleId ? 'Salvar alterações' : 'Salvar no catálogo'}
              </button>
            </div>
          </form>
        )}

        {/* Body Table */}
        <div className="flex-1 overflow-auto px-5 py-4">
          {activeRules.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center">
              <Repeat className="mb-2 h-8 w-8 text-slate-400" />
              <p className="text-sm font-semibold text-slate-800">
                Nenhuma conta fixa recorrente cadastrada ainda
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Carregue o modelo base do minimercado (Inhouse, Palm, MEI, Internet, Totem, Zeu, Picolé e Marmitas) ou adicione contas personalizadas.
              </p>
              {canEditCatalog && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleSeedDefaultCatalog}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Plus className="h-4 w-4" />
                    Carregar catálogo base (8 contas)
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddForm(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Criar manualmente
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={toggleAllPending}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
                >
                  <CheckSquare className="h-4 w-4 text-emerald-600" />
                  Alternar seleção das pendentes
                </button>
                {canEditCatalog && activeRules.length < 5 && (
                  <button
                    type="button"
                    onClick={handleSeedDefaultCatalog}
                    className="text-xs font-medium text-emerald-700 hover:underline"
                  >
                    + Completar com contas padrão do minimercado
                  </button>
                )}
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <th className="w-10 px-3 py-2.5 text-center">Sel.</th>
                      <th className="px-3 py-2.5">Conta Fixa / Categoria</th>
                      <th className="w-28 px-2.5 py-2.5">Meio</th>
                      <th className="w-36 px-2.5 py-2.5">Vencimento</th>
                      <th className="w-36 px-2.5 py-2.5">Valor (R$)</th>
                      <th className="w-32 px-2.5 py-2.5 text-center">No custo do mês</th>
                      {canEditCatalog && <th className="w-20 px-2.5 py-2.5 text-right">Catálogo</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeRules.map((rule) => {
                      const d = drafts[rule.id];
                      if (!d) return null;
                      return (
                        <tr
                          key={rule.id}
                          className={
                            d.alreadyLaunched
                              ? 'bg-slate-50/70 text-slate-500'
                              : d.selected
                                ? 'bg-white'
                                : 'bg-slate-50/35 text-slate-500'
                          }
                        >
                          <td className="px-3 py-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => updateDraft(rule.id, { selected: !d.selected })}
                              className="inline-flex items-center justify-center text-slate-600 hover:text-emerald-600"
                              title={d.selected ? 'Desmarcar' : 'Selecionar para lançar'}
                            >
                              {d.selected ? (
                                <CheckSquare className="h-4 w-4 text-emerald-600" />
                              ) : (
                                <Square className="h-4 w-4 text-slate-400" />
                              )}
                            </button>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">
                                {rule.description}
                              </span>
                              {d.alreadyLaunched && (
                                <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  Já foi lançado neste ciclo
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {rule.category || 'Despesas Fixas'}
                              {rule.subcategory ? ` › ${rule.subcategory}` : ''}
                              {d.lastPaidHint > 0 && (
                                <span className="ml-2 text-emerald-700">
                                  Último pago: {formatBRL(d.lastPaidHint)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-2.5 py-2.5">
                            <select
                              value={d.paymentMethod}
                              onChange={(e) =>
                                updateDraft(rule.id, {
                                  paymentMethod: e.target.value as BillPaymentMethod,
                                })
                              }
                              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none"
                            >
                              <option value="Boleto">Boleto</option>
                              <option value="Pix">Pix</option>
                            </select>
                          </td>
                          <td className="px-2.5 py-2.5">
                            <input
                              type="date"
                              value={d.dueDate}
                              onChange={(e) =>
                                updateDraft(rule.id, { dueDate: e.target.value })
                              }
                              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs tabular-nums text-slate-800 focus:border-emerald-500 focus:outline-none"
                            />
                          </td>
                          <td className="px-2.5 py-2.5">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={d.amountText}
                              onChange={(e) =>
                                updateDraft(rule.id, { amountText: e.target.value })
                              }
                              placeholder="0,00"
                              className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1 text-right text-xs font-semibold tabular-nums text-slate-900 focus:border-emerald-500 focus:outline-none"
                            />
                          </td>
                          <td className="px-2.5 py-2.5 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft(rule.id, { inMonthCost: !d.inMonthCost })
                              }
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors ${
                                d.inMonthCost
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-slate-200 bg-slate-100 text-slate-500'
                              }`}
                              title="Define se entra na soma do custo do mês"
                            >
                              {d.inMonthCost ? (
                                <>
                                  <Check className="h-3 w-3" /> Sim
                                </>
                              ) : (
                                'Fora'
                              )}
                            </button>
                          </td>
                          {canEditCatalog && (
                            <td className="px-2.5 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditRule(rule)}
                                  className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                                  title="Editar conta no catálogo"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRule(rule)}
                                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                  title="Remover do catálogo"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="text-xs text-slate-700">
            <span className="font-bold text-slate-900">
              {selectedCount} {selectedCount === 1 ? 'item selecionado' : 'itens selecionados'}
            </span>
            <span className="mx-2 text-slate-400">•</span>
            <span>
              Total no custo do mês:{' '}
              <strong className="tabular-nums text-emerald-700">
                {formatBRL(selectedTotalInCost)}
              </strong>
            </span>
            {hasExcludedFromCost && selectedTotalGross !== selectedTotalInCost && (
              <span className="ml-2 text-[11px] text-slate-500">
                (Bruto: {formatBRL(selectedTotalGross)})
              </span>
            )}
            {selectedCount > validSelectedToInsert.length && (
              <span className="ml-2 text-[11px] font-medium text-amber-700">
                · {selectedCount - validSelectedToInsert.length} sem valor preenchido serão ignorados
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={isMonthLocked || validSelectedToInsert.length === 0}
              onClick={handleConfirmBatchInsert}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              Inserir selecionadas no mês ({validSelectedToInsert.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
