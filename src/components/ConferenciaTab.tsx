import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  List,
  Pencil,
  Plus,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  CARD_OPTIONS,
  EXPENSE_CATEGORIES,
  PALETTE,
  type ConferenceFilter,
  type DisplayMode,
  type ExpenseCategory,
  type FinanceTransaction,
  type LocalFinanceDB,
  type MainTab,
  type MonthlyPaymentOverride,
  type UserRole,
} from '../types/finance';
import type { ThemeMode } from '../hooks/useTheme';
import {
  addMonthsToCompetencia,
  formatCompetenciaLong,
  formatISOShortDayMonth,
  formatMoney,
  parseBRL,
} from '../utils/format';
import {
  classifyEvandroCardTx,
  computeMonthTotals,
  findMonthDuplicateMap,
  getActiveCards,
  getEffectiveTransactionsForCompetencia,
  getResolvedMonthlyPayments,
  getTransactionCategory,
  type ResolvedMonthlyPaymentRow,
} from '../storage/localDb';

interface ConferenciaTabProps {
  db: LocalFinanceDB;
  effectiveRole: UserRole;
  displayMode?: DisplayMode;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  filter: ConferenceFilter;
  onChangeFilter: (filter: ConferenceFilter) => void;
  theme: ThemeMode;
  hideValues: boolean;
  onUpdateMonthlyPayment: (competencia: string, override: MonthlyPaymentOverride) => void;
  onToggleChecked: (tx: FinanceTransaction) => void;
  onEditTransaction: (
    tx: FinanceTransaction,
    updates: {
      description: string;
      amount: number;
      purchaseDate: string;
      competencia: string;
      category: ExpenseCategory;
    }
  ) => void;
  onDeleteTransaction: (tx: FinanceTransaction, scope: 'single' | 'future') => void;
  onNavigateTab: (tab: MainTab) => void;
}

export function ConferenciaTab({
  db,
  effectiveRole,
  selectedCompetencia,
  onChangeCompetencia,
  filter,
  onChangeFilter,
  theme,
  hideValues,
  onUpdateMonthlyPayment,
  onToggleChecked,
  onEditTransaction,
  onDeleteTransaction,
  onNavigateTab,
}: ConferenciaTabProps) {
  const colors = theme === 'dark' ? PALETTE.dark : PALETTE.light;
  const isSecundario = effectiveRole === 'secundario';

  const dynamicFilters = useMemo<ConferenceFilter[]>(() => {
    const builtIn = new Set<string>(CARD_OPTIONS);
    const customCardNames = getActiveCards(db)
      .filter((c) => !builtIn.has(c.name))
      .map((c) => c.name);
    return [
      'Todos',
      'Cartão Atacadão',
      'Banco Inter',
      'Cartão Evandro',
      ...customCardNames,
      'Combustível',
      'Fixos/Boletos/Pix',
    ];
  }, [db]);

  // "Ver compras" drawer/modal for any grouped block
  const [inspectingBlock, setInspectingBlock] = useState<ResolvedMonthlyPaymentRow | null>(null);

  // Edit Monthly Checklist Row modal
  const [editingRow, setEditingRow] = useState<ResolvedMonthlyPaymentRow | null>(null);
  const [rowExpectedInput, setRowExpectedInput] = useState('');
  const [rowPaidInput, setRowPaidInput] = useState('');
  const [rowPaidFlag, setRowPaidFlag] = useState(false);

  // Edit Individual Transaction modal
  const [editingTx, setEditingTx] = useState<FinanceTransaction | null>(null);
  const [editDesc, setEditDesc] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editComp, setEditComp] = useState('');
  const [editCategory, setEditCategory] = useState<ExpenseCategory>('Outros');

  // Delete Individual Transaction modal
  const [deletingTx, setDeletingTx] = useState<FinanceTransaction | null>(null);

  // 1. Pre-loaded "Pagamentos do Mês" rows (hide Pró-labore Zeu in Secundário view)
  const resolvedMonthlyRows = useMemo(() => {
    const allRows = getResolvedMonthlyPayments(db, selectedCompetencia);
    return allRows
      .filter((row) => !(isSecundario && row.isZeuProLabore))
      .filter((row) => {
        if (filter === 'Todos') return true;
        if (filter === 'Cartão Atacadão') return row.autoSource === 'cartao_atacadao';
        if (filter === 'Banco Inter') return row.autoSource === 'cartao_inter';
        if (filter === 'Cartão Evandro') return row.autoSource === 'cartao_evandro';
        if (filter === 'Combustível') return row.autoSource === 'combustivel';
        if (filter === 'Fixos/Boletos/Pix') return row.category === 'fixo';
        return row.cardName === filter || row.name === filter;
      });
  }, [db, selectedCompetencia, isSecundario, filter]);

  const monthTotals = useMemo(
    () => computeMonthTotals(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  // 2. Individual detailed transactions in selected month + Duplicate Audit (App × Planilha)
  const effectiveMonthItems = useMemo(
    () => getEffectiveTransactionsForCompetencia(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const duplicateMap = useMemo(
    () => findMonthDuplicateMap(effectiveMonthItems),
    [effectiveMonthItems]
  );

  const getTransactionsForBlock = (row: ResolvedMonthlyPaymentRow): FinanceTransaction[] => {
    if (row.autoSource === 'cartao_atacadao') {
      return effectiveMonthItems.filter(
        (tx) => tx.kind === 'cartao' && tx.cardName === 'Cartão Atacadão'
      );
    }
    if (row.autoSource === 'cartao_inter') {
      return effectiveMonthItems.filter(
        (tx) => tx.kind === 'cartao' && tx.cardName === 'Banco Inter'
      );
    }
    if (row.autoSource === 'cartao_evandro') {
      return effectiveMonthItems.filter((tx) => tx.cardName === 'Cartão Evandro');
    }
    if (row.autoSource === 'custom_card' && row.cardName) {
      return effectiveMonthItems.filter((tx) => tx.cardName === row.cardName);
    }
    if (row.autoSource === 'combustivel') {
      return effectiveMonthItems.filter(
        (tx) =>
          tx.kind === 'combustivel' ||
          (tx.cardName === 'Cartão Evandro' && classifyEvandroCardTx(tx) === 'combustivel')
      );
    }
    const needle = row.name.trim().toLowerCase();
    return effectiveMonthItems.filter(
      (tx) => tx.kind === 'fixo' && tx.description.toLowerCase().includes(needle)
    );
  };

  const inspectingBlockItems = useMemo(() => {
    if (!inspectingBlock) return [];
    return getTransactionsForBlock(inspectingBlock).sort((a, b) =>
      a.purchaseDate.localeCompare(b.purchaseDate)
    );
  }, [inspectingBlock, effectiveMonthItems]);

  const filteredTransactions = useMemo(() => {
    return effectiveMonthItems
      .filter((tx) => {
        if (filter === 'Todos') return true;
        if (filter === 'Cartão Atacadão') {
          return tx.kind === 'cartao' && tx.cardName === 'Cartão Atacadão';
        }
        if (filter === 'Banco Inter') {
          return tx.kind === 'cartao' && tx.cardName === 'Banco Inter';
        }
        if (filter === 'Cartão Evandro') {
          return tx.cardName === 'Cartão Evandro';
        }
        if (filter === 'Combustível') {
          return (
            tx.kind === 'combustivel' ||
            (tx.cardName === 'Cartão Evandro' && classifyEvandroCardTx(tx) === 'combustivel')
          );
        }
        if (filter === 'Fixos/Boletos/Pix') {
          return tx.kind === 'fixo';
        }
        return tx.cardName === filter;
      })
      .sort(
        (a, b) =>
          Number(a.checked) - Number(b.checked) || a.purchaseDate.localeCompare(b.purchaseDate)
      );
  }, [effectiveMonthItems, filter]);

  // Progress bar stats:
  // When filter is 'Todos' or 'Fixos/Boletos/Pix', reflect "Pagamentos do Mês" + extra bills cleanly;
  // when filtered to a specific card or fuel, reflect individual items if present else the summary row.
  const stats = useMemo(() => {
    if (
      filter !== 'Todos' &&
      filter !== 'Fixos/Boletos/Pix' &&
      filteredTransactions.length > 0
    ) {
      const totalCount = filteredTransactions.length;
      const checkedCount = filteredTransactions.filter((i) => i.checked).length;
      const totalExpected = filteredTransactions.reduce((acc, i) => acc + i.amount, 0);
      const totalPaid = filteredTransactions
        .filter((i) => i.checked)
        .reduce((acc, i) => acc + i.amount, 0);
      const pct = totalCount > 0 ? Math.round((checkedCount / totalCount) * 100) : 0;
      return { totalCount, checkedCount, totalExpected, totalPaid, pct };
    }

    const extraBills = filteredTransactions.filter((t) => t.kind === 'fixo');
    const activeChecklist = resolvedMonthlyRows.filter(
      (r) => r.expectedAmount > 0 || r.paidAmount > 0 || r.paid
    );
    const totalCount = activeChecklist.length + extraBills.length;
    const checkedCount =
      activeChecklist.filter((r) => r.paid).length +
      extraBills.filter((t) => t.checked).length;
    const totalExpected =
      resolvedMonthlyRows.reduce((acc, r) => acc + r.expectedAmount, 0) +
      extraBills.reduce((acc, t) => acc + t.amount, 0);
    const totalPaid =
      resolvedMonthlyRows.reduce(
        (acc, r) => acc + (r.paid ? (r.paidAmount > 0 ? r.paidAmount : r.expectedAmount) : r.paidAmount),
        0
      ) + extraBills.filter((t) => t.checked).reduce((acc, t) => acc + t.amount, 0);
    const pct = totalCount > 0 ? Math.round((checkedCount / totalCount) * 100) : 0;
    return { totalCount, checkedCount, totalExpected, totalPaid, pct };
  }, [filter, filteredTransactions, resolvedMonthlyRows]);

  const handleToggleMonthlyRow = (row: ResolvedMonthlyPaymentRow) => {
    const nextPaid = !row.paid;
    const isCardAuto =
      row.autoSource === 'cartao_atacadao' ||
      row.autoSource === 'cartao_inter' ||
      row.autoSource === 'cartao_evandro' ||
      row.autoSource === 'custom_card';
    onUpdateMonthlyPayment(selectedCompetencia, {
      templateId: row.templateId,
      expectedAmount: isCardAuto
        ? row.autoComputedAmount > 0
          ? undefined
          : row.expectedAmount
        : row.expectedAmount,
      paid: nextPaid,
      paidAmount: nextPaid ? row.expectedAmount : 0,
      paidAt: nextPaid ? new Date().toISOString() : undefined,
    });
  };

  const openEditRowModal = (row: ResolvedMonthlyPaymentRow) => {
    setEditingRow(row);
    setRowExpectedInput(row.expectedAmount.toFixed(2).replace('.', ','));
    setRowPaidInput(row.paidAmount.toFixed(2).replace('.', ','));
    setRowPaidFlag(row.paid);
  };

  const handleSaveRowEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!editingRow) return;
    const expected = Math.max(0, parseBRL(rowExpectedInput));
    const paidVal = Math.max(0, parseBRL(rowPaidInput));
    const finalPaidVal = rowPaidFlag && paidVal === 0 ? expected : paidVal;

    const isCardAuto =
      editingRow.autoSource === 'cartao_atacadao' ||
      editingRow.autoSource === 'cartao_inter' ||
      editingRow.autoSource === 'cartao_evandro' ||
      editingRow.autoSource === 'custom_card';

    onUpdateMonthlyPayment(selectedCompetencia, {
      templateId: editingRow.templateId,
      expectedAmount: isCardAuto && editingRow.autoComputedAmount > 0 ? undefined : expected,
      paid: rowPaidFlag,
      paidAmount: Number(finalPaidVal.toFixed(2)),
      paidAt: rowPaidFlag ? new Date().toISOString() : undefined,
    });
    setEditingRow(null);
  };

  const openEditTxModal = (tx: FinanceTransaction) => {
    setEditingTx(tx);
    setEditDesc(tx.description);
    setEditAmount(tx.amount.toFixed(2).replace('.', ','));
    setEditDate(tx.purchaseDate);
    setEditComp(tx.competencia);
    setEditCategory(getTransactionCategory(tx));
  };

  const handleSubmitEditTx = (e: FormEvent) => {
    e.preventDefault();
    if (!editingTx) return;
    const amount = parseBRL(editAmount);
    if (!editDesc.trim() || amount <= 0) return;
    onEditTransaction(editingTx, {
      description: editDesc.trim(),
      amount,
      purchaseDate: editDate,
      competencia: editComp,
      category: editCategory,
    });
    setEditingTx(null);
  };

  const hasFutureSiblings = (tx: FinanceTransaction): boolean => {
    if (tx.isRecurring) return true;
    if (tx.totalInstallments > 1) {
      return db.transactions.some(
        (other) => other.groupId === tx.groupId && other.competencia > tx.competencia
      );
    }
    return false;
  };

  return (
    <div className="space-y-4">
      {/* Month selector */}
      <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-2">
        <button
          type="button"
          onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
          aria-label="Mês anterior"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="text-center">
          <p className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] capitalize">
            {formatCompetenciaLong(selectedCompetencia)}
          </p>
          <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
            Pagamentos do mês e conferência
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, 1))}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
          aria-label="Próximo mês"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* Filter Bar — Horizontal snap scroll inside its own strip */}
      <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto snap-x scroll-strip pb-1">
        {dynamicFilters.map((opt) => {
          const active = filter === opt;
          return (
            <button
              key={opt}
              type="button"
              onClick={() => onChangeFilter(opt)}
              className={`snap-start shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
                active
                  ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                  : 'bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
              }`}
            >
              {opt}
            </button>
          );
        })}
      </div>

      {/* Faixa Fina de Soma Dinâmica da Conferência */}
      <div className="px-4 py-2.5 rounded-xl bg-[#0F172A] dark:bg-[#1E293B] text-white flex flex-wrap items-center justify-between gap-2 text-xs num-value">
        <span className="font-bold">
          {stats.checkedCount}/{stats.totalCount} pagos ({stats.pct}%)
        </span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            Previsto: <strong>{formatMoney(stats.totalExpected, hideValues)}</strong>
          </span>
          <span className="text-[#34D399]">
            Pago: <strong>{formatMoney(stats.totalPaid, hideValues)}</strong>
          </span>
          <span className="text-[#FBBF24]">
            Falta:{' '}
            <strong>
              {formatMoney(Math.max(0, stats.totalExpected - stats.totalPaid), hideValues)}
            </strong>
          </span>
        </div>
      </div>

      {/* Progress Bar Card */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            {stats.checkedCount} de {stats.totalCount} itens conferidos/pagos
          </p>
          <span className="text-xs num-value font-semibold text-[#047857] dark:text-[#10B981]">
            {stats.pct}%
          </span>
        </div>

        <div className="h-2.5 w-full rounded-full bg-[#F4F6F8] dark:bg-[#0B0F17] overflow-hidden">
          <div
            className="h-full rounded-full bg-[#047857] dark:bg-[#10B981] transition-all duration-300"
            style={{ width: `${stats.pct}%` }}
          />
        </div>

        <div className="mt-3.5 pt-3 border-t border-[#E2E8F0] dark:border-[#243044] grid grid-cols-2 gap-4 text-xs">
          <div>
            <p className="text-[#475569] dark:text-[#94A3B8]">Valor pago / conferido</p>
            <p className="mt-1 text-base font-semibold num-value text-[#047857] dark:text-[#10B981]">
              {formatMoney(stats.totalPaid, hideValues)}
            </p>
          </div>
          <div className="border-l border-[#E2E8F0] dark:border-[#243044] pl-4">
            <p className="text-[#475569] dark:text-[#94A3B8]">Valor previsto no filtro</p>
            <p className="mt-1 text-base font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
              {formatMoney(stats.totalExpected, hideValues)}
            </p>
          </div>
        </div>
      </section>

      {/* 1. PRE-LOADED "PAGAMENTOS DO MÊS" CHECKLIST */}
      {resolvedMonthlyRows.length > 0 && (
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl overflow-hidden">
          <div className="px-4 py-3.5 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Pagamentos do Mês
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Marque como pago ou toque no lápis para editar Previsto / Pago
              </p>
            </div>
          </div>

          <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
            {resolvedMonthlyRows.map((row) => {
              const isAuto = row.autoSource !== 'manual';
              const accentColor =
                row.autoSource === 'cartao_atacadao'
                  ? colors.atacadao
                  : row.autoSource === 'cartao_inter'
                    ? colors.inter
                    : row.autoSource === 'cartao_evandro'
                      ? colors.evandro
                      : colors.fixos;

              return (
                <li
                  key={row.templateId}
                  className={`px-3 sm:px-4 py-3 flex items-center gap-2.5 sm:gap-3 transition-colors ${
                    row.paid ? 'bg-[#F4F6F8]/60 dark:bg-[#0B0F17]/40' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleToggleMonthlyRow(row)}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] shrink-0"
                    aria-label={row.paid ? `Marcar ${row.name} como pendente` : `Marcar ${row.name} como pago`}
                  >
                    {row.paid ? (
                      <CheckSquare className="w-6 h-6 text-[#047857] dark:text-[#10B981]" />
                    ) : (
                      <Square className="w-6 h-6 text-[#94A3B8]" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-semibold truncate ${
                        row.paid
                          ? 'line-through text-[#475569] dark:text-[#94A3B8]'
                          : 'text-[#0F172A] dark:text-[#F8FAFC]'
                      }`}
                    >
                      {row.name}
                    </p>
                    <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5 flex flex-wrap items-center gap-x-1.5">
                      <span className="font-semibold" style={{ color: accentColor }}>
                        {isAuto ? 'Soma automática' : 'Lista mensal'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          row.paid
                            ? 'text-[#047857] dark:text-[#10B981] font-semibold'
                            : 'text-[#B45309] dark:text-[#F59E0B] font-semibold'
                        }
                      >
                        {row.paid ? 'Pago' : 'Pendente'}
                      </span>
                      {row.paidAmount > 0 && row.paidAmount !== row.expectedAmount && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="num-value text-[#047857] dark:text-[#10B981]">
                            Pago {formatMoney(row.paidAmount, hideValues)}
                          </span>
                        </>
                      )}
                    </p>
                    {row.autoSource === 'cartao_evandro' && monthTotals.evandroCardTotal > 0 && (
                      <p className="text-[11px] text-[#0284C7] dark:text-[#38BDF8] num-value mt-0.5">
                        Combustível: {formatMoney(monthTotals.evandroFuelTotal, hideValues)} ·
                        Esporádicas: {formatMoney(monthTotals.evandroSporadicTotal, hideValues)}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                    {(isAuto || getTransactionsForBlock(row).length > 0) && (
                      <button
                        type="button"
                        onClick={() => setInspectingBlock(row)}
                        className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:border-[#0057B8] inline-flex items-center gap-1 whitespace-nowrap"
                        title={`Ver compras individuais de ${row.name}`}
                      >
                        <List className="w-3.5 h-3.5 shrink-0" />
                        <span className="hidden sm:inline">Ver compras</span>
                        <span className="sm:hidden">Itens</span>
                      </button>
                    )}
                    <div className="text-right">
                      <p className="text-sm num-value font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(row.expectedAmount, hideValues)}
                      </p>
                      <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                        {row.paid ? 'Pago' : 'Previsto'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEditRowModal(row)}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
                      aria-label={`Editar ${row.name}`}
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Confronto App × Planilha — Alerta de Duplicidade / Sobreposição */}
      {duplicateMap.size > 0 && (
        <section className="p-4 rounded-2xl bg-[#B45309]/10 dark:bg-[#F59E0B]/12 border border-[#B45309]/35 dark:border-[#F59E0B]/35 space-y-1.5">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[#B45309] dark:text-[#F59E0B]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Confronto App × Planilha: {duplicateMap.size} possível(is) duplicidade(s) detectada(s)
              neste mês
            </span>
          </div>
          <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
            Lançamentos com mesma chave canônica ou mesma data/descrição/valor (±1 dia ou centavos)
            estão destacados abaixo como &ldquo;Duplicada / Já existe&rdquo;. Exclua o item repetido
            (ele vai para a Lixeira).
          </p>
        </section>
      )}

      {/* 2. DETAILED LAUNCHES / INSTALLMENTS CHECKLIST */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl overflow-hidden">
        <div className="px-4 py-3.5 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Lançamentos detalhados do mês ({filteredTransactions.length})
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Compras parceladas, abastecimentos e boletos/Pix individuais
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('lancar')}
            className="text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline shrink-0"
          >
            + Lançar
          </button>
        </div>

        {filteredTransactions.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Nenhum lançamento detalhado neste filtro
            </p>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-1">
              Use a aba Lançar para registrar compras no cartão, combustível ou contas avulsas.
            </p>
            <button
              type="button"
              onClick={() => onNavigateTab('lancar')}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
              <span>Ir para Lançar</span>
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
            {filteredTransactions.map((tx) => {
              const isAtacadao = tx.kind === 'cartao' && tx.cardName === 'Cartão Atacadão';
              const isInter = tx.kind === 'cartao' && tx.cardName === 'Banco Inter';
              const isEvandroCard = tx.cardName === 'Cartão Evandro';
              const evandroSub = isEvandroCard ? classifyEvandroCardTx(tx) : null;
              const isFuel = tx.kind === 'combustivel';

              const sourceLabel = isEvandroCard
                ? `Cartão Evandro (${evandroSub === 'combustivel' ? 'Combustível' : 'Esporádica'})`
                : tx.kind === 'cartao'
                  ? tx.cardName || 'Cartão Atacadão'
                  : isFuel
                    ? `Combustível · ${tx.cardName || tx.paymentMethod}`
                    : tx.paymentMethod;

              const accentColor = isAtacadao
                ? colors.atacadao
                : isInter
                  ? colors.inter
                  : isEvandroCard
                    ? colors.evandro
                    : colors.fixos;

              const dupInfo = duplicateMap.get(tx.id);

              return (
                <li
                  key={tx.id}
                  className={`px-3 sm:px-4 py-3 flex items-center gap-2.5 sm:gap-3 transition-colors ${
                    dupInfo
                      ? 'bg-[#B45309]/8 dark:bg-[#F59E0B]/10'
                      : tx.checked
                        ? 'bg-[#F4F6F8]/60 dark:bg-[#0B0F17]/40'
                        : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onToggleChecked(tx)}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] shrink-0"
                    aria-label={
                      tx.checked
                        ? `Desmarcar ${tx.description}`
                        : `Marcar ${tx.description} como conferido/pago`
                    }
                  >
                    {tx.checked ? (
                      <CheckSquare className="w-6 h-6 text-[#047857] dark:text-[#10B981]" />
                    ) : (
                      <Square className="w-6 h-6 text-[#94A3B8]" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p
                        className={`text-sm font-semibold truncate ${
                          tx.checked
                            ? 'line-through text-[#475569] dark:text-[#94A3B8]'
                            : 'text-[#0F172A] dark:text-[#F8FAFC]'
                        }`}
                      >
                        {tx.description}
                      </p>
                      {dupInfo && (
                        <span
                          title={dupInfo.summary}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#B91C1C]/12 dark:bg-[#EF4444]/20 text-[10px] font-bold text-[#B91C1C] dark:text-[#EF4444]"
                        >
                          Duplicada / Já existe
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5 flex flex-wrap items-center gap-x-1.5">
                      <span className="font-semibold" style={{ color: accentColor }}>
                        {sourceLabel}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{getTransactionCategory(tx)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="num-value">{formatISOShortDayMonth(tx.purchaseDate)}</span>
                      {tx.totalInstallments > 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="num-value font-semibold">
                            {tx.installmentNumber}/{tx.totalInstallments}
                          </span>
                        </>
                      )}
                      {tx.isRecurring && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Recorrente</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          tx.checked
                            ? 'text-[#047857] dark:text-[#10B981] font-semibold'
                            : 'text-[#B45309] dark:text-[#F59E0B] font-semibold'
                        }
                      >
                        {tx.checked ? (tx.kind === 'cartao' ? 'Conferido' : 'Pago') : 'Pendente'}
                      </span>
                    </p>
                    {dupInfo && (
                      <p className="text-[11px] text-[#B45309] dark:text-[#F59E0B] mt-0.5">
                        {dupInfo.summary}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                    <span className="text-sm num-value font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(tx.amount, hideValues)}
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditTxModal(tx)}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
                      aria-label={`Editar ${tx.description}`}
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingTx(tx)}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] hover:text-[#B91C1C] dark:text-[#94A3B8] dark:hover:text-[#EF4444] hover:bg-[#B91C1C]/10"
                      aria-label={`Excluir ${tx.description}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Edit Monthly Checklist Row Modal */}
      {editingRow && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Editar {editingRow.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="p-2 rounded-xl text-[#475569] dark:text-[#94A3B8]"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveRowEdit} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                    Valor previsto (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={
                      (editingRow.autoSource === 'cartao_atacadao' ||
                        editingRow.autoSource === 'cartao_inter' ||
                        editingRow.autoSource === 'cartao_evandro' ||
                        editingRow.autoSource === 'custom_card') &&
                      editingRow.autoComputedAmount > 0
                    }
                    value={rowExpectedInput}
                    onChange={(e) => setRowExpectedInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                    Valor pago (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={rowPaidInput}
                    onChange={(e) => setRowPaidInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </div>
              </div>

              {editingRow.autoSource === 'combustivel' && editingRow.autoComputedAmount > 0 && (
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] num-value">
                  Soma automática dos abastecimentos lançados:{' '}
                  <strong>{formatMoney(editingRow.autoComputedAmount, hideValues)}</strong>
                </p>
              )}

              <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] cursor-pointer">
                <span className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Marcar como Pago
                </span>
                <input
                  type="checkbox"
                  checked={rowPaidFlag}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setRowPaidFlag(checked);
                    if (checked && parseBRL(rowPaidInput) === 0) {
                      setRowPaidInput(rowExpectedInput);
                    }
                  }}
                  className="w-5 h-5 rounded accent-[#047857]"
                />
              </label>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingRow(null)}
                  className="px-4 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-sm font-semibold"
                >
                  Salvar item
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Individual Transaction Modal */}
      {editingTx && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Editar lançamento
              </h3>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="p-2 rounded-xl text-[#475569] dark:text-[#94A3B8]"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitEditTx} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                  Descrição
                </label>
                <input
                  type="text"
                  required
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                    Valor (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                    Data
                  </label>
                  <input
                    type="date"
                    required
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm num-value text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                    Competência (Mês da fatura/conta)
                  </label>
                  <input
                    type="month"
                    required
                    value={editComp}
                    onChange={(e) => setEditComp(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm num-value text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                    Categoria
                  </label>
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value as ExpenseCategory)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {EXPENSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingTx(null)}
                  className="px-4 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-sm font-semibold"
                >
                  Salvar alterações
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Scope Modal (Single vs All Future) */}
      {deletingTx && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Excluir lançamento?
                </h3>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-1 num-value">
                  {deletingTx.description} · {formatMoney(deletingTx.amount, hideValues)}
                  {deletingTx.totalInstallments > 1 &&
                    ` (${deletingTx.installmentNumber}/${deletingTx.totalInstallments})`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeletingTx(null)}
                className="p-2 rounded-xl text-[#475569] dark:text-[#94A3B8]"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => {
                  onDeleteTransaction(deletingTx, 'single');
                  setDeletingTx(null);
                }}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#B91C1C] dark:bg-[#EF4444] text-white text-sm font-semibold"
              >
                {hasFutureSiblings(deletingTx)
                  ? 'Apagar apenas esta parcela / este mês'
                  : 'Confirmar exclusão'}
              </button>

              {hasFutureSiblings(deletingTx) && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteTransaction(deletingTx, 'future');
                    setDeletingTx(null);
                  }}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-xl border border-[#B91C1C] dark:border-[#EF4444] text-[#B91C1C] dark:text-[#EF4444] text-sm font-semibold hover:bg-[#B91C1C]/10"
                >
                  {deletingTx.isRecurring
                    ? 'Apagar este mês e cancelar recorrência futura'
                    : 'Apagar esta parcela e todas as futuras'}
                </button>
              )}

              <button
                type="button"
                onClick={() => setDeletingTx(null)}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* "Ver compras" Block Drawer / Modal */}
      {inspectingBlock && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-lg max-h-[86vh] flex flex-col bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                  Compras: {inspectingBlock.name}
                </h3>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] capitalize">
                  {formatCompetenciaLong(selectedCompetencia)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingBlock(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Dynamic sum bar inside Ver compras */}
            <div className="px-4 py-2.5 bg-[#0F172A] dark:bg-[#1E293B] text-white flex flex-wrap items-center justify-between gap-2 text-xs num-value shrink-0">
              <span className="font-bold">
                {inspectingBlockItems.length} item(ns) •{' '}
                {formatMoney(
                  inspectingBlockItems.reduce((acc, i) => acc + i.amount, 0),
                  hideValues
                )}
              </span>
              <span className="text-[#34D399]">
                Conferidos:{' '}
                <strong>
                  {formatMoney(
                    inspectingBlockItems
                      .filter((i) => i.checked)
                      .reduce((acc, i) => acc + i.amount, 0),
                    hideValues
                  )}
                </strong>
              </span>
            </div>

            <div className="flex-1 overflow-y-auto">
              {inspectingBlockItems.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#475569] dark:text-[#94A3B8]">
                  Nenhum lançamento individual detalhado neste bloco em{' '}
                  {formatCompetenciaLong(selectedCompetencia)}.
                </div>
              ) : (
                <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
                  {inspectingBlockItems.map((tx) => (
                    <li
                      key={tx.id}
                      className={`px-4 py-3 flex items-center gap-2.5 ${
                        tx.checked ? 'bg-[#F4F6F8]/60 dark:bg-[#0B0F17]/40' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onToggleChecked(tx)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg shrink-0"
                        aria-label={`Conferir ${tx.description}`}
                      >
                        {tx.checked ? (
                          <CheckSquare className="w-5 h-5 text-[#047857] dark:text-[#10B981]" />
                        ) : (
                          <Square className="w-5 h-5 text-[#94A3B8]" />
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-semibold truncate ${
                            tx.checked
                              ? 'line-through text-[#475569] dark:text-[#94A3B8]'
                              : 'text-[#0F172A] dark:text-[#F8FAFC]'
                          }`}
                        >
                          {tx.description}
                        </p>
                        <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                          {formatISOShortDayMonth(tx.purchaseDate)} · {getTransactionCategory(tx)}
                          {tx.totalInstallments > 1 &&
                            ` · Parc. ${tx.installmentNumber}/${tx.totalInstallments}`}
                          {tx.urgentRestock && ' · Reposição urgente'}
                        </p>
                      </div>
                      <span className="text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
                        {formatMoney(tx.amount, hideValues)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setInspectingBlock(null);
                          openEditTxModal(tx);
                        }}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
                        aria-label={`Editar ${tx.description}`}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="px-5 py-3 border-t border-[#E2E8F0] dark:border-[#243044] flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setInspectingBlock(null)}
                className="px-4 py-2 min-h-[42px] rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-semibold"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
