import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Lock,
  Plus,
  Receipt,
  Repeat,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  OFFICIAL_PAYMENT_FILTERS,
  type FinanceTransaction,
  type LocalFinanceDB,
  type MainTab,
  type OfficialPaymentFilter,
  type RecurringExpenseRule,
} from '../types/finance';
import {
  classifyDueDateStatus,
  createBillOrPixTransactions,
  getCategories,
  getEffectiveTransactionsForCompetencia,
  getTransactionCategory,
  getTransactionSubcategory,
  inferCategoryAndSubcategory,
  isCycleLocked,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompetenciaLong,
  formatISOToBR,
  formatMoney,
  getTodayISO,
  parseBRL,
} from '../utils/format';

interface BoletosPixTabProps {
  db: LocalFinanceDB;
  currentUserEmail: string;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  selectedPaymentFilter: OfficialPaymentFilter;
  onChangePaymentFilter: (filter: OfficialPaymentFilter) => void;
  hideValues: boolean;
  onRequestAddTransactions: (
    txs: FinanceTransaction[],
    recurringRule?: RecurringExpenseRule,
    successMessage?: string
  ) => void;
  onToggleChecked: (tx: FinanceTransaction) => void;
  onDeleteTransaction: (tx: FinanceTransaction, scope: 'single' | 'future') => void;
  onNavigateTab: (tab: MainTab) => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

type StatusSubFilter = 'todos' | 'alertas' | 'Boleto' | 'Pix' | 'recorrentes' | 'pendentes' | 'pagos';

export function BoletosPixTab({
  db,
  currentUserEmail,
  selectedCompetencia,
  onChangeCompetencia,
  onChangePaymentFilter,
  hideValues,
  onRequestAddTransactions,
  onToggleChecked,
  onDeleteTransaction,
  onNavigateTab,
  onNotify,
}: BoletosPixTabProps) {
  const categories = useMemo(() => getCategories(db), [db]);
  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  // Form State (Boletos e Pix)
  const [boletoPixType, setBoletoPixType] = useState<'Boleto' | 'Pix'>('Boleto');
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [dueDate, setDueDate] = useState(getTodayISO);
  const [isRecurring, setIsRecurring] = useState(false);
  const [categoryOverride, setCategoryOverride] = useState('');
  const [subcategoryOverride, setSubcategoryOverride] = useState('');
  const [note, setNote] = useState('');

  // List filter state
  const [subFilter, setSubFilter] = useState<StatusSubFilter>('todos');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteTx, setConfirmDeleteTx] = useState<FinanceTransaction | null>(null);

  const inferredTaxonomy = useMemo(
    () => inferCategoryAndSubcategory(description, 'fixo', undefined, categories),
    [description, categories]
  );
  const effectiveCategory = categoryOverride || inferredTaxonomy.category;
  const activeCatObj = useMemo(
    () => categories.find((c) => c.name === effectiveCategory) || categories[0],
    [categories, effectiveCategory]
  );
  const effectiveSubcategory =
    subcategoryOverride && activeCatObj?.subcategories.includes(subcategoryOverride)
      ? subcategoryOverride
      : activeCatObj?.subcategories.includes(inferredTaxonomy.subcategory)
        ? inferredTaxonomy.subcategory
        : activeCatObj?.subcategories[0] || 'Outros';

  // All non-card (Boletos, Pix, Fixos, Combustível avulso Pix/Dinheiro) for the cycle
  const allCycleBills = useMemo(() => {
    return getEffectiveTransactionsForCompetencia(db, selectedCompetencia)
      .filter((tx) => tx.kind !== 'cartao' && !tx.cardName)
      .sort((a, b) => {
        const dA = a.dueDate || a.purchaseDate;
        const dB = b.dueDate || b.purchaseDate;
        return dA.localeCompare(dB);
      });
  }, [db, selectedCompetencia]);

  // Visual Due-Date Alert Groups: Vencidos | Vencendo hoje | Próximos 3 dias
  const dueAlerts = useMemo(() => {
    const today = getTodayISO();
    const vencidos: FinanceTransaction[] = [];
    const hoje: FinanceTransaction[] = [];
    const proximos3: FinanceTransaction[] = [];

    for (const tx of allCycleBills) {
      const status = classifyDueDateStatus(tx.dueDate || tx.purchaseDate, tx.checked, today);
      if (status === 'vencido') vencidos.push(tx);
      else if (status === 'hoje') hoje.push(tx);
      else if (status === 'proximos_3_dias') proximos3.push(tx);
    }

    return {
      vencidos,
      hoje,
      proximos3,
      allUrgent: [...vencidos, ...hoje, ...proximos3],
    };
  }, [allCycleBills]);

  const filteredBills = useMemo(() => {
    const today = getTodayISO();
    return allCycleBills.filter((tx) => {
      const status = classifyDueDateStatus(tx.dueDate || tx.purchaseDate, tx.checked, today);
      const isBoleto = tx.boletoPixType === 'Boleto' || tx.paymentMethod === 'Boleto';

      if (subFilter === 'alertas') {
        if (status !== 'vencido' && status !== 'hoje' && status !== 'proximos_3_dias') {
          return false;
        }
      } else if (subFilter === 'Boleto' && !isBoleto) {
        return false;
      } else if (subFilter === 'Pix' && isBoleto) {
        return false;
      } else if (subFilter === 'recorrentes' && !tx.isRecurring) {
        return false;
      } else if (subFilter === 'pendentes' && tx.checked) {
        return false;
      } else if (subFilter === 'pagos' && !tx.checked) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${tx.description} ${tx.paymentMethod} ${getTransactionCategory(tx)} ${getTransactionSubcategory(tx)}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [allCycleBills, subFilter, searchQuery]);

  const totals = useMemo(() => {
    let total = 0;
    let paid = 0;
    for (const tx of allCycleBills) {
      total += tx.amount;
      if (tx.checked) paid += tx.paidAmount || tx.amount;
    }
    return {
      total: Number(total.toFixed(2)),
      paid: Number(paid.toFixed(2)),
      pending: Number(Math.max(0, total - paid).toFixed(2)),
    };
  }, [allCycleBills]);

  const handleSubmitBillOrPix = (e: FormEvent) => {
    e.preventDefault();
    if (cycleLocked) {
      onNotify('Este ciclo está travado. Destrave na aba Fechamento para alterar.', 'warning');
      return;
    }
    const val = parseBRL(amountInput);
    const desc = description.trim();
    if (!desc || val <= 0) {
      onNotify('Informe descrição e valor válido.', 'warning');
      return;
    }
    if (boletoPixType === 'Boleto' && !dueDate.trim()) {
      onNotify('A data de vencimento é obrigatória para Boletos.', 'warning');
      return;
    }

    const effectiveDate = dueDate.trim() || `${selectedCompetencia}-10`;
    const created = createBillOrPixTransactions({
      description: desc,
      paymentMethod: boletoPixType,
      amount: val,
      dueDate: effectiveDate,
      totalInstallments: 1,
      isRecurring,
      category: effectiveCategory,
      subcategory: effectiveSubcategory,
      note,
      createdBy: currentUserEmail,
    });

    onRequestAddTransactions(
      created.transactions,
      created.recurringRule,
      isRecurring
        ? `${boletoPixType} recorrente mensal "${desc}" salvo.`
        : `${boletoPixType} "${desc}" lançado com sucesso.`
    );

    setDescription('');
    setAmountInput('');
    setNote('');
    setIsRecurring(false);
    setCategoryOverride('');
    setSubcategoryOverride('');
  };

  const handleFilterClick = (filter: OfficialPaymentFilter) => {
    onChangePaymentFilter(filter);
    if (filter !== 'Boletos e Pix') {
      onNavigateTab('cartoes');
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Month Nav + Official Payment Filters */}
      <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Mês anterior"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="text-center">
            <h1 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center justify-center gap-1.5">
              <span>Boletos e Pix — {formatCompetenciaLong(selectedCompetencia)}</span>
              {cycleLocked && <Lock className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />}
            </h1>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Total <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">{formatMoney(totals.total, hideValues)}</strong> · Pago{' '}
              <strong className="num-value text-[#047857] dark:text-[#10B981]">{formatMoney(totals.paid, hideValues)}</strong> · Em aberto{' '}
              <strong className="num-value text-[#B45309] dark:text-[#F59E0B]">{formatMoney(totals.pending, hideValues)}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, 1))}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Próximo mês"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        {/* Official Payment Filter Bar ONLY */}
        <div
          className="flex items-center gap-1.5 overflow-x-auto scroll-strip pb-0.5"
          role="tablist"
          aria-label="Filtros oficiais de meio de pagamento"
        >
          {OFFICIAL_PAYMENT_FILTERS.map((filter) => {
            const active = filter === 'Boletos e Pix';
            return (
              <button
                key={filter}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleFilterClick(filter)}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                  active
                    ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                    : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                }`}
              >
                {filter}
              </button>
            );
          })}
        </div>
      </div>

      {/* Visual Due-Date Alert Panel: Vencidos | Vencendo hoje | Próximos 3 dias */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setSubFilter(subFilter === 'alertas' ? 'todos' : 'alertas')}
          className={`text-left rounded-2xl border p-3.5 transition-colors ${
            dueAlerts.vencidos.length > 0
              ? 'bg-[#FEE2E2]/65 dark:bg-[#EF4444]/12 border-[#B91C1C]/35 dark:border-[#EF4444]/35'
              : 'bg-white dark:bg-[#141B29] border-[#E2E8F0] dark:border-[#243044]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#B91C1C] dark:text-[#EF4444] inline-flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4" />
              <span>Vencidos</span>
            </span>
            <span className="text-lg font-extrabold num-value text-[#B91C1C] dark:text-[#EF4444]">
              {dueAlerts.vencidos.length}
            </span>
          </div>
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-1">
            {dueAlerts.vencidos.length > 0
              ? formatMoney(
                  dueAlerts.vencidos.reduce((s, t) => s + t.amount, 0),
                  hideValues
                )
              : 'Nenhum item vencido'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setSubFilter(subFilter === 'alertas' ? 'todos' : 'alertas')}
          className={`text-left rounded-2xl border p-3.5 transition-colors ${
            dueAlerts.hoje.length > 0
              ? 'bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/15 border-[#B45309]/35 dark:border-[#F59E0B]/35'
              : 'bg-white dark:bg-[#141B29] border-[#E2E8F0] dark:border-[#243044]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#B45309] dark:text-[#F59E0B] inline-flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              <span>Vencendo hoje</span>
            </span>
            <span className="text-lg font-extrabold num-value text-[#B45309] dark:text-[#F59E0B]">
              {dueAlerts.hoje.length}
            </span>
          </div>
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-1">
            {dueAlerts.hoje.length > 0
              ? formatMoney(
                  dueAlerts.hoje.reduce((s, t) => s + t.amount, 0),
                  hideValues
                )
              : 'Nenhum vencimento hoje'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setSubFilter(subFilter === 'alertas' ? 'todos' : 'alertas')}
          className={`text-left rounded-2xl border p-3.5 transition-colors ${
            dueAlerts.proximos3.length > 0
              ? 'bg-[#E0F2FE]/65 dark:bg-[#0284C7]/15 border-[#0284C7]/35 dark:border-[#38BDF8]/35'
              : 'bg-white dark:bg-[#141B29] border-[#E2E8F0] dark:border-[#243044]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#0284C7] dark:text-[#38BDF8] inline-flex items-center gap-1.5">
              <Clock className="w-4 h-4" />
              <span>Próximos 3 dias</span>
            </span>
            <span className="text-lg font-extrabold num-value text-[#0284C7] dark:text-[#38BDF8]">
              {dueAlerts.proximos3.length}
            </span>
          </div>
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-1">
            {dueAlerts.proximos3.length > 0
              ? formatMoney(
                  dueAlerts.proximos3.reduce((s, t) => s + t.amount, 0),
                  hideValues
                )
              : 'Agenda tranquila nos próximos 3 dias'}
          </p>
        </button>
      </section>

      {/* Urgent Quick Action Strip: 1-click "Marcar como Pago" for Vencidos / Hoje / Próximos 3 dias */}
      {dueAlerts.allUrgent.length > 0 && (
        <section className="bg-white dark:bg-[#141B29] border border-[#B45309]/35 dark:border-[#F59E0B]/35 rounded-2xl p-4 space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#B45309] dark:text-[#F59E0B]">
            Alertas de Vencimento ({dueAlerts.allUrgent.length}) — Ação rápida
          </h2>
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
            {dueAlerts.allUrgent.map((tx) => {
              const st = classifyDueDateStatus(tx.dueDate || tx.purchaseDate, tx.checked);
              const label =
                st === 'vencido'
                  ? 'Vencido'
                  : st === 'hoje'
                    ? 'Vence hoje'
                    : 'Próximos 3 dias';
              const toneClass =
                st === 'vencido'
                  ? 'text-[#B91C1C] dark:text-[#EF4444]'
                  : st === 'hoje'
                    ? 'text-[#B45309] dark:text-[#F59E0B]'
                    : 'text-[#0284C7] dark:text-[#38BDF8]';
              return (
                <div
                  key={tx.id}
                  className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                      {tx.description}
                    </p>
                    <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                      <span className={`font-bold ${toneClass}`}>{label}</span> · Vencimento{' '}
                      {formatISOToBR(tx.dueDate || tx.purchaseDate)} ·{' '}
                      {tx.boletoPixType || tx.paymentMethod} ·{' '}
                      <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(tx.amount, hideValues)}
                      </strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={cycleLocked}
                    onClick={() => onToggleChecked(tx)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Marcar como Pago</span>
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main 2-column grid: New Boleto/Pix Form + Bills List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Form: Novo Boleto ou Pix */}
        <section className="lg:col-span-5 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3.5">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
            <span>Novo Boleto ou Pix</span>
          </h2>

          <form onSubmit={handleSubmitBillOrPix} className="space-y-3">
            {/* Type Selector: Boleto | Pix */}
            <div className="grid grid-cols-2 gap-2">
              {(['Boleto', 'Pix'] as const).map((typeOpt) => {
                const selected = boletoPixType === typeOpt;
                return (
                  <button
                    key={typeOpt}
                    type="button"
                    onClick={() => setBoletoPixType(typeOpt)}
                    className={`min-h-[44px] rounded-xl text-sm font-bold border transition-colors ${
                      selected
                        ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                    }`}
                  >
                    {typeOpt}
                  </button>
                );
              })}
            </div>

            {/* Description + Shortcuts */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Descrição da despesa
              </label>
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ex.: Internet, MEI, Palm, Inhouse, Energia..."
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
              />
              <div className="flex flex-wrap gap-1.5">
                {db.quickSuggestions.slice(0, 8).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setDescription(s)}
                    className="min-h-[32px] px-2.5 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] hover:text-[#0057B8]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            {/* Valor + Data de Vencimento (Obrigatória para Boleto) */}
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Valor (R$)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              <label className="space-y-1">
                <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8] inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" />
                  <span>
                    Vencimento {boletoPixType === 'Boleto' ? '*' : '(opcional)'}
                  </span>
                </span>
                <input
                  type="date"
                  required={boletoPixType === 'Boleto'}
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>
            </div>

            {/* Checkbox Recorrente Mensal */}
            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] cursor-pointer">
              <span className="inline-flex items-center gap-2 text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                <Repeat className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                <span>Recorrente mensal (repetir todo mês)</span>
              </span>
              <input
                type="checkbox"
                checked={isRecurring}
                onChange={(e) => setIsRecurring(e.target.checked)}
                className="w-5 h-5 rounded accent-[#0057B8]"
              />
            </label>

            {/* Category + Subcategory */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Categoria
                </span>
                <select
                  value={effectiveCategory}
                  onChange={(e) => {
                    const nextCat = e.target.value;
                    setCategoryOverride(nextCat);
                    const obj = categories.find((c) => c.name === nextCat);
                    setSubcategoryOverride(obj?.subcategories[0] || '');
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Subcategoria
                </span>
                <select
                  value={effectiveSubcategory}
                  onChange={(e) => setSubcategoryOverride(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  {(activeCatObj?.subcategories || ['Outros']).map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Observação ou código do boleto (opcional)"
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
            />

            <button
              type="submit"
              disabled={cycleLocked}
              className="w-full min-h-[48px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Salvar {boletoPixType}</span>
            </button>
          </form>
        </section>

        {/* Bills & Pix List */}
        <section className="lg:col-span-7 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Contas, Boletos e Pix ({filteredBills.length})
            </h2>
            <div className="relative sm:w-52">
              <Search className="w-4 h-4 text-[#475569] dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar..."
                className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </div>
          </div>

          {/* Sub-filters */}
          <div className="flex items-center gap-1.5 overflow-x-auto scroll-strip pb-0.5">
            {(
              [
                { id: 'todos', label: 'Todos' },
                { id: 'alertas', label: `Alertas (${dueAlerts.allUrgent.length})` },
                { id: 'Boleto', label: 'Boletos' },
                { id: 'Pix', label: 'Pix' },
                { id: 'recorrentes', label: 'Recorrentes' },
                { id: 'pendentes', label: 'Em aberto' },
                { id: 'pagos', label: 'Pagos' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSubFilter(opt.id)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                  subFilter === opt.id
                    ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent'
                    : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {filteredBills.length === 0 ? (
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-8 text-center">
              Nenhum boleto ou Pix encontrado neste filtro.
            </p>
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
              {filteredBills.map((tx) => {
                const st = classifyDueDateStatus(tx.dueDate || tx.purchaseDate, tx.checked);
                const statusText =
                  st === 'pago'
                    ? 'Pago'
                    : st === 'vencido'
                      ? 'Vencido'
                      : st === 'hoje'
                        ? 'Vence hoje'
                        : st === 'proximos_3_dias'
                          ? 'Vence em até 3 dias'
                          : 'Em aberto';
                const statusClass =
                  st === 'pago'
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : st === 'vencido'
                      ? 'text-[#B91C1C] dark:text-[#EF4444]'
                      : st === 'hoje'
                        ? 'text-[#B45309] dark:text-[#F59E0B]'
                        : st === 'proximos_3_dias'
                          ? 'text-[#0284C7] dark:text-[#38BDF8]'
                          : 'text-[#475569] dark:text-[#94A3B8]';

                return (
                  <div
                    key={tx.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p
                        className={`text-sm font-bold break-words ${
                          tx.checked
                            ? 'line-through text-[#64748B]'
                            : 'text-[#0F172A] dark:text-[#F8FAFC]'
                        }`}
                      >
                        {tx.description}
                      </p>
                      <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        {tx.boletoPixType || tx.paymentMethod}
                        {tx.isRecurring ? ' · Recorrente mensal' : ''} · Venc.{' '}
                        {formatISOToBR(tx.dueDate || tx.purchaseDate)} ·{' '}
                        <span className={`font-bold ${statusClass}`}>{statusText}</span>
                      </p>
                      <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        {getTransactionCategory(tx)} / {getTransactionSubcategory(tx)}
                      </p>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                      <span className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(tx.amount, hideValues)}
                      </span>
                      <button
                        type="button"
                        disabled={cycleLocked}
                        onClick={() => onToggleChecked(tx)}
                        className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors disabled:opacity-50 ${
                          tx.checked
                            ? 'border-[#047857]/35 text-[#047857] dark:text-[#10B981] bg-[#047857]/8'
                            : 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] border-transparent'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{tx.checked ? 'Pago' : 'Marcar como Pago'}</span>
                      </button>
                      {!cycleLocked && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTx(tx)}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#B91C1C] dark:text-[#EF4444] hover:bg-[#B91C1C]/10"
                          aria-label={`Excluir ${tx.description}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Delete confirmation */}
      {confirmDeleteTx && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setConfirmDeleteTx(null)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Mover para Lixeira?
              </h3>
              <button
                type="button"
                onClick={() => setConfirmDeleteTx(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#475569]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              <strong>{confirmDeleteTx.description}</strong> —{' '}
              {formatMoney(confirmDeleteTx.amount, hideValues)}
            </p>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  onDeleteTransaction(confirmDeleteTx, 'single');
                  setConfirmDeleteTx(null);
                }}
                className="w-full min-h-[44px] rounded-xl bg-[#B91C1C] text-white text-xs font-semibold"
              >
                Excluir apenas este mês
              </button>
              {confirmDeleteTx.isRecurring && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteTransaction(confirmDeleteTx, 'future');
                    setConfirmDeleteTx(null);
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-[#B91C1C]/40 text-[#B91C1C] dark:text-[#EF4444] text-xs font-semibold"
                >
                  Encerrar recorrência (este e futuros)
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirmDeleteTx(null)}
                className="w-full min-h-[42px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
