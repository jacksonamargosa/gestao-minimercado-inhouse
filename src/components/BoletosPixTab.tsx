import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Lock,
  Pencil,
  Plus,
  Receipt,
  Repeat,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  type BillEditScope,
  type BillOrPixEditPayload,
  type ExpenseCategory,
  type FinanceTransaction,
  type LocalFinanceDB,
  type PurchaseOriginFilter,
  type RecurringExpenseRule,
} from '../types/finance';
import {
  classifyDueDateStatus,
  classifyTransactionFlow,
  computeCycleBillsBreakdown,
  createBillOrPixTransactions,
  getCategories,
  getLockedCyclesForBillEdit,
  getTransactionCategory,
  getTransactionOriginBadge,
  getTransactionSubcategory,
  inferCategoryAndSubcategory,
  isBillPartOfSeries,
  isCycleLocked,
  matchesPurchaseOriginFilter,
  normalizeDescriptionForKey,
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
  hideValues: boolean;
  onRequestAddTransactions: (
    txs: FinanceTransaction[],
    recurringRule?: RecurringExpenseRule,
    successMessage?: string
  ) => void;
  onToggleChecked: (tx: FinanceTransaction) => void;
  onToggleExcludedFromMonthCost?: (tx: FinanceTransaction) => void;
  onOpenRecurringLauncher?: () => void;
  onEditTransaction: (
    tx: FinanceTransaction,
    updates: BillOrPixEditPayload,
    scope: BillEditScope
  ) => void;
  onDeleteTransaction: (tx: FinanceTransaction, scope: 'single' | 'future') => void;
  onBulkMarkPaid: (txs: FinanceTransaction[]) => void;
  onBulkDeleteTransactions: (txs: FinanceTransaction[], scope: 'single' | 'future') => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
  originFilter?: PurchaseOriginFilter;
  embedded?: boolean;
}

type StatusSubFilter = 'todos' | 'alertas' | 'Boleto' | 'Pix' | 'recorrentes' | 'pendentes' | 'pagos';

export function BoletosPixTab({
  db,
  currentUserEmail,
  selectedCompetencia,
  onChangeCompetencia,
  hideValues,
  onRequestAddTransactions,
  onToggleChecked,
  onToggleExcludedFromMonthCost,
  onOpenRecurringLauncher,
  onEditTransaction,
  onDeleteTransaction,
  onBulkMarkPaid,
  onBulkDeleteTransactions,
  onNotify,
  originFilter = 'todos',
  embedded = false,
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
  const descriptionInputRef = useRef<HTMLInputElement | null>(null);
  const userPickedTypeRef = useRef(false);

  const applyDescriptionAutoFill = (rawDesc: string) => {
    setDescription(rawDesc);
    const trimmed = rawDesc.trim();
    if (trimmed.length < 2) return;
    const norm = normalizeDescriptionForKey(trimmed);
    if (!norm) return;

    // 1. Match recurring catalog rule
    const matchedRule = db.recurringRules.find((r) => {
      const rNorm = normalizeDescriptionForKey(r.description);
      return rNorm === norm || rNorm.startsWith(norm) || norm.includes(rNorm);
    });
    if (matchedRule) {
      if (!userPickedTypeRef.current) {
        setBoletoPixType(matchedRule.paymentMethod === 'Pix' ? 'Pix' : 'Boleto');
      }
      if (matchedRule.category) setCategoryOverride(matchedRule.category);
      if (matchedRule.subcategory) setSubcategoryOverride(matchedRule.subcategory);
      return;
    }

    // 2. Match most recent non-card transaction in history
    const matchedTx = [...db.transactions]
      .reverse()
      .find((tx) => {
        if (tx.kind === 'cartao' || tx.cardName) return false;
        const tNorm = normalizeDescriptionForKey(tx.description);
        return tNorm === norm || (norm.length >= 4 && (tNorm.startsWith(norm) || tNorm.includes(norm)));
      });
    if (matchedTx) {
      if (!userPickedTypeRef.current) {
        const isPix = matchedTx.boletoPixType === 'Pix' || matchedTx.paymentMethod === 'Pix';
        setBoletoPixType(isPix ? 'Pix' : 'Boleto');
      }
      setCategoryOverride(getTransactionCategory(matchedTx));
      setSubcategoryOverride(getTransactionSubcategory(matchedTx));
      return;
    }

    // 3. Deterministic minimarket keyword hints for Boleto vs Pix
    if (!userPickedTypeRef.current) {
      if (/\b(pix|zeu|picol[eé]|marmita|limpeza|fret|motoboy|combust|gasolina|etanol)\b/i.test(trimmed)) {
        setBoletoPixType('Pix');
      } else if (/\b(inhouse|palm|mei|das|internet|totem|energia|agua|aluguel|boleto|contabil)\b/i.test(trimmed)) {
        setBoletoPixType('Boleto');
      }
    }
  };

  // List filter & multi-selection state
  const [subFilter, setSubFilter] = useState<StatusSubFilter>('todos');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteTx, setConfirmDeleteTx] = useState<FinanceTransaction | null>(null);
  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);

  useEffect(() => {
    setAlertsExpanded(false);
    setSelectedIds(new Set());
    setBulkDeleteModalOpen(false);
  }, [selectedCompetencia]);

  // Edit modal state
  const [editingTx, setEditingTx] = useState<FinanceTransaction | null>(null);
  const [editDescription, setEditDescription] = useState('');
  const [editType, setEditType] = useState<'Boleto' | 'Pix'>('Boleto');
  const [editAmountInput, setEditAmountInput] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editCategory, setEditCategory] = useState<ExpenseCategory>('Outros');
  const [editSubcategory, setEditSubcategory] = useState('Outros');
  const [editNote, setEditNote] = useState('');
  const [editIsRecurring, setEditIsRecurring] = useState(false);
  const [editScope, setEditScope] = useState<BillEditScope | null>(null);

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

  // Unified source of truth shared with Fechamento (avulsos do mês + recorrentes herdados)
  const billsBreakdown = useMemo(
    () => computeCycleBillsBreakdown(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const allCycleBills = useMemo(() => {
    return [...billsBreakdown.items].sort((a, b) => {
      const dA = a.dueDate || a.purchaseDate;
      const dB = b.dueDate || b.purchaseDate;
      return dA.localeCompare(dB);
    });
  }, [billsBreakdown]);

  // Visual Due-Date Alert Groups: Vencidos | Vencendo hoje | Próximos 3 dias
  // Suppresses false overdue alerts on locked/historical cycles and Não saída items
  const dueAlerts = useMemo(() => {
    const today = getTodayISO();
    const vencidos: FinanceTransaction[] = [];
    const hoje: FinanceTransaction[] = [];
    const proximos3: FinanceTransaction[] = [];

    if (!cycleLocked) {
      for (const tx of allCycleBills) {
        if (classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida) continue;
        const status = classifyDueDateStatus(tx.dueDate || tx.purchaseDate, tx.checked, today);
        if (status === 'vencido') vencidos.push(tx);
        else if (status === 'hoje') hoje.push(tx);
        else if (status === 'proximos_3_dias') proximos3.push(tx);
      }
    }

    return {
      vencidos,
      hoje,
      proximos3,
      allUrgent: [...vencidos, ...hoje, ...proximos3],
    };
  }, [allCycleBills, cycleLocked, selectedCompetencia]);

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

      if (!matchesPurchaseOriginFilter(tx, originFilter)) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${tx.description} ${tx.paymentMethod} ${getTransactionCategory(tx)} ${getTransactionSubcategory(tx)}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [allCycleBills, subFilter, originFilter, searchQuery]);

  // Multi-selection scoped strictly to the currently filtered + searched list (WYSIWYG safety)
  const selectedVisibleBills = useMemo(
    () => filteredBills.filter((tx) => selectedIds.has(tx.id)),
    [filteredBills, selectedIds]
  );

  const selectedSummary = useMemo(() => {
    let totalAmount = 0;
    let unpaidCount = 0;
    let recurringSeriesCount = 0;
    for (const tx of selectedVisibleBills) {
      totalAmount += tx.amount;
      if (!tx.checked) unpaidCount += 1;
      if (isBillPartOfSeries(db, tx)) recurringSeriesCount += 1;
    }
    return {
      count: selectedVisibleBills.length,
      totalAmount: Number(totalAmount.toFixed(2)),
      unpaidCount,
      recurringSeriesCount,
    };
  }, [db, selectedVisibleBills]);

  const allFilteredSelected =
    filteredBills.length > 0 && selectedVisibleBills.length === filteredBills.length;
  const someFilteredSelected =
    selectedVisibleBills.length > 0 && selectedVisibleBills.length < filteredBills.length;

  const toggleSelectRow = (txId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(txId)) next.delete(txId);
      else next.add(txId);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const tx of filteredBills) next.delete(tx.id);
        return next;
      });
    } else {
      setSelectedIds(new Set(filteredBills.map((tx) => tx.id)));
    }
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
    setBulkDeleteModalOpen(false);
  };

  const handleBulkMarkPaidClick = () => {
    if (cycleLocked) {
      onNotify(
        `O ciclo ${formatCompetenciaLong(selectedCompetencia)} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo) antes de alterar.`,
        'warning'
      );
      return;
    }
    const unpaid = selectedVisibleBills.filter((tx) => !tx.checked);
    if (unpaid.length === 0) {
      onNotify('Todos os itens selecionados já estão marcados como pagos.', 'warning');
      return;
    }
    onBulkMarkPaid(unpaid);
    clearSelection();
  };

  const handleConfirmBulkDelete = (scope: 'single' | 'future') => {
    if (cycleLocked) {
      onNotify(
        `O ciclo ${formatCompetenciaLong(selectedCompetencia)} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo) antes de excluir.`,
        'warning'
      );
      setBulkDeleteModalOpen(false);
      return;
    }
    if (selectedVisibleBills.length === 0) {
      setBulkDeleteModalOpen(false);
      return;
    }
    onBulkDeleteTransactions(selectedVisibleBills, scope);
    clearSelection();
  };

  const totals = useMemo(
    () => ({
      total: billsBreakdown.total,
      paid: billsBreakdown.paid,
      pending: billsBreakdown.pending,
    }),
    [billsBreakdown]
  );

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
    userPickedTypeRef.current = false;
    window.setTimeout(() => {
      descriptionInputRef.current?.focus();
    }, 20);
  };

  const editingIsSeries = useMemo(
    () => (editingTx ? isBillPartOfSeries(db, editingTx) : false),
    [db, editingTx]
  );

  const editActiveCatObj = useMemo(
    () => categories.find((c) => c.name === editCategory) || categories[0],
    [categories, editCategory]
  );

  const effectiveEditScope: BillEditScope | null = editingIsSeries ? editScope : 'single';

  const lockedCyclesForEdit = useMemo(() => {
    if (!editingTx) return [];
    if (!effectiveEditScope) {
      return isCycleLocked(db, editingTx.competencia) ? [editingTx.competencia] : [];
    }
    return getLockedCyclesForBillEdit(db, editingTx, effectiveEditScope, editDueDate);
  }, [db, editingTx, effectiveEditScope, editDueDate]);

  const openEditModal = (tx: FinanceTransaction) => {
    if (cycleLocked || isCycleLocked(db, tx.competencia)) {
      onNotify(
        `O ciclo ${formatCompetenciaLong(tx.competencia)} está fechado. Use "Reabrir para ajuste" na aba Fechamento (com motivo) antes de editar.`,
        'warning'
      );
      return;
    }
    const resolvedType: 'Boleto' | 'Pix' =
      tx.boletoPixType === 'Boleto' || tx.paymentMethod === 'Boleto' ? 'Boleto' : 'Pix';
    const resolvedCat = getTransactionCategory(tx);
    const catObj = categories.find((c) => c.name === resolvedCat) || categories[0];
    const resolvedSub = getTransactionSubcategory(tx);
    const safeSub =
      catObj?.subcategories.includes(resolvedSub)
        ? resolvedSub
        : catObj?.subcategories[0] || resolvedSub || 'Outros';

    setEditingTx(tx);
    setEditDescription(tx.description);
    setEditType(resolvedType);
    setEditAmountInput(tx.amount.toFixed(2).replace('.', ','));
    setEditDueDate(tx.dueDate || tx.purchaseDate || `${tx.competencia}-10`);
    setEditCategory((catObj?.name || resolvedCat) as ExpenseCategory);
    setEditSubcategory(safeSub);
    setEditNote(tx.note || '');
    setEditIsRecurring(Boolean(tx.isRecurring));
    setEditScope(isBillPartOfSeries(db, tx) ? null : 'single');
  };

  const closeEditModal = () => {
    setEditingTx(null);
    setEditScope(null);
  };

  const handleSubmitEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!editingTx) return;
    if (editingIsSeries && !editScope) {
      onNotify('Escolha o escopo da alteração antes de salvar.', 'warning');
      return;
    }
    const chosenScope: BillEditScope = editingIsSeries ? (editScope as BillEditScope) : 'single';
    const val = parseBRL(editAmountInput);
    const desc = editDescription.trim();
    if (!desc || val <= 0) {
      onNotify('Informe descrição e valor válido.', 'warning');
      return;
    }
    if (editType === 'Boleto' && !editDueDate.trim()) {
      onNotify('A data de vencimento é obrigatória para Boletos.', 'warning');
      return;
    }

    const effectiveDate = editDueDate.trim() || editingTx.dueDate || editingTx.purchaseDate;
    const currentCycleIsLocked = isCycleLocked(db, editingTx.competencia);
    if (currentCycleIsLocked) {
      onNotify(
        `O ciclo ${formatCompetenciaLong(editingTx.competencia)} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo).`,
        'warning'
      );
      return;
    }

    const finalSubcategory =
      editActiveCatObj?.subcategories.includes(editSubcategory)
        ? editSubcategory
        : editActiveCatObj?.subcategories[0] || 'Outros';

    onEditTransaction(
      editingTx,
      {
        description: desc,
        boletoPixType: editType,
        amount: val,
        dueDate: effectiveDate,
        category: (editActiveCatObj?.name || editCategory) as ExpenseCategory,
        subcategory: finalSubcategory,
        note: editNote.trim() || undefined,
        isRecurring: editIsRecurring,
      },
      chosenScope
    );
    closeEditModal();
  };

  return (
    <div className="space-y-4">
      {/* Top Month Nav (standalone) or compact summary bar (when embedded in Compras / Custos) */}
      {!embedded ? (
        <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
              aria-label="Mês anterior"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="text-center space-y-0.5">
              <h1 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center justify-center gap-1.5">
                <span>Boletos e Pix — {formatCompetenciaLong(selectedCompetencia)}</span>
                {cycleLocked && <Lock className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />}
              </h1>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Total <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">{formatMoney(totals.total, hideValues)}</strong> · Pago{' '}
                <strong className="num-value text-[#047857] dark:text-[#10B981]">{formatMoney(totals.paid, hideValues)}</strong> · Em aberto{' '}
                <strong className="num-value text-[#B45309] dark:text-[#F59E0B]">{formatMoney(totals.pending, hideValues)}</strong>
              </p>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Origem do total: {billsBreakdown.originSummaryText}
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
        </div>
      ) : (
        <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div>
            <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Fixos, Boletos e Pix — {formatCompetenciaLong(selectedCompetencia)}
            </p>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
              {billsBreakdown.originSummaryText}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 num-value">
            <span className="text-[#475569] dark:text-[#94A3B8]">
              Total:{' '}
              <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totals.total, hideValues)}
              </strong>
            </span>
            <span className="text-[#047857] dark:text-[#10B981]">
              Pago: <strong>{formatMoney(totals.paid, hideValues)}</strong>
            </span>
            <span className="text-[#B45309] dark:text-[#F59E0B]">
              Em aberto: <strong>{formatMoney(totals.pending, hideValues)}</strong>
            </span>
          </div>
        </div>
      )}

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

      {/* Urgent Quick Action Strip: 1-click "Marcar como Pago" for Vencidos / Hoje / Próximos 3 dias (collapsible when > 3) */}
      {dueAlerts.allUrgent.length > 0 && (() => {
        const isCollapsible = dueAlerts.allUrgent.length > 3;
        const showAlertItems = !isCollapsible || alertsExpanded;
        const urgentTotalAmount = dueAlerts.allUrgent.reduce((s, t) => s + t.amount, 0);
        return (
          <section className="bg-white dark:bg-[#141B29] border border-[#B45309]/35 dark:border-[#F59E0B]/35 rounded-2xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#B45309] dark:text-[#F59E0B]">
                  Alertas de Vencimento ({dueAlerts.allUrgent.length}) — Ação rápida
                </h2>
                {isCollapsible && !showAlertItems && (
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                    {dueAlerts.vencidos.length > 0 ? `${dueAlerts.vencidos.length} vencido(s)` : ''}
                    {dueAlerts.vencidos.length > 0 &&
                    (dueAlerts.hoje.length > 0 || dueAlerts.proximos3.length > 0)
                      ? ' · '
                      : ''}
                    {dueAlerts.hoje.length > 0 ? `${dueAlerts.hoje.length} hoje` : ''}
                    {dueAlerts.hoje.length > 0 && dueAlerts.proximos3.length > 0 ? ' · ' : ''}
                    {dueAlerts.proximos3.length > 0
                      ? `${dueAlerts.proximos3.length} próx. 3 dias`
                      : ''}{' '}
                    · Total{' '}
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(urgentTotalAmount, hideValues)}
                    </strong>
                  </p>
                )}
              </div>
              {isCollapsible && (
                <button
                  type="button"
                  onClick={() => setAlertsExpanded((v) => !v)}
                  aria-expanded={showAlertItems}
                  className="min-h-[36px] px-3 rounded-xl border border-[#B45309]/35 dark:border-[#F59E0B]/35 text-xs font-bold text-[#B45309] dark:text-[#F59E0B] hover:bg-[#FEF3C7]/60 dark:hover:bg-[#F59E0B]/15 inline-flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <span>
                    {showAlertItems
                      ? 'Recolher alertas'
                      : `Mostrar ${dueAlerts.allUrgent.length} alertas`}
                  </span>
                  {showAlertItems ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>

            {showAlertItems && (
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
            )}
          </section>
        );
      })()}

      {/* Main 2-column grid: New Boleto/Pix Form + Bills List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Form: Novo Boleto ou Pix */}
        <section className="lg:col-span-5 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <Receipt className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
              <span>Novo Boleto ou Pix</span>
            </h2>
            {onOpenRecurringLauncher && (
              <button
                type="button"
                onClick={onOpenRecurringLauncher}
                className="min-h-[34px] px-3 rounded-xl bg-[#047857]/10 dark:bg-[#10B981]/15 border border-[#047857]/35 dark:border-[#10B981]/40 text-[11px] font-bold text-[#047857] dark:text-[#34D399] inline-flex items-center gap-1.5 hover:bg-[#047857]/20 transition-colors"
              >
                <Repeat className="w-3.5 h-3.5" />
                <span>Lançar Recorrentes do Mês</span>
              </button>
            )}
          </div>

          <form onSubmit={handleSubmitBillOrPix} className="space-y-3">
            {/* Type Selector: Boleto | Pix */}
            <div className="grid grid-cols-2 gap-2">
              {(['Boleto', 'Pix'] as const).map((typeOpt) => {
                const selected = boletoPixType === typeOpt;
                return (
                  <button
                    key={typeOpt}
                    type="button"
                    onClick={() => {
                      userPickedTypeRef.current = true;
                      setBoletoPixType(typeOpt);
                    }}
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
                Descrição da despesa (Enter salva e inicia o próximo)
              </label>
              <input
                ref={descriptionInputRef}
                type="text"
                required
                value={description}
                onChange={(e) => applyDescriptionAutoFill(e.target.value)}
                placeholder="Ex.: Internet, MEI, Palm, Inhouse, Energia..."
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
              />
              <div className="flex flex-wrap gap-1.5">
                {db.quickSuggestions.slice(0, 8).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => applyDescriptionAutoFill(s)}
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

          {/* Select All Row (respecting active filter + search) */}
          {filteredBills.length > 0 && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = someFilteredSelected;
                  }}
                  onChange={toggleSelectAllFiltered}
                  aria-label="Selecionar todos os itens visíveis"
                  className="w-4 h-4 rounded accent-[#0057B8]"
                />
                <span>
                  Selecionar todos ({filteredBills.length} visível
                  {filteredBills.length === 1 ? '' : 'is'})
                </span>
              </label>
              {selectedSummary.count > 0 && (
                <span className="text-[11px] font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                  {selectedSummary.count} selecionado(s) ·{' '}
                  {formatMoney(selectedSummary.totalAmount, hideValues)}
                </span>
              )}
            </div>
          )}

          {/* Bulk Action Bar when >= 1 item is selected */}
          {selectedSummary.count > 0 && (
            <div className="rounded-xl border-2 border-[#0057B8]/40 dark:border-[#3B82F6]/45 bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 p-3 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  {selectedSummary.count} item(ns) selecionado(s) · Soma:{' '}
                  <span className="num-value text-[#0057B8] dark:text-[#3B82F6]">
                    {formatMoney(selectedSummary.totalAmount, hideValues)}
                  </span>
                </div>
                {cycleLocked && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#B45309] dark:text-[#FBBF24]">
                    <Lock className="w-3.5 h-3.5" />
                    Ciclo fechado (somente leitura)
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={cycleLocked || selectedSummary.unpaidCount === 0}
                  onClick={handleBulkMarkPaidClick}
                  className="min-h-[38px] px-3 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    Marcar como Pago
                    {selectedSummary.unpaidCount > 0 ? ` (${selectedSummary.unpaidCount})` : ''}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={cycleLocked}
                  onClick={() => setBulkDeleteModalOpen(true)}
                  className="min-h-[38px] px-3 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] dark:bg-[#EF4444] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Excluir ({selectedSummary.count})</span>
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="min-h-[38px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#CBD5E1] text-xs font-semibold hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors ml-auto"
                >
                  Limpar seleção
                </button>
              </div>
            </div>
          )}

          {filteredBills.length === 0 ? (
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-8 text-center">
              Nenhum boleto ou Pix encontrado neste filtro.
            </p>
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
              {filteredBills.map((tx) => {
                const st = classifyDueDateStatus(tx.dueDate || tx.purchaseDate, tx.checked);
                const flowClass = classifyTransactionFlow(tx, selectedCompetencia);
                const isSelected = selectedIds.has(tx.id);
                const statusText =
                  st === 'pago'
                    ? 'Pago'
                    : flowClass.isNaoSaida
                      ? 'Não saída'
                      : st === 'vencido'
                        ? cycleLocked
                          ? 'Histórico / Travado'
                          : 'Vencido'
                        : st === 'hoje'
                          ? 'Vence hoje'
                          : st === 'proximos_3_dias'
                            ? 'Vence em até 3 dias'
                            : 'Em aberto';
                const statusClass =
                  st === 'pago'
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : flowClass.isNaoSaida
                      ? 'text-[#64748B] dark:text-[#94A3B8]'
                      : st === 'vencido'
                        ? cycleLocked
                          ? 'text-[#64748B] dark:text-[#94A3B8]'
                          : 'text-[#B91C1C] dark:text-[#EF4444]'
                        : st === 'hoje'
                          ? 'text-[#B45309] dark:text-[#F59E0B]'
                          : st === 'proximos_3_dias'
                            ? 'text-[#0284C7] dark:text-[#38BDF8]'
                            : 'text-[#475569] dark:text-[#94A3B8]';

                return (
                  <div
                    key={tx.id}
                    className={`py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors ${
                      isSelected ? 'bg-[#0057B8]/5 dark:bg-[#3B82F6]/10 -mx-2 px-2 rounded-xl' : ''
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <label className="pt-0.5 shrink-0 cursor-pointer flex items-center justify-center min-h-[28px] min-w-[24px]">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectRow(tx.id)}
                          aria-label={`Selecionar ${tx.description}`}
                          className="w-4 h-4 rounded accent-[#0057B8]"
                        />
                      </label>
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p
                            className={`text-sm font-bold break-words ${
                              tx.checked
                                ? 'line-through text-[#64748B]'
                                : 'text-[#0F172A] dark:text-[#F8FAFC]'
                            }`}
                          >
                            {tx.description}
                          </p>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                              getTransactionOriginBadge(tx) === 'Recorrente Herdado'
                                ? 'bg-[#6D28D9]/12 dark:bg-[#A78BFA]/15 text-[#6D28D9] dark:text-[#C4B5FD]'
                                : getTransactionOriginBadge(tx) === 'Parcela k/N'
                                  ? 'bg-[#0057B8]/12 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA]'
                                  : 'bg-[#F1F5F9] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1]'
                            }`}
                          >
                            {getTransactionOriginBadge(tx)}
                          </span>
                          {tx.projectedStatus === 'Previsto' && !tx.checked && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]">
                              Projetado
                            </span>
                          )}
                          {tx.excecaoManual && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-[#E0F2FE] dark:bg-[#0284C7]/20 text-[#0369A1] dark:text-[#7DD3FC]">
                              Ajustado neste mês
                            </span>
                          )}
                          {flowClass.isNaoSaida && (
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-[#F1F5F9] dark:bg-[#1E293B] border border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#CBD5E1]"
                              title={flowClass.reason || 'Não entra no total de Saídas do mês'}
                            >
                              Não saída{flowClass.reason ? ` · ${flowClass.reason}` : ''}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                          {tx.boletoPixType || tx.paymentMethod}
                          {tx.isRecurring ? ' · Recorrente mensal' : ''} · Venc.{' '}
                          {formatISOToBR(tx.dueDate || tx.purchaseDate)} ·{' '}
                          <span className={`font-bold ${statusClass}`}>{statusText}</span>
                        </p>
                        <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                          {getTransactionCategory(tx)} / {getTransactionSubcategory(tx)}
                          {tx.note ? ` · ${tx.note}` : ''}
                        </p>
                        {tx.originalAmount !== undefined &&
                          Math.abs(tx.originalAmount - tx.amount) > 0.005 && (
                            <p className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] num-value">
                              Original: {formatMoney(tx.originalAmount, hideValues)} → Ajustado:{' '}
                              {formatMoney(tx.amount, hideValues)}
                            </p>
                          )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 shrink-0 flex-wrap pl-8 sm:pl-0">
                      <span
                        className={`text-sm font-extrabold num-value ${
                          tx.excludedFromMonthCost
                            ? 'line-through text-[#94A3B8]'
                            : 'text-[#0F172A] dark:text-[#F8FAFC]'
                        }`}
                      >
                        {formatMoney(tx.amount, hideValues)}
                      </span>
                      {onToggleExcludedFromMonthCost && (
                        <button
                          type="button"
                          disabled={cycleLocked}
                          onClick={() => onToggleExcludedFromMonthCost(tx)}
                          title="Define se este lançamento entra na soma do custo do mês"
                          className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors disabled:opacity-45 ${
                            tx.excludedFromMonthCost
                              ? 'border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#64748B]'
                              : 'border-[#047857]/30 bg-[#047857]/8 text-[#047857] dark:text-[#34D399]'
                          }`}
                        >
                          {tx.excludedFromMonthCost ? 'Fora do custo' : 'No custo'}
                        </button>
                      )}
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
                        <span>
                          {tx.checked
                            ? 'Pago'
                            : tx.projectedStatus === 'Previsto'
                              ? 'Confirmar / Pago'
                              : 'Marcar Pago'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={cycleLocked}
                        onClick={() => openEditModal(tx)}
                        title={
                          cycleLocked
                            ? 'Ciclo fechado — use "Reabrir para ajuste" no Fechamento para editar'
                            : `Editar ${tx.description}`
                        }
                        aria-label={`Editar ${tx.description}`}
                        className="min-h-[38px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border border-[#E2E8F0] dark:border-[#243044] text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Editar</span>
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

      {/* Bulk Delete Confirmation Modal */}
      {bulkDeleteModalOpen && selectedSummary.count > 0 && (
        <div
          className="fixed inset-0 z-[72] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar exclusão em bloco"
          onClick={() => setBulkDeleteModalOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                  <Trash2 className="w-4 h-4 text-[#B91C1C] dark:text-[#EF4444]" />
                  <span>Excluir {selectedSummary.count} item(ns) em bloco?</span>
                </h3>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                  Ciclo {formatCompetenciaLong(selectedCompetencia)} · Soma total:{' '}
                  <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(selectedSummary.totalAmount, hideValues)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkDeleteModalOpen(false)}
                aria-label="Fechar confirmação"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#475569]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedSummary.recurringSeriesCount > 0 && (
              <div className="p-3 rounded-xl bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/15 border border-[#B45309]/35 dark:border-[#F59E0B]/35 text-xs text-[#92400E] dark:text-[#FCD34D] space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Atenção: {selectedSummary.recurringSeriesCount} item(ns) recorrente(s) / em
                    série na seleção
                  </span>
                </p>
                <p className="opacity-95">
                  Escolha <strong>"Excluir apenas neste mês"</strong> para manter a recorrência
                  ativa nos meses futuros, ou{' '}
                  <strong>"Excluir e encerrar recorrências futuras"</strong> para desativar também
                  os próximos ciclos. Os registros salvos irão para a Lixeira em um único lote.
                </p>
              </div>
            )}

            <div className="max-h-40 overflow-y-auto rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] divide-y divide-[#E2E8F0] dark:divide-[#243044] text-xs">
              {selectedVisibleBills.map((tx) => (
                <div
                  key={tx.id}
                  className="px-3 py-2 flex items-center justify-between gap-2"
                >
                  <span className="truncate font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    {tx.description}
                    {tx.isRecurring ? ' (Recorrente)' : ''}
                  </span>
                  <span className="font-bold num-value text-[#475569] dark:text-[#94A3B8] shrink-0">
                    {formatMoney(tx.amount, hideValues)}
                  </span>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <button
                type="button"
                disabled={cycleLocked}
                onClick={() => handleConfirmBulkDelete('single')}
                className="w-full min-h-[44px] rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold disabled:opacity-50"
              >
                {selectedSummary.recurringSeriesCount > 0
                  ? `Excluir ${selectedSummary.count} item(ns) apenas neste mês`
                  : `Confirmar exclusão de ${selectedSummary.count} item(ns)`}
              </button>
              {selectedSummary.recurringSeriesCount > 0 && (
                <button
                  type="button"
                  disabled={cycleLocked}
                  onClick={() => handleConfirmBulkDelete('future')}
                  className="w-full min-h-[44px] rounded-xl border border-[#B91C1C]/45 text-[#B91C1C] dark:text-[#EF4444] text-xs font-bold hover:bg-[#B91C1C]/10 disabled:opacity-50"
                >
                  Excluir e encerrar recorrências (este e futuros)
                </button>
              )}
              <button
                type="button"
                onClick={() => setBulkDeleteModalOpen(false)}
                className="w-full min-h-[42px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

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

      {/* Edit Modal (Boletos e Pix) */}
      {editingTx && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Editar Boleto ou Pix"
          onClick={closeEditModal}
        >
          <div
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                  <Pencil className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
                  <span>Editar Boleto / Pix</span>
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                  Ciclo atual: {formatCompetenciaLong(editingTx.competencia)}
                  {editingIsSeries ? ' · Item recorrente / em série' : ' · Lançamento avulso'}
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditModal}
                aria-label="Fechar modal de edição"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitEdit} className="space-y-3">
              {/* Tipo: Boleto / Pix */}
              <div className="grid grid-cols-2 gap-2">
                {(['Boleto', 'Pix'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setEditType(t)}
                    className={`min-h-[42px] rounded-xl text-xs font-bold border transition-colors ${
                      editType === t
                        ? 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] border-transparent'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {/* Descrição */}
              <div>
                <label className="block text-xs font-medium text-[#475569] dark:text-[#94A3B8] mb-1">
                  Descrição
                </label>
                <input
                  type="text"
                  required
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  placeholder="Ex.: Energia, Aluguel, Contador, Fornecedor..."
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>

              {/* Valor + Vencimento */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-[#475569] dark:text-[#94A3B8] mb-1">
                    Valor (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={editAmountInput}
                    onChange={(e) => setEditAmountInput(e.target.value)}
                    placeholder="0,00"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#475569] dark:text-[#94A3B8] mb-1">
                    Vencimento {editType === 'Boleto' ? '*' : '(opcional)'}
                  </label>
                  <input
                    type="date"
                    required={editType === 'Boleto'}
                    value={editDueDate}
                    onChange={(e) => setEditDueDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </div>
              </div>

              {/* Categoria + Subcategoria */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-[#475569] dark:text-[#94A3B8] mb-1">
                    Categoria
                  </label>
                  <select
                    value={editActiveCatObj?.name || editCategory}
                    onChange={(e) => {
                      const nextCatName = e.target.value as ExpenseCategory;
                      setEditCategory(nextCatName);
                      const nextCatObj = categories.find((c) => c.name === nextCatName);
                      if (nextCatObj && nextCatObj.subcategories.length > 0) {
                        setEditSubcategory(nextCatObj.subcategories[0]);
                      }
                    }}
                    className="w-full min-h-[44px] px-2.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.name}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#475569] dark:text-[#94A3B8] mb-1">
                    Subcategoria
                  </label>
                  <select
                    value={
                      editActiveCatObj?.subcategories.includes(editSubcategory)
                        ? editSubcategory
                        : editActiveCatObj?.subcategories[0] || 'Outros'
                    }
                    onChange={(e) => setEditSubcategory(e.target.value)}
                    className="w-full min-h-[44px] px-2.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {(editActiveCatObj?.subcategories || ['Outros']).map((sub) => (
                      <option key={sub} value={sub}>
                        {sub}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Observação */}
              <div>
                <label className="block text-xs font-medium text-[#475569] dark:text-[#94A3B8] mb-1">
                  Observação (opcional)
                </label>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="Código de barras, chave Pix ou referência"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>

              {/* Recorrente mensal */}
              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editIsRecurring}
                  onChange={(e) => setEditIsRecurring(e.target.checked)}
                  className="w-4 h-4 accent-[#047857]"
                />
                <span className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                  <Repeat className="w-3.5 h-3.5 text-[#047857] dark:text-[#10B981]" />
                  Recorrente mensal
                </span>
              </label>

              {/* Mandatory Scope Selector for recurring or series items */}
              {editingIsSeries && (
                <div className="p-3.5 rounded-xl border border-[#0284C7]/35 bg-[#0284C7]/5 space-y-2.5">
                  <div>
                    <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Escopo da alteração (obrigatório)
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      Este item é recorrente ou faz parte de uma série. Escolha onde aplicar a
                      alteração antes de salvar:
                    </p>
                  </div>
                  <div className="space-y-2">
                    {(
                      [
                        {
                          value: 'single' as const,
                          label: 'Apenas este mês',
                          desc: `Altera somente ${formatCompetenciaLong(editingTx.competencia)} sem mexer nos demais meses.`,
                        },
                        {
                          value: 'future' as const,
                          label: 'Deste mês em diante (replicar nos próximos meses)',
                          desc: `Mantém o histórico anterior intacto e replica a partir de ${formatCompetenciaLong(editingTx.competencia)}.`,
                        },
                        {
                          value: 'all' as const,
                          label: 'Todos os meses (histórico e futuros)',
                          desc: 'Atualiza todas as ocorrências desta recorrência/série (passadas e futuras).',
                        },
                      ]
                    ).map((option) => {
                      const active = editScope === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => setEditScope(option.value)}
                          className={`w-full text-left p-2.5 rounded-xl border transition-colors flex items-start gap-2.5 ${
                            active
                              ? 'border-[#047857] dark:border-[#10B981] bg-[#047857]/10 dark:bg-[#10B981]/15'
                              : 'border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] hover:border-[#047857]/40'
                          }`}
                        >
                          <span
                            className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                              active
                                ? 'border-[#047857] dark:border-[#10B981]'
                                : 'border-[#94A3B8]'
                            }`}
                          >
                            {active && (
                              <span className="w-2 h-2 rounded-full bg-[#047857] dark:bg-[#10B981]" />
                            )}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                              {option.label}
                            </span>
                            <span className="block text-[11px] text-[#475569] dark:text-[#94A3B8]">
                              {option.desc}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {(editScope === 'future' || editScope === 'all') && (
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      Nos demais meses afetados, o dia do vencimento informado será replicado
                      mantendo a competência de cada mês, e a data da alteração com o valor anterior
                      será gravada automaticamente na observação/histórico do item.
                    </p>
                  )}
                </div>
              )}

              {/* Closed-Cycle Preservation Notice (blocks ONLY if current cycle itself is locked) */}
              {lockedCyclesForEdit.length > 0 && (() => {
                const currentIsLocked = isCycleLocked(db, editingTx.competencia);
                return currentIsLocked ? (
                  <div className="p-3 rounded-xl border border-[#B91C1C]/35 bg-[#B91C1C]/8 flex items-start gap-2 text-xs text-[#B91C1C] dark:text-[#F87171]">
                    <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-bold">Alteração bloqueada por ciclo fechado</p>
                      <p>
                        O ciclo atual <strong>{formatCompetenciaLong(editingTx.competencia)}</strong>{' '}
                        está travado. Reabra com motivo em{' '}
                        <strong>Fechamento → Reabrir para ajuste</strong> antes de salvar.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl border border-[#B45309]/35 bg-[#FEF3C7]/60 dark:bg-[#F59E0B]/15 flex items-start gap-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
                    <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-bold">Ciclos travados serão preservados automaticamente</p>
                      <p>
                        A alteração será aplicada apenas aos ciclos abertos/futuros. Ciclos travados
                        intactos:{' '}
                        <strong>
                          {lockedCyclesForEdit.map((c) => formatCompetenciaLong(c)).join(', ')}
                        </strong>
                        .
                      </p>
                    </div>
                  </div>
                );
              })()}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
                <button
                  type="button"
                  onClick={closeEditModal}
                  className="min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#94A3B8]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    (editingIsSeries && !editScope) ||
                    isCycleLocked(db, editingTx.competencia)
                  }
                  className="min-h-[42px] px-5 rounded-xl bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  Salvar alterações
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
