import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  History,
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
  type BulkTransactionEditPayload,
  type ExpenseCategory,
  type FinanceTransaction,
  type InterTransferEntry,
  type LocalFinanceDB,
  type PurchaseOriginFilter,
  type RecurringExpenseRule,
} from '../types/finance';
import {
  classifyAvulsoSubcategory,
  classifyDueDateStatus,
  classifyTransactionFlow,
  computeCycleBillsBreakdown,
  computeCyclePayableBreakdown,
  computeRestockCeilingSummary,
  createBillOrPixTransactions,
  detectBillDomainException,
  findSameMonthRecurringDuplicate,
  getActiveCards,
  getCategories,
  getDueDateAlertTier,
  getLockedCyclesForBillEdit,
  getOriginMonthPostDatedBoletoTrails,
  getTransactionCategory,
  getTransactionOriginBadge,
  getTransactionSubcategory,
  inferCategoryAndSubcategory,
  isBillPartOfSeries,
  isCycleLocked,
  isPicoleSeasonalTransaction,
  matchesPurchaseOriginFilter,
  normalizeDescriptionForKey,
  normalizeLeneToZeuText,
  type AvulsoSubcategoryGroup,
} from '../storage/localDb';
import {
  addDaysToISO,
  addMonthsToCompetencia,
  clampDateInCompetencia,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getTodayISO,
  parseBRL,
} from '../utils/format';

import {
  BulkDeleteTransactionsModal,
  BulkEditTransactionsModal,
  BulkMarkPaidConfirmModal,
} from './BulkMonthActionsModals';
import {
  CategoryFilterControl,
  INITIAL_CATEGORY_FILTER_STATE,
  matchesCategoryFilter,
  type CategoryFilterState,
} from './CategoryFilterControl';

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
  onBulkEditTransactions?: (
    txs: FinanceTransaction[],
    payload: BulkTransactionEditPayload,
    competencia: string
  ) => void;
  onBulkDeleteTransactions: (
    txs: FinanceTransaction[],
    scope: 'single' | 'future',
    options?: {
      transfers?: InterTransferEntry[];
      downloadJson?: boolean;
      downloadCsv?: boolean;
      competencia?: string;
      filterLabel?: string;
    }
  ) => void;
  bulkModeSignal?: number;
  focusDueAlertsSignal?: number;
  externalEditTx?: FinanceTransaction | null;
  onClearExternalEditTx?: () => void;
  onOpenAuditDrawer?: () => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
  originFilter?: PurchaseOriginFilter;
  embedded?: boolean;
}

type StatusSubFilter = 'todos' | 'alertas' | 'Boleto' | 'Pix' | 'recorrentes' | 'pendentes' | 'pagos';

function clampRawDateToActiveCompetencia(rawDate: string, competencia: string, fallbackDay = 10): string {
  const parsedDay = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? Number.parseInt(rawDate.slice(8, 10), 10)
    : fallbackDay;
  return clampDateInCompetencia(competencia, parsedDay || fallbackDay);
}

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
  onBulkEditTransactions,
  onBulkDeleteTransactions,
  bulkModeSignal = 0,
  focusDueAlertsSignal = 0,
  externalEditTx = null,
  onClearExternalEditTx,
  onOpenAuditDrawer,
  onNotify,
  originFilter = 'todos',
  embedded = false,
}: BoletosPixTabProps) {
  const categories = useMemo(() => getCategories(db), [db]);
  const activeCards = useMemo(() => getActiveCards(db), [db]);
  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const monthMinDate = `${selectedCompetencia}-01`;
  const monthMaxDate = clampDateInCompetencia(selectedCompetencia, 31);

  // Form State (Boletos e Pix) — purchaseDate (history/NF) separated from dueDate (real MM/AAAA competence for Boletos)
  const [boletoPixType, setBoletoPixType] = useState<'Boleto' | 'Pix'>('Boleto');
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => {
    const todayDay = Number.parseInt(getTodayISO().slice(8, 10), 10) || 10;
    return clampDateInCompetencia(selectedCompetencia, todayDay);
  });
  const [dueDate, setDueDate] = useState(() => {
    const todayDay = Number.parseInt(getTodayISO().slice(8, 10), 10) || 10;
    return clampDateInCompetencia(selectedCompetencia, todayDay);
  });
  const [isRecurring, setIsRecurring] = useState(false);
  const [markAsPartnerAdvance, setMarkAsPartnerAdvance] = useState(false);
  const [categoryOverride, setCategoryOverride] = useState('');
  const [subcategoryOverride, setSubcategoryOverride] = useState('');
  const [note, setNote] = useState('');
  const [dateClampWarning, setDateClampWarning] = useState<string | null>(null);
  const descriptionInputRef = useRef<HTMLInputElement | null>(null);
  const userPickedTypeRef = useRef(false);

  // Explicit 1-line block / anti-duplicity feedback banner state
  const [blockFeedback, setBlockFeedback] = useState<{
    kind: 'locked' | 'duplicate';
    message: string;
    existingTx?: FinanceTransaction;
    pendingForcePayload?: {
      desc: string;
      val: number;
      effectiveDate: string;
      effectivePurchaseDate?: string;
    };
  } | null>(null);

  const domainNotice = useMemo(
    () => detectBillDomainException(description, isRecurring),
    [description, isRecurring]
  );

  // Re-clamp dates whenever active cycle changes (prevents posting into 27/12/2026 by mistake)
  useEffect(() => {
    setPurchaseDate((prev) => clampRawDateToActiveCompetencia(prev, selectedCompetencia, 10));
    setDueDate((prev) => clampRawDateToActiveCompetencia(prev, selectedCompetencia, 10));
    setDateClampWarning(null);
    setBlockFeedback(null);
  }, [selectedCompetencia]);

  // Adapt quick form defaults cleanly to the active cost-form slice (Avulsos / Boleto / Pix vs Recorrentes vs Adiantamento Sócio)
  useEffect(() => {
    if (originFilter === 'avulsos_pix') {
      setBoletoPixType('Boleto');
      setIsRecurring(false);
      setMarkAsPartnerAdvance(false);
    } else if (originFilter === 'recorrentes') {
      setIsRecurring(true);
      setMarkAsPartnerAdvance(false);
    } else if (originFilter === 'adiantamento_socio') {
      setIsRecurring(false);
      setMarkAsPartnerAdvance(true);
    }
  }, [originFilter]);

  const targetCompetencia = useMemo(() => {
    if (boletoPixType === 'Boleto' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate.trim())) {
      return dueDate.trim().slice(0, 7);
    }
    return selectedCompetencia;
  }, [boletoPixType, dueDate, selectedCompetencia]);

  const targetCycleLocked = useMemo(
    () => isCycleLocked(db, targetCompetencia),
    [db, targetCompetencia]
  );

  const targetRestockPreview = useMemo(
    () => computeRestockCeilingSummary(db, targetCompetencia),
    [db, targetCompetencia]
  );

  const parsedFormAmount = parseBRL(amountInput);
  const estimatedTargetTetoHeadroom = useMemo(() => {
    if (!targetRestockPreview.hasActiveCeiling) return null;
    const impact = markAsPartnerAdvance ? 0 : Math.max(0, parsedFormAmount);
    return Number((targetRestockPreview.disponivelReposicao - impact).toFixed(2));
  }, [targetRestockPreview, markAsPartnerAdvance, parsedFormAmount]);

  const originBoletoTrails = useMemo(
    () => getOriginMonthPostDatedBoletoTrails(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const applyDescriptionAutoFill = (rawDesc: string) => {
    setDescription(rawDesc);
    setBlockFeedback(null);
    const trimmed = rawDesc.trim();
    if (trimmed.length < 2) {
      setMarkAsPartnerAdvance(originFilter === 'adiantamento_socio');
      return;
    }
    // Domain rule: Picolé is ALWAYS a manual/seasonal purchase, never a recurring series
    if (/\bpicol[eé]s?\b/i.test(trimmed)) {
      setIsRecurring(false);
      if (!userPickedTypeRef.current) setBoletoPixType('Pix');
    }
    const normalizedText = normalizeLeneToZeuText(trimmed).normalized;
    const norm = normalizeDescriptionForKey(normalizedText);
    if (!norm) return;

    // 1. Match recurring catalog rule (normalizing Lene -> Zeu)
    const matchedRule = db.recurringRules.find((r) => {
      const rNorm = normalizeDescriptionForKey(normalizeLeneToZeuText(r.description).normalized);
      return rNorm === norm || rNorm.startsWith(norm) || norm.includes(rNorm);
    });
    if (matchedRule) {
      if (!userPickedTypeRef.current) {
        setBoletoPixType(matchedRule.paymentMethod === 'Pix' ? 'Pix' : 'Boleto');
      }
      if (matchedRule.category) setCategoryOverride(matchedRule.category);
      if (matchedRule.subcategory) setSubcategoryOverride(matchedRule.subcategory);
      const habitualDay = matchedRule.diaVencimentoPadrao ?? matchedRule.dayOfMonth ?? 10;
      setDueDate(clampDateInCompetencia(selectedCompetencia, habitualDay));
      if (!amountInput.trim() && (matchedRule.valorPadrao || matchedRule.amount)) {
        const refVal = matchedRule.valorPadrao || matchedRule.amount;
        if (refVal > 0) setAmountInput(refVal.toFixed(2).replace('.', ','));
      }
      return;
    }

    // 2. Match most recent non-card transaction in history (normalizing Lene -> Zeu)
    const matchedTx = [...db.transactions]
      .reverse()
      .find((tx) => {
        if (tx.kind === 'cartao' || tx.cardName) return false;
        const tNorm = normalizeDescriptionForKey(normalizeLeneToZeuText(tx.description).normalized);
        return tNorm === norm || (norm.length >= 4 && (tNorm.startsWith(norm) || tNorm.includes(norm)));
      });
    if (matchedTx) {
      if (!userPickedTypeRef.current) {
        const isPix = matchedTx.boletoPixType === 'Pix' || matchedTx.paymentMethod === 'Pix';
        setBoletoPixType(isPix ? 'Pix' : 'Boleto');
      }
      setCategoryOverride(getTransactionCategory(matchedTx));
      setSubcategoryOverride(getTransactionSubcategory(matchedTx));
      const histDate = matchedTx.dueDate || matchedTx.purchaseDate || '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(histDate)) {
        const habitualDay = Number.parseInt(histDate.slice(8, 10), 10) || 10;
        setDueDate(clampDateInCompetencia(selectedCompetencia, habitualDay));
      }
      if (!amountInput.trim() && matchedTx.amount > 0) {
        setAmountInput(matchedTx.amount.toFixed(2).replace('.', ','));
      }
      return;
    }

    // 3. Deterministic minimarket keyword hints for Boleto vs Pix
    if (!userPickedTypeRef.current) {
      if (/\b(pix|zeu|lene|picol[eé]|marmita|limpeza|fret|motoboy|combust|gasolina|etanol)\b/i.test(trimmed)) {
        setBoletoPixType('Pix');
      } else if (/\b(inhouse|palm|mei|das|internet|totem|energia|agua|aluguel|boleto|contabil)\b/i.test(trimmed)) {
        setBoletoPixType('Boleto');
      }
    }
  };

  // List filter & multi-selection state
  const [subFilter, setSubFilter] = useState<StatusSubFilter>('todos');
  const [avulsoSubGroupFilter, setAvulsoSubGroupFilter] = useState<AvulsoSubcategoryGroup | 'todos'>('todos');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilterState>(
    INITIAL_CATEGORY_FILTER_STATE
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteTx, setConfirmDeleteTx] = useState<FinanceTransaction | null>(null);
  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkEditModalOpen, setBulkEditModalOpen] = useState(false);
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [bulkMarkPaidModalOpen, setBulkMarkPaidModalOpen] = useState(false);
  const [bulkDeleteFilterLabel, setBulkDeleteFilterLabel] = useState<string | undefined>(undefined);
  const handledBulkSignalRef = useRef<number>(bulkModeSignal);
  const handledDueSignalRef = useRef<number>(focusDueAlertsSignal);

  useEffect(() => {
    if (focusDueAlertsSignal > handledDueSignalRef.current) {
      handledDueSignalRef.current = focusDueAlertsSignal;
      setSubFilter('alertas');
      setAlertsExpanded(true);
    }
  }, [focusDueAlertsSignal]);

  useEffect(() => {
    setAlertsExpanded(false);
    setSelectedIds(new Set());
    setBulkEditModalOpen(false);
    setBulkDeleteModalOpen(false);
    setBulkMarkPaidModalOpen(false);
  }, [selectedCompetencia]);

  useEffect(() => {
    if (originFilter !== 'avulsos_pix') {
      setAvulsoSubGroupFilter('todos');
    }
  }, [originFilter]);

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

  const payableBreakdown = useMemo(
    () => computeCyclePayableBreakdown(db, selectedCompetencia),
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

      if (originFilter === 'avulsos_pix' && avulsoSubGroupFilter !== 'todos') {
        if (classifyAvulsoSubcategory(tx) !== avulsoSubGroupFilter) {
          return false;
        }
      }

      if (!matchesCategoryFilter(tx, categoryFilter)) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${tx.description} ${tx.paymentMethod} ${getTransactionCategory(tx)} ${getTransactionSubcategory(tx)} ${classifyAvulsoSubcategory(tx)}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [allCycleBills, subFilter, originFilter, avulsoSubGroupFilter, categoryFilter, searchQuery]);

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
    setBulkMarkPaidModalOpen(true);
  };

  useEffect(() => {
    if (bulkModeSignal > handledBulkSignalRef.current) {
      handledBulkSignalRef.current = bulkModeSignal;
      if (filteredBills.length > 0) {
        setSelectedIds(new Set(filteredBills.map((tx) => tx.id)));
      }
    }
  }, [bulkModeSignal, filteredBills]);

  const handleConfirmBulkDelete = (
    scope: 'single' | 'future',
    options?: { downloadJson: boolean; downloadCsv: boolean }
  ) => {
    if (cycleLocked) {
      onNotify('Ciclo travado — Reabra o ciclo no perfil Master para alterar.', 'warning');
      setBulkDeleteModalOpen(false);
      return;
    }
    if (selectedVisibleBills.length === 0) {
      setBulkDeleteModalOpen(false);
      return;
    }
    onBulkDeleteTransactions(selectedVisibleBills, scope, {
      downloadJson: options?.downloadJson,
      downloadCsv: options?.downloadCsv,
      competencia: selectedCompetencia,
      filterLabel: bulkDeleteFilterLabel,
    });
    setBulkDeleteFilterLabel(undefined);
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

  const commitBillCreation = (params: {
    desc: string;
    val: number;
    effectiveDate: string;
    effectivePurchaseDate?: string;
    bypassDuplicateBanner?: boolean;
  }) => {
    const resolvedComp =
      boletoPixType === 'Boleto' && /^\d{4}-\d{2}-\d{2}$/.test(params.effectiveDate)
        ? params.effectiveDate.slice(0, 7)
        : selectedCompetencia;

    if (isCycleLocked(db, resolvedComp)) {
      setBlockFeedback({
        kind: 'locked',
        message: `Ciclo ${formatCompetenciaLong(resolvedComp)} está Travado — inserção bloqueada para preservar o histórico.`,
      });
      onNotify(
        `Ciclo ${formatCompetenciaLong(resolvedComp)} está Travado. Reabra no Fechamento para alterar.`,
        'warning'
      );
      return;
    }

    if (!params.bypassDuplicateBanner) {
      const existingDup = findSameMonthRecurringDuplicate(db, resolvedComp, params.desc);
      if (existingDup) {
        setBlockFeedback({
          kind: 'duplicate',
          message: `Anti-duplicidade: "${existingDup.description}" (${formatMoney(existingDup.amount, hideValues)}) já existe em ${formatCompetenciaShort(resolvedComp)}.`,
          existingTx: existingDup,
          pendingForcePayload: {
            desc: params.desc,
            val: params.val,
            effectiveDate: params.effectiveDate,
            effectivePurchaseDate: params.effectivePurchaseDate,
          },
        });
        return;
      }
    }

    const finalDueDate =
      boletoPixType === 'Boleto' && /^\d{4}-\d{2}-\d{2}$/.test(params.effectiveDate)
        ? params.effectiveDate
        : clampRawDateToActiveCompetencia(params.effectiveDate, resolvedComp, 10);
    const finalPurchaseDate =
      boletoPixType === 'Boleto' &&
      params.effectivePurchaseDate &&
      /^\d{4}-\d{2}-\d{2}$/.test(params.effectivePurchaseDate)
        ? params.effectivePurchaseDate
        : finalDueDate;

    const effectiveIsRecurring =
      isRecurring &&
      !isPicoleSeasonalTransaction({
        description: params.desc,
        subcategory: effectiveSubcategory,
        note,
      } as FinanceTransaction);
    const created = createBillOrPixTransactions({
      description: params.desc,
      paymentMethod: boletoPixType,
      amount: params.val,
      purchaseDate: finalPurchaseDate,
      dueDate: finalDueDate,
      forcedCompetencia: resolvedComp,
      totalInstallments: 1,
      isRecurring: effectiveIsRecurring,
      isPartnerAdvance: markAsPartnerAdvance,
      excludedFromMonthCost: markAsPartnerAdvance,
      category: effectiveCategory,
      subcategory: effectiveSubcategory,
      note,
      createdBy: currentUserEmail,
    });

    const isPostDatedOtherMonth = resolvedComp !== selectedCompetencia;
    onRequestAddTransactions(
      created.transactions,
      created.recurringRule,
      markAsPartnerAdvance
        ? `Adiantamento Sócio "${params.desc}" lançado em ${formatCompetenciaShort(resolvedComp)} (fora do custo operacional).`
        : isPostDatedOtherMonth
          ? `Boleto "${params.desc}" lançado no vencimento em ${formatCompetenciaShort(resolvedComp)} (compra ${formatISOToBR(finalPurchaseDate)} · não soma em ${formatCompetenciaShort(selectedCompetencia)}).`
          : effectiveIsRecurring
            ? `${boletoPixType} recorrente mensal "${params.desc}" salvo em ${formatCompetenciaShort(resolvedComp)}.`
            : `${boletoPixType} "${params.desc}" lançado em ${formatCompetenciaShort(resolvedComp)}.`
    );

    setBlockFeedback(null);
    setDescription('');
    setAmountInput('');
    setNote('');
    setIsRecurring(false);
    setMarkAsPartnerAdvance(false);
    setCategoryOverride('');
    setSubcategoryOverride('');
    userPickedTypeRef.current = false;
    window.setTimeout(() => {
      descriptionInputRef.current?.focus();
    }, 20);
  };

  const handleSubmitBillOrPix = (e: FormEvent) => {
    e.preventDefault();
    if (targetCycleLocked) {
      setBlockFeedback({
        kind: 'locked',
        message: `Ciclo ${formatCompetenciaLong(targetCompetencia)} está Travado — inserção bloqueada para preservar o histórico.`,
      });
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

    const effectiveDate =
      boletoPixType === 'Boleto' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate.trim())
        ? dueDate.trim()
        : clampRawDateToActiveCompetencia(
            dueDate.trim() || `${selectedCompetencia}-10`,
            selectedCompetencia,
            10
          );
    commitBillCreation({
      desc,
      val,
      effectiveDate,
      effectivePurchaseDate: boletoPixType === 'Boleto' ? purchaseDate : effectiveDate,
      bypassDuplicateBanner: false,
    });
  };

  // Direct 1-click "Incluir no custo" on inherited / excluded / zeroed cards
  const handleDirectIncludeInCost = (tx: FinanceTransaction) => {
    if (cycleLocked || isCycleLocked(db, tx.competencia)) {
      setBlockFeedback({
        kind: 'locked',
        message: `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está Travado — alteração bloqueada.`,
      });
      return;
    }
    if (tx.amount <= 0) {
      openEditModal(tx);
      onNotify(`Informe o valor de "${tx.description}" para incluir no custo do mês.`, 'warning');
      return;
    }
    if (tx.excludedFromMonthCost && onToggleExcludedFromMonthCost) {
      onToggleExcludedFromMonthCost(tx);
      return;
    }
    if (tx.id.startsWith('VIRTUAL-')) {
      const clampedDate = clampRawDateToActiveCompetencia(
        tx.dueDate || tx.purchaseDate || `${selectedCompetencia}-10`,
        selectedCompetencia,
        10
      );
      const created = createBillOrPixTransactions({
        description: tx.description,
        paymentMethod: tx.boletoPixType === 'Pix' || tx.paymentMethod === 'Pix' ? 'Pix' : 'Boleto',
        amount: tx.amount,
        dueDate: clampedDate,
        forcedCompetencia: selectedCompetencia,
        totalInstallments: 1,
        isRecurring: true,
        recurringRuleId: tx.recurringRuleId || tx.serieRecorrenciaId,
        category: getTransactionCategory(tx),
        subcategory: getTransactionSubcategory(tx),
        note: tx.note,
        createdBy: currentUserEmail,
      });
      onRequestAddTransactions(
        created.transactions,
        undefined,
        `"${tx.description}" incluído no custo de ${formatCompetenciaShort(selectedCompetencia)}.`
      );
    }
  };

  // Direct 1-click "Duplicar" on any card into the active cycle
  const handleDirectDuplicateCard = (tx: FinanceTransaction) => {
    if (cycleLocked || isCycleLocked(db, selectedCompetencia)) {
      setBlockFeedback({
        kind: 'locked',
        message: `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está Travado — duplicação bloqueada.`,
      });
      return;
    }
    if (tx.amount <= 0) {
      openEditModal(tx);
      onNotify(`Informe um valor maior que R$ 0,00 antes de duplicar "${tx.description}".`, 'warning');
      return;
    }
    const clampedDate = clampRawDateToActiveCompetencia(
      tx.dueDate || tx.purchaseDate || `${selectedCompetencia}-10`,
      selectedCompetencia,
      10
    );
    const created = createBillOrPixTransactions({
      description: tx.description,
      paymentMethod: tx.boletoPixType === 'Pix' || tx.paymentMethod === 'Pix' ? 'Pix' : 'Boleto',
      amount: tx.amount,
      dueDate: clampedDate,
      forcedCompetencia: selectedCompetencia,
      totalInstallments: 1,
      isRecurring: false,
      recurringRuleId: tx.recurringRuleId || tx.serieRecorrenciaId,
      isPartnerAdvance: tx.isPartnerAdvance,
      excludedFromMonthCost: false,
      category: getTransactionCategory(tx),
      subcategory: getTransactionSubcategory(tx),
      note: tx.note ? `${tx.note} (duplicado)` : `Duplicado em ${formatCompetenciaShort(selectedCompetencia)}`,
      createdBy: currentUserEmail,
    });
    onRequestAddTransactions(
      created.transactions,
      undefined,
      `"${tx.description}" duplicado em ${formatCompetenciaShort(selectedCompetencia)}.`
    );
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

  // Allow parent modal ("Puxar do Histórico / Série") to open the Edit modal on an existing item directly
  useEffect(() => {
    if (externalEditTx) {
      openEditModal(externalEditTx);
      onClearExternalEditTx?.();
    }
  }, [externalEditTx]);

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
        <div
          className={`rounded-2xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
            originFilter === 'avulsos_pix'
              ? 'bg-[#F0FDFA]/70 dark:bg-[#163338]/70 border-[#0F766E]/35 dark:border-[#2DD4BF]/35'
              : originFilter === 'recorrentes'
                ? 'bg-[#F5F3FF]/70 dark:bg-[#2B2242]/70 border-[#6D28D9]/35 dark:border-[#A78BFA]/35'
                : originFilter === 'adiantamento_socio'
                  ? 'bg-[#FFFBEB]/80 dark:bg-[#332718]/70 border-[#B45309]/35 dark:border-[#F59E0B]/35'
                  : 'bg-white dark:bg-[#1E293B] border-[#E2E8F0] dark:border-[#2A384C]'
          }`}
        >
          <div>
            <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {originFilter === 'avulsos_pix'
                ? `Avulsos / Boleto / Pix (Manuais & Sazonais) — ${formatCompetenciaLong(selectedCompetencia)}`
                : originFilter === 'recorrentes'
                  ? `Recorrentes (Séries Mensais & Zeu 2 Linhas) — ${formatCompetenciaLong(selectedCompetencia)}`
                  : originFilter === 'adiantamento_socio'
                    ? `Adiantamento Sócio (Evandro) — ${formatCompetenciaLong(selectedCompetencia)}`
                    : `Fixos, Boletos e Pix — ${formatCompetenciaLong(selectedCompetencia)}`}
            </p>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
              {originFilter === 'avulsos_pix'
                ? 'Compras manuais/sazonais confirmadas (Picolé a prazo, Marmitas, Manutenção, Diversos) · boletos entram na competência do vencimento.'
                : originFilter === 'recorrentes'
                  ? 'Apenas séries mensais fixas e o vínculo de 2 linhas repasseZeuId (comissão 20% + fixo mensal). Picolé fica em Avulsos / Boleto / Pix.'
                  : originFilter === 'adiantamento_socio'
                    ? 'Lançamentos fora do Custo_Operacional_Saidas — deduzidos somente após o rateio 70/30 do sócio.'
                    : billsBreakdown.originSummaryText}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 num-value shrink-0">
            <span className="text-[#475569] dark:text-[#94A3B8]">
              Recorte:{' '}
              <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(
                  originFilter === 'avulsos_pix'
                    ? payableBreakdown.avulsosPix.total
                    : originFilter === 'recorrentes'
                      ? payableBreakdown.recorrentes.total
                      : originFilter === 'adiantamento_socio'
                        ? payableBreakdown.adiantamentoSocioTotal
                        : totals.total,
                  hideValues
                )}
              </strong>
            </span>
            <span className="text-[#047857] dark:text-[#10B981]">
              Pago (ciclo): <strong>{formatMoney(totals.paid, hideValues)}</strong>
            </span>
            <span className="text-[#B45309] dark:text-[#F59E0B]">
              Em aberto: <strong>{formatMoney(totals.pending, hideValues)}</strong>
            </span>
          </div>
        </div>
      )}

      {/* Explicit 1-line block / anti-duplicity feedback banner with Edit & Audit shortcuts */}
      {blockFeedback && (
        <div
          role="alert"
          className={`rounded-2xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold ${
            blockFeedback.kind === 'locked'
              ? 'bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/15 border-[#B45309]/40 text-[#92400E] dark:text-[#FCD34D]'
              : 'bg-[#E0F2FE]/70 dark:bg-[#0284C7]/15 border-[#0057B8]/35 text-[#0F172A] dark:text-[#F8FAFC]'
          }`}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            {blockFeedback.kind === 'locked' ? (
              <Lock className="w-4 h-4 shrink-0 text-[#B45309] dark:text-[#F59E0B]" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 text-[#0057B8] dark:text-[#60A5FA]" />
            )}
            <span className="truncate">{blockFeedback.message}</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {blockFeedback.existingTx && (
              <button
                type="button"
                onClick={() => {
                  const target = blockFeedback.existingTx!;
                  setBlockFeedback(null);
                  openEditModal(target);
                }}
                className="min-h-[30px] px-2.5 rounded-lg bg-[#0057B8] hover:bg-[#004694] text-white text-[11px] font-bold"
              >
                Abrir / Editar existente
              </button>
            )}
            {blockFeedback.kind === 'duplicate' && blockFeedback.pendingForcePayload && !cycleLocked && (
              <button
                type="button"
                onClick={() =>
                  commitBillCreation({
                    ...blockFeedback.pendingForcePayload!,
                    bypassDuplicateBanner: true,
                  })
                }
                className="min-h-[30px] px-2.5 rounded-lg border border-[#0057B8]/40 bg-white dark:bg-[#141B29] text-[#0057B8] dark:text-[#60A5FA] text-[11px] font-bold hover:bg-[#0057B8]/10"
              >
                Adicionar mesmo assim
              </button>
            )}
            {onOpenAuditDrawer && (
              <button
                type="button"
                onClick={() => onOpenAuditDrawer()}
                className="min-h-[30px] px-2.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#CBD5E1] text-[11px] font-bold hover:text-[#0F172A]"
              >
                Ver Auditoria
              </button>
            )}
            <button
              type="button"
              onClick={() => setBlockFeedback(null)}
              aria-label="Fechar aviso"
              className="p-1 text-[#64748B] hover:text-[#0F172A]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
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
              <span>Próximos 5 dias (D-5/D-2)</span>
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
              : 'Agenda tranquila nos próximos 5 dias'}
          </p>
        </button>
      </section>

      {/* Urgent Quick Action Strip: 1-click "Marcar como Pago" for Vencidos / Hoje / Próximos 5 dias (collapsible when > 3) */}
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
                      ? `${dueAlerts.proximos3.length} em D-5/D-2`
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
                  const tier = getDueDateAlertTier(tx.dueDate || tx.purchaseDate, tx.checked);
                  const toneClass =
                    tier.tier === 'vencido'
                      ? 'text-[#B91C1C] dark:text-[#EF4444]'
                      : tier.tier === 'hoje'
                        ? 'text-[#B45309] dark:text-[#F59E0B]'
                        : 'text-[#0284C7] dark:text-[#38BDF8]';
                  const label = tier.label;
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
                <History className="w-3.5 h-3.5" />
                <span>Puxar do Histórico / Série</span>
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

            {/* Valor + Datas: para Boleto separa Data da compra (NF) de Vencimento do boleto (+15d/+20d) */}
            {boletoPixType === 'Boleto' ? (
              <div className="space-y-2.5">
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
                      <span>Data da compra (NF)</span>
                    </span>
                    <input
                      type="date"
                      value={purchaseDate}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setPurchaseDate(raw);
                        setDateClampWarning(null);
                      }}
                      className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                    />
                  </label>
                </div>

                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <label
                      htmlFor="boleto-due-date-input"
                      className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8] inline-flex items-center gap-1"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      <span>Vencimento do boleto *</span>
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setDueDate(addDaysToISO(purchaseDate, 15));
                          setDateClampWarning(null);
                        }}
                        className="min-h-[26px] px-2 rounded-md border border-[#0F766E]/35 bg-[#F0FDFA] dark:bg-[#163338] text-[11px] font-bold text-[#115E59] dark:text-[#99F6E4] hover:border-[#0F766E]"
                        title="Somar 15 dias à data da compra"
                      >
                        +15d
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDueDate(addDaysToISO(purchaseDate, 20));
                          setDateClampWarning(null);
                        }}
                        className="min-h-[26px] px-2 rounded-md border border-[#0F766E]/35 bg-[#F0FDFA] dark:bg-[#163338] text-[11px] font-bold text-[#115E59] dark:text-[#99F6E4] hover:border-[#0F766E]"
                        title="Somar 20 dias à data da compra"
                      >
                        +20d
                      </button>
                    </div>
                  </div>
                  <input
                    id="boleto-due-date-input"
                    type="date"
                    required
                    value={dueDate}
                    onChange={(e) => {
                      setDueDate(e.target.value);
                      setDateClampWarning(null);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </div>
              </div>
            ) : (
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
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8] flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5" />
                      <span>Data Pix</span>
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA]">
                      Trava {formatCompetenciaShort(selectedCompetencia)}
                    </span>
                  </span>
                  <input
                    type="date"
                    min={monthMinDate}
                    max={monthMaxDate}
                    value={dueDate}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const clamped = clampRawDateToActiveCompetencia(raw, selectedCompetencia, 10);
                      if (/^\d{4}-\d{2}-\d{2}$/.test(raw) && raw.slice(0, 7) !== selectedCompetencia) {
                        setDateClampWarning(
                          `Data ${formatISOToBR(raw)} está fora do ciclo ativo (${formatCompetenciaShort(selectedCompetencia)}) — ajustada para ${formatISOToBR(clamped)}.`
                        );
                      } else {
                        setDateClampWarning(null);
                      }
                      setDueDate(clamped);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>
              </div>
            )}

            {dateClampWarning && (
              <div
                role="status"
                className="rounded-xl border border-[#B45309]/40 bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/15 px-3 py-2 text-[11px] font-semibold text-[#92400E] dark:text-[#FCD34D] flex items-center justify-between gap-2"
              >
                <span>{dateClampWarning}</span>
                <button
                  type="button"
                  onClick={() => setDateClampWarning(null)}
                  aria-label="Fechar aviso de data"
                  className="p-0.5 hover:opacity-75"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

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

            {/* Domain Exception Short Warning before saving (Zeu / Evandro / Picolé) */}
            {domainNotice && (
              <div className="rounded-xl border border-[#B45309]/40 bg-[#FEF3C7]/65 dark:bg-[#F59E0B]/15 p-3 space-y-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-bold">{domainNotice.title}</p>
                    <p className="text-[11px] leading-snug">{domainNotice.message}</p>
                  </div>
                </div>
                {domainNotice.kind === 'evandro' && (
                  <label className="flex items-center gap-2 pt-1 text-[11px] font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={markAsPartnerAdvance}
                      onChange={(e) => setMarkAsPartnerAdvance(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#0057B8]"
                    />
                    <span>Marcar como Adiantamento Sócio (fora do Custo Operacional / 70-30)</span>
                  </label>
                )}
                {domainNotice.kind === 'picole' && isRecurring && (
                  <button
                    type="button"
                    onClick={() => setIsRecurring(false)}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#141B29] border border-[#B45309]/40 text-[11px] font-bold text-[#92400E] dark:text-[#FCD34D]"
                  >
                    Desmarcar recorrente (lançar como avulso)
                  </button>
                )}
              </div>
            )}

            {/* 1-line destination cycle & Teto headroom preview before saving */}
            <div
              className={`rounded-xl border px-3 py-2 text-[11px] font-semibold flex flex-wrap items-center justify-between gap-1.5 ${
                targetCycleLocked
                  ? 'border-[#B45309]/40 bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D]'
                  : targetCompetencia !== selectedCompetencia
                    ? 'border-[#0F766E]/35 bg-[#F0FDFA] dark:bg-[#163338] text-[#115E59] dark:text-[#CCFBF1]'
                    : 'border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#334155] dark:text-[#CBD5E1]'
              }`}
            >
              <span>
                Impactará o ciclo: <strong>{formatCompetenciaShort(targetCompetencia)}</strong>
                {targetCompetencia !== selectedCompetencia
                  ? ` (não soma em ${formatCompetenciaShort(selectedCompetencia)})`
                  : ''}
              </span>
              <span className="num-value">
                {targetCycleLocked ? (
                  'Ciclo Travado'
                ) : estimatedTargetTetoHeadroom !== null ? (
                  <>
                    Folga est. do Teto:{' '}
                    <strong
                      className={
                        estimatedTargetTetoHeadroom < 0
                          ? 'text-[#B91C1C] dark:text-[#F87171]'
                          : 'text-[#047857] dark:text-[#34D399]'
                      }
                    >
                      {formatMoney(estimatedTargetTetoHeadroom, hideValues)}
                    </strong>
                  </>
                ) : (
                  'Teto: aguardando checkpoint'
                )}
              </span>
            </div>

            <button
              type="submit"
              className={`w-full min-h-[48px] px-4 rounded-xl text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
                targetCycleLocked
                  ? 'bg-[#94A3B8] dark:bg-[#334155] cursor-not-allowed'
                  : 'bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6]'
              }`}
            >
              {targetCycleLocked ? <Lock className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>
                {targetCycleLocked
                  ? `Ciclo Travado (${formatCompetenciaShort(targetCompetencia)})`
                  : `Salvar ${boletoPixType} em ${formatCompetenciaShort(targetCompetencia)}`}
              </span>
            </button>
          </form>
        </section>

        {/* Bills & Pix List */}
        <section className="lg:col-span-7 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {originFilter === 'avulsos_pix'
                ? `Avulsos / Boleto / Pix (${filteredBills.length})`
                : originFilter === 'recorrentes'
                  ? `Recorrentes (${filteredBills.length})`
                  : originFilter === 'adiantamento_socio'
                    ? `Adiantamento Sócio (${filteredBills.length})`
                    : `Contas, Boletos e Pix (${filteredBills.length})`}
            </h2>
            <div className="relative sm:w-56">
              <Search className="w-4 h-4 text-[#475569] dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar lançamento..."
                className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </div>
          </div>

          {/* Dedicated Avulsos / Pix Subcategory Strip (Picolé/Sorvetes, Marmitas, Manutenção, Diversos) */}
          {originFilter === 'avulsos_pix' && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  'todos',
                  'Picolé / Sorvetes',
                  'Marmitas',
                  'Manutenção',
                  'Diversos',
                ] as const
              ).map((grp) => {
                const active = avulsoSubGroupFilter === grp;
                const grpStat = grp === 'todos' ? null : payableBreakdown.avulsoGroupTotals[grp];
                return (
                  <button
                    key={grp}
                    type="button"
                    onClick={() => setAvulsoSubGroupFilter(grp)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#0F766E] dark:bg-[#14B8A6] text-white dark:text-[#0B0F17] border-transparent'
                        : 'bg-[#F0FDFA] dark:bg-[#163338]/70 text-[#115E59] dark:text-[#99F6E4] border-[#0F766E]/30 dark:border-[#2DD4BF]/35'
                    }`}
                  >
                    {grp === 'todos' ? 'Todos Avulsos' : grp}
                    {grpStat && grpStat.count > 0
                      ? ` (${grpStat.count} · ${formatMoney(grpStat.total, hideValues)})`
                      : ''}
                  </button>
                );
              })}
            </div>
          )}

          {/* Category / Subcategory Filter (Single + Combined OR/AND) */}
          <CategoryFilterControl
            categories={categories}
            value={categoryFilter}
            onChange={setCategoryFilter}
          />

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
              <div className="flex flex-wrap items-center gap-2">
                {selectedSummary.count > 0 && (
                  <span className="text-[11px] font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                    {selectedSummary.count} selecionado(s) ·{' '}
                    {formatMoney(selectedSummary.totalAmount, hideValues)}
                  </span>
                )}
                <button
                  type="button"
                  disabled={cycleLocked}
                  title={
                    cycleLocked
                      ? 'Reabra o ciclo no perfil Master para alterar'
                      : 'Limpar todos os lançamentos visíveis deste filtro/mês'
                  }
                  onClick={() => {
                    setSelectedIds(new Set(filteredBills.map((tx) => tx.id)));
                    setBulkDeleteFilterLabel(`Fixos/Pix · ${subFilter} · ${originFilter}`);
                    setBulkDeleteModalOpen(true);
                  }}
                  className="min-h-[30px] px-2.5 rounded-lg border border-[#B91C1C]/35 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#B91C1C]/10 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {cycleLocked ? <Lock className="w-3 h-3" /> : <Trash2 className="w-3 h-3" />}
                  <span>Limpar este filtro/mês</span>
                </button>
              </div>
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
                    Reabra o ciclo no perfil Master para alterar
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onBulkEditTransactions && (
                  <button
                    type="button"
                    disabled={cycleLocked}
                    onClick={() => setBulkEditModalOpen(true)}
                    className="min-h-[38px] px-3 rounded-xl bg-[#0057B8] hover:bg-[#004696] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Editar em lote ({selectedSummary.count})</span>
                  </button>
                )}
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
                  onClick={() => {
                    setBulkDeleteFilterLabel(undefined);
                    setBulkDeleteModalOpen(true);
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] dark:bg-[#EF4444] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Excluir em lote ({selectedSummary.count})</span>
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
                const dueTier = getDueDateAlertTier(tx.dueDate || tx.purchaseDate, tx.checked);
                const flowClass = classifyTransactionFlow(tx, selectedCompetencia);
                const isSelected = selectedIds.has(tx.id);
                const statusText =
                  dueTier.tier === 'pago'
                    ? 'Pago'
                    : flowClass.isNaoSaida
                      ? 'Não saída'
                      : dueTier.tier === 'vencido'
                        ? cycleLocked
                          ? 'Histórico / Travado'
                          : dueTier.label
                        : dueTier.isDueSoonOrOverdue
                          ? dueTier.label
                          : 'Em aberto';
                const statusClass =
                  dueTier.tier === 'pago'
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : flowClass.isNaoSaida
                      ? 'text-[#64748B] dark:text-[#94A3B8]'
                      : dueTier.tier === 'vencido'
                        ? cycleLocked
                          ? 'text-[#64748B] dark:text-[#94A3B8]'
                          : 'text-[#B91C1C] dark:text-[#EF4444]'
                        : dueTier.tier === 'hoje'
                          ? 'text-[#B45309] dark:text-[#F59E0B]'
                          : dueTier.severity === 'soft'
                            ? 'text-[#0284C7] dark:text-[#38BDF8]'
                            : 'text-[#475569] dark:text-[#94A3B8]';
                const hasSeparatePurchaseDate = Boolean(
                  tx.purchaseDate && tx.dueDate && tx.purchaseDate !== tx.dueDate
                );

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
                          {!cycleLocked && !flowClass.isNaoSaida && dueTier.isDueSoonOrOverdue && (
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                                dueTier.severity === 'highlight'
                                  ? dueTier.tier === 'vencido'
                                    ? 'bg-[#FEE2E2] dark:bg-[#EF4444]/20 text-[#B91C1C] dark:text-[#FCA5A5]'
                                    : 'bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D]'
                                  : 'bg-[#E0F2FE] dark:bg-[#0284C7]/20 text-[#0369A1] dark:text-[#7DD3FC]'
                              }`}
                            >
                              {dueTier.label}
                            </span>
                          )}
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
                        {/* Compact Line 2: single scannable metadata line */}
                        <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate">
                          {tx.boletoPixType || tx.paymentMethod}
                          {tx.isRecurring ? ' · Recorrente' : ''} ·{' '}
                          {hasSeparatePurchaseDate
                            ? `Compra ${formatISOToBR(tx.purchaseDate)} · Venc. ${formatISOToBR(tx.dueDate || tx.purchaseDate)}`
                            : formatISOToBR(tx.dueDate || tx.purchaseDate)}{' '}
                          · <span className={`font-bold ${statusClass}`}>{statusText}</span> ·{' '}
                          {getTransactionCategory(tx)} / {getTransactionSubcategory(tx)}
                          {tx.note ? ` · ${tx.note}` : ''}
                        </p>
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
                      {(tx.excludedFromMonthCost ||
                        tx.amount <= 0 ||
                        tx.id.startsWith('VIRTUAL-')) ? (
                        <button
                          type="button"
                          onClick={() => handleDirectIncludeInCost(tx)}
                          title={
                            cycleLocked
                              ? 'Ciclo travado — clique para ver motivo'
                              : 'Incluir diretamente no custo deste mês sem abrir o formulário lateral'
                          }
                          className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 transition-colors ${
                            cycleLocked
                              ? 'opacity-50 border-[#CBD5E1] text-[#64748B]'
                              : 'border-[#0057B8]/40 bg-[#0057B8]/10 text-[#0057B8] dark:text-[#60A5FA] hover:bg-[#0057B8]/18'
                          }`}
                        >
                          <Plus className="w-3 h-3" />
                          <span>Incluir no custo</span>
                        </button>
                      ) : (
                        onToggleExcludedFromMonthCost && (
                          <button
                            type="button"
                            disabled={cycleLocked}
                            onClick={() => onToggleExcludedFromMonthCost(tx)}
                            title="Define se este lançamento entra na soma do custo do mês"
                            className="min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold border border-[#047857]/30 bg-[#047857]/8 text-[#047857] dark:text-[#34D399] transition-colors disabled:opacity-45"
                          >
                            No custo
                          </button>
                        )
                      )}
                      <button
                        type="button"
                        onClick={() => handleDirectDuplicateCard(tx)}
                        title={
                          cycleLocked
                            ? 'Ciclo travado — duplicação bloqueada'
                            : `Duplicar "${tx.description}" em ${formatCompetenciaShort(selectedCompetencia)}`
                        }
                        className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1 transition-colors ${
                          cycleLocked
                            ? 'opacity-45 border-[#CBD5E1] dark:border-[#334155] text-[#64748B]'
                            : 'border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#CBD5E1] hover:border-[#0057B8] hover:text-[#0057B8]'
                        }`}
                      >
                        <Copy className="w-3 h-3" />
                        <span className="hidden sm:inline">Duplicar</span>
                      </button>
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

          {/* Discreet Non-Summing Origin Trail for Post-Dated Boletos maturing in another month */}
          {originBoletoTrails.length > 0 && (
            <div className="pt-2 border-t border-dashed border-[#CBD5E1] dark:border-[#334155] space-y-1.5">
              <p className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Rastro informativo · Compras a prazo em {formatCompetenciaShort(selectedCompetencia)}{' '}
                com vencimento em outro ciclo (não somam neste mês):
              </p>
              <div className="space-y-1">
                {originBoletoTrails.map((trail) => (
                  <div
                    key={trail.id}
                    className="rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0B0F17]/60 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                        {trail.description}
                      </span>{' '}
                      <span className="text-[#64748B] dark:text-[#94A3B8]">
                        · Compra {formatISOToBR(trail.purchaseDate)} → Venc.{' '}
                        {formatISOToBR(trail.dueDate || trail.purchaseDate)} (
                        {formatCompetenciaShort(trail.competencia)}) ·{' '}
                        <strong className="num-value">
                          {formatMoney(trail.amount, hideValues)}
                        </strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onChangeCompetencia(trail.competencia)}
                      className="text-[11px] font-bold text-[#0F766E] dark:text-[#2DD4BF] hover:underline inline-flex items-center gap-1 shrink-0"
                    >
                      <span>Ver em {formatCompetenciaShort(trail.competencia)}</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Bulk Mark Paid Modal (mandatory Backups snapshot confirmation) */}
      <BulkMarkPaidConfirmModal
        open={bulkMarkPaidModalOpen}
        onClose={() => setBulkMarkPaidModalOpen(false)}
        db={db}
        selectedTransactions={selectedVisibleBills.filter((tx) => !tx.checked)}
        competencia={selectedCompetencia}
        hideValues={hideValues}
        isCycleLocked={cycleLocked}
        isMaster={true}
        onConfirm={() => {
          const unpaid = selectedVisibleBills.filter((tx) => !tx.checked);
          if (unpaid.length > 0) {
            onBulkMarkPaid(unpaid);
            clearSelection();
          }
        }}
      />

      {/* Bulk Edit & Bulk Delete Modals (Boletos e Pix) */}
      <BulkEditTransactionsModal
        open={bulkEditModalOpen}
        onClose={() => setBulkEditModalOpen(false)}
        selectedTransactions={selectedVisibleBills}
        competencia={selectedCompetencia}
        categories={categories}
        cards={activeCards}
        hideValues={hideValues}
        isCycleLocked={cycleLocked}
        isMaster={true}
        onConfirm={(payload) => {
          if (selectedVisibleBills.length > 0 && onBulkEditTransactions) {
            onBulkEditTransactions(selectedVisibleBills, payload, selectedCompetencia);
            clearSelection();
          }
        }}
      />

      <BulkDeleteTransactionsModal
        open={bulkDeleteModalOpen}
        onClose={() => {
          setBulkDeleteModalOpen(false);
          setBulkDeleteFilterLabel(undefined);
        }}
        db={db}
        selectedTransactions={selectedVisibleBills}
        competencia={selectedCompetencia}
        filterLabel={bulkDeleteFilterLabel}
        hideValues={hideValues}
        isCycleLocked={cycleLocked}
        isMaster={true}
        onConfirm={(scope, options) => handleConfirmBulkDelete(scope, options)}
      />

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

      {/* Fast Individual Edit Lateral Slide-Over Drawer (Boletos e Pix) */}
      {editingTx && (
        <div
          className="fixed inset-0 z-[75] flex justify-end bg-slate-950/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Editar Boleto ou Pix"
          onClick={closeEditModal}
        >
          <div
            className="w-full max-w-lg h-full overflow-y-auto bg-white dark:bg-[#1E293B] border-l border-[#E2E8F0] dark:border-[#2A384C] p-5 space-y-4 shadow-2xl"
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
