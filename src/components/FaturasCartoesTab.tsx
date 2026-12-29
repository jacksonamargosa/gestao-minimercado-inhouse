import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  CreditCard,
  Download,
  FileSpreadsheet,
  Link2,
  Lock,
  Paperclip,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  OFFICIAL_PAYMENT_FILTERS,
  type BulkTransactionEditPayload,
  type CardOrProjectionEditPayload,
  type ExpenseCategory,
  type FinanceTransaction,
  type InterTransferEntry,
  type InvoiceParseResult,
  type InvoiceReconciliationRecord,
  type LocalFinanceDB,
  type MainTab,
  type OfficialPaymentFilter,
  type ParsedInvoiceItem,
  type PurchaseOriginFilter,
  type RecurringExpenseRule,
  type UserRole,
} from '../types/finance';
import {
  buildTransactionsFromImportedInvoice,
  classifyTransactionFlow,
  computeCardFirstCompetencia,
  computeCardInstallmentImpactPreview,
  computeNextCycleOperationalSummary,
  computeRestockCeilingSummary,
  computeThreeMonthInstallmentImpact,
  createCardPurchaseTransactions,
  detectInvoiceReconciliationCandidates,
  getActiveCards,
  getCardCycle,
  getCategories,
  getDueDateAlertTier,
  getEffectiveTransactionsForCompetencia,
  getTransactionCategory,
  getTransactionOriginBadge,
  getTransactionSubcategory,
  inferCategoryAndSubcategory,
  isAvulsoPixBill,
  isCycleLocked,
  isInternalTransferMirrorTransaction,
  isPartnerAdvanceTransaction,
  isRecurringMonthlySeriesBill,
  looksLikeConsolidatedInvoiceTx,
  matchesPurchaseOriginFilter,
  type ManualInvoiceLinkPatch,
} from '../storage/localDb';
import type { ThemeMode } from '../hooks/useTheme';
import {
  CategoryFilterControl,
  hasActiveCategoryFilter,
  INITIAL_CATEGORY_FILTER_STATE,
  matchesCategoryFilter,
  type CategoryFilterState,
} from './CategoryFilterControl';
import {
  BulkDeleteTransactionsModal,
  BulkEditTransactionsModal,
  BulkMarkPaidConfirmModal,
} from './BulkMonthActionsModals';
import {
  extractInvoiceFilePayload,
  isDebitInvoiceCategory,
  normalizeMerchantNameForDuplicity,
  parseInvoiceStatement,
} from '../utils/invoiceParser';
import { exportCleanCardInvoiceCSV } from '../utils/backupWorkbook';
import {
  classifyOutflowNature,
  detectCrossCycleInvoicePixDuplicates,
  summarizeOutflowNature,
  type OutflowNatureKind,
} from '../utils/duplicityAudit';
import {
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
  matchesAmountSearchQuery,
  parseAmountSearchQuery,
  type AmountMatchMode,
} from '../utils/amountSearch';
import {
  canUserMutateTransaction,
  getTransactionOriginDisplayBadge,
} from '../utils/rolePermissions';

type DynamicLaunchTypeKey =
  | 'cartao'
  | 'boleto'
  | 'pix_avulso'
  | 'recorrente'
  | 'parcela'
  | 'vence_breve_vencido';

const DYNAMIC_TYPE_CHIP_META: {
  key: DynamicLaunchTypeKey;
  label: string;
  activeClass: string;
}[] = [
  {
    key: 'cartao',
    label: 'Cartão',
    activeClass:
      'bg-[#EFF6FF] dark:bg-[#1E3A5F] text-[#1D4ED8] dark:text-[#DBEAFE] border-[#2563EB]/60 dark:border-[#60A5FA]/65',
  },
  {
    key: 'boleto',
    label: 'Boleto',
    activeClass:
      'bg-[#F5F3FF] dark:bg-[#2B2242] text-[#5B21B6] dark:text-[#EDE9FE] border-[#6D28D9]/55 dark:border-[#A78BFA]/65',
  },
  {
    key: 'pix_avulso',
    label: 'Pix/Avulso',
    activeClass:
      'bg-[#F0FDFA] dark:bg-[#163338] text-[#115E59] dark:text-[#CCFBF1] border-[#0F766E]/60 dark:border-[#2DD4BF]/65',
  },
  {
    key: 'recorrente',
    label: 'Recorrente',
    activeClass:
      'bg-[#F5F3FF] dark:bg-[#2B2242] text-[#5B21B6] dark:text-[#EDE9FE] border-[#6D28D9]/55 dark:border-[#A78BFA]/65',
  },
  {
    key: 'parcela',
    label: 'Parcela k/N',
    activeClass:
      'bg-[#EFF6FF] dark:bg-[#1E3A5F] text-[#1D4ED8] dark:text-[#DBEAFE] border-[#2563EB]/60 dark:border-[#60A5FA]/65',
  },
  {
    key: 'vence_breve_vencido',
    label: 'Vence em breve / Vencido',
    activeClass:
      'bg-[#FEE2E2] dark:bg-[#EF4444]/20 text-[#B91C1C] dark:text-[#FCA5A5] border-[#B91C1C]/50 dark:border-[#EF4444]/55',
  },
];

function matchesDynamicLaunchType(
  tx: FinanceTransaction,
  key: DynamicLaunchTypeKey,
  options?: { cycleLocked?: boolean; competencia?: string }
): boolean {
  if (key === 'cartao') return tx.kind === 'cartao' || Boolean(tx.cardName);
  if (key === 'boleto') {
    return (
      tx.kind !== 'cartao' &&
      !tx.cardName &&
      (tx.boletoPixType === 'Boleto' || tx.paymentMethod === 'Boleto')
    );
  }
  if (key === 'pix_avulso') return isAvulsoPixBill(tx);
  if (key === 'recorrente') return isRecurringMonthlySeriesBill(tx);
  if (key === 'parcela') return (tx.totalInstallments || 1) > 1;
  if (key === 'vence_breve_vencido') {
    if (options?.cycleLocked) return false;
    if (tx.kind === 'cartao' || Boolean(tx.cardName)) return false;
    if (tx.checked) return false;
    if (classifyTransactionFlow(tx, options?.competencia || tx.competencia).isNaoSaida) return false;
    return getDueDateAlertTier(tx.dueDate || tx.purchaseDate, tx.checked).isDueSoonOrOverdue;
  }
  return true;
}

function getTransactionPaymentChannelKey(tx: FinanceTransaction): string {
  const cleanCard = (tx.cardName || '').trim();
  if (cleanCard) return cleanCard;
  if (tx.boletoPixType === 'Boleto' || tx.paymentMethod === 'Boleto') return 'Boleto';
  if (tx.boletoPixType === 'Pix' || tx.paymentMethod === 'Pix') return 'Pix';
  if (tx.paymentMethod === 'Débito') return 'Débito';
  if (tx.paymentMethod === 'Dinheiro') return 'Dinheiro';
  return 'Outros';
}

function formatPaymentChannelLabel(channelKey: string): string {
  if (channelKey === 'Banco Inter') return 'Cartão Inter';
  return channelKey;
}

function detectCardOriginMismatch(tx: FinanceTransaction): string | null {
  if (!tx.cardName) return null;
  const desc = tx.description || '';
  if (/atacad[aã]o/i.test(desc) && tx.cardName !== 'Cartão Atacadão' && looksLikeConsolidatedInvoiceTx(tx)) {
    return 'Descrição menciona Atacadão';
  }
  if (/evandro/i.test(desc) && tx.cardName !== 'Cartão Evandro') {
    return 'Descrição menciona Evandro';
  }
  if (/\bfatura\s+total\b/i.test(desc) && /inter/i.test(desc) && tx.cardName !== 'Banco Inter') {
    return 'Descrição menciona Inter';
  }
  return null;
}

interface FaturasCartoesTabProps {
  db: LocalFinanceDB;
  effectiveRole: UserRole;
  currentUserEmail: string;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  selectedPaymentFilter: OfficialPaymentFilter;
  onChangePaymentFilter: (filter: OfficialPaymentFilter) => void;
  originFilter?: PurchaseOriginFilter;
  theme: ThemeMode;
  hideValues: boolean;
  onRequestAddTransactions: (
    txs: FinanceTransaction[],
    recurringRule?: RecurringExpenseRule,
    successMessage?: string,
    replaceTransactionIds?: string[]
  ) => void;
  onToggleChecked: (tx: FinanceTransaction) => void;
  onEditCardTransaction?: (
    tx: FinanceTransaction,
    updates: CardOrProjectionEditPayload,
    scope: 'single' | 'future'
  ) => void;
  onReconcileInvoice?: (invoiceId: string, itemIds: string[]) => void;
  onLinkManualInvoiceMatches?: (patches: ManualInvoiceLinkPatch[]) => void;
  onBeforeBatchImportSnapshot?: (reason: string) => void;
  onRecordInvoiceReconciliation?: (rec: InvoiceReconciliationRecord) => void;
  onDeleteTransaction: (tx: FinanceTransaction, scope: 'single' | 'future') => void;
  onBulkMarkPaid?: (txs: FinanceTransaction[]) => void;
  onBulkEditTransactions?: (
    txs: FinanceTransaction[],
    payload: BulkTransactionEditPayload,
    competencia: string
  ) => void;
  onBulkDeleteTransactions?: (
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
  onOpenBillForEdit?: (tx: FinanceTransaction) => void;
  includeAllTypesInTodos?: boolean;
  bulkModeSignal?: number;
  focusDueAlertsSignal?: number;
  onNavigateTab: (tab: MainTab) => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
  openImportSignal?: number;
  embedded?: boolean;
}

export function FaturasCartoesTab({
  db,
  effectiveRole,
  currentUserEmail,
  selectedCompetencia,
  onChangeCompetencia,
  selectedPaymentFilter,
  onChangePaymentFilter,
  originFilter = 'todos',
  theme,
  hideValues,
  onRequestAddTransactions,
  onToggleChecked,
  onEditCardTransaction,
  onReconcileInvoice,
  onLinkManualInvoiceMatches,
  onBeforeBatchImportSnapshot,
  onRecordInvoiceReconciliation,
  onDeleteTransaction,
  onBulkMarkPaid,
  onBulkEditTransactions,
  onBulkDeleteTransactions,
  onOpenBillForEdit,
  includeAllTypesInTodos = false,
  bulkModeSignal = 0,
  focusDueAlertsSignal = 0,
  onNavigateTab,
  onNotify,
  openImportSignal = 0,
  embedded = false,
}: FaturasCartoesTabProps) {
  const isMaster = effectiveRole === 'master';
  const activeCards = useMemo(() => getActiveCards(db), [db]);
  const categories = useMemo(() => getCategories(db), [db]);
  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const restockSummary = useMemo(
    () => computeRestockCeilingSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const nextCycleOps = useMemo(
    () => computeNextCycleOperationalSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  // Fast Card Purchase Form State
  const [cardName, setCardName] = useState<string>(activeCards[0]?.name || 'Cartão Atacadão');
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [amountMode, setAmountMode] = useState<'total' | 'parcela'>('total');
  const [installments, setInstallments] = useState(1);
  const [isClosedInvoiceForm, setIsClosedInvoiceForm] = useState(false);
  const [purchaseDate, setPurchaseDate] = useState(() => {
    const todayDay = Number.parseInt(getTodayISO().slice(8, 10), 10) || 10;
    return clampDateInCompetencia(selectedCompetencia, todayDay);
  });
  const [attachmentNote, setAttachmentNote] = useState('');
  const [categoryOverride, setCategoryOverride] = useState<string>('');
  const [subcategoryOverride, setSubcategoryOverride] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatchMode, setSearchMatchMode] = useState<AmountMatchMode>('contains');
  const [activeTypeChips, setActiveTypeChips] = useState<DynamicLaunchTypeKey[]>([]);
  const [selectedCardMethodChip, setSelectedCardMethodChip] = useState<string>('Todos');
  const [natureFilter, setNatureFilter] = useState<'todos' | OutflowNatureKind>('todos');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilterState>(
    INITIAL_CATEGORY_FILTER_STATE
  );
  const [confirmDeleteTx, setConfirmDeleteTx] = useState<FinanceTransaction | null>(null);
  const [launchDrawerOpen, setLaunchDrawerOpen] = useState(false);

  // Edit Card / Future Projection Modal State
  const [editingTx, setEditingTx] = useState<FinanceTransaction | null>(null);
  const [editDesc, setEditDesc] = useState('');
  const [editAmountInput, setEditAmountInput] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editCompetencia, setEditCompetencia] = useState('');
  const [editCategory, setEditCategory] = useState<ExpenseCategory>('Compras de Reposição');
  const [editSubcategory, setEditSubcategory] = useState('Outros');
  const [editNote, setEditNote] = useState('');
  const [editIsClosedInvoice, setEditIsClosedInvoice] = useState(false);
  const [editScope, setEditScope] = useState<'single' | 'future'>('single');

  // Invoice Import Drawer (Master-only)
  const [showImport, setShowImport] = useState(false);
  const [importCard, setImportCard] = useState<string>('Cartão Atacadão');
  const [importCompetencia, setImportCompetencia] = useState<string>(selectedCompetencia);
  const [importText, setImportText] = useState('');
  const [parsedItems, setParsedItems] = useState<ParsedInvoiceItem[]>([]);
  const [parseResult, setParseResult] = useState<InvoiceParseResult | null>(null);
  const [includeCurrentLine, setIncludeCurrentLine] = useState(true);
  const [includeFutureInstallments, setIncludeFutureInstallments] = useState(true);
  const [importFilterSuspectsOnly, setImportFilterSuspectsOnly] = useState(false);
  const [editingPreviewItemId, setEditingPreviewItemId] = useState<string | null>(null);
  const [previewEditDesc, setPreviewEditDesc] = useState('');
  const [previewEditAmount, setPreviewEditAmount] = useState('');
  const [previewEditCurrInst, setPreviewEditCurrInst] = useState('1');
  const [previewEditTotalInst, setPreviewEditTotalInst] = useState('1');
  const [removingPreviewItemId, setRemovingPreviewItemId] = useState<string | null>(null);
  const [showAdjustmentComposer, setShowAdjustmentComposer] = useState(false);
  const [adjDescription, setAdjDescription] = useState('');
  const [adjAmountInput, setAdjAmountInput] = useState('');
  const [adjKind, setAdjKind] = useState<'encargo' | 'abatimento'>('encargo');
  const [previewBackupDoneAt, setPreviewBackupDoneAt] = useState<string | null>(null);
  const [pendingTotalChangeAction, setPendingTotalChangeAction] = useState<{
    label: string;
    run: () => void;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importSectionRef = useRef<HTMLElement | null>(null);
  const handledImportSignalRef = useRef<number>(openImportSignal);
  const lastImportSourceRef = useRef<{
    rawText: string;
    options?: Parameters<typeof parseInvoiceStatement>[4];
  } | null>(null);

  // Bulk month selection state (Master-only)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkEditModalOpen, setBulkEditModalOpen] = useState(false);
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [bulkMarkPaidModalOpen, setBulkMarkPaidModalOpen] = useState(false);
  const [bulkDeleteFilterLabel, setBulkDeleteFilterLabel] = useState<string | undefined>(undefined);
  const handledBulkSignalRef = useRef<number>(bulkModeSignal);
  const cardListSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setImportCompetencia(selectedCompetencia);
    const todayDay = Number.parseInt(getTodayISO().slice(8, 10), 10) || 10;
    setPurchaseDate(clampDateInCompetencia(selectedCompetencia, todayDay));
    setSelectedIds(new Set());
    setActiveTypeChips([]);
    setSelectedCardMethodChip('Todos');
    setBulkEditModalOpen(false);
    setBulkDeleteModalOpen(false);
    setBulkMarkPaidModalOpen(false);
  }, [selectedCompetencia]);

  const handledDueAlertsSignalRef = useRef<number>(focusDueAlertsSignal);

  useEffect(() => {
    setActiveTypeChips([]);
    setSelectedCardMethodChip('Todos');
  }, [selectedPaymentFilter, includeAllTypesInTodos]);

  useEffect(() => {
    if (focusDueAlertsSignal > handledDueAlertsSignalRef.current) {
      handledDueAlertsSignalRef.current = focusDueAlertsSignal;
      setActiveTypeChips(['vence_breve_vencido']);
    }
  }, [focusDueAlertsSignal]);

  const openInvoiceImporter = () => {
    if (!isMaster) return;
    if (
      selectedPaymentFilter !== 'Todos' &&
      selectedPaymentFilter !== 'Boletos e Pix'
    ) {
      setImportCard(selectedPaymentFilter);
    }
    setShowImport(true);
    setLaunchDrawerOpen(true);
    window.setTimeout(() => {
      importSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  useEffect(() => {
    if (openImportSignal > handledImportSignalRef.current) {
      handledImportSignalRef.current = openImportSignal;
      if (isMaster) {
        if (
          selectedPaymentFilter !== 'Todos' &&
          selectedPaymentFilter !== 'Boletos e Pix'
        ) {
          setImportCard(selectedPaymentFilter);
        }
        setShowImport(true);
        setLaunchDrawerOpen(true);
        window.setTimeout(() => {
          importSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      }
    }
  }, [openImportSignal, isMaster, selectedPaymentFilter]);

  // Auto-inferred category & subcategory when typing description
  const inferredTaxonomy = useMemo(
    () => inferCategoryAndSubcategory(description, 'cartao', undefined, categories),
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

  const cardCycle = useMemo(() => getCardCycle(db, cardName), [db, cardName]);
  const previewFirstComp = useMemo(
    () => computeCardFirstCompetencia(purchaseDate, cardCycle.closingDay),
    [purchaseDate, cardCycle.closingDay]
  );
  const installmentPreview = useMemo(
    () =>
      computeCardInstallmentImpactPreview({
        purchaseDate,
        closingDay: cardCycle.closingDay,
        totalInstallments: installments,
        inputAmount: parseBRL(amountInput),
        amountMode,
        currentCompetencia: selectedCompetencia,
      }),
    [purchaseDate, cardCycle.closingDay, installments, amountInput, amountMode, selectedCompetencia]
  );

  const parsedFormAmount = parseBRL(amountInput);
  const threeMonthImpact = useMemo(
    () =>
      computeThreeMonthInstallmentImpact(db, selectedCompetencia, {
        purchaseDate,
        closingDay: cardCycle.closingDay,
        totalInstallments: installments,
        inputAmount: parsedFormAmount,
        amountMode,
      }),
    [db, selectedCompetencia, purchaseDate, cardCycle.closingDay, installments, parsedFormAmount, amountMode]
  );

  const reconciliationCandidates = useMemo(
    () =>
      detectInvoiceReconciliationCandidates(
        db,
        selectedCompetencia,
        selectedPaymentFilter !== 'Todos' && selectedPaymentFilter !== 'Boletos e Pix'
          ? selectedPaymentFilter
          : undefined
      ),
    [db, selectedCompetencia, selectedPaymentFilter]
  );

  const baseMonthPool = useMemo(() => {
    const allEffective = getEffectiveTransactionsForCompetencia(db, selectedCompetencia).filter(
      (tx) => !isInternalTransferMirrorTransaction(tx)
    );
    const scopedByOrigin = includeAllTypesInTodos
      ? allEffective
      : allEffective.filter((tx) => tx.kind === 'cartao' || Boolean(tx.cardName));

    return scopedByOrigin.filter((tx) => {
      if (
        selectedPaymentFilter !== 'Todos' &&
        selectedPaymentFilter !== 'Boletos e Pix' &&
        tx.cardName !== selectedPaymentFilter
      ) {
        return false;
      }
      if (!matchesPurchaseOriginFilter(tx, originFilter)) {
        return false;
      }
      return true;
    });
  }, [db, selectedCompetencia, selectedPaymentFilter, originFilter, includeAllTypesInTodos]);

  const availableTypeChips = useMemo(() => {
    const opts = { cycleLocked, competencia: selectedCompetencia };
    const scopedPool =
      selectedCardMethodChip === 'Todos'
        ? baseMonthPool
        : baseMonthPool.filter(
            (tx) => getTransactionPaymentChannelKey(tx) === selectedCardMethodChip
          );
    return DYNAMIC_TYPE_CHIP_META.map((meta) => ({
      ...meta,
      count: scopedPool.filter((tx) => matchesDynamicLaunchType(tx, meta.key, opts)).length,
    })).filter((chip) => chip.count > 0 || activeTypeChips.includes(chip.key));
  }, [baseMonthPool, selectedCardMethodChip, activeTypeChips, cycleLocked, selectedCompetencia]);

  const poolBeforePaymentChannel = useMemo(() => {
    const opts = { cycleLocked, competencia: selectedCompetencia };
    const qRaw = searchQuery.trim();
    const qNorm = qRaw
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const parsedAmount = qRaw ? parseAmountSearchQuery(qRaw) : null;
    const tokens = qNorm ? qNorm.split(/\s+/).filter(Boolean) : [];

    return baseMonthPool.filter((tx) => {
      if (
        activeTypeChips.length > 0 &&
        !activeTypeChips.some((chip) => matchesDynamicLaunchType(tx, chip, opts))
      ) {
        return false;
      }
      if (!matchesCategoryFilter(tx, categoryFilter)) {
        return false;
      }
      if (qRaw) {
        if (parsedAmount !== null) {
          if (matchesAmountSearchQuery(tx.amount, parsedAmount, searchMatchMode)) {
            return true;
          }
          if (parsedAmount.kind !== 'value') {
            return false;
          }
        }
        const parcLabel =
          (tx.totalInstallments || 1) > 1
            ? `${tx.installmentNumber}/${tx.totalInstallments}`
            : '';
        const cardLabel = tx.cardName ? formatPaymentChannelLabel(tx.cardName) : '';
        const exactFields = [
          tx.description,
          tx.cardName || '',
          cardLabel,
          tx.boletoPixType || tx.paymentMethod || '',
          getTransactionCategory(tx),
          getTransactionSubcategory(tx),
          parcLabel,
        ]
          .filter(Boolean)
          .map((s) =>
            s
              .toLowerCase()
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .trim()
          );

        if (searchMatchMode === 'exact') {
          return exactFields.some((f) => f === qNorm);
        }

        const haystack = [
          ...exactFields,
          getTransactionOriginBadge(tx),
          tx.attachmentNote || '',
          tx.note || '',
          tx.amount.toFixed(2).replace('.', ','),
          tx.amount.toFixed(2),
        ]
          .join(' ')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');

        return tokens.every((tk) => haystack.includes(tk));
      }
      return true;
    });
  }, [
    baseMonthPool,
    activeTypeChips,
    categoryFilter,
    searchQuery,
    searchMatchMode,
    cycleLocked,
    selectedCompetencia,
  ]);

  const paymentChannelChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tx of poolBeforePaymentChannel) {
      const key = getTransactionPaymentChannelKey(tx);
      counts.set(key, (counts.get(key) || 0) + 1);
    }

    const presentInMonth = new Set<string>();
    for (const tx of baseMonthPool) {
      presentInMonth.add(getTransactionPaymentChannelKey(tx));
    }

    const orderedKeys: string[] = [];
    const seen = new Set<string>();
    const pushKey = (key: string) => {
      if (!key || seen.has(key)) return;
      seen.add(key);
      orderedKeys.push(key);
    };

    // 1. Registered active cards (e.g. Cartão Atacadão, Banco Inter -> Cartão Inter, Cartão Evandro, etc.)
    for (const card of activeCards) {
      if (
        selectedPaymentFilter === 'Todos' ||
        selectedPaymentFilter === 'Boletos e Pix' ||
        selectedPaymentFilter === card.name
      ) {
        pushKey(card.name);
      }
    }

    // 2. Pix and Boleto (always shown in combined view or when present in month)
    if (includeAllTypesInTodos || presentInMonth.has('Pix') || selectedCardMethodChip === 'Pix') {
      pushKey('Pix');
    }
    if (
      includeAllTypesInTodos ||
      presentInMonth.has('Boleto') ||
      selectedCardMethodChip === 'Boleto'
    ) {
      pushKey('Boleto');
    }

    // 3. Any additional channels/cards present in the active month (e.g. Débito, Dinheiro, archived cards)
    for (const key of presentInMonth) {
      pushKey(key);
    }
    if (selectedCardMethodChip !== 'Todos') {
      pushKey(selectedCardMethodChip);
    }

    return orderedKeys.map((key) => ({
      key,
      label: formatPaymentChannelLabel(key),
      count: counts.get(key) || 0,
    }));
  }, [
    poolBeforePaymentChannel,
    baseMonthPool,
    activeCards,
    selectedPaymentFilter,
    includeAllTypesInTodos,
    selectedCardMethodChip,
  ]);

  const poolAfterPaymentChannel = useMemo(() => {
    return selectedCardMethodChip === 'Todos'
      ? poolBeforePaymentChannel
      : poolBeforePaymentChannel.filter(
          (tx) => getTransactionPaymentChannelKey(tx) === selectedCardMethodChip
        );
  }, [poolBeforePaymentChannel, selectedCardMethodChip]);

  const natureSummary = useMemo(
    () => summarizeOutflowNature(poolAfterPaymentChannel, selectedCompetencia),
    [poolAfterPaymentChannel, selectedCompetencia]
  );

  const crossCycleInvoicePixAlerts = useMemo(
    () => detectCrossCycleInvoicePixDuplicates(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const monthCardTxs = useMemo(() => {
    const filtered =
      natureFilter === 'todos'
        ? poolAfterPaymentChannel
        : poolAfterPaymentChannel.filter((tx) => classifyOutflowNature(tx) === natureFilter);
    return [...filtered].sort((a, b) =>
      (b.dueDate || b.purchaseDate).localeCompare(a.dueDate || a.purchaseDate)
    );
  }, [poolAfterPaymentChannel, natureFilter]);

  const hasAnyListFilter =
    selectedCardMethodChip !== 'Todos' ||
    natureFilter !== 'todos' ||
    activeTypeChips.length > 0 ||
    hasActiveCategoryFilter(categoryFilter) ||
    Boolean(searchQuery.trim());

  const handleResetAllListFilters = () => {
    setActiveTypeChips([]);
    setSelectedCardMethodChip('Todos');
    setNatureFilter('todos');
    setCategoryFilter(INITIAL_CATEGORY_FILTER_STATE);
    setSearchQuery('');
    setSearchMatchMode('contains');
    setSelectedIds(new Set());
  };

  useEffect(() => {
    if (bulkModeSignal > handledBulkSignalRef.current) {
      handledBulkSignalRef.current = bulkModeSignal;
      if (monthCardTxs.length > 0) {
        setSelectedIds(new Set(monthCardTxs.map((tx) => tx.id)));
      }
      window.setTimeout(() => {
        cardListSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  }, [bulkModeSignal, monthCardTxs]);

  // 3-Bucket Card Summary for selected cycle (zero overlap with closed invoices)
  const cardBuckets = useMemo(() => {
    const allMonth = getEffectiveTransactionsForCompetencia(db, selectedCompetencia).filter(
      (tx) =>
        (tx.kind === 'cartao' || Boolean(tx.cardName)) &&
        (selectedPaymentFilter === 'Todos' ||
          selectedPaymentFilter === 'Boletos e Pix' ||
          tx.cardName === selectedPaymentFilter)
    );
    let closedInvoicesTotal = 0;
    let closedInvoicesCount = 0;
    let activeInstallmentsTotal = 0;
    let activeInstallmentsCount = 0;
    let linkedCount = 0;
    let linkedTotal = 0;

    for (const tx of allMonth) {
      if (tx.linkedInvoiceId) {
        linkedCount += 1;
        linkedTotal += tx.amount;
        continue;
      }
      if (looksLikeConsolidatedInvoiceTx(tx)) {
        closedInvoicesTotal += tx.amount;
        closedInvoicesCount += 1;
      } else {
        activeInstallmentsTotal += tx.amount;
        activeInstallmentsCount += 1;
      }
    }
    return {
      closedInvoicesTotal: Number(closedInvoicesTotal.toFixed(2)),
      closedInvoicesCount,
      activeInstallmentsTotal: Number(activeInstallmentsTotal.toFixed(2)),
      activeInstallmentsCount,
      linkedCount,
      linkedTotal: Number(linkedTotal.toFixed(2)),
    };
  }, [db, selectedCompetencia, selectedPaymentFilter]);

  // Per-card operational totals for the month (excluding linked items, nao_saida, and partner advances)
  const {
    cardTotals,
    allCardsTotal,
    allCardsGross,
    allCardsDiscounts,
    allCardsCount,
    evandroAdvancesOnCard,
  } = useMemo(() => {
    const allMonth = getEffectiveTransactionsForCompetencia(db, selectedCompetencia).filter(
      (tx) => (tx.kind === 'cartao' || Boolean(tx.cardName)) && !tx.linkedInvoiceId
    );
    const map = new Map<
      string,
      {
        total: number;
        grossDebits: number;
        discountsCredits: number;
        interChargesPendingTotal: number;
        paid: number;
        count: number;
      }
    >();
    for (const card of activeCards) {
      map.set(card.name, {
        total: 0,
        grossDebits: 0,
        discountsCredits: 0,
        interChargesPendingTotal: 0,
        paid: 0,
        count: 0,
      });
    }
    let totalSum = 0;
    let totalGross = 0;
    let totalDiscounts = 0;
    let totalCount = 0;
    let evandroAdv = 0;
    for (const tx of allMonth) {
      if (isPartnerAdvanceTransaction(tx)) {
        if (tx.cardName === 'Cartão Evandro') {
          evandroAdv = Number((evandroAdv + tx.amount).toFixed(2));
        }
        continue;
      }
      if (classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida) continue;
      const key = tx.cardName || 'Cartão Atacadão';
      const cur = map.get(key) || {
        total: 0,
        grossDebits: 0,
        discountsCredits: 0,
        interChargesPendingTotal: 0,
        paid: 0,
        count: 0,
      };
      const amt = Number(tx.amount) || 0;
      if (amt >= 0) {
        cur.grossDebits = Number((cur.grossDebits + amt).toFixed(2));
        totalGross = Number((totalGross + amt).toFixed(2));
      } else {
        cur.discountsCredits = Number((cur.discountsCredits + Math.abs(amt)).toFixed(2));
        totalDiscounts = Number((totalDiscounts + Math.abs(amt)).toFixed(2));
      }
      if (
        key === 'Banco Inter' &&
        amt > 0 &&
        (tx.statementType === 'Encargo' ||
          /encargos|rotativo|\biof\b|juros|multa|valor\s+pendente\s+do\s+m[eê]s\s+anterior|saldo\s+pendente/i.test(
            `${tx.description} ${tx.subcategory || ''}`
          ))
      ) {
        cur.interChargesPendingTotal = Number((cur.interChargesPendingTotal + amt).toFixed(2));
      }
      cur.total = Number((cur.total + amt).toFixed(2));
      if (tx.checked) cur.paid = Number((cur.paid + (tx.paidAmount || amt)).toFixed(2));
      cur.count += 1;
      map.set(key, cur);
      totalSum = Number((totalSum + amt).toFixed(2));
      totalCount += 1;
    }
    return {
      cardTotals: map,
      allCardsTotal: totalSum,
      allCardsGross: totalGross,
      allCardsDiscounts: totalDiscounts,
      allCardsCount: totalCount,
      evandroAdvancesOnCard: evandroAdv,
    };
  }, [db, selectedCompetencia, activeCards]);

  const {
    filteredTotal,
    filteredOperationalCount,
    filteredExcludedSummary,
  } = useMemo(() => {
    const includeNonOperationalInSum =
      originFilter === 'nao_saida' || originFilter === 'adiantamento_socio';
    let sum = 0;
    let opCount = 0;
    let naoSaida = 0;
    let projected = 0;
    let linkedInvoice = 0;
    let partnerAdvance = 0;

    for (const tx of monthCardTxs) {
      if (includeNonOperationalInSum) {
        sum += Number(tx.amount) || 0;
        opCount += 1;
        continue;
      }
      if (tx.linkedInvoiceId) {
        linkedInvoice += 1;
        continue;
      }
      if (isPartnerAdvanceTransaction(tx)) {
        partnerAdvance += 1;
        continue;
      }
      const flow = classifyTransactionFlow(tx, selectedCompetencia);
      if (flow.isNaoSaida) {
        const isProj =
          tx.projectedStatus === 'Previsto' ||
          (flow.reason || '').toLowerCase().includes('proje');
        if (isProj) projected += 1;
        else naoSaida += 1;
        continue;
      }
      sum += Number(tx.amount) || 0;
      opCount += 1;
    }

    const parts: string[] = [];
    if (naoSaida > 0) parts.push(`${naoSaida} Não saída`);
    if (projected > 0) parts.push(`${projected} Projetado`);
    if (linkedInvoice > 0) parts.push(`${linkedInvoice} Conciliado`);
    if (partnerAdvance > 0) parts.push(`${partnerAdvance} Adiant. sócio`);
    const excludedTotal = naoSaida + projected + linkedInvoice + partnerAdvance;

    return {
      filteredTotal: Number(sum.toFixed(2)),
      filteredOperationalCount: opCount,
      filteredExcludedSummary:
        excludedTotal > 0 ? `${excludedTotal} fora do custo (${parts.join(', ')})` : null,
    };
  }, [monthCardTxs, originFilter, selectedCompetencia]);

  const openEditCardModal = (tx: FinanceTransaction) => {
    setEditingTx(tx);
    setEditDesc(tx.description);
    setEditAmountInput(tx.amount.toFixed(2).replace('.', ','));
    setEditDate(tx.purchaseDate);
    setEditCompetencia(tx.competencia);
    setEditCategory(getTransactionCategory(tx));
    setEditSubcategory(getTransactionSubcategory(tx));
    setEditNote(tx.note || '');
    setEditIsClosedInvoice(looksLikeConsolidatedInvoiceTx(tx));
    setEditScope('single');
  };

  const handleSaveCardEdit = (promoteToPaid = false) => {
    if (!editingTx || !onEditCardTransaction) return;
    const parsedVal = parseBRL(editAmountInput);
    if (!editDesc.trim() || parsedVal <= 0) {
      onNotify('Informe descrição e valor válido para salvar a edição.', 'warning');
      return;
    }
    onEditCardTransaction(
      editingTx,
      {
        description: editDesc.trim(),
        amount: parsedVal,
        purchaseDate: editDate || editingTx.purchaseDate,
        competencia: editCompetencia || editingTx.competencia,
        category: editCategory,
        subcategory: editSubcategory,
        note: editNote.trim() || undefined,
        attachmentNote: editingTx.attachmentNote,
        isClosedInvoice: editIsClosedInvoice,
        promoteToPaid,
      },
      editScope
    );
    setEditingTx(null);
  };

  const handleSubmitCardPurchase = (e: FormEvent) => {
    e.preventDefault();
    if (cycleLocked) {
      onNotify('Este ciclo está travado. Destrave na aba Fechamento para alterar.', 'warning');
      return;
    }
    const val = parseBRL(amountInput);
    const desc = description.trim();
    if (!desc || val <= 0) {
      onNotify('Informe descrição e valor válido para a compra.', 'warning');
      return;
    }

    const baseTxs = createCardPurchaseTransactions({
      cardName,
      description: desc,
      purchaseDate,
      amountMode,
      inputAmount: val,
      totalInstallments: installments,
      closingDay: cardCycle.closingDay,
      dueDay: cardCycle.dueDay,
      category: effectiveCategory,
      subcategory: effectiveSubcategory,
      attachmentNote,
      createdBy: currentUserEmail,
      existingTransactions: db.transactions,
    });

    const txs =
      isMaster && installments === 1 && isClosedInvoiceForm
        ? baseTxs.map((t) => ({
            ...t,
            isClosedInvoice: true,
            projectedStatus: 'Realizado' as const,
          }))
        : baseTxs;

    if (txs.length === 0) {
      onNotify('Todas as parcelas desta série já existem para este cartão e data.', 'warning');
      return;
    }

    onRequestAddTransactions(
      txs,
      undefined,
      txs.length > 1
        ? `Compra parcelada (${txs.length} parcela(s) nova(s)) lançada no ${cardName}.`
        : isClosedInvoiceForm
          ? `Fatura fechada lançada no ${cardName} (${formatCompetenciaShort(previewFirstComp)}).`
          : `Compra lançada no ${cardName} (${formatCompetenciaShort(previewFirstComp)}).`
    );

    setDescription('');
    setAmountInput('');
    setInstallments(1);
    setIsClosedInvoiceForm(false);
    setAttachmentNote('');
    setCategoryOverride('');
    setSubcategoryOverride('');
    if (embedded) {
      setLaunchDrawerOpen(false);
    }
  };

  const runInvoiceParseWithCycleDetection = (
    rawText: string,
    preferredCycle: string,
    options?: Parameters<typeof parseInvoiceStatement>[4],
    allowAutoDetectCycle = true
  ) => {
    lastImportSourceRef.current = { rawText, options };
    let result = parseInvoiceStatement(
      rawText,
      importCard,
      preferredCycle,
      db.transactions,
      options
    );
    let effectiveCycle = preferredCycle;
    const detectedCycle =
      result.detectedDueDate && /^\d{4}-\d{2}/.test(result.detectedDueDate)
        ? result.detectedDueDate.slice(0, 7)
        : null;
    if (allowAutoDetectCycle && detectedCycle && detectedCycle !== preferredCycle) {
      effectiveCycle = detectedCycle;
      setImportCompetencia(detectedCycle);
      result = parseInvoiceStatement(
        rawText,
        importCard,
        detectedCycle,
        db.transactions,
        options
      );
    }
    setParseResult(result);
    setParsedItems(result.items);
    return { result, effectiveCycle };
  };

  const handleChangeImportCompetencia = (nextComp: string) => {
    if (!/^\d{4}-\d{2}$/.test(nextComp)) return;
    setImportCompetencia(nextComp);
    if (lastImportSourceRef.current && parsedItems.length > 0) {
      runInvoiceParseWithCycleDetection(
        lastImportSourceRef.current.rawText,
        nextComp,
        lastImportSourceRef.current.options,
        false
      );
    }
  };

  const handleParseInvoiceText = () => {
    if (!importText.trim()) {
      onNotify('Cole o texto da fatura para extrair os lançamentos.', 'warning');
      return;
    }
    const { result, effectiveCycle } = runInvoiceParseWithCycleDetection(
      importText,
      importCompetencia,
      { sourceFormat: 'text' },
      true
    );
    if (result.items.length === 0) {
      onNotify(
        result.diagnosticsMessage || 'Nenhum lançamento reconhecido no texto colado.',
        'warning'
      );
    } else {
      const cycleMsg =
        effectiveCycle !== selectedCompetencia
          ? ` (ciclo detectado da fatura: ${effectiveCycle})`
          : '';
      onNotify(`${result.items.length} linha(s) extraída(s) da fatura ${importCard}${cycleMsg}.`);
    }
  };

  const handleUploadInvoiceFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const payload = await extractInvoiceFilePayload(file);
      const { result, effectiveCycle } = runInvoiceParseWithCycleDetection(
        payload.rawText,
        importCompetencia,
        {
          sourceFormat: payload.sourceFormat,
          tableRows: payload.tableRows,
          resumoSheetTotalBRL: payload.resumoSheetTotalBRL,
          resumoSummary: payload.resumoSummary,
          detectedSheets: payload.detectedSheets,
          isScannedPdfWarning: payload.isScannedPdfWarning,
        },
        true
      );
      if (result.isScannedPdfWarning) {
        onNotify(
          'PDF escaneado detectado (sem texto selecionável). Use XLSX/CSV ou cole o texto da fatura.',
          'warning'
        );
      } else if (result.items.length === 0) {
        onNotify(
          result.diagnosticsMessage || 'Nenhum lançamento encontrado neste arquivo.',
          'warning'
        );
      } else {
        const cycleMsg =
          effectiveCycle !== selectedCompetencia
            ? ` · ciclo da fatura: ${effectiveCycle}`
            : '';
        onNotify(`${result.items.length} lançamento(s) extraído(s) de ${file.name}${cycleMsg}.`);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível ler o arquivo selecionado. Use PDF, XLSX, CSV ou cole o texto.';
      onNotify(msg, 'warning');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmImport = () => {
    if (parsedItems.length === 0) return;

    const unresolvedManualMatches = parsedItems.filter(
      (i) =>
        i.selected &&
        i.importClassification === 'possivel_match_manual' &&
        !i.manualMatchResolution
    );
    if (unresolvedManualMatches.length > 0) {
      onNotify(
        `Decida o destino de ${unresolvedManualMatches.length} possível(is) match(es) manual(is) (Vincular, Manter separado ou Ignorar) antes de confirmar.`,
        'warning'
      );
      return;
    }

    const originTag =
      parseResult?.sourceFormat === 'xlsx'
        ? 'XLSX'
        : parseResult?.sourceFormat === 'csv'
          ? 'CSV'
          : parseResult?.sourceFormat === 'pdf'
            ? 'PDF'
            : 'Manual';
    const forcedDupIds = new Set(
      parsedItems.filter((i) => i.forceImportDuplicate).map((i) => i.tempId)
    );
    const lockedSet = new Set(
      [
        ...Object.keys(db.monthlyClosings || {}),
        ...Object.keys(db.lockedCycles || {}),
        ...Object.keys(db.historicoFechamento || {}),
      ].filter((comp) => isCycleLocked(db, comp))
    );
    const built = buildTransactionsFromImportedInvoice(
      parsedItems,
      db.transactions,
      includeCurrentLine,
      currentUserEmail,
      forcedDupIds,
      originTag,
      lockedSet,
      includeFutureInstallments
    );
    if (
      built.transactions.length === 0 &&
      built.manualLinksToApply.length === 0 &&
      built.replaceTransactionIds.length === 0
    ) {
      onNotify('Nenhum lançamento novo, reconciliação ou vínculo selecionado para importar.', 'warning');
      return;
    }

    // Automatic pre-import safety snapshot logged to audit trail
    onBeforeBatchImportSnapshot?.(
      `Snapshot pré-importação de fatura ${importCard} (${importCompetencia}, ${originTag})`
    );

    if (built.manualLinksToApply.length > 0) {
      onLinkManualInvoiceMatches?.(built.manualLinksToApply);
    }

    if (built.transactions.length > 0 || built.replaceTransactionIds.length > 0) {
      const enriched = built.transactions.map((tx) => {
        if (tx.subcategory === 'Descontos / Abatimentos de Fatura') {
          return {
            ...tx,
            category: 'Impostos, Taxas e Bancos' as ExpenseCategory,
            subcategory: 'Descontos / Abatimentos de Fatura',
          };
        }
        const isExplicitAdjustmentOrCharge =
          tx.category === 'Impostos, Taxas e Bancos' ||
          tx.amount < 0 ||
          /ajuste\s*\/?\s*(encargos|abatimento|cr[eé]dito)|encargos?\s+fatura/i.test(tx.description);
        if (isExplicitAdjustmentOrCharge) {
          return {
            ...tx,
            category: 'Impostos, Taxas e Bancos' as ExpenseCategory,
            subcategory: tx.amount < 0 ? 'Descontos / Abatimentos de Fatura' : 'Ajustes / Encargos de Fatura',
          };
        }
        const inf = inferCategoryAndSubcategory(tx.description, 'cartao', undefined, categories);
        return {
          ...tx,
          category: inf.category,
          subcategory: inf.subcategory,
        };
      });
      const lockedNote =
        built.skippedLockedFutureCycles.length > 0
          ? ` · Ciclos travados preservados: ${built.skippedLockedFutureCycles.join(', ')}`
          : '';
      const linkNote =
        built.manualLinksToApply.length > 0
          ? ` · ${built.manualLinksToApply.length} vínculo(s) manual(is)`
          : '';
      const futureNote =
        built.projectedFutureCount > 0
          ? ` · +${built.projectedFutureCount} parcela(s) futura(s) k/N projetada(s)`
          : '';
      const reconcileNote =
        built.reconciledProjectedCount > 0
          ? ` · ${built.reconciledProjectedCount} projeção(ões) reconciliada(s) sem duplicar`
          : '';
      const cleanupNote =
        built.cleanedStaleProjectionsCount > 0
          ? ` · ${built.cleanedStaleProjectionsCount} projeção(ões) obsoleta(s) removida(s) (k/N encerrada)`
          : '';
      onRequestAddTransactions(
        enriched,
        undefined,
        `${enriched.length} lançamento(s) da fatura ${importCard} (${importCompetencia}) importado(s) (${originTag})${linkNote}${futureNote}${reconcileNote}${cleanupNote}${lockedNote}.`,
        built.replaceTransactionIds
      );
    } else if (built.manualLinksToApply.length > 0) {
      onNotify(
        `${built.manualLinksToApply.length} lançamento(s) manual(is) vinculado(s) à fatura ${importCard} sem duplicar.`
      );
    }

    const officialResumoTotal =
      parseResult?.invoiceSummary?.totalFaturaAtual ??
      parseResult?.resumoSheetTotalBRL ??
      parseResult?.statementTotalBRL ??
      null;
    if (officialResumoTotal !== null && onRecordInvoiceReconciliation) {
      const selectedDebitsTotal = Number(
        parsedItems
          .filter(
            (i) =>
              i.selected &&
              isDebitInvoiceCategory(i.category) &&
              !(
                i.importClassification === 'possivel_match_manual' &&
                i.manualMatchResolution === 'ignorar'
              )
          )
          .reduce((acc, i) => acc + i.installmentAmount, 0)
          .toFixed(2)
      );
      const recognizedDiscountsTotal = Number(
        parsedItems
          .filter((i) => i.selected && i.category === 'desconto' && !i.possiblePdfDoubleRead)
          .reduce((acc, i) => acc + i.installmentAmount, 0)
          .toFixed(2)
      );
      const netCalculatedTotal = Number((selectedDebitsTotal - recognizedDiscountsTotal).toFixed(2));
      const diffBRL = Number((netCalculatedTotal - officialResumoTotal).toFixed(2));
      const adjustmentLineAdded = parsedItems.some(
        (i) =>
          i.selected &&
          i.category === 'encargo' &&
          /ajuste\s*\/?\s*(?:encargos|abatimento)/i.test(i.description)
      );
      onRecordInvoiceReconciliation({
        cardName: importCard,
        competencia: importCompetencia,
        resumoTotalBRL: Number(officialResumoTotal.toFixed(2)),
        lancamentosTotalBRL: netCalculatedTotal,
        diffBRL,
        adjustmentLineAdded,
        adjustmentConfirmed: Math.abs(diffBRL) <= 0.01 || adjustmentLineAdded,
        updatedAt: new Date().toISOString(),
      });
    }

    setParsedItems([]);
    setParseResult(null);
    setImportText('');
    setImportFilterSuspectsOnly(false);
    setEditingPreviewItemId(null);
    setRemovingPreviewItemId(null);
    setShowAdjustmentComposer(false);
    setPreviewBackupDoneAt(null);
    setPendingTotalChangeAction(null);
    setIncludeFutureInstallments(true);
    lastImportSourceRef.current = null;
    setShowImport(false);
  };

  const resetPreviewAuxiliaryState = () => {
    setImportFilterSuspectsOnly(false);
    setEditingPreviewItemId(null);
    setRemovingPreviewItemId(null);
    setShowAdjustmentComposer(false);
    setPreviewBackupDoneAt(null);
    setPendingTotalChangeAction(null);
    setIncludeFutureInstallments(true);
  };

  const runWithPreviewBackupGate = (label: string, action: () => void) => {
    if (previewBackupDoneAt) {
      action();
      return;
    }
    setPendingTotalChangeAction({ label, run: action });
  };

  const handleCapturePreviewBackupAndProceed = () => {
    const reason = pendingTotalChangeAction
      ? `Backups · Pré-alteração Conferência ${importCard} (${importCompetencia}): ${pendingTotalChangeAction.label}`
      : `Backups · Snapshot manual Conferência ${importCard} (${importCompetencia})`;
    onBeforeBatchImportSnapshot?.(reason);
    const nowTime = new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    setPreviewBackupDoneAt(nowTime);
    if (pendingTotalChangeAction) {
      const execute = pendingTotalChangeAction.run;
      setPendingTotalChangeAction(null);
      execute();
    } else {
      onNotify(`Snapshot de segurança salvo na pasta Backups às ${nowTime}.`);
    }
  };

  const handleOpenAdjustmentComposer = () => {
    const missingFromResumo =
      importSummary.pdfTotal !== null
        ? Number((importSummary.pdfTotal - importSummary.netCalculatedAfterDiscounts).toFixed(2))
        : 0;
    const isAbatimento = missingFromResumo < -0.01;
    const absSuggested = Number(Math.abs(missingFromResumo).toFixed(2));
    setAdjKind(isAbatimento ? 'abatimento' : 'encargo');
    setAdjDescription(
      isAbatimento
        ? `Ajuste/Abatimento Fatura ${importCard} (Delta residual)`
        : `Ajuste/Encargos Fatura ${importCard} (Delta residual)`
    );
    setAdjAmountInput(
      absSuggested > 0 ? absSuggested.toFixed(2).replace('.', ',') : ''
    );
    setShowAdjustmentComposer(true);
  };

  const handleConfirmAddAdjustment = (e?: FormEvent) => {
    if (e) e.preventDefault();
    const parsedAbs = Math.abs(parseBRL(adjAmountInput));
    if (!Number.isFinite(parsedAbs) || parsedAbs < 0.01) {
      onNotify('Informe um valor válido (> R$ 0,00) para o ajuste/encargo.', 'warning');
      return;
    }
    const signedAmount = Number((adjKind === 'abatimento' ? -parsedAbs : parsedAbs).toFixed(2));
    const desc =
      adjDescription.trim() ||
      (adjKind === 'abatimento'
        ? `Ajuste/Abatimento Fatura ${importCard}`
        : `Ajuste/Encargos Fatura ${importCard}`);
    const dueDate = parseResult?.detectedDueDate || `${importCompetencia}-10`;
    const applyAddAdjustment = () => {
      const newItem: ParsedInvoiceItem = {
        tempId: `ADJ-${Date.now()}`,
        selected: true,
        cardName: importCard,
        category: 'encargo',
        expenseCategory: 'Impostos, Taxas e Bancos',
        description: desc,
        normalizedDescription: desc.toLowerCase().replace(/[^a-z0-9]/g, ''),
        purchaseDate: dueDate,
        dueDate,
        invoiceCompetencia: importCompetencia,
        installmentAmount: signedAmount,
        currentInstallment: 1,
        totalInstallments: 1,
        isLastInstallment: true,
        canonicalKey: `adj|${importCard}|${importCompetencia}|${Math.round(signedAmount * 100)}|${Date.now()}`,
        antiDuplicateKey: `${importCard}|${dueDate}|${signedAmount.toFixed(2)}|1/1`,
        isDuplicate: false,
        importClassification: 'novo',
        futureInstallmentsToCreate: 0,
        existingFutureCount: 0,
        nextInvoiceConfirmed: false,
        rawLine: desc,
      };
      setParsedItems((prev) => [...prev, newItem]);
      setShowAdjustmentComposer(false);
      onNotify(
        `Linha "${desc}" (${signedAmount < 0 ? '− ' : '+ '}${formatMoney(Math.abs(signedAmount), hideValues)}) adicionada fora de Compras de Reposição.`
      );
    };
    runWithPreviewBackupGate(`Incluir ajuste "${desc}"`, applyAddAdjustment);
  };

  const handleStartEditPreviewItem = (item: ParsedInvoiceItem) => {
    setRemovingPreviewItemId(null);
    setEditingPreviewItemId(item.tempId);
    setPreviewEditDesc(item.description);
    setPreviewEditAmount(
      Math.abs(item.installmentAmount).toFixed(2).replace('.', ',')
    );
    setPreviewEditCurrInst(String(item.currentInstallment || 1));
    setPreviewEditTotalInst(String(item.totalInstallments || 1));
  };

  const handleSaveEditPreviewItem = () => {
    if (!editingPreviewItemId) return;
    const target = parsedItems.find((p) => p.tempId === editingPreviewItemId);
    if (!target) {
      setEditingPreviewItemId(null);
      return;
    }
    const rawTrimmed = previewEditAmount.trim();
    const isNegativeInput =
      rawTrimmed.startsWith('-') || rawTrimmed.startsWith('−') || target.installmentAmount < 0;
    const parsedAbs = Math.abs(parseBRL(rawTrimmed.replace(/^[−-]/, '')));
    if (!Number.isFinite(parsedAbs) || parsedAbs < 0.01) {
      onNotify('Informe um valor válido (> R$ 0,00) para a linha da fatura.', 'warning');
      return;
    }
    const nextAmount = Number((isNegativeInput && rawTrimmed.match(/^[−-]/) ? -parsedAbs : parsedAbs).toFixed(2));
    const nextDesc = previewEditDesc.trim() || target.description;
    const nextTotal = Math.max(1, Math.min(48, Number.parseInt(previewEditTotalInst, 10) || 1));
    const nextCurr = Math.max(1, Math.min(nextTotal, Number.parseInt(previewEditCurrInst, 10) || 1));
    const remainingFuture = Math.max(0, nextTotal - nextCurr);
    const nextProjectedCycles: string[] = [];
    for (let step = 1; step <= remainingFuture; step += 1) {
      nextProjectedCycles.push(addMonthsToCompetencia(importCompetencia, step));
    }

    const editId = editingPreviewItemId;
    const altersTotal = Math.abs(nextAmount - target.installmentAmount) > 0.001;
    const applySave = () => {
      setParsedItems((prev) =>
        prev.map((p) =>
          p.tempId === editId
            ? {
                ...p,
                description: nextDesc,
                normalizedDescription: nextDesc.toLowerCase().replace(/[^a-z0-9]/g, ''),
                installmentAmount: nextAmount,
                currentInstallment: nextCurr,
                totalInstallments: nextTotal,
                isLastInstallment: nextCurr >= nextTotal,
                futureInstallmentsToCreate: remainingFuture,
                projectedTargetCycles: nextProjectedCycles,
                antiDuplicateKey: `${p.cardName}|${p.purchaseDate}|${nextAmount.toFixed(2)}|${nextCurr}/${nextTotal}`,
              }
            : p
        )
      );
      setEditingPreviewItemId(null);
      onNotify('Linha atualizada na prévia da fatura.');
    };

    if (altersTotal) {
      runWithPreviewBackupGate(`Alterar valor de "${target.description}"`, applySave);
    } else {
      applySave();
    }
  };

  const handleUncheckPreviewItem = (tempId: string) => {
    const target = parsedItems.find((p) => p.tempId === tempId);
    const applyUncheck = () => {
      setParsedItems((prev) =>
        prev.map((p) => (p.tempId === tempId ? { ...p, selected: false } : p))
      );
      setRemovingPreviewItemId(null);
    };
    if (target?.selected) {
      runWithPreviewBackupGate(`Desmarcar "${target.description}"`, applyUncheck);
    } else {
      applyUncheck();
    }
  };

  const handleRemovePreviewItem = (tempId: string) => {
    const target = parsedItems.find((p) => p.tempId === tempId);
    const applyRemove = () => {
      setParsedItems((prev) => prev.filter((p) => p.tempId !== tempId));
      if (editingPreviewItemId === tempId) setEditingPreviewItemId(null);
      setRemovingPreviewItemId(null);
      onNotify('Linha removida da prévia de importação.');
    };
    runWithPreviewBackupGate(
      `Excluir da prévia "${target?.description || 'item'}"`,
      applyRemove
    );
  };

  const handleExportCleanCsv = () => {
    if (parsedItems.length === 0) return;
    const { filename } = exportCleanCardInvoiceCSV(
      importCard,
      parsedItems,
      parseResult?.detectedDueDate
    );
    onNotify(`CSV limpo "${filename}" exportado para conferência.`);
  };

  const importSummary = useMemo(() => {
    // Camada 1: Débitos do ciclo (compras, tarifas/anuidade, encargos)
    const debitItems = parsedItems.filter((i) => isDebitInvoiceCategory(i.category));
    const separatedItems = parsedItems.filter((i) => !isDebitInvoiceCategory(i.category));
    const selectedDebits = debitItems.filter(
      (i) =>
        i.selected &&
        !(
          i.importClassification === 'possivel_match_manual' &&
          i.manualMatchResolution === 'ignorar'
        )
    );
    const selectedDebitsTotal = Number(
      selectedDebits.reduce((acc, i) => acc + i.installmentAmount, 0).toFixed(2)
    );
    const allDebitsTotal = Number(
      debitItems.reduce((acc, i) => acc + i.installmentAmount, 0).toFixed(2)
    );

    // Camada 3: Compensação (Saldo Anterior × Pagamento de Fatura)
    const saldoItems = separatedItems.filter((i) => i.category === 'saldo_anterior');
    const faturaPagtoItems = separatedItems.filter(
      (i) =>
        i.category === 'credito_pagamento' &&
        !i.isPartialPaymentCredit &&
        /pagamento\s+(?:de\s+)?fatura|pagto\s+fatura|pagamento\s+on\s*line|pix|deb\s*aut\s*fatura/i.test(
          i.description
        )
    );
    const saldoSum = Number(
      saldoItems.reduce((acc, i) => acc + i.installmentAmount, 0).toFixed(2)
    );
    const pagtoSum = Number(
      faturaPagtoItems.reduce((acc, i) => acc + i.installmentAmount, 0).toFixed(2)
    );
    const isCompensated =
      saldoItems.length > 0 &&
      faturaPagtoItems.length > 0 &&
      Math.abs(saldoSum - pagtoSum) <= 0.01;
    const layer3Ids = new Set([...saldoItems, ...faturaPagtoItems].map((i) => i.tempId));
    const compensatedSaldoPagamento = isCompensated
      ? {
          amount: saldoSum,
          count: saldoItems.length + faturaPagtoItems.length,
          saldoLabel: saldoItems[0]?.description || 'Saldo Anterior',
          pagtoLabel: faturaPagtoItems[0]?.description || 'Pagamento de Fatura',
        }
      : null;
    const uncompensatedCarryover =
      !isCompensated && (saldoSum > 0 || pagtoSum > 0)
        ? Number((saldoSum - pagtoSum).toFixed(2))
        : 0;

    // Camada 2: Créditos e Descontos (sinal sufixado "-" e "+" prefixado em pagamentos parciais como DEB AUT PARCIAL)
    const recognizedDiscountItems = separatedItems.filter(
      (i) =>
        (i.category === 'desconto' && !i.possiblePdfDoubleRead) ||
        (i.category === 'credito_pagamento' && Boolean(i.isPartialPaymentCredit))
    );
    const selectedRecognizedDiscounts = recognizedDiscountItems.filter((i) => i.selected);
    const doubleReadDiscountItems = separatedItems.filter(
      (i) => i.category === 'desconto' && Boolean(i.possiblePdfDoubleRead)
    );
    const otherCreditItems = separatedItems.filter(
      (i) =>
        i.category === 'credito_pagamento' &&
        !i.isPartialPaymentCredit &&
        !layer3Ids.has(i.tempId)
    );
    const layer2Items = [
      ...recognizedDiscountItems,
      ...doubleReadDiscountItems,
      ...otherCreditItems,
    ];
    const recognizedDiscountsTotal = Number(
      selectedRecognizedDiscounts.reduce((acc, i) => acc + i.installmentAmount, 0).toFixed(2)
    );
    const otherCreditsTotal = Number(
      otherCreditItems.reduce((acc, i) => acc + i.installmentAmount, 0).toFixed(2)
    );
    const netCalculatedAfterDiscounts = Number(
      (selectedDebitsTotal - recognizedDiscountsTotal).toFixed(2)
    );
    const effectiveImportedCount = selectedDebits.length + selectedRecognizedDiscounts.length;

    const remainingSeparatedItems = separatedItems.filter((i) => !layer3Ids.has(i.tempId));
    const creditsAndDiscountsTotal = Number(
      (recognizedDiscountsTotal + otherCreditsTotal).toFixed(2)
    );
    const saldoAnteriorTotal = isCompensated ? 0 : saldoSum;

    // Leitura estrita do Resumo da Fatura: totalFaturaAtual é a referência oficial (NUNCA saldoAnterior)
    const invoiceSummary = parseResult?.invoiceSummary;
    const pdfTotal =
      invoiceSummary?.totalFaturaAtual ??
      parseResult?.resumoSheetTotalBRL ??
      parseResult?.statementTotalBRL ??
      null;
    const totalSource =
      invoiceSummary?.totalSource ||
      (parseResult?.resumoSheetTotalBRL !== null && parseResult?.resumoSheetTotalBRL !== undefined
        ? 'resumo_xlsx'
        : pdfTotal !== null
          ? 'pdf_total_fatura'
          : 'calculado_linhas');
    const totalSourceLabel =
      invoiceSummary?.totalSourceLabel ||
      (totalSource === 'resumo_xlsx'
        ? 'Aba Resumo (XLSX)'
        : totalSource === 'pdf_total_fatura'
          ? 'Total da Fatura Atual (PDF/Texto)'
          : 'Soma literal das linhas (sem total impresso)');

    // Encargos (ROTATIVO/IOF) e Valor pendente do mês anterior (especialmente Banco Inter)
    const interChargesTotal = Number(
      selectedDebits
        .filter((i) => i.category === 'encargo' && i.installmentAmount > 0)
        .reduce((acc, i) => acc + i.installmentAmount, 0)
        .toFixed(2)
    );
    const interPendingPreviousBRL =
      invoiceSummary?.interPendingPreviousBRL ??
      (saldoItems.some((s) => /valor\s+pendente\s+do\s+m[eê]s\s+anterior/i.test(s.description))
        ? saldoSum
        : null);
    const partialPaymentDetected =
      Boolean(invoiceSummary?.partialPaymentDetected) ||
      recognizedDiscountItems.some((i) => Boolean(i.isPartialPaymentCredit));
    const partialPaymentNote = invoiceSummary?.partialPaymentNote;

    // Delta residual APÓS descontos reconhecidos
    const pdfDiff =
      pdfTotal !== null ? Number((netCalculatedAfterDiscounts - pdfTotal).toFixed(2)) : null;

    // Camada 4: Futuros k/N (fora do total do ciclo) + comparação com SALDOS FUTUROS / Próxima fatura do PDF
    const futureProjectedItems = selectedDebits.filter(
      (i) => Math.max(0, i.futureInstallmentsToCreate || 0) > 0
    );
    const futureProjectedCount = selectedDebits.reduce(
      (acc, i) => acc + Math.max(0, i.futureInstallmentsToCreate || 0),
      0
    );
    const futureProjectedTotalBRL = Number(
      selectedDebits
        .reduce(
          (acc, i) =>
            acc + Math.abs(i.installmentAmount) * Math.max(0, i.futureInstallmentsToCreate || 0),
          0
        )
        .toFixed(2)
    );
    const futureProjectedCycles = Array.from(
      new Set(selectedDebits.flatMap((i) => i.projectedTargetCycles || []))
    ).sort();
    const nextInvoiceRefItems = parseResult?.nextInvoiceReference || [];
    const nextInvoiceRefCount = nextInvoiceRefItems.length;
    const nextInvoiceRefTotalBRL = Number(
      nextInvoiceRefItems.reduce((acc, i) => acc + Math.abs(i.amount), 0).toFixed(2)
    );
    const saldosFuturosPdfBRL =
      invoiceSummary?.saldosFuturosBRL ??
      invoiceSummary?.interParcelamentoSaldoBRL ??
      parseResult?.saldosFuturosBRL ??
      null;
    const saldosFuturosDiff =
      saldosFuturosPdfBRL !== null
        ? Number((futureProjectedTotalBRL - saldosFuturosPdfBRL).toFixed(2))
        : null;
    const hasSaldosFuturosDivergence =
      saldosFuturosDiff !== null && Math.abs(saldosFuturosDiff) > 0.01;

    const newCount = debitItems.filter((i) => i.importClassification === 'novo').length;
    const duplicateCount = debitItems.filter((i) => i.importClassification === 'ja_existe').length;
    const manualMatchItems = debitItems.filter(
      (i) => i.importClassification === 'possivel_match_manual'
    );
    const unresolvedManualCount = manualMatchItems.filter(
      (i) => i.selected && !i.manualMatchResolution
    ).length;
    const linkedCount = manualMatchItems.filter(
      (i) => i.selected && i.manualMatchResolution === 'vincular'
    ).length;

    return {
      invoiceSummary,
      debitItems,
      separatedItems,
      remainingSeparatedItems,
      layer2Items,
      layer3SaldoItems: saldoItems,
      layer3PagtoItems: faturaPagtoItems,
      compensatedSaldoPagamento,
      uncompensatedCarryover,
      recognizedDiscountItems,
      selectedRecognizedDiscounts,
      doubleReadDiscountItems,
      otherCreditItems,
      otherCreditsTotal,
      recognizedDiscountsTotal,
      netCalculatedAfterDiscounts,
      effectiveImportedCount,
      selectedDebitsCount: selectedDebits.length,
      selectedDebitsTotal,
      allDebitsTotal,
      creditsAndDiscountsTotal,
      saldoAnteriorTotal,
      pdfTotal,
      pdfDiff,
      totalSource,
      totalSourceLabel,
      interChargesTotal,
      interPendingPreviousBRL,
      partialPaymentDetected,
      partialPaymentNote,
      futureProjectedItems,
      futureProjectedCount,
      futureProjectedTotalBRL,
      futureProjectedCycles,
      nextInvoiceRefCount,
      nextInvoiceRefTotalBRL,
      saldosFuturosPdfBRL,
      saldosFuturosDiff,
      hasSaldosFuturosDivergence,
      newCount,
      duplicateCount,
      manualMatchCount: manualMatchItems.length,
      unresolvedManualCount,
      linkedCount,
    };
  }, [parsedItems, parseResult]);

  // Strict deterministic diagnostics ("Suspeitos / Duplicidades") + layer-level divergence attribution
  const importDiagnostics = useMemo(() => {
    const hasDiff =
      importSummary.pdfDiff !== null && Math.abs(importSummary.pdfDiff) > 0.01;
    const absDiff = importSummary.pdfDiff !== null ? Math.abs(importSummary.pdfDiff) : 0;
    const suspectReasonsByTempId = new Map<string, string[]>();

    const daysApartISO = (a: string, b: string): number => {
      const ta = Date.parse(`${(a || '').slice(0, 10)}T12:00:00Z`);
      const tb = Date.parse(`${(b || '').slice(0, 10)}T12:00:00Z`);
      if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 999;
      return Math.round(Math.abs(ta - tb) / 86_400_000);
    };

    const twoMonthsBeforeCycle = addMonthsToCompetencia(importCompetencia, -2);
    const normalizedMerchants = new Map<string, string>();
    for (const item of importSummary.debitItems) {
      normalizedMerchants.set(item.tempId, normalizeMerchantNameForDuplicity(item.description));
    }

    let outOfCycleCount = 0;

    for (let i = 0; i < importSummary.debitItems.length; i += 1) {
      const item = importSummary.debitItems[i];
      const reasons: string[] = [];
      const itemAbs = Math.abs(item.installmentAmount);
      const itemMerchant = normalizedMerchants.get(item.tempId) || '';

      // 1. Real duplicate check: date (±1 day) + value (±R$ 0,01) + same k/N + normalized merchant name
      let hasStrictPeerDuplicate = item.duplicateReason === 'exact';
      if (!hasStrictPeerDuplicate) {
        for (let j = 0; j < importSummary.debitItems.length; j += 1) {
          if (i === j) continue;
          const peer = importSummary.debitItems[j];
          const peerMerchant = normalizedMerchants.get(peer.tempId) || '';
          const sameName = itemMerchant.length > 0 && itemMerchant === peerMerchant;
          const sameAmount = Math.abs(itemAbs - Math.abs(peer.installmentAmount)) <= 0.01;
          const sameInstallment =
            item.currentInstallment === peer.currentInstallment &&
            item.totalInstallments === peer.totalInstallments;
          const closeDate = daysApartISO(item.purchaseDate, peer.purchaseDate) <= 1;
          if (sameName && sameAmount && sameInstallment && closeDate) {
            hasStrictPeerDuplicate = true;
            break;
          }
        }
      }
      if (hasStrictPeerDuplicate) {
        reasons.push('Mesma data + valor + nome');
      }

      // 2. Out-of-cycle installment check
      const purchaseYM = (item.purchaseDate || '').slice(0, 7);
      const invalidInstallment =
        item.currentInstallment < 1 || item.currentInstallment > item.totalInstallments;
      const dateAfterCycle = /^\d{4}-\d{2}$/.test(purchaseYM) && purchaseYM > importCompetencia;
      const singleOldDate =
        item.totalInstallments === 1 &&
        /^\d{4}-\d{2}$/.test(purchaseYM) &&
        purchaseYM < twoMonthsBeforeCycle;
      if (invalidInstallment || dateAfterCycle || singleOldDate) {
        reasons.push('Parcela k/N fora do ciclo');
        outOfCycleCount += 1;
      }

      // 3. Exact match with residual delta
      if (hasDiff && Math.abs(itemAbs - absDiff) <= 0.01) {
        reasons.push('Valor exato do delta');
      }

      if (reasons.length > 0) {
        suspectReasonsByTempId.set(item.tempId, reasons);
      }
    }

    // Layer-by-layer divergence attribution (ONLY populated when |net - totalFaturaAtual| > R$ 0,01)
    const divergenceLayerDetails: Array<{ layer: string; detail: string }> = [];
    if (hasDiff && importSummary.pdfDiff !== null) {
      const summary = importSummary.invoiceSummary;
      const uncheckedDebits = importSummary.debitItems.filter((i) => !i.selected);
      const uncheckedDebitsTotal = Number(
        uncheckedDebits.reduce((acc, i) => acc + i.installmentAmount, 0).toFixed(2)
      );

      if (
        summary?.debitosAtuais !== null &&
        summary?.debitosAtuais !== undefined &&
        Math.abs(importSummary.selectedDebitsTotal - summary.debitosAtuais) > 0.01
      ) {
        const dGap = Number((importSummary.selectedDebitsTotal - summary.debitosAtuais).toFixed(2));
        divergenceLayerDetails.push({
          layer: 'Camada 1 (Débitos)',
          detail: `Débitos selecionados (${formatMoney(importSummary.selectedDebitsTotal, hideValues)}) diferem de Débitos Atuais no Resumo (${formatMoney(summary.debitosAtuais, hideValues)}) em ${dGap > 0 ? '+' : '− '}${formatMoney(Math.abs(dGap), hideValues)}.`,
        });
      } else if (uncheckedDebits.length > 0 && Math.abs(uncheckedDebitsTotal - absDiff) <= 0.05) {
        divergenceLayerDetails.push({
          layer: 'Camada 1 (Débitos)',
          detail: `${uncheckedDebits.length} débito(s) desmarcado(s) (${formatMoney(uncheckedDebitsTotal, hideValues)}) batem com o delta residual.`,
        });
      } else if (suspectReasonsByTempId.size > 0) {
        divergenceLayerDetails.push({
          layer: 'Camada 1 (Débitos)',
          detail: `${suspectReasonsByTempId.size} linha(s) sinalizada(s) em Suspeitos / Duplicidades podem explicar a diferença.`,
        });
      }

      const uncheckedDiscounts = importSummary.recognizedDiscountItems.filter((i) => !i.selected);
      const uncheckedDiscountsTotal = Number(
        uncheckedDiscounts.reduce((acc, i) => acc + i.installmentAmount, 0).toFixed(2)
      );
      if (importSummary.otherCreditsTotal > 0 && Math.abs(importSummary.otherCreditsTotal - absDiff) <= 0.05) {
        divergenceLayerDetails.push({
          layer: 'Camada 2 (Créditos/Descontos)',
          detail: `Créditos/estornos não incluídos (${formatMoney(importSummary.otherCreditsTotal, hideValues)}) coincidem com o delta residual.`,
        });
      } else if (uncheckedDiscountsTotal > 0) {
        divergenceLayerDetails.push({
          layer: 'Camada 2 (Créditos/Descontos)',
          detail: `${uncheckedDiscounts.length} desconto(s) reconhecido(s) desmarcado(s) (${formatMoney(uncheckedDiscountsTotal, hideValues)}).`,
        });
      }

      if (Math.abs(importSummary.uncompensatedCarryover) > 0.01) {
        divergenceLayerDetails.push({
          layer: 'Camada 3 (Compensação)',
          detail: `Saldo Anterior e Pagamento não se anularam exatamente (residual líquido ${importSummary.uncompensatedCarryover > 0 ? '+' : '− '}${formatMoney(Math.abs(importSummary.uncompensatedCarryover), hideValues)}).`,
        });
      } else if (
        summary?.saldoAnterior !== null &&
        summary?.saldoAnterior !== undefined &&
        summary?.creditosPagamentos !== null &&
        summary?.creditosPagamentos !== undefined &&
        Math.abs(summary.saldoAnterior - summary.creditosPagamentos) > 0.01 &&
        !importSummary.compensatedSaldoPagamento
      ) {
        const resGap = Number((summary.saldoAnterior - summary.creditosPagamentos).toFixed(2));
        divergenceLayerDetails.push({
          layer: 'Camada 3 (Compensação)',
          detail: `No Resumo da Fatura, Saldo Anterior (${formatMoney(summary.saldoAnterior, hideValues)}) − Pagamentos/Créditos (${formatMoney(summary.creditosPagamentos, hideValues)}) gera diferença de ${resGap > 0 ? '+' : '− '}${formatMoney(Math.abs(resGap), hideValues)}.`,
        });
      }

      if (outOfCycleCount > 0) {
        divergenceLayerDetails.push({
          layer: 'Camada 4 (Futuros k/N)',
          detail: `${outOfCycleCount} item(ns) com data/parcela k/N fora do ciclo ${importCompetencia} está(ão) somando na Camada 1.`,
        });
      }

      if (divergenceLayerDetails.length === 0) {
        divergenceLayerDetails.push({
          layer: importSummary.pdfDiff > 0 ? 'Camada 1 (Débitos) / Camada 2 (Descontos)' : 'Camada 1 (Débitos)',
          detail:
            importSummary.pdfDiff > 0
              ? 'Total líquido calculado está acima do totalFaturaAtual impresso — revise duplicidades ou lance um abatimento (−).'
              : 'Total líquido calculado está abaixo do totalFaturaAtual impresso — encargos/IOF ou item ausente explicam o delta (+).',
        });
      }
    }

    const creditsMatchHint =
      hasDiff &&
      importSummary.otherCreditsTotal > 0 &&
      Math.abs(importSummary.otherCreditsTotal - absDiff) <= 0.05;
    const saldoAnteriorMatchHint =
      hasDiff &&
      Math.abs(importSummary.uncompensatedCarryover) > 0.01 &&
      Math.abs(Math.abs(importSummary.uncompensatedCarryover) - absDiff) <= 0.05;

    return {
      hasDiff,
      absDiff,
      suspectReasonsByTempId,
      suspectCount: suspectReasonsByTempId.size,
      doubleReadCount: importSummary.doubleReadDiscountItems.length,
      divergenceLayerDetails,
      creditsMatchHint,
      saldoAnteriorMatchHint,
    };
  }, [importSummary, importCompetencia, hideValues]);

  const visiblePreviewDebitItems = useMemo(() => {
    if (!importFilterSuspectsOnly) {
      return importSummary.debitItems;
    }
    return importSummary.debitItems.filter((item) =>
      importDiagnostics.suspectReasonsByTempId.has(item.tempId)
    );
  }, [importFilterSuspectsOnly, importDiagnostics, importSummary.debitItems]);

  const handleFilterClick = (filter: OfficialPaymentFilter) => {
    if (filter === 'Boletos e Pix') {
      onChangePaymentFilter('Boletos e Pix');
      onNavigateTab('compras_custos');
      return;
    }
    onChangePaymentFilter(filter);
    if (filter !== 'Todos') {
      setCardName(filter);
    }
  };

  useEffect(() => {
    if (
      selectedPaymentFilter !== 'Todos' &&
      selectedPaymentFilter !== 'Boletos e Pix'
    ) {
      setCardName(selectedPaymentFilter);
    }
  }, [selectedPaymentFilter]);

  const consumesCeiling = Boolean(activeCatObj?.consumesRestockCeiling);

  return (
    <div className="space-y-4">
      {/* Month selector + Official Payment Filters (hidden when embedded in ComprasCustosTab) */}
      {!embedded && (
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
              <span>Faturas dos Cartões — {formatCompetenciaLong(selectedCompetencia)}</span>
              {cycleLocked && <Lock className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />}
            </h1>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              {restockSummary.hasActiveCeiling ? (
                <>
                  Teto de Reposição disponível:{' '}
                  <strong
                    className={`num-value ${
                      restockSummary.disponivelReposicao < 0
                        ? 'text-[#B91C1C] dark:text-[#EF4444]'
                        : 'text-[#047857] dark:text-[#10B981]'
                    }`}
                  >
                    {formatMoney(restockSummary.disponivelReposicao, hideValues)}
                  </strong>{' '}
                  ({restockSummary.percentUsed}% usado)
                </>
              ) : (
                <>
                  Teto de Reposição:{' '}
                  <strong className="text-[#475569] dark:text-[#94A3B8]">
                    Aguardando checkpoint / teto
                  </strong>
                </>
              )}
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

        {/* Official Payment-Method Filter Bar + Quick "Importar fatura" Button (Master-only) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div
            className="flex items-center gap-1.5 overflow-x-auto scroll-strip pb-0.5 min-w-0"
            role="tablist"
            aria-label="Filtros oficiais de meio de pagamento"
          >
            {OFFICIAL_PAYMENT_FILTERS.filter((f) => isMaster || f !== 'Boletos e Pix').map(
              (filter) => {
                const active = selectedPaymentFilter === filter;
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
              }
            )}
          </div>

          {isMaster && (
            <button
              type="button"
              disabled={cycleLocked}
              onClick={() => {
                if (showImport) {
                  setShowImport(false);
                } else {
                  openInvoiceImporter();
                }
              }}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors disabled:opacity-50 ${
                showImport
                  ? 'bg-[#7C3AED] dark:bg-[#8B5CF6] text-white border-transparent'
                  : 'bg-[#7C3AED]/10 dark:bg-[#8B5CF6]/15 border-[#7C3AED]/35 dark:border-[#8B5CF6]/40 text-[#6D28D9] dark:text-[#C4B5FD] hover:bg-[#7C3AED]/18'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>{showImport ? 'Fechar importador' : 'Importar fatura'}</span>
            </button>
          )}
        </div>
      </div>
      )}

      {/* Discreet Operational Summary — Compromissos do Próximo Ciclo (Usuário / Evandro ONLY) */}
      {!isMaster && (
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h2 className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#3B82F6]" />
              <span>
                Compromissos do Próximo Ciclo ({formatCompetenciaShort(nextCycleOps.nextCompetencia)})
              </span>
            </h2>
            <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
              Margem estimada para compra:{' '}
              {restockSummary.hasActiveCeiling ? (
                <strong
                  className={`num-value ${
                    restockSummary.disponivelReposicao < 0
                      ? 'text-[#B91C1C] dark:text-[#EF4444]'
                      : 'text-[#047857] dark:text-[#10B981]'
                  }`}
                >
                  {formatMoney(restockSummary.disponivelReposicao, hideValues)}
                </strong>
              ) : (
                <strong className="text-[#475569] dark:text-[#94A3B8]">
                  Aguardando definição do Master
                </strong>
              )}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] px-3 py-2 flex items-center justify-between gap-2">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                Parcelas futuras dos cartões ({nextCycleOps.futureCardInstallmentsCount})
              </span>
              <strong className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
                {formatMoney(nextCycleOps.futureCardInstallmentsTotal, hideValues)}
              </strong>
            </div>
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] px-3 py-2 flex items-center justify-between gap-2">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                Recorrentes mensais previstos ({nextCycleOps.nextCycleRecurringCount})
              </span>
              <strong className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
                {formatMoney(nextCycleOps.nextCycleRecurringTotal, hideValues)}
              </strong>
            </div>
          </div>
        </section>
      )}

      {/* Grouped Cards Strip & 3-Bucket Strip (hidden when embedded because CycleCardsStrip lives above the chart in ComprasCustosTab) */}
      {!embedded && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {activeCards.slice(0, 3).map((card) => {
              const stat = cardTotals.get(card.name) || {
                total: 0,
                grossDebits: 0,
                discountsCredits: 0,
                interChargesPendingTotal: 0,
                paid: 0,
                count: 0,
              };
              const active = selectedPaymentFilter === card.name;
              const isEvandro = card.name === 'Cartão Evandro';
              const isInter = card.name === 'Banco Inter';
              const dotColor =
                card.name === 'Cartão Atacadão'
                  ? 'bg-[#059669] dark:bg-[#34D399]'
                  : card.name === 'Banco Inter'
                    ? 'bg-[#D97706] dark:bg-[#FB923C]'
                    : 'bg-[#0284C7] dark:bg-[#38BDF8]';
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() =>
                    onChangePaymentFilter(
                      active ? 'Todos' : (card.name as OfficialPaymentFilter)
                    )
                  }
                  className={`text-left bg-white dark:bg-[#1E293B] border rounded-2xl p-3.5 transition-colors flex flex-col justify-between ${
                    active
                      ? 'border-[#2563EB] dark:border-[#60A5FA] bg-[#EFF6FF]/60 dark:bg-[#1E3A5F]/50 ring-1 ring-[#2563EB]/25'
                      : 'border-[#E2E8F0] dark:border-[#2A384C] hover:border-[#94A3B8] dark:hover:border-[#475569]'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                        <span className="truncate">{card.name}</span>
                      </span>
                      <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] shrink-0">
                        Fecha dia {card.closingDay}
                      </span>
                    </div>
                    <div className="space-y-0.5 text-[11px] pt-0.5">
                      <div className="flex items-center justify-between gap-2 text-[#475569] dark:text-[#94A3B8]">
                        <span>Valor da Fatura</span>
                        <span className="font-semibold num-value text-[#0F172A] dark:text-[#E2E8F0]">
                          {formatMoney(stat.grossDebits, hideValues)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[#475569] dark:text-[#94A3B8]">
                        <span>Descontos / Abatimentos</span>
                        <span
                          className={`font-semibold num-value ${
                            stat.discountsCredits > 0
                              ? 'text-[#047857] dark:text-[#34D399]'
                              : 'text-[#64748B]'
                          }`}
                        >
                          {stat.discountsCredits > 0
                            ? `− ${formatMoney(stat.discountsCredits, hideValues)}`
                            : formatMoney(0, hideValues)}
                        </span>
                      </div>
                    </div>
                    <div className="pt-1 border-t border-[#E2E8F0] dark:border-[#2A384C] flex items-baseline justify-between gap-2">
                      <span className="text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        Valor Final
                      </span>
                      <p className="text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(stat.total, hideValues)}
                      </p>
                    </div>
                    <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                      {stat.count} lançamento(s) · Vence dia {card.dueDay}
                    </p>
                  </div>
                  {isInter && stat.interChargesPendingTotal > 0 && (
                    <p className="mt-2 pt-1.5 border-t border-[#E2E8F0] dark:border-[#2A384C] text-[10px] leading-snug text-[#475569] dark:text-[#94A3B8]">
                      Encargos (Rotativo/IOF) ou pendente anterior separados de Compras de Reposição:{' '}
                      <strong className="num-value text-[#0F172A] dark:text-[#E2E8F0]">
                        {formatMoney(stat.interChargesPendingTotal, hideValues)}
                      </strong>
                      .
                    </p>
                  )}
                  {isEvandro && (
                    <p className="mt-2 pt-1.5 border-t border-[#E2E8F0] dark:border-[#2A384C] text-[10px] leading-snug text-[#92400E] dark:text-[#FCD34D]">
                      Adiantamentos/acertos de sócio ficam fora do Custo Operacional antes do 70/30
                      {evandroAdvancesOnCard > 0
                        ? ` (à parte: ${formatMoney(evandroAdvancesOnCard, hideValues)})`
                        : ''}.
                    </p>
                  )}
                </button>
              );
            })}

            {/* Final Summary Card: Total Cartões (Líquido) */}
            <button
              type="button"
              onClick={() => onChangePaymentFilter('Todos')}
              className={`text-left rounded-2xl border p-3.5 transition-colors flex flex-col justify-between ${
                selectedPaymentFilter === 'Todos'
                  ? 'bg-[#EFF6FF] dark:bg-[#1E3A5F]/65 border-[#2563EB]/55 dark:border-[#60A5FA]/60'
                  : 'bg-[#F8FAFC] dark:bg-[#1E293B] border-[#2563EB]/30 dark:border-[#2A384C] hover:border-[#2563EB]/60'
              }`}
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D4ED8] dark:text-[#93C5FD]">
                    <span className="w-2 h-2 rounded-full bg-[#2563EB] dark:bg-[#60A5FA] shrink-0" />
                    <span>Total Cartões (Líquido)</span>
                  </span>
                  <span className="text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Soma do ciclo
                  </span>
                </div>
                <div className="space-y-0.5 text-[11px] pt-0.5">
                  <div className="flex items-center justify-between gap-2 text-[#475569] dark:text-[#94A3B8]">
                    <span>Débitos brutos</span>
                    <span className="font-semibold num-value text-[#0F172A] dark:text-[#E2E8F0]">
                      {formatMoney(allCardsGross, hideValues)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[#475569] dark:text-[#94A3B8]">
                    <span>Descontos / Créditos</span>
                    <span
                      className={`font-semibold num-value ${
                        allCardsDiscounts > 0
                          ? 'text-[#047857] dark:text-[#34D399]'
                          : 'text-[#64748B]'
                      }`}
                    >
                      {allCardsDiscounts > 0
                        ? `− ${formatMoney(allCardsDiscounts, hideValues)}`
                        : formatMoney(0, hideValues)}
                    </span>
                  </div>
                </div>
                <div className="pt-1 border-t border-[#2563EB]/15 dark:border-[#60A5FA]/20 flex items-baseline justify-between gap-2">
                  <span className="text-[11px] font-bold text-[#1D4ED8] dark:text-[#93C5FD]">
                    Líquido ciclo
                  </span>
                  <p className="text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(allCardsTotal, hideValues)}
                  </p>
                </div>
                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                  {allCardsCount} item(ns) · Atacadão + Inter + Evandro
                </p>
              </div>
              <p className="mt-2 pt-1.5 border-t border-[#2563EB]/15 dark:border-[#60A5FA]/20 text-[10px] font-medium text-[#1D4ED8] dark:text-[#93C5FD]">
                {selectedPaymentFilter !== 'Todos'
                  ? 'Clique para ver todos os cartões'
                  : 'Alimenta o custo operacional do ciclo'}
              </p>
            </button>
          </div>

          {/* 3-Bucket Separation Strip (Standalone view only) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <div className="bg-white dark:bg-[#141B29] border border-[#047857]/30 dark:border-[#10B981]/30 rounded-2xl p-3">
              <p className="text-[11px] font-bold text-[#047857] dark:text-[#34D399]">
                1. Fatura Fechada no Ciclo
              </p>
              <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(cardBuckets.closedInvoicesTotal, hideValues)}
              </p>
              <p className="text-[10px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                {cardBuckets.closedInvoicesCount} fatura(s) fechada(s) · entra no caixa realizado
              </p>
            </div>
            <div className="bg-white dark:bg-[#141B29] border border-[#0057B8]/25 dark:border-[#3B82F6]/30 rounded-2xl p-3">
              <p className="text-[11px] font-bold text-[#0057B8] dark:text-[#60A5FA]">
                2. Parcelas (k/N) & Avulsos Ativos
              </p>
              <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(cardBuckets.activeInstallmentsTotal, hideValues)}
              </p>
              <p className="text-[10px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                {cardBuckets.activeInstallmentsCount} ativo(s)
                {cardBuckets.linkedCount > 0
                  ? ` · ${cardBuckets.linkedCount} conciliado(s) na fatura (${formatMoney(cardBuckets.linkedTotal, hideValues)}, fora da soma)`
                  : ' · sem sobreposição'}
              </p>
            </div>
            <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3">
              <p className="text-[11px] font-bold text-[#475569] dark:text-[#CBD5E1]">
                3. Projeção Futura ({formatCompetenciaShort(nextCycleOps.nextCompetencia)}+)
              </p>
              <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(nextCycleOps.futureCardInstallmentsTotal, hideValues)}
              </p>
              <p className="text-[10px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                {nextCycleOps.futureCardInstallmentsCount} parcela(s) k/N previstas no próximo ciclo
              </p>
            </div>
          </div>
        </>
      )}

      {/* 1-Click Automatic Reconciliation Banner: "Conciliar Fatura com Parcelas" */}
      {isMaster && !cycleLocked && reconciliationCandidates.length > 0 && onReconcileInvoice && (
        <div className="space-y-2">
          {reconciliationCandidates.map((cand) => (
            <div
              key={`${cand.invoiceTx.id}`}
              className="rounded-2xl bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border border-[#B45309]/40 dark:border-[#F59E0B]/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-0.5 text-xs min-w-0">
                <p className="font-bold text-[#92400E] dark:text-[#FCD34D] flex items-center gap-1.5">
                  <Link2 className="w-4 h-4 shrink-0" />
                  <span>
                    Conciliação Anti-Duplicidade ({cand.cardName})
                  </span>
                </p>
                <p className="text-[#78350F] dark:text-[#FDE68A]">
                  Detectamos <strong>{cand.unlinkedItems.length} parcela(s)/item(ns) projetado(s)</strong> para este cartão neste ciclo (
                  <strong className="num-value">{formatMoney(cand.unlinkedSum, hideValues)}</strong>). Deseja vinculá-las à fatura fechada{' '}
                  <strong>"{cand.invoiceTx.description}"</strong> (
                  <span className="num-value">{formatMoney(cand.invoiceTx.amount, hideValues)}</span>) para não duplicar?
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onReconcileInvoice(
                    cand.invoiceTx.id,
                    cand.unlinkedItems.map((i) => i.id)
                  )
                }
                className="min-h-[40px] px-3.5 rounded-xl bg-[#B45309] hover:bg-[#92400E] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Conciliar Fatura com Parcelas</span>
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Full-width Lançamentos (when embedded) + Slide-over Lateral Drawer for Fast Launch & Invoice Import */}
      <div className={embedded ? 'space-y-4' : 'grid grid-cols-1 lg:grid-cols-12 gap-4 items-start'}>
        {/* Fast Card Purchase Form / Invoice Importer — Slide-over Drawer when embedded */}
        {(!embedded || launchDrawerOpen) && (
          <div
            className={
              embedded
                ? 'fixed inset-0 z-[75] flex justify-end bg-slate-950/60 backdrop-blur-xs'
                : 'lg:col-span-5'
            }
            onClick={embedded ? () => setLaunchDrawerOpen(false) : undefined}
          >
            <section
              ref={importSectionRef}
              onClick={embedded ? (e) => e.stopPropagation() : undefined}
              className={
                embedded
                  ? 'w-full max-w-xl h-full overflow-y-auto bg-white dark:bg-[#1E293B] border-l border-[#E2E8F0] dark:border-[#2A384C] p-5 space-y-3.5 shadow-2xl'
                  : 'bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3.5 scroll-mt-20'
              }
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                  <span>{showImport ? 'Importar Fatura do Cartão' : 'Lançar Compra no Cartão'}</span>
                </h2>
                <div className="flex items-center gap-2">
                  {isMaster && (
                    <button
                      type="button"
                      onClick={() => setShowImport((v) => !v)}
                      className="text-xs font-semibold text-[#0057B8] dark:text-[#60A5FA] inline-flex items-center gap-1 hover:underline"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>{showImport ? 'Voltar p/ manual' : 'Importar fatura'}</span>
                    </button>
                  )}
                  {embedded && (
                    <button
                      type="button"
                      onClick={() => setLaunchDrawerOpen(false)}
                      aria-label="Fechar painel lateral"
                      className="min-h-[34px] min-w-[34px] rounded-xl flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:bg-[#F1F5F9] dark:hover:bg-[#0F172A]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

          {cycleLocked && (
            <div className="p-3 rounded-xl bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/15 text-xs font-semibold text-[#B45309] dark:text-[#FCD34D] flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                Ciclo fechado: lançamentos, edições e exclusões bloqueados. Use "Reabrir para
                ajuste" no Fechamento (com motivo).
              </span>
            </div>
          )}

          {/* Optional Master Invoice Importer (PDF + XLSX + CSV + Texto) */}
          {isMaster && showImport ? (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-bold text-[#475569] dark:text-[#94A3B8]">
                    Cartão da fatura
                  </span>
                  <select
                    value={importCard}
                    onChange={(e) => setImportCard(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {activeCards.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-bold text-[#475569] dark:text-[#94A3B8]">
                    Ciclo da fatura
                  </span>
                  <input
                    type="month"
                    value={importCompetencia}
                    onChange={(e) => handleChangeImportCompetencia(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>
                <div className="flex items-end">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.xlsx,.xls,.csv,.txt"
                    onChange={(e) => void handleUploadInvoiceFile(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#0057B8]/40 dark:border-[#3B82F6]/40 bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 text-xs font-bold text-[#0057B8] dark:text-[#3B82F6] inline-flex items-center justify-center gap-1.5 hover:bg-[#0057B8]/15"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>PDF / XLSX / CSV</span>
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Aceita <strong>.pdf</strong>, <strong>.xlsx</strong> (cabeçalhos{' '}
                <span className="font-mono text-[10px]">
                  Cartao, Vencimento_Fatura, Data, Descricao, Parcela, Valor_RS, Tipo
                </span>
                ) e <strong>.csv</strong>. Duplicatas validadas por{' '}
                <strong>Cartão + Data + Valor + Parcela</strong>.
              </p>

              <textarea
                rows={3}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder="Ou cole aqui as linhas de lançamentos da fatura Atacadão, Banco Inter ou Evandro..."
                className="w-full p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
              />

              <button
                type="button"
                onClick={handleParseInvoiceText}
                className="w-full min-h-[42px] rounded-xl bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] text-xs font-semibold"
              >
                Extrair lançamentos do texto
              </button>

              {/* Diagnostics Banner (columns detected / scanned PDF alert) */}
              {parseResult && (
                <div
                  className={`rounded-xl p-3 border text-xs space-y-1 ${
                    parseResult.isScannedPdfWarning
                      ? 'bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border-[#B45309]/40 text-[#92400E] dark:text-[#FCD34D]'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {parseResult.isScannedPdfWarning && (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309] dark:text-[#F59E0B]" />
                    )}
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                        Diagnóstico ({(parseResult.sourceFormat || 'text').toUpperCase()})
                        {parseResult.sectionUsed ? ` · ${parseResult.sectionUsed}` : ''}
                      </p>
                      <p className="text-[11px]">{parseResult.diagnosticsMessage}</p>
                      {parseResult.detectedColumns && parseResult.detectedColumns.length > 0 && (
                        <p className="text-[10px]">
                          Colunas encontradas: {parseResult.detectedColumns.join(' · ')}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {parsedItems.length > 0 && (
                <div
                  className="fixed inset-0 z-[78] flex items-center justify-center bg-slate-950/60 p-3 sm:p-5 backdrop-blur-xs"
                  role="dialog"
                  aria-modal="true"
                  aria-label="Prévia de Importação da Fatura"
                >
                  <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] shadow-2xl">
                    {/* Modal Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0F172A] px-5 py-4">
                      <div>
                        <h3 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                          <FileSpreadsheet className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                          <span>
                            Conferência da Fatura — {importCard} ({formatCompetenciaLong(importCompetencia)})
                          </span>
                        </h3>
                        <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                          Origem: {(parseResult?.sourceFormat || 'text').toUpperCase()}
                          {parseResult?.detectedSheets && parseResult.detectedSheets.length > 0
                            ? ` · Abas lidas: ${parseResult.detectedSheets.join(', ')}`
                            : ''}
                          {' · '}Projeções k/N calculadas a partir de <strong>{importCompetencia}</strong>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#475569] dark:text-[#94A3B8]">
                          <span>Ciclo:</span>
                          <input
                            type="month"
                            value={importCompetencia}
                            onChange={(e) => handleChangeImportCompetencia(e.target.value)}
                            className="min-h-[34px] px-2 rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={handleExportCleanCsv}
                          className="min-h-[34px] px-3 rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] inline-flex items-center gap-1.5 text-xs font-semibold text-[#0057B8] dark:text-[#60A5FA] hover:bg-[#F4F6F8]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>CSV limpo</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setParsedItems([]);
                            setParseResult(null);
                            resetPreviewAuxiliaryState();
                          }}
                          aria-label="Fechar prévia"
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#475569] hover:bg-[#E2E8F0]/60 dark:hover:bg-[#1E293B]"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Strict Resumo da Fatura Breakdown (extracted separately from PDF/XLSX) */}
                    {importSummary.invoiceSummary &&
                      (importSummary.invoiceSummary.saldoAnterior !== null ||
                        importSummary.invoiceSummary.creditosPagamentos !== null ||
                        importSummary.invoiceSummary.debitosAtuais !== null ||
                        importSummary.invoiceSummary.totalFaturaAtual !== null ||
                        importSummary.invoiceSummary.saldosFuturosBRL !== null) && (
                        <div className="px-5 py-2 border-b border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17]/80 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                          <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                            Resumo lido da fatura:
                          </span>
                          {importSummary.invoiceSummary.saldoAnterior !== null && (
                            <span>
                              Saldo Anterior:{' '}
                              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                                {formatMoney(importSummary.invoiceSummary.saldoAnterior, hideValues)}
                              </strong>
                            </span>
                          )}
                          {importSummary.invoiceSummary.creditosPagamentos !== null && (
                            <span>
                              Créditos/Pagamentos:{' '}
                              <strong className="num-value text-[#047857] dark:text-[#34D399]">
                                − {formatMoney(importSummary.invoiceSummary.creditosPagamentos, hideValues)}
                              </strong>
                            </span>
                          )}
                          {importSummary.invoiceSummary.debitosAtuais !== null && (
                            <span>
                              Débitos Atuais:{' '}
                              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                                {formatMoney(importSummary.invoiceSummary.debitosAtuais, hideValues)}
                              </strong>
                            </span>
                          )}
                          {importSummary.invoiceSummary.totalFaturaAtual !== null && (
                            <span>
                              Total Fatura Atual:{' '}
                              <strong className="num-value text-[#0057B8] dark:text-[#60A5FA]">
                                {formatMoney(importSummary.invoiceSummary.totalFaturaAtual, hideValues)}
                              </strong>
                            </span>
                          )}
                          {importSummary.invoiceSummary.saldosFuturosBRL !== null && (
                            <span>
                              Saldos Futuros (PDF):{' '}
                              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                                {formatMoney(importSummary.invoiceSummary.saldosFuturosBRL, hideValues)}
                              </strong>
                            </span>
                          )}
                        </div>
                      )}

                    {/* Top Compact Card Summary (Valor da Fatura / Descontos / Valor Final) + Official Total & Delta */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 border-b border-[#E2E8F0] dark:border-[#243044] px-5 py-3.5 bg-white dark:bg-[#141B29]">
                      <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                            {importCard} · Prévia
                          </span>
                          <span className="text-[10px] text-[#475569] dark:text-[#94A3B8] shrink-0">
                            {importSummary.effectiveImportedCount} item(ns)
                          </span>
                        </div>
                        <div className="space-y-0.5 text-[11px]">
                          <div className="flex items-center justify-between gap-2 text-[#475569] dark:text-[#94A3B8]">
                            <span>Valor da Fatura (Débitos)</span>
                            <span className="font-semibold num-value text-[#0F172A] dark:text-[#E2E8F0]">
                              {formatMoney(importSummary.selectedDebitsTotal, hideValues)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[#475569] dark:text-[#94A3B8]">
                            <span>Descontos / Abatimentos</span>
                            <span
                              className={`font-semibold num-value ${
                                importSummary.recognizedDiscountsTotal > 0
                                  ? 'text-[#047857] dark:text-[#34D399]'
                                  : 'text-[#64748B]'
                              }`}
                            >
                              {importSummary.recognizedDiscountsTotal > 0
                                ? `− ${formatMoney(importSummary.recognizedDiscountsTotal, hideValues)}`
                                : formatMoney(0, hideValues)}
                            </span>
                          </div>
                        </div>
                        <div className="pt-1 border-t border-[#E2E8F0] dark:border-[#243044] flex items-baseline justify-between gap-2">
                          <span className="text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                            Valor Final (Líquido)
                          </span>
                          <span className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                            {formatMoney(importSummary.netCalculatedAfterDiscounts, hideValues)}
                          </span>
                        </div>
                        {importCard === 'Banco Inter' &&
                          ((importSummary.interPendingPreviousBRL || 0) > 0 ||
                            importSummary.interChargesTotal > 0) && (
                            <p className="text-[10px] leading-snug text-[#475569] dark:text-[#94A3B8] pt-0.5">
                              Separado de Compras de Reposição:{' '}
                              {(importSummary.interPendingPreviousBRL || 0) > 0
                                ? `Pendente mês anterior ${formatMoney(importSummary.interPendingPreviousBRL || 0, hideValues)}`
                                : ''}
                              {(importSummary.interPendingPreviousBRL || 0) > 0 &&
                              importSummary.interChargesTotal > 0
                                ? ' · '
                                : ''}
                              {importSummary.interChargesTotal > 0
                                ? `Encargos (Rotativo/IOF) ${formatMoney(importSummary.interChargesTotal, hideValues)}`
                                : ''}
                            </p>
                          )}
                      </div>

                      <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 flex flex-col justify-between">
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                              Total Impresso na Fatura
                            </p>
                            <span
                              title={`Origem do total oficial: ${importSummary.totalSourceLabel}. Usa exclusivamente totalFaturaAtual (nunca saldoAnterior nem pagamento mínimo).`}
                              className="px-1.5 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#1E3A8A]/30 border border-[#0057B8]/25 text-[10px] font-bold text-[#0057B8] dark:text-[#93C5FD] cursor-help"
                            >
                              Origem do total: {importSummary.totalSourceLabel}
                            </span>
                          </div>
                          <p className="text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-1">
                            {importSummary.pdfTotal !== null
                              ? formatMoney(importSummary.pdfTotal, hideValues)
                              : 'Não informado'}
                          </p>
                        </div>
                        <p className="text-[10px] text-[#64748B] dark:text-[#94A3B8] mt-1">
                          Referência oficial: Total da Fatura Atual (exclui Saldo Anterior)
                        </p>
                      </div>

                      <div
                        className={`rounded-xl border p-3 flex flex-col justify-between ${
                          importSummary.pdfDiff === null
                            ? 'border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17]'
                            : Math.abs(importSummary.pdfDiff) <= 0.01
                              ? 'border-[#047857]/35 bg-[#ECFDF5] dark:bg-[#10B981]/12'
                              : 'border-[#B45309]/45 bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/15'
                        }`}
                      >
                        <div>
                          <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                            Delta residual após descontos conhecidos
                          </p>
                          <p
                            className={`text-lg font-extrabold num-value mt-1 ${
                              importSummary.pdfDiff === null
                                ? 'text-[#64748B]'
                                : Math.abs(importSummary.pdfDiff) <= 0.01
                                  ? 'text-[#047857] dark:text-[#10B981]'
                                  : 'text-[#B45309] dark:text-[#F59E0B]'
                            }`}
                          >
                            {importSummary.pdfDiff === null
                              ? '—'
                              : Math.abs(importSummary.pdfDiff) <= 0.01
                                ? 'R$ 0,00 · Bate'
                                : `${importSummary.pdfDiff > 0 ? '+' : '− '}${formatMoney(Math.abs(importSummary.pdfDiff), hideValues)}`}
                          </p>
                        </div>
                        <p className="text-[10px] text-[#64748B] dark:text-[#94A3B8] mt-1">
                          {importSummary.recognizedDiscountsTotal > 0
                            ? 'Descontos/abatimentos não inflam o teto de reposição'
                            : 'Soma literal do descritivo vs. Total da Fatura Atual'}
                        </p>
                      </div>
                    </div>

                    {/* Divergence Diagnostics / Mandatory Backup Gate / Adjustment Composer / Manual-Match Warnings */}
                    <div className="px-5 pt-3 space-y-2">
                      {pendingTotalChangeAction && (
                        <div className="rounded-xl border border-[#0057B8]/40 bg-[#EFF6FF] dark:bg-[#1E3A8A]/25 px-3.5 py-2.5 text-xs text-[#1E3A8A] dark:text-[#BFDBFE] flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#0057B8] dark:text-[#60A5FA]" />
                            <div>
                              <p className="font-bold">
                                Snapshot obrigatório na pasta Backups antes de alterar o total
                              </p>
                              <p className="text-[11px] mt-0.5">
                                Ação pendente: <strong>{pendingTotalChangeAction.label}</strong>. Salve o snapshot de segurança em <strong>Backups</strong> para prosseguir.
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={handleCapturePreviewBackupAndProceed}
                              className="px-3 py-1.5 rounded-lg bg-[#0057B8] hover:bg-[#004694] text-white text-[11px] font-bold"
                            >
                              Salvar Snapshot (Backups) e aplicar
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingTotalChangeAction(null)}
                              className="px-2.5 py-1.5 rounded-lg border border-[#93C5FD] dark:border-[#3B82F6]/40 text-[11px] font-semibold"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}

                      {importDiagnostics.hasDiff && importSummary.pdfDiff !== null && (
                        <div className="rounded-xl border border-[#B45309]/40 bg-[#FEF3C7]/80 dark:bg-[#F59E0B]/15 px-3.5 py-2.5 text-xs text-[#92400E] dark:text-[#FCD34D] space-y-2">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0 flex-1">
                              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                              <div className="space-y-1">
                                <p className="font-bold">
                                  Delta residual após descontos conhecidos (
                                  {importSummary.pdfDiff > 0 ? '+' : '− '}
                                  {formatMoney(importDiagnostics.absDiff, hideValues)}) — Origem por camada:
                                </p>
                                <ul className="space-y-0.5 text-[11px]">
                                  {importDiagnostics.divergenceLayerDetails.map((d, idx) => (
                                    <li key={`${d.layer}-${idx}`}>
                                      <strong>{d.layer}:</strong> {d.detail}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setImportFilterSuspectsOnly((v) => !v)}
                                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold border transition-colors ${
                                  importFilterSuspectsOnly
                                    ? 'bg-[#0F172A] text-white border-transparent dark:bg-[#F8FAFC] dark:text-[#0F172A]'
                                    : 'bg-white/90 dark:bg-[#141B29] text-[#92400E] dark:text-[#FCD34D] border-[#B45309]/40 hover:bg-white'
                                }`}
                              >
                                <Search className="w-3.5 h-3.5" />
                                <span>
                                  Suspeitos / Duplicidades ({importDiagnostics.suspectCount})
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={handleOpenAdjustmentComposer}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#B45309] text-white px-2.5 py-1.5 text-[11px] font-bold hover:bg-[#92400E]"
                              >
                                <span>
                                  + Adicionar Ajuste / Encargos (
                                  {importSummary.pdfDiff > 0 ? '− ' : ''}
                                  {formatMoney(importDiagnostics.absDiff, hideValues)})
                                </span>
                              </button>
                            </div>
                          </div>

                          {showAdjustmentComposer && (
                            <form
                              onSubmit={handleConfirmAddAdjustment}
                              className="pt-2 border-t border-[#B45309]/25 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
                            >
                              <div className="sm:col-span-5">
                                <label className="block text-[10px] font-bold uppercase tracking-wider mb-0.5">
                                  Descrição (fora de Compras de Reposição)
                                </label>
                                <input
                                  type="text"
                                  value={adjDescription}
                                  onChange={(e) => setAdjDescription(e.target.value)}
                                  className="w-full min-h-[34px] px-2.5 rounded-lg border border-[#B45309]/40 bg-white dark:bg-[#141B29] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                                  placeholder="Ex.: Ajuste/Abatimento ou Encargos Fatura"
                                />
                              </div>
                              <div className="sm:col-span-3">
                                <label className="block text-[10px] font-bold uppercase tracking-wider mb-0.5">
                                  Tipo do Ajuste
                                </label>
                                <select
                                  value={adjKind}
                                  onChange={(e) =>
                                    setAdjKind(e.target.value as 'encargo' | 'abatimento')
                                  }
                                  className="w-full min-h-[34px] px-2 rounded-lg border border-[#B45309]/40 bg-white dark:bg-[#141B29] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                                >
                                  <option value="encargo">Encargo / Taxa (+)</option>
                                  <option value="abatimento">Abatimento / Estorno (−)</option>
                                </select>
                              </div>
                              <div className="sm:col-span-2">
                                <label className="block text-[10px] font-bold uppercase tracking-wider mb-0.5">
                                  Valor (R$)
                                </label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={adjAmountInput}
                                  onChange={(e) => setAdjAmountInput(e.target.value)}
                                  className="w-full min-h-[34px] px-2.5 rounded-lg border border-[#B45309]/40 bg-white dark:bg-[#141B29] text-xs font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                                  placeholder="0,00"
                                />
                              </div>
                              <div className="sm:col-span-2 flex items-center gap-1.5">
                                <button
                                  type="submit"
                                  className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-[#047857] hover:bg-[#065F46] text-white text-[11px] font-bold"
                                >
                                  Incluir
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setShowAdjustmentComposer(false)}
                                  className="min-h-[34px] px-2 rounded-lg border border-[#B45309]/35 bg-white/80 dark:bg-[#141B29] text-[11px] font-semibold"
                                >
                                  ×
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      )}
                      {importSummary.unresolvedManualCount > 0 && (
                        <div className="rounded-xl border border-[#7C3AED]/40 bg-[#7C3AED]/8 dark:bg-[#8B5CF6]/15 px-3.5 py-2.5 text-xs text-[#5B21B6] dark:text-[#DDD6FE] flex items-start gap-2">
                          <Link2 className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>
                            <strong>
                              {importSummary.unresolvedManualCount} possível(is) match(es) manual(is)
                            </strong>{' '}
                            encontrado(s): escolha abaixo se deseja <strong>Vincular à fatura</strong>,{' '}
                            <strong>Manter separado</strong> ou <strong>Ignorar</strong>. Nenhum
                            lançamento manual é sobrescrito automaticamente.
                          </span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] font-bold text-[11px]">
                            Novos: {importSummary.newCount}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[#F1F5F9] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1] font-bold text-[11px]">
                            Já existem: {importSummary.duplicateCount}
                          </span>
                          {importSummary.manualMatchCount > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-[#EDE9FE] dark:bg-[#8B5CF6]/20 text-[#6D28D9] dark:text-[#C4B5FD] font-bold text-[11px]">
                              Possível match manual: {importSummary.manualMatchCount}
                            </span>
                          )}
                          {importDiagnostics.suspectCount > 0 && !importDiagnostics.hasDiff && (
                            <button
                              type="button"
                              onClick={() => setImportFilterSuspectsOnly((v) => !v)}
                              className={`px-2 py-0.5 rounded-md font-bold text-[11px] border ${
                                importFilterSuspectsOnly
                                  ? 'bg-[#0F172A] text-white border-transparent dark:bg-[#F8FAFC] dark:text-[#0F172A]'
                                  : 'bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D] border-[#B45309]/30'
                              }`}
                            >
                              Suspeitos / Duplicidades ({importDiagnostics.suspectCount})
                            </button>
                          )}
                          {previewBackupDoneAt && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] font-semibold text-[11px]">
                              <ShieldCheck className="w-3 h-3" />
                              <span>Backup salvo ({previewBackupDoneAt})</span>
                            </span>
                          )}
                          {importFilterSuspectsOnly && (
                            <button
                              type="button"
                              onClick={() => setImportFilterSuspectsOnly(false)}
                              className="px-2 py-0.5 rounded-md bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D] font-bold text-[11px] hover:underline"
                            >
                              Filtro: Suspeitos / Duplicidades · Mostrar todos ({importSummary.debitItems.length})
                            </button>
                          )}
                        </div>
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#475569] dark:text-[#94A3B8] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={includeCurrentLine}
                            onChange={(e) => setIncludeCurrentLine(e.target.checked)}
                            className="accent-[#0057B8]"
                          />
                          <span>Incluir parcela atual do ciclo (além das futuras k+1..N)</span>
                        </label>
                      </div>
                    </div>

                    {/* Scrollable 4-Layer Pipeline */}
                    <div className="flex-1 overflow-y-auto px-5 py-3 space-y-4">
                      {/* Camada 1: Débitos do Ciclo */}
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#F8FAFC]">
                            Camada 1 — Débitos do Ciclo ({importSummary.selectedDebitsCount}/{importSummary.debitItems.length})
                          </p>
                          <span className="text-xs font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                            {formatMoney(importSummary.selectedDebitsTotal, hideValues)}
                          </span>
                        </div>
                      <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#E2E8F0] dark:border-[#243044] rounded-xl overflow-hidden">
                        {visiblePreviewDebitItems.length === 0 && (
                          <div className="px-4 py-6 text-center text-xs text-[#64748B] dark:text-[#94A3B8] space-y-2">
                            <p>Nenhuma linha sinalizada no filtro Suspeitos / Duplicidades.</p>
                            <button
                              type="button"
                              onClick={() => setImportFilterSuspectsOnly(false)}
                              className="px-3 py-1 rounded-lg bg-[#0057B8] text-white text-[11px] font-bold"
                            >
                              Mostrar todos os lançamentos ({importSummary.debitItems.length})
                            </button>
                          </div>
                        )}
                        {visiblePreviewDebitItems.map((item) => {
                          const isManualMatch =
                            item.importClassification === 'possivel_match_manual';
                          const suspectReasons =
                            importDiagnostics.suspectReasonsByTempId.get(item.tempId) || [];
                          const isSuspect = suspectReasons.length > 0;
                          const isEditingRow = editingPreviewItemId === item.tempId;
                          const isRemovingRow = removingPreviewItemId === item.tempId;
                          return (
                            <div
                              key={item.tempId}
                              className={`px-3.5 py-2.5 flex flex-col gap-2 text-xs ${
                                isSuspect
                                  ? 'border-l-4 border-l-[#D97706] dark:border-l-[#F59E0B] bg-[#FEF3C7]/25 dark:bg-[#F59E0B]/8'
                                  : isManualMatch
                                    ? 'bg-[#7C3AED]/5 dark:bg-[#8B5CF6]/10'
                                    : item.isDuplicate || !item.selected
                                      ? 'bg-[#F8FAFC] dark:bg-[#0B0F17]/70 opacity-75'
                                      : 'bg-white dark:bg-[#141B29]'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    className="mt-0.5 accent-[#0057B8]"
                                    checked={item.selected}
                                    onChange={(e) => {
                                      const nextChecked = e.target.checked;
                                      const applyToggle = () =>
                                        setParsedItems((prev) =>
                                          prev.map((p) =>
                                            p.tempId === item.tempId
                                              ? {
                                                  ...p,
                                                  selected: nextChecked,
                                                  forceImportDuplicate:
                                                    p.isDuplicate && nextChecked
                                                      ? true
                                                      : p.forceImportDuplicate,
                                                }
                                              : p
                                          )
                                        );
                                      if (!nextChecked && item.selected) {
                                        runWithPreviewBackupGate(
                                          `Desmarcar "${item.description}"`,
                                          applyToggle
                                        );
                                      } else {
                                        applyToggle();
                                      }
                                    }}
                                  />
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p
                                        className={`font-bold truncate ${
                                          item.selected
                                            ? 'text-[#0F172A] dark:text-[#F8FAFC]'
                                            : 'text-[#64748B] line-through'
                                        }`}
                                      >
                                        {item.description}
                                      </p>
                                      {item.cardMask && (
                                        <span className="px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] border border-[#CBD5E1]/70 dark:border-[#334155] text-[#475569] dark:text-[#CBD5E1] text-[10px] font-mono font-semibold">
                                          {item.cardMask}
                                        </span>
                                      )}
                                      {item.importClassification === 'novo' && (
                                        <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] text-[10px] font-bold">
                                          Novo (adicionar)
                                        </span>
                                      )}
                                      {item.importClassification === 'ja_existe' && (
                                        <span className="px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D] text-[10px] font-bold">
                                          Já existe (não duplicar)
                                        </span>
                                      )}
                                      {isManualMatch && (
                                        <span className="px-1.5 py-0.5 rounded bg-[#EDE9FE] dark:bg-[#8B5CF6]/25 text-[#6D28D9] dark:text-[#DDD6FE] text-[10px] font-bold">
                                          Possível match manual
                                        </span>
                                      )}
                                      {item.expenseCategory === 'Impostos, Taxas e Bancos' &&
                                        item.category === 'encargo' && (
                                          <span className="px-1.5 py-0.5 rounded bg-[#E0F2FE] dark:bg-[#0284C7]/20 text-[#0369A1] dark:text-[#7DD3FC] text-[10px] font-bold">
                                            Encargo / Ajuste (fora Reposição)
                                          </span>
                                        )}
                                      {suspectReasons.map((reason) => (
                                        <span
                                          key={reason}
                                          className="px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/25 text-[#92400E] dark:text-[#FCD34D] text-[10px] font-bold"
                                        >
                                          {reason}
                                        </span>
                                      ))}
                                    </div>
                                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                                      {formatISOToBR(item.purchaseDate)} · Parcela{' '}
                                      {item.currentInstallment}/{item.totalInstallments}
                                      {item.category === 'tarifa_anuidade' ? ' · Anuidade/Tarifa' : ''}
                                      {item.category === 'encargo' ? ' · Encargo/IOF/Rotativo' : ''}
                                      {item.futureInstallmentsToCreate > 0 &&
                                      item.projectedTargetCycles &&
                                      item.projectedTargetCycles.length > 0
                                        ? ` · +${item.futureInstallmentsToCreate} parcela(s) futura(s) em ${
                                            item.projectedTargetCycles.length === 1
                                              ? item.projectedTargetCycles[0]
                                              : `${item.projectedTargetCycles[0]} a ${
                                                  item.projectedTargetCycles[
                                                    item.projectedTargetCycles.length - 1
                                                  ]
                                                }`
                                          }`
                                        : ''}
                                      {(item.replacesProjectedCount || 0) > 0
                                        ? ` · Reconcilia ${item.replacesProjectedCount} projeção(ões)`
                                        : ''}
                                      {(item.staleFutureIdsToRemoveCount || 0) > 0
                                        ? ` · Remove ${item.staleFutureIdsToRemoveCount} projeção(ões) futura(s) obsoleta(s)`
                                        : ''}
                                    </p>
                                    {item.isDuplicate && (
                                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                        <span className="text-[10px] font-semibold text-[#B45309] dark:text-[#F59E0B]">
                                          {item.forceImportDuplicate
                                            ? 'Duplicata liberada (será registrada na observação)'
                                            : item.duplicateMatchSummary ||
                                              'Mesma chave Cartão+Data+Valor+Parcela'}
                                        </span>
                                        {!item.forceImportDuplicate && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setParsedItems((prev) =>
                                                prev.map((p) =>
                                                  p.tempId === item.tempId
                                                    ? {
                                                        ...p,
                                                        selected: true,
                                                        forceImportDuplicate: true,
                                                      }
                                                    : p
                                                )
                                              )
                                            }
                                            className="px-2 py-0.5 rounded-md border border-[#B45309]/40 bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/15 text-[10px] font-bold text-[#92400E] dark:text-[#FCD34D]"
                                          >
                                            Importar mesmo assim
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </label>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span
                                    className={`font-extrabold num-value ${
                                      item.installmentAmount < 0
                                        ? 'text-[#047857] dark:text-[#10B981]'
                                        : 'text-[#0F172A] dark:text-[#F8FAFC]'
                                    }`}
                                  >
                                    {item.installmentAmount < 0 ? '− ' : ''}
                                    {formatMoney(Math.abs(item.installmentAmount), hideValues)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleStartEditPreviewItem(item)}
                                    title="Editar linha na prévia"
                                    aria-label={`Editar ${item.description}`}
                                    className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0057B8] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] transition-colors"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingPreviewItemId(null);
                                      setRemovingPreviewItemId((cur) =>
                                        cur === item.tempId ? null : item.tempId
                                      );
                                    }}
                                    title="Desmarcar ou remover linha da prévia"
                                    aria-label={`Excluir ou desmarcar ${item.description}`}
                                    className="p-1.5 rounded-lg text-[#64748B] hover:text-[#B91C1C] hover:bg-[#FEE2E2]/60 dark:hover:bg-[#EF4444]/15 transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              {/* Inline Row Editor (descrição, valor, parcela k/N) */}
                              {isEditingRow && (
                                <div className="pl-6 pt-2 border-t border-[#E2E8F0] dark:border-[#243044] grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                                  <div className="sm:col-span-5">
                                    <label className="block text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-0.5">
                                      Descrição
                                    </label>
                                    <input
                                      type="text"
                                      value={previewEditDesc}
                                      onChange={(e) => setPreviewEditDesc(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          handleSaveEditPreviewItem();
                                        } else if (e.key === 'Escape') {
                                          setEditingPreviewItemId(null);
                                        }
                                      }}
                                      className="w-full min-h-[32px] px-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                                    />
                                  </div>
                                  <div className="sm:col-span-2">
                                    <label className="block text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-0.5">
                                      Valor (R$)
                                    </label>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      value={previewEditAmount}
                                      onChange={(e) => setPreviewEditAmount(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          handleSaveEditPreviewItem();
                                        } else if (e.key === 'Escape') {
                                          setEditingPreviewItemId(null);
                                        }
                                      }}
                                      className="w-full min-h-[32px] px-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] text-xs font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                                    />
                                  </div>
                                  <div className="sm:col-span-3 flex items-center gap-1">
                                    <div className="flex-1">
                                      <label className="block text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-0.5">
                                        Parc. (k)
                                      </label>
                                      <input
                                        type="number"
                                        min={1}
                                        max={48}
                                        value={previewEditCurrInst}
                                        onChange={(e) => setPreviewEditCurrInst(e.target.value)}
                                        className="w-full min-h-[32px] px-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] text-xs num-value text-[#0F172A] dark:text-[#F8FAFC]"
                                      />
                                    </div>
                                    <span className="pt-4 text-[#64748B] font-bold">/</span>
                                    <div className="flex-1">
                                      <label className="block text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-0.5">
                                        Total (N)
                                      </label>
                                      <input
                                        type="number"
                                        min={1}
                                        max={48}
                                        value={previewEditTotalInst}
                                        onChange={(e) => setPreviewEditTotalInst(e.target.value)}
                                        className="w-full min-h-[32px] px-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] text-xs num-value text-[#0F172A] dark:text-[#F8FAFC]"
                                      />
                                    </div>
                                  </div>
                                  <div className="sm:col-span-2 flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={handleSaveEditPreviewItem}
                                      className="flex-1 min-h-[32px] px-2 rounded-lg bg-[#0057B8] text-white text-[11px] font-bold hover:bg-[#004694]"
                                    >
                                      Salvar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingPreviewItemId(null)}
                                      className="min-h-[32px] px-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-[11px] font-semibold text-[#475569] dark:text-[#CBD5E1]"
                                    >
                                      ×
                                    </button>
                                  </div>
                                </div>
                              )}

                              {/* Inline Remove / Uncheck Choice */}
                              {isRemovingRow && (
                                <div className="pl-6 pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <span className="text-[#475569] dark:text-[#94A3B8] font-medium">
                                    Ação para esta linha na prévia:
                                  </span>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleUncheckPreviewItem(item.tempId)}
                                      className="px-2.5 py-1 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] text-[#0F172A] dark:text-[#F8FAFC] font-semibold hover:border-[#0057B8]"
                                    >
                                      Desmarcar da importação
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleRemovePreviewItem(item.tempId)}
                                      className="px-2.5 py-1 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white font-bold"
                                    >
                                      Remover da lista
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setRemovingPreviewItemId(null)}
                                      className="px-2 py-1 rounded-lg text-[#64748B] hover:text-[#0F172A] dark:hover:text-white"
                                    >
                                      Cancelar
                                    </button>
                                  </div>
                                </div>
                              )}

                              {/* Explicit resolution buttons for Possível match manual */}
                              {isManualMatch && item.selected && (
                                <div className="pl-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1.5 border-t border-[#7C3AED]/20">
                                  <span className="text-[11px] font-medium text-[#5B21B6] dark:text-[#DDD6FE]">
                                    {item.manualMatchSummary}
                                  </span>
                                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                    {(
                                      [
                                        { id: 'vincular', label: 'Vincular à fatura' },
                                        { id: 'manter_separado', label: 'Manter separado' },
                                        { id: 'ignorar', label: 'Ignorar' },
                                      ] as const
                                    ).map((opt) => {
                                      const active = item.manualMatchResolution === opt.id;
                                      return (
                                        <button
                                          key={opt.id}
                                          type="button"
                                          onClick={() =>
                                            setParsedItems((prev) =>
                                              prev.map((p) =>
                                                p.tempId === item.tempId
                                                  ? { ...p, manualMatchResolution: opt.id }
                                                  : p
                                              )
                                            )
                                          }
                                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                                            active
                                              ? opt.id === 'vincular'
                                                ? 'bg-[#047857] text-white border-transparent'
                                                : opt.id === 'manter_separado'
                                                  ? 'bg-[#0057B8] text-white border-transparent'
                                                  : 'bg-[#475569] text-white border-transparent'
                                              : 'bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#CBD5E1] border-[#CBD5E1] dark:border-[#334155] hover:border-[#0057B8]'
                                          }`}
                                        >
                                          {opt.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      </div>

                      {/* Camada 2: Créditos e Descontos (sinal sufixado "-" e "+" prefixado em pagamentos parciais) */}
                      {importSummary.layer2Items.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-[#047857] dark:text-[#34D399]">
                              Camada 2 — Créditos e Descontos ({importSummary.selectedRecognizedDiscounts.length} aplicado(s))
                            </p>
                            <span className="text-xs font-extrabold num-value text-[#047857] dark:text-[#34D399]">
                              − {formatMoney(importSummary.recognizedDiscountsTotal, hideValues)}
                            </span>
                          </div>
                          <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#047857]/25 dark:border-[#10B981]/30 rounded-xl bg-[#ECFDF5]/40 dark:bg-[#10B981]/8">
                            {importSummary.layer2Items.map((item) => {
                              const isRecognizedDiscount =
                                (item.category === 'desconto' && !item.possiblePdfDoubleRead) ||
                                (item.category === 'credito_pagamento' &&
                                  Boolean(item.isPartialPaymentCredit));
                              return (
                                <div
                                  key={item.tempId}
                                  className="px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#94A3B8]"
                                >
                                  <div className="flex items-start gap-2 min-w-0">
                                    {isRecognizedDiscount && (
                                      <input
                                        type="checkbox"
                                        checked={item.selected}
                                        onChange={(e) => {
                                          const nextChecked = e.target.checked;
                                          const applyToggle = () =>
                                            setParsedItems((prev) =>
                                              prev.map((p) =>
                                                p.tempId === item.tempId
                                                  ? { ...p, selected: nextChecked }
                                                  : p
                                              )
                                            );
                                          runWithPreviewBackupGate(
                                            `${nextChecked ? 'Aplicar' : 'Remover'} abatimento "${item.description}"`,
                                            applyToggle
                                          );
                                        }}
                                        className="mt-0.5 accent-[#047857]"
                                      />
                                    )}
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <p
                                          className={`font-semibold truncate ${
                                            item.possiblePdfDoubleRead
                                              ? 'line-through text-[#94A3B8]'
                                              : 'text-[#0F172A] dark:text-[#F8FAFC]'
                                          }`}
                                        >
                                          {item.description}
                                        </p>
                                        {item.possiblePdfDoubleRead && (
                                          <span className="px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D] text-[10px] font-bold">
                                            Possível dupla leitura do PDF
                                          </span>
                                        )}
                                        {item.isPartialPaymentCredit && (
                                          <span className="px-1.5 py-0.5 rounded bg-[#E0F2FE] dark:bg-[#0284C7]/20 text-[#0369A1] dark:text-[#7DD3FC] text-[10px] font-bold">
                                            Pagamento parcial (+) · crédito/abatimento
                                          </span>
                                        )}
                                        {isRecognizedDiscount && !item.isPartialPaymentCredit && (
                                          <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#10B981]/20 text-[#047857] dark:text-[#34D399] text-[10px] font-bold">
                                            Abatimento reconhecido (fora Reposição)
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[10px]">
                                        {formatISOToBR(item.purchaseDate)} ·{' '}
                                        {item.isPartialPaymentCredit
                                          ? 'Pagamento parcial (sinal + no extrato)'
                                          : item.category === 'desconto'
                                            ? 'Desconto / Abatimento'
                                            : 'Crédito / Estorno'}
                                      </p>
                                    </div>
                                  </div>
                                  <span
                                    className={`font-bold num-value shrink-0 ${
                                      item.possiblePdfDoubleRead || !item.selected
                                        ? 'line-through text-[#94A3B8]'
                                        : 'text-[#047857] dark:text-[#10B981]'
                                    }`}
                                  >
                                    − {formatMoney(item.installmentAmount, hideValues)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Camada 3: Compensação (Saldo Anterior × Pagamento de Fatura) */}
                      {(importSummary.compensatedSaldoPagamento ||
                        importSummary.layer3SaldoItems.length > 0 ||
                        importSummary.layer3PagtoItems.length > 0 ||
                        importSummary.partialPaymentDetected) && (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                              Camada 3 — Compensação (Saldo Anterior × Pagamento)
                            </p>
                            <span className="text-xs font-bold num-value text-[#64748B] dark:text-[#94A3B8]">
                              {importSummary.compensatedSaldoPagamento
                                ? 'R$ 0,00 · Compensados'
                                : importSummary.uncompensatedCarryover !== 0
                                  ? `${importSummary.uncompensatedCarryover > 0 ? '+' : '− '}${formatMoney(Math.abs(importSummary.uncompensatedCarryover), hideValues)}`
                                  : 'Conferência cruzada'}
                            </span>
                          </div>
                          {importSummary.partialPaymentDetected && (
                            <div className="rounded-xl border border-[#B45309]/40 bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/15 px-3 py-2 text-[11px] text-[#92400E] dark:text-[#FCD34D] flex items-start gap-2">
                              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                              <p className="font-semibold">
                                Conferência cruzada recomendada:{' '}
                                {importSummary.partialPaymentNote ||
                                  'Pagamento parcial detectado no extrato. Confira o valor efetivamente pago no extrato bancário antes de confirmar.'}
                              </p>
                            </div>
                          )}
                          {(importSummary.compensatedSaldoPagamento ||
                            importSummary.layer3SaldoItems.length > 0 ||
                            importSummary.layer3PagtoItems.length > 0) && (
                            <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-dashed border-[#CBD5E1] dark:border-[#334155] rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17]/70">
                              {importSummary.compensatedSaldoPagamento ? (
                                <div className="px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                                        Saldo Anterior + Pagamento de Fatura
                                      </p>
                                      <span className="px-1.5 py-0.5 rounded bg-[#E2E8F0] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] text-[10px] font-bold">
                                        Compensados
                                      </span>
                                    </div>
                                    <p className="text-[10px] mt-0.5">
                                      {importSummary.compensatedSaldoPagamento.saldoLabel} e{' '}
                                      {importSummary.compensatedSaldoPagamento.pagtoLabel} se anulam
                                      exatamente (
                                      {formatMoney(
                                        importSummary.compensatedSaldoPagamento.amount,
                                        hideValues
                                      )}{' '}
                                      cada · efeito líquido R$ 0,00 fora da soma de compras)
                                    </p>
                                  </div>
                                  <span className="font-bold num-value shrink-0 text-[#64748B] dark:text-[#94A3B8]">
                                    R$ 0,00
                                  </span>
                                </div>
                              ) : (
                                [...importSummary.layer3SaldoItems, ...importSummary.layer3PagtoItems].map(
                                  (item) => (
                                    <div
                                      key={item.tempId}
                                      className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#94A3B8]"
                                    >
                                      <div className="min-w-0">
                                        <p className="font-semibold truncate">{item.description}</p>
                                        <p className="text-[10px]">
                                          {formatISOToBR(item.purchaseDate)} ·{' '}
                                          {item.category === 'saldo_anterior'
                                            ? 'Saldo Anterior / Pendente mês anterior (fora de Compras de Reposição)'
                                            : 'Pagamento de Fatura (fora da soma)'}
                                        </p>
                                      </div>
                                      <span className="font-bold num-value shrink-0">
                                        {item.category === 'credito_pagamento' ? '− ' : ''}
                                        {formatMoney(item.installmentAmount, hideValues)}
                                      </span>
                                    </div>
                                  )
                                )
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Camada 4: Futuros k/N (Projetado vs. SALDOS FUTUROS / Próxima fatura do PDF — fora do ciclo atual) */}
                      {(importSummary.futureProjectedCount > 0 ||
                        importSummary.saldosFuturosPdfBRL !== null ||
                        importSummary.nextInvoiceRefCount > 0) && (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-[#0057B8] dark:text-[#60A5FA] inline-flex items-center gap-1.5">
                              <CalendarClock className="w-3.5 h-3.5" />
                              <span>
                                Camada 4 — Futuros k/N ({importSummary.futureProjectedCount} parcela(s) futuras fora do ciclo
                                {importSummary.nextInvoiceRefCount > 0
                                  ? ` · ${importSummary.nextInvoiceRefCount} na seção Próxima fatura`
                                  : ''}
                                )
                              </span>
                            </p>
                            <span className="text-xs font-extrabold num-value text-[#0057B8] dark:text-[#60A5FA]">
                              {formatMoney(importSummary.futureProjectedTotalBRL, hideValues)}
                            </span>
                          </div>
                          <div
                            className={`rounded-xl border px-3.5 py-2.5 space-y-2 text-[11px] ${
                              importSummary.hasSaldosFuturosDivergence
                                ? 'border-[#B45309]/45 bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D]'
                                : 'border-[#0057B8]/25 bg-[#EFF6FF]/60 dark:bg-[#1E3A8A]/15 text-[#1E3A8A] dark:text-[#BFDBFE]'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="font-bold">
                                  Projetado k/N:{' '}
                                  <span className="num-value">
                                    {formatMoney(importSummary.futureProjectedTotalBRL, hideValues)}
                                  </span>
                                  {importSummary.saldosFuturosPdfBRL !== null && (
                                    <>
                                      {' '}
                                      ×{' '}
                                      {importCard === 'Banco Inter'
                                        ? 'Saldo Parcelado / Em Aberto (PDF)'
                                        : 'SALDOS FUTUROS (PDF)'}
                                      :{' '}
                                      <span className="num-value">
                                        {formatMoney(importSummary.saldosFuturosPdfBRL, hideValues)}
                                      </span>
                                    </>
                                  )}
                                  {importSummary.nextInvoiceRefCount > 0 && (
                                    <>
                                      {' '}
                                      · Próxima fatura:{' '}
                                      <span className="num-value">
                                        {formatMoney(importSummary.nextInvoiceRefTotalBRL, hideValues)}
                                      </span>
                                    </>
                                  )}
                                </p>
                                {importSummary.futureProjectedCycles.length > 0 && (
                                  <p className="text-[10px] mt-0.5 opacity-85">
                                    Ciclos futuros previstos: {importSummary.futureProjectedCycles.join(', ')} · Match/upsert automático por grupoParcelamentoId (sem duplicar séries)
                                  </p>
                                )}
                              </div>
                              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={includeFutureInstallments}
                                  onChange={(e) => setIncludeFutureInstallments(e.target.checked)}
                                  className="accent-[#0057B8]"
                                />
                                <span>Gravar parcelas futuras k+1..N</span>
                              </label>
                            </div>

                            {importSummary.hasSaldosFuturosDivergence &&
                              importSummary.saldosFuturosDiff !== null && (
                                <div className="pt-1.5 border-t border-[#B45309]/25 flex items-start gap-2">
                                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                                  <p className="font-semibold">
                                    Aviso antes de gravar parcelas futuras: divergência de{' '}
                                    <span className="num-value">
                                      {importSummary.saldosFuturosDiff > 0 ? '+' : '− '}
                                      {formatMoney(Math.abs(importSummary.saldosFuturosDiff), hideValues)}
                                    </span>{' '}
                                    entre o total projetado k/N e o bloco futuro do PDF.
                                    Revise a coluna Parcela (k/N) dos itens parcelados acima ou
                                    desmarque "Gravar parcelas futuras k+1..N" para importar apenas
                                    o ciclo atual.
                                  </p>
                                </div>
                              )}

                            {!importSummary.hasSaldosFuturosDivergence &&
                              importSummary.saldosFuturosPdfBRL !== null && (
                                <p className="text-[10px] font-bold text-[#047857] dark:text-[#34D399]">
                                  Conferência Saldos Futuros: R$ 0,00 · Projeções k/N batem exatamente com o PDF.
                                </p>
                              )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Modal Footer */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0F172A] px-5 py-3.5">
                      <div className="text-xs text-[#475569] dark:text-[#94A3B8] flex flex-wrap items-center gap-3">
                        <span>
                          Débitos:{' '}
                          <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                            {formatMoney(importSummary.selectedDebitsTotal, hideValues)}
                          </strong>
                        </span>
                        {importSummary.recognizedDiscountsTotal > 0 && (
                          <span>
                            Descontos:{' '}
                            <strong className="num-value text-[#047857] dark:text-[#10B981]">
                              − {formatMoney(importSummary.recognizedDiscountsTotal, hideValues)}
                            </strong>
                          </span>
                        )}
                        {importSummary.compensatedSaldoPagamento && (
                          <span>
                            Saldo + Pagto:{' '}
                            <strong className="text-[#475569] dark:text-[#CBD5E1]">
                              Compensados
                            </strong>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setParsedItems([]);
                            setParseResult(null);
                            resetPreviewAuxiliaryState();
                          }}
                          className="min-h-[42px] px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1]"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={importSummary.unresolvedManualCount > 0}
                          onClick={handleConfirmImport}
                          className="min-h-[42px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-bold disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          Confirmar Importação ({importSummary.effectiveImportedCount} item(ns) · Líquido{' '}
                          {formatMoney(importSummary.netCalculatedAfterDiscounts, hideValues)})
                          {importSummary.linkedCount > 0
                            ? ` · ${importSummary.linkedCount} vínculo(s)`
                            : ''}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmitCardPurchase} className="space-y-3">
              {/* Card Selector Buttons */}
              <div className="grid grid-cols-3 gap-1.5">
                {activeCards.slice(0, 3).map((c) => {
                  const selected = cardName === c.name;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCardName(c.name)}
                      className={`min-h-[44px] px-2 rounded-xl text-xs font-bold border transition-colors ${
                        selected
                          ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                          : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                      }`}
                    >
                      {c.shortLabel || c.name}
                    </button>
                  );
                })}
              </div>

              {activeCards.length > 3 && (
                <select
                  value={cardName}
                  onChange={(e) => setCardName(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  {activeCards.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}

              {/* Description + Quick Suggestions */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Descrição da compra
                </label>
                <input
                  type="text"
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ex.: Atacadão, Picolé, Posto Ipiranga..."
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                />
                <div className="flex flex-wrap gap-1.5">
                  {db.cardQuickSuggestions.map((s) => (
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

              {/* Amount + Installments */}
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Valor ({amountMode === 'total' ? 'Total' : 'da Parcela'})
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
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Parcelas
                  </span>
                  <select
                    value={installments}
                    onChange={(e) => setInstallments(Number(e.target.value))}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {Array.from({ length: 12 }, (_, idx) => idx + 1).map((n) => (
                      <option key={n} value={n}>
                        {n === 1 ? 'À vista (1x)' : `${n}x`}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {installments === 1 && isMaster && (
                <label className="flex items-center gap-2 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isClosedInvoiceForm}
                    onChange={(e) => setIsClosedInvoiceForm(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#047857]"
                  />
                  <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    Marcar como Fatura Fechada do ciclo (entra no caixa realizado e concilia parcelas)
                  </span>
                </label>
              )}

              {installments > 1 && (
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setAmountMode('total')}
                    className={`flex-1 min-h-[36px] rounded-lg border font-semibold ${
                      amountMode === 'total'
                        ? 'bg-[#0057B8]/12 border-[#0057B8]/40 text-[#0057B8] dark:text-[#3B82F6]'
                        : 'border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                    }`}
                  >
                    Valor informado é Total
                  </button>
                  <button
                    type="button"
                    onClick={() => setAmountMode('parcela')}
                    className={`flex-1 min-h-[36px] rounded-lg border font-semibold ${
                      amountMode === 'parcela'
                        ? 'bg-[#0057B8]/12 border-[#0057B8]/40 text-[#0057B8] dark:text-[#3B82F6]'
                        : 'border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                    }`}
                  >
                    Valor informado é Parcela
                  </button>
                </div>
              )}

              {/* Date + Attachment / Receipt Reference */}
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Data da compra
                  </span>
                  <input
                    type="date"
                    required
                    value={purchaseDate}
                    onChange={(e) => setPurchaseDate(e.target.value)}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8] inline-flex items-center gap-1">
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>Nota / Comprovante</span>
                  </span>
                  <input
                    type="text"
                    value={attachmentNote}
                    onChange={(e) => setAttachmentNote(e.target.value)}
                    placeholder="Opcional (ex.: NF 482)"
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>
              </div>

              {purchaseDate.slice(0, 7) !== selectedCompetencia && (
                <div className="rounded-xl border border-[#B45309]/40 bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/15 px-3 py-2 text-[11px] font-semibold text-[#92400E] dark:text-[#FCD34D] flex items-center justify-between gap-2">
                  <span>
                    Atenção: data {formatISOToBR(purchaseDate)} está fora do ciclo ativo (
                    {formatCompetenciaShort(selectedCompetencia)}).
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const d = Number.parseInt(purchaseDate.slice(8, 10), 10) || 10;
                      setPurchaseDate(clampDateInCompetencia(selectedCompetencia, d));
                    }}
                    className="underline font-bold shrink-0"
                  >
                    Ajustar p/ {formatCompetenciaShort(selectedCompetencia)}
                  </button>
                </div>
              )}

              {/* Category + Subcategory (Auto-recognized with manual override) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Categoria (auto)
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

              {/* Prévia de impacto 1/N (ciclo atual vs. próximo ciclo) + Teto de Reposição */}
              <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-1.5 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Prévia de impacto ({installmentPreview.totalInstallments}x) · 1ª fatura{' '}
                    {formatCompetenciaShort(previewFirstComp)} (fecha dia {cardCycle.closingDay})
                  </span>
                  <span
                    className={
                      consumesCeiling
                        ? 'font-semibold text-[#0057B8] dark:text-[#3B82F6]'
                        : 'text-[#475569] dark:text-[#94A3B8]'
                    }
                  >
                    {consumesCeiling ? 'Abate do Teto' : 'Fora do Teto'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-2.5 py-1.5">
                    <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                      Ciclo atual ({formatCompetenciaShort(installmentPreview.currentCompetencia)})
                    </p>
                    <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC] num-value">
                      {installmentPreview.inCurrentCycleCount} parcela(s)
                      {installmentPreview.inCurrentCycleTotal > 0
                        ? ` · ${formatMoney(installmentPreview.inCurrentCycleTotal, hideValues)}`
                        : ''}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-2.5 py-1.5">
                    <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                      Próximo ciclo ({formatCompetenciaShort(installmentPreview.nextCompetencia)})
                    </p>
                    <p className="font-bold text-[#0057B8] dark:text-[#3B82F6] num-value">
                      {installmentPreview.inNextCycleCount} parcela(s)
                      {installmentPreview.inNextCycleTotal > 0
                        ? ` · ${formatMoney(installmentPreview.inNextCycleTotal, hideValues)}`
                        : ''}
                    </p>
                  </div>
                </div>
                {(installmentPreview.inLaterCyclesCount > 0 ||
                  installmentPreview.inEarlierCyclesCount > 0) && (
                  <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                    {installmentPreview.inLaterCyclesCount > 0
                      ? `+ ${installmentPreview.inLaterCyclesCount} parcela(s) em ciclos posteriores (${formatMoney(installmentPreview.inLaterCyclesTotal, hideValues)})`
                      : ''}
                    {installmentPreview.inLaterCyclesCount > 0 &&
                    installmentPreview.inEarlierCyclesCount > 0
                      ? ' · '
                      : ''}
                    {installmentPreview.inEarlierCyclesCount > 0
                      ? `${installmentPreview.inEarlierCyclesCount} parcela(s) em ciclo anterior`
                      : ''}
                  </p>
                )}
                {consumesCeiling && installmentPreview.inCurrentCycleTotal > 0 && (
                  <div className="pt-1 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-[#475569] dark:text-[#94A3B8]">
                      Impacto imediato no Teto de Compras:
                    </span>
                    {restockSummary.hasActiveCeiling ? (
                      <strong
                        className={`num-value ${
                          restockSummary.disponivelReposicao - installmentPreview.inCurrentCycleTotal <
                          0
                            ? 'text-[#B91C1C] dark:text-[#EF4444]'
                            : 'text-[#047857] dark:text-[#10B981]'
                        }`}
                      >
                        Restará{' '}
                        {formatMoney(
                          restockSummary.disponivelReposicao -
                            installmentPreview.inCurrentCycleTotal,
                          hideValues
                        )}
                      </strong>
                    ) : (
                      <strong className="text-[#475569] dark:text-[#94A3B8]">
                        Aguardando checkpoint / teto
                      </strong>
                    )}
                  </div>
                )}
                {/* Real-time 3-month future commitment impact preview for new installment purchases */}
                {installments > 1 && parsedFormAmount > 0 && (
                  <div
                    className={`mt-1.5 rounded-lg p-2.5 border space-y-1 ${
                      threeMonthImpact.hasAnyExceeding
                        ? 'bg-[#FEE2E2]/80 dark:bg-[#EF4444]/15 border-[#B91C1C]/40 text-[#991B1B] dark:text-[#FCA5A5]'
                        : 'bg-white dark:bg-[#141B29] border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#CBD5E1]'
                    }`}
                  >
                    <p className="font-bold flex items-center gap-1.5 text-[11px]">
                      {threeMonthImpact.hasAnyExceeding && (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {threeMonthImpact.hasAnyExceeding
                          ? 'Alerta: esta compra parcelada ultrapassa o teto nos próximos meses'
                          : 'Impacto no comprometimento (próximos 3 meses)'}
                      </span>
                    </p>
                    <div className="space-y-0.5 text-[10px] num-value">
                      {threeMonthImpact.slots
                        .filter((s) => s.addedAmount > 0)
                        .map((s) => (
                          <p key={s.competencia}>
                            <strong>{s.monthName}</strong> sobe de{' '}
                            {formatMoney(s.beforeTotal, hideValues)} para{' '}
                            <strong>{formatMoney(s.afterTotal, hideValues)}</strong>
                            {s.exceedsCeiling
                              ? ` (acima do ${threeMonthImpact.baselineLabel}: ${formatMoney(s.ceilingBaseline, hideValues)})`
                              : ''}
                          </p>
                        ))}
                    </div>
                  </div>
                )}

                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                  Parcelas 1/N propagam apenas meses futuros ainda não criados na série, seguindo o
                  fechamento do cartão sem alterar a competência do Checkpoint.
                </p>
              </div>

              <button
                type="submit"
                disabled={cycleLocked}
                className="w-full min-h-[48px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Lançar no {cardName}</span>
              </button>
            </form>
          )}
            </section>
          </div>
        )}

        {/* Full-Width Lançamentos List (focused on search, dynamic type chips, category filter, compact <=2-line rows) */}
        <section
          ref={cardListSectionRef}
          className={`${
            embedded ? 'w-full' : 'lg:col-span-7'
          } bg-white dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#2A384C] rounded-2xl p-4 space-y-3`}
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Lançamentos ({monthCardTxs.length})
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Total filtrado:{' '}
                <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(filteredTotal, hideValues)}
                </strong>
                {selectedPaymentFilter !== 'Todos' && selectedPaymentFilter !== 'Boletos e Pix' && (
                  <span className="ml-1.5 text-[11px] font-semibold text-[#0057B8] dark:text-[#60A5FA]">
                    · Cartão: {formatPaymentChannelLabel(selectedPaymentFilter)}
                  </span>
                )}
                {selectedCardMethodChip !== 'Todos' &&
                  selectedCardMethodChip !== selectedPaymentFilter && (
                    <span className="ml-1.5 text-[11px] font-semibold text-[#0057B8] dark:text-[#60A5FA]">
                      · Forma/Cartão: {formatPaymentChannelLabel(selectedCardMethodChip)}
                    </span>
                  )}
                {filteredExcludedSummary && (
                  <span className="ml-1.5 text-[10px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                    · {filteredOperationalCount} no custo · {filteredExcludedSummary}
                  </span>
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial sm:w-72">
                <Search className="w-4 h-4 text-[#475569] dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar descrição, cartão, parcela ou valor (17,10, -17,10, >100, 100-300)..."
                  className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-[#2A384C] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
              <div
                className="inline-flex rounded-xl border border-[#E2E8F0] dark:border-[#2A384C] bg-[#F8FAFC] dark:bg-[#0F172A] p-0.5 shrink-0"
                role="group"
                aria-label="Modo de correspondência da busca"
              >
                {(
                  [
                    { id: 'contains', label: 'Contém' },
                    { id: 'exact', label: 'Exato' },
                  ] as const
                ).map((modeOpt) => (
                  <button
                    key={modeOpt.id}
                    type="button"
                    onClick={() => setSearchMatchMode(modeOpt.id)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                      searchMatchMode === modeOpt.id
                        ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                        : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    {modeOpt.label}
                  </button>
                ))}
              </div>
              {embedded && (
                <button
                  type="button"
                  disabled={cycleLocked}
                  onClick={() => {
                    setShowImport(false);
                    setLaunchDrawerOpen(true);
                  }}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                >
                  <Plus className="w-4 h-4" />
                  <span>Lançar compra</span>
                </button>
              )}
            </div>
          </div>

          {/* Dynamic Type Chips Present in the Active Month (Single or Combined Selection) */}
          {availableTypeChips.length > 0 && (
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Filtros dinâmicos pelos tipos presentes no mês"
            >
              <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8] mr-0.5">
                Tipos no mês:
              </span>
              {availableTypeChips.map((chip) => {
                const active = activeTypeChips.includes(chip.key);
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => {
                      setActiveTypeChips((prev) =>
                        prev.includes(chip.key)
                          ? prev.filter((k) => k !== chip.key)
                          : [...prev, chip.key]
                      );
                      setSelectedIds(new Set());
                    }}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors inline-flex items-center gap-1 ${
                      active
                        ? chip.activeClass
                        : 'bg-[#F8FAFC] dark:bg-[#0F172A] text-[#475569] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#2A384C] hover:border-[#94A3B8]'
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span className="text-[10px] num-value opacity-75">({chip.count})</span>
                  </button>
                );
              })}
              {activeTypeChips.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTypeChips([]);
                    setSelectedCardMethodChip('Todos');
                    setSelectedIds(new Set());
                  }}
                  className="min-h-[30px] px-2 rounded-lg text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] hover:underline"
                >
                  Limpar tipos
                </button>
              )}
            </div>
          )}

          {/* Quick Filter Row by Specific Payment Method / Card (AND with Types, Category, Search) */}
          {paymentChannelChips.length > 0 && (
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Filtros rápidos por forma de pagamento ou cartão específico"
            >
              <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8] mr-0.5">
                Forma / Cartão:
              </span>
              <button
                type="button"
                aria-pressed={selectedCardMethodChip === 'Todos'}
                onClick={() => {
                  setSelectedCardMethodChip('Todos');
                  setSelectedIds(new Set());
                }}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors inline-flex items-center gap-1 ${
                  selectedCardMethodChip === 'Todos'
                    ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-[#0057B8] dark:border-[#3B82F6]'
                    : 'bg-[#F8FAFC] dark:bg-[#0F172A] text-[#475569] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#2A384C] hover:border-[#94A3B8]'
                }`}
              >
                <span>Todos</span>
                <span className="text-[10px] num-value opacity-80">
                  ({poolBeforePaymentChannel.length})
                </span>
              </button>
              {paymentChannelChips.map((chip) => {
                const active = selectedCardMethodChip === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelectedCardMethodChip((prev) => (prev === chip.key ? 'Todos' : chip.key));
                      setSelectedIds(new Set());
                    }}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors inline-flex items-center gap-1 ${
                      active
                        ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-[#0057B8] dark:border-[#3B82F6]'
                        : chip.count === 0
                          ? 'bg-[#F8FAFC] dark:bg-[#0F172A] text-[#64748B] dark:text-[#64748B] border-[#E2E8F0] dark:border-[#2A384C] opacity-70 hover:opacity-100 hover:border-[#94A3B8]'
                          : 'bg-[#F8FAFC] dark:bg-[#0F172A] text-[#475569] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#2A384C] hover:border-[#94A3B8]'
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span className="text-[10px] num-value opacity-80">({chip.count})</span>
                  </button>
                );
              })}
              {hasAnyListFilter && (
                <button
                  type="button"
                  onClick={handleResetAllListFilters}
                  className="min-h-[30px] px-2 rounded-lg text-[11px] font-semibold text-[#0057B8] dark:text-[#60A5FA] hover:underline"
                >
                  Limpar filtros
                </button>
              )}
            </div>
          )}

          {/* Quick Filter Row: Reposição vs. Parcelas herdadas (k/N) vs. Encargos (sem inflar custo de reposição) */}
          {poolAfterPaymentChannel.length > 0 && (
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Filtro por natureza da saída (Reposição, Parcelas herdadas e Encargos)"
            >
              <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8] mr-0.5">
                Natureza:
              </span>
              {(
                [
                  {
                    id: 'todos' as const,
                    label: 'Todos',
                    count: poolAfterPaymentChannel.length,
                    totalBRL: null as number | null,
                    activeClass:
                      'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-[#0057B8] dark:border-[#3B82F6]',
                  },
                  {
                    id: 'reposicao' as const,
                    label: 'Reposição',
                    count: natureSummary.reposicao.count,
                    totalBRL: natureSummary.reposicao.totalBRL,
                    activeClass:
                      'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] border-[#047857] dark:border-[#10B981]',
                  },
                  {
                    id: 'parcelas_herdadas' as const,
                    label: 'Parcelas herdadas (k/N)',
                    count: natureSummary.parcelasHerdadas.count,
                    totalBRL: natureSummary.parcelasHerdadas.totalBRL,
                    activeClass:
                      'bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0B0F17] border-[#0284C7] dark:border-[#38BDF8]',
                  },
                  {
                    id: 'encargos' as const,
                    label: 'Encargos (multa/anuidade)',
                    count: natureSummary.encargos.count,
                    totalBRL: natureSummary.encargos.totalBRL,
                    activeClass:
                      'bg-[#B45309] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] border-[#B45309] dark:border-[#F59E0B]',
                  },
                ]
              ).map((chip) => {
                const active = natureFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setNatureFilter((prev) => (prev === chip.id ? 'todos' : chip.id));
                      setSelectedIds(new Set());
                    }}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors inline-flex items-center gap-1 ${
                      active
                        ? chip.activeClass
                        : chip.count === 0
                          ? 'bg-[#F8FAFC] dark:bg-[#0F172A] text-[#64748B] border-[#E2E8F0] dark:border-[#2A384C] opacity-65 hover:opacity-100'
                          : 'bg-[#F8FAFC] dark:bg-[#0F172A] text-[#475569] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#2A384C] hover:border-[#94A3B8]'
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span className="text-[10px] num-value opacity-80">
                      ({chip.count}
                      {chip.totalBRL !== null && chip.count > 0
                        ? ` · ${formatMoney(chip.totalBRL, hideValues)}`
                        : ''}
                      )
                    </span>
                  </button>
                );
              })}
              {natureSummary.encargos.count > 0 && (
                <span className="text-[10px] font-semibold text-[#B45309] dark:text-[#FCD34D] bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/12 border border-[#F59E0B]/30 px-2 py-0.5 rounded-md">
                  Encargos isolados ({formatMoney(natureSummary.encargos.totalBRL, hideValues)}) não
                  inflam o custo real de Reposição
                </span>
              )}
            </div>
          )}

          {/* Cross-Cycle Anti-Double-Counting Alert: Same amount in Cycle M Card Invoice & Cycle M+1 PIX/Outflow */}
          {crossCycleInvoicePixAlerts.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-[#B45309]/40 dark:border-[#F59E0B]/40 bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/12 px-3.5 py-2.5 space-y-1 text-xs text-[#92400E] dark:text-[#FCD34D]"
            >
              <div className="flex items-center gap-1.5 font-extrabold">
                <AlertTriangle className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B] shrink-0" />
                <span>
                  Alerta anti-dupla contagem entre ciclos ({crossCycleInvoicePixAlerts.length}):
                </span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                {crossCycleInvoicePixAlerts.map((alert) => (
                  <li key={alert.id}>
                    <strong>{alert.cardName}</strong> ({alert.sourceCycle}:{' '}
                    <span className="num-value">{formatMoney(alert.invoiceNetBRL, hideValues)}</span>
                    ) bate com a saída avulsa/Pix &ldquo;{alert.matchedTxDescription}&rdquo; em{' '}
                    <strong>{alert.targetCycle}</strong> (
                    <span className="num-value">
                      {formatMoney(alert.matchedTxAmountBRL, hideValues)}
                    </span>
                    ). Se for pagamento da mesma fatura, classifique como Não-Saída para evitar
                    contar em dobro.
                  </li>
                ))}
              </ul>
            </div>
          )}

          <CategoryFilterControl
            categories={categories}
            value={categoryFilter}
            onChange={setCategoryFilter}
          />

          {/* Sticky Dynamic Summary & Master Bulk Selection Bar */}
          {monthCardTxs.length > 0 && (() => {
            const includeNonOperational =
              originFilter === 'nao_saida' || originFilter === 'adiantamento_socio';
            const visibleBillable = includeNonOperational
              ? monthCardTxs
              : monthCardTxs.filter(
                  (tx) =>
                    !tx.linkedInvoiceId &&
                    !isPartnerAdvanceTransaction(tx) &&
                    !classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida
                );
            const visiblePaidCount = visibleBillable.filter((tx) => tx.checked).length;
            const visibleOpenCount = visibleBillable.length - visiblePaidCount;
            const visiblePaidSum = Number(
              visibleBillable
                .filter((tx) => tx.checked)
                .reduce((acc, tx) => acc + tx.amount, 0)
                .toFixed(2)
            );
            const visibleOpenSum = Number(
              visibleBillable
                .filter((tx) => !tx.checked)
                .reduce((acc, tx) => acc + tx.amount, 0)
                .toFixed(2)
            );

            const selectedVisible = monthCardTxs.filter((tx) => selectedIds.has(tx.id));
            const selectedUnpaid = selectedVisible.filter((tx) => !tx.checked && !tx.linkedInvoiceId);
            const selectedSum = Number(
              selectedVisible.reduce((acc, tx) => acc + tx.amount, 0).toFixed(2)
            );
            const allSelected = selectedVisible.length === monthCardTxs.length;
            const activeCategoryLabel =
              categoryFilter.mode === 'single'
                ? [categoryFilter.singleCategory, categoryFilter.singleSubcategory]
                    .filter(Boolean)
                    .join('/')
                : [...categoryFilter.combinedCategories, ...categoryFilter.combinedSubcategories].join(
                    '+'
                  );
            const activeFilterDesc = `${selectedPaymentFilter}${
              selectedCardMethodChip !== 'Todos' && selectedCardMethodChip !== selectedPaymentFilter
                ? ` · ${formatPaymentChannelLabel(selectedCardMethodChip)}`
                : ''
            }${originFilter !== 'todos' ? ` · ${originFilter}` : ''}${
              activeTypeChips.length > 0 ? ` · ${activeTypeChips.join('+')}` : ''
            }${activeCategoryLabel ? ` · ${activeCategoryLabel}` : ''}${
              searchQuery.trim() ? ` · "${searchQuery.trim()}"` : ''
            }`;

            return (
              <>
                <div className="sticky top-16 z-20 flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0F172A] border border-[#CBD5E1] dark:border-[#334155] shadow-sm px-3 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0">
                    {isMaster && (
                      <label className="inline-flex items-center gap-2 font-semibold text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          onChange={() => {
                            if (allSelected) {
                              setSelectedIds(new Set());
                            } else {
                              setSelectedIds(new Set(monthCardTxs.map((tx) => tx.id)));
                            }
                          }}
                          className="w-4 h-4 rounded accent-[#0057B8]"
                        />
                        <span>Selecionar todos os visíveis ({monthCardTxs.length})</span>
                      </label>
                    )}

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] sm:border-l sm:border-[#CBD5E1] dark:sm:border-[#334155] sm:pl-3">
                      <span className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {monthCardTxs.length} {monthCardTxs.length === 1 ? 'visível' : 'visíveis'} •{' '}
                        {formatMoney(filteredTotal, hideValues)}
                      </span>
                      <span className="num-value text-[#047857] dark:text-[#34D399] font-medium">
                        Pago: {formatMoney(visiblePaidSum, hideValues)}{' '}
                        <span className="opacity-75">({visiblePaidCount})</span>
                      </span>
                      <span className="num-value text-[#B45309] dark:text-[#FBBF24] font-medium">
                        Em aberto: {formatMoney(visibleOpenSum, hideValues)}{' '}
                        <span className="opacity-75">({visibleOpenCount})</span>
                      </span>
                    </div>
                  </div>

                  {isMaster && (
                    <div className="flex flex-wrap items-center gap-2 ml-auto">
                      {selectedVisible.length > 0 && (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#0057B8]/12 dark:bg-[#3B82F6]/20 border border-[#0057B8]/30 dark:border-[#3B82F6]/40 text-[11px] font-bold num-value text-[#0057B8] dark:text-[#93C5FD]">
                          Selecionados: {selectedVisible.length} •{' '}
                          {formatMoney(selectedSum, hideValues)}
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
                          setSelectedIds(new Set(monthCardTxs.map((tx) => tx.id)));
                          setBulkDeleteFilterLabel(`Filtro atual (${activeFilterDesc})`);
                          setBulkDeleteModalOpen(true);
                        }}
                        className="min-h-[32px] px-2.5 rounded-lg border border-[#B91C1C]/35 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#B91C1C]/10 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        {cycleLocked ? <Lock className="w-3 h-3" /> : <Trash2 className="w-3 h-3" />}
                        <span>Limpar este filtro/mês</span>
                      </button>
                    </div>
                  )}
                </div>

                {isMaster && selectedVisible.length > 0 && (
                  <div className="rounded-xl border-2 border-[#0057B8]/40 dark:border-[#3B82F6]/45 bg-[#EFF6FF]/70 dark:bg-[#1E3A5F]/40 p-3 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        Ações em Lote · {selectedVisible.length} item(ns) · Soma:{' '}
                        <strong className="num-value text-[#0057B8] dark:text-[#60A5FA]">
                          {formatMoney(selectedSum, hideValues)}
                        </strong>
                      </span>
                      {cycleLocked && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#B45309] dark:text-[#FCD34D]">
                          <Lock className="w-3.5 h-3.5" />
                          Reabra o ciclo no perfil Master para alterar
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {onBulkMarkPaid && selectedUnpaid.length > 0 && (
                        <button
                          type="button"
                          disabled={cycleLocked}
                          onClick={() => setBulkMarkPaidModalOpen(true)}
                          className="min-h-[36px] px-3 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Marcar selecionados como Pago ({selectedUnpaid.length})</span>
                        </button>
                      )}
                      {onBulkEditTransactions && (
                        <button
                          type="button"
                          disabled={cycleLocked}
                          onClick={() => setBulkEditModalOpen(true)}
                          className="min-h-[36px] px-3 rounded-xl bg-[#0057B8] hover:bg-[#004696] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Editar em lote ({selectedVisible.length})</span>
                        </button>
                      )}
                      {onBulkDeleteTransactions && (
                        <button
                          type="button"
                          disabled={cycleLocked}
                          onClick={() => {
                            setBulkDeleteFilterLabel(undefined);
                            setBulkDeleteModalOpen(true);
                          }}
                          className="min-h-[36px] px-3 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Excluir em lote ({selectedVisible.length})</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedIds(new Set())}
                        className="min-h-[36px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#CBD5E1] text-xs font-semibold ml-auto"
                      >
                        Limpar seleção
                      </button>
                    </div>
                  </div>
                )}
              </>
            );
          })()}

          {monthCardTxs.length === 0 ? (
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-8 text-center">
              Nenhum lançamento encontrado para este recorte em{' '}
              {formatCompetenciaLong(selectedCompetencia)}.
            </p>
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#2A384C]">
              {monthCardTxs.map((tx) => {
                const cat = getTransactionCategory(tx);
                const sub = getTransactionSubcategory(tx);
                const originBadge = getTransactionOriginBadge(tx);
                const isProjected = tx.projectedStatus === 'Previsto' && !tx.checked;
                const isLinked = Boolean(tx.linkedInvoiceId);
                const isAdvance = isPartnerAdvanceTransaction(tx);
                const isNaoSaida = classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida;
                const isInCost = !tx.excludedFromMonthCost && !isLinked && !isAdvance && !isNaoSaida;
                const isCardTx = tx.kind === 'cartao' || Boolean(tx.cardName);
                const originMismatch = detectCardOriginMismatch(tx);
                const dueTier =
                  !isCardTx && !cycleLocked && !isNaoSaida
                    ? getDueDateAlertTier(tx.dueDate || tx.purchaseDate, tx.checked)
                    : null;
                const hasSeparatePurchaseDate = Boolean(
                  !isCardTx && tx.purchaseDate && tx.dueDate && tx.purchaseDate !== tx.dueDate
                );
                const isRowSelected = selectedIds.has(tx.id);
                const mutationGuard = canUserMutateTransaction({
                  tx,
                  currentUserEmail,
                  cycleLocked,
                  effectiveRole,
                  masterEmail: db.masterEmail,
                });
                const canDeleteTx = mutationGuard.allowed;
                const canEditTx =
                  mutationGuard.allowed &&
                  (isCardTx ? Boolean(onEditCardTransaction) : Boolean(onOpenBillForEdit));
                const captureOriginBadge = getTransactionOriginDisplayBadge(tx);

                return (
                  <div
                    key={tx.id}
                    className={`py-2.5 flex items-center justify-between gap-2.5 transition-colors ${
                      isLinked ? 'opacity-65' : ''
                    } ${
                      isRowSelected
                        ? 'bg-[#EFF6FF]/65 dark:bg-[#1E3A5F]/35 -mx-2 px-2 rounded-xl'
                        : ''
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {isMaster && (
                        <label className="shrink-0 cursor-pointer flex items-center justify-center min-h-[28px] min-w-[20px]">
                          <input
                            type="checkbox"
                            checked={isRowSelected}
                            onChange={() =>
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(tx.id)) next.delete(tx.id);
                                else next.add(tx.id);
                                return next;
                              })
                            }
                            aria-label={`Selecionar ${tx.description}`}
                            className="w-4 h-4 rounded accent-[#0057B8]"
                          />
                        </label>
                      )}
                      <button
                        type="button"
                        disabled={cycleLocked}
                        onClick={() => onToggleChecked(tx)}
                        className="min-h-[34px] min-w-[30px] flex items-center justify-center shrink-0 text-[#047857] dark:text-[#10B981] disabled:opacity-40"
                        title={tx.checked ? 'Conferido / Pago' : 'Marcar como conferido / pago'}
                        aria-label={tx.checked ? 'Desmarcar pago' : 'Marcar pago'}
                      >
                        {tx.checked ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : (
                          <Circle className="w-4 h-4 text-[#94A3B8]" />
                        )}
                      </button>

                      {/* Readable Mobile-First 2-Line Row Content */}
                      <div className="min-w-0 flex-1 space-y-1">
                        {/* Line 1: Clean Description (no inline badge clutter, wraps up to 2 lines cleanly on mobile) */}
                        <p
                          className={`text-xs sm:text-sm font-bold leading-snug break-words line-clamp-2 ${
                            tx.checked || isLinked
                              ? 'line-through text-[#64748B]'
                              : 'text-[#0F172A] dark:text-[#F8FAFC]'
                          }`}
                        >
                          {tx.description}
                        </p>

                        {/* Line 2: Secondary Row — Card/Channel, k/N, Status & Scannable Badges */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#0F172A] text-[#334155] dark:text-[#CBD5E1] shrink-0">
                            {tx.cardName || tx.boletoPixType || tx.paymentMethod || 'Pix'}
                          </span>
                          {tx.totalInstallments > 1 && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA] tabular-nums shrink-0">
                              {tx.installmentNumber}/{tx.totalInstallments}
                            </span>
                          )}
                          {isInCost ? (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#1E3A5F] text-[#1D4ED8] dark:text-[#93C5FD] shrink-0">
                              No custo
                            </span>
                          ) : isAdvance ? (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FFFBEB] dark:bg-[#332718] text-[#92400E] dark:text-[#FDE68A] shrink-0">
                              Sócio
                            </span>
                          ) : (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#0F172A] text-[#64748B] dark:text-[#94A3B8] shrink-0">
                              {isLinked ? 'Conciliado' : 'Fora do custo'}
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                              originBadge === 'Fatura Fechada'
                                ? 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                                : originBadge === 'Parcela k/N'
                                  ? 'bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#1D4ED8] dark:text-[#93C5FD]'
                                  : isRecurringMonthlySeriesBill(tx)
                                    ? 'bg-[#F5F3FF] dark:bg-[#2B2242] text-[#5B21B6] dark:text-[#DDD6FE]'
                                    : isAvulsoPixBill(tx)
                                      ? 'bg-[#F0FDFA] dark:bg-[#163338] text-[#115E59] dark:text-[#99F6E4]'
                                      : 'bg-[#F1F5F9] dark:bg-[#0F172A] text-[#475569] dark:text-[#CBD5E1]'
                            }`}
                          >
                            {originBadge}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                              captureOriginBadge === 'Voz'
                                ? 'bg-[#E0F2FE] dark:bg-[#0284C7]/20 text-[#0369A1] dark:text-[#7DD3FC]'
                                : captureOriginBadge === 'Foto'
                                  ? 'bg-[#F3E8FF] dark:bg-[#7C3AED]/20 text-[#6D28D9] dark:text-[#C4B5FD]'
                                  : captureOriginBadge === 'Importado'
                                    ? 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                                    : 'bg-[#F8FAFC] dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-[#334155] text-[#475569] dark:text-[#94A3B8]'
                            }`}
                            title={`Origem do registro: ${captureOriginBadge}`}
                          >
                            {captureOriginBadge}
                          </span>
                          {dueTier && dueTier.isDueSoonOrOverdue && (
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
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
                          {originMismatch && (
                            <span
                              title={`Divergência detectada: ${originMismatch} (cartão atual: ${tx.cardName})`}
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D] shrink-0 inline-flex items-center gap-0.5"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              <span>Divergência</span>
                            </span>
                          )}
                          {isProjected && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D] shrink-0">
                              Projetado
                            </span>
                          )}
                        </div>

                        {/* Metadata Line: Date & Category */}
                        <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] break-words">
                          {hasSeparatePurchaseDate
                            ? `Compra ${formatISOToBR(tx.purchaseDate)} · Venc. ${formatISOToBR(tx.dueDate || tx.purchaseDate)}`
                            : formatISOToBR(tx.dueDate || tx.purchaseDate)}{' '}
                          · {cat} / {sub}
                          {tx.attachmentNote ? ` · Ref.: ${tx.attachmentNote}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <div className="text-right mr-0.5">
                        <p
                          className={`text-xs sm:text-sm font-extrabold num-value ${
                            isLinked
                              ? 'text-[#64748B] line-through'
                              : 'text-[#0F172A] dark:text-[#F8FAFC]'
                          }`}
                        >
                          {formatMoney(tx.amount, hideValues)}
                        </p>
                        <p
                          className={`text-[10px] font-semibold ${
                            isLinked
                              ? 'text-[#047857] dark:text-[#10B981]'
                              : tx.checked
                                ? 'text-[#047857] dark:text-[#10B981]'
                                : isProjected
                                  ? 'text-[#B45309] dark:text-[#F59E0B]'
                                  : 'text-[#64748B] dark:text-[#94A3B8]'
                          }`}
                        >
                          {isLinked
                            ? 'Vinculado'
                            : tx.checked
                              ? 'Pago'
                              : isProjected
                                ? 'Projetado'
                                : 'Em aberto'}
                        </p>
                      </div>
                      {canEditTx && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isCardTx) openEditCardModal(tx);
                            else onOpenBillForEdit?.(tx);
                          }}
                          className="min-h-[34px] min-w-[32px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8] hover:bg-[#F1F5F9] dark:hover:bg-[#0F172A]"
                          title={`Editar ${tx.description}`}
                          aria-label={`Editar ${tx.description}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDeleteTx && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTx(tx)}
                          className="min-h-[34px] min-w-[32px] flex items-center justify-center rounded-lg text-[#B91C1C] dark:text-[#EF4444] hover:bg-[#B91C1C]/10"
                          aria-label={`Excluir ${tx.description}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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

      {/* Fast Individual Edit Lateral Slide-Over Drawer (open/future cycles only) */}
      {editingTx && (
        <div
          className="fixed inset-0 z-[72] flex justify-end bg-slate-950/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Editar lançamento ou projeção"
          onClick={() => setEditingTx(null)}
        >
          <div
            className="w-full max-w-md h-full overflow-y-auto bg-white dark:bg-[#1E293B] border-l border-[#E2E8F0] dark:border-[#2A384C] p-5 space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Editar Lançamento / Projeção
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  {editingTx.cardName || 'Cartão'} · {getTransactionOriginBadge(editingTx)}
                  {editingTx.totalInstallments > 1
                    ? ` (${editingTx.installmentNumber}/${editingTx.totalInstallments})`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                aria-label="Fechar edição"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#475569]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Descrição
                </span>
                <input
                  type="text"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Valor (R$)
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={editAmountInput}
                    onChange={(e) => setEditAmountInput(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Competência (AAAA-MM)
                  </span>
                  <input
                    type="month"
                    value={editCompetencia}
                    onChange={(e) => setEditCompetencia(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Data
                  </span>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Categoria
                  </span>
                  <select
                    value={editCategory}
                    onChange={(e) => {
                      const next = e.target.value as ExpenseCategory;
                      setEditCategory(next);
                      const obj = categories.find((c) => c.name === next);
                      setEditSubcategory(obj?.subcategories[0] || 'Outros');
                    }}
                    className="w-full min-h-[42px] px-2.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Observação
                </span>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="Nota opcional..."
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              {editingTx.totalInstallments === 1 && (
                <label className="flex items-center gap-2 text-xs text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editIsClosedInvoice}
                    onChange={(e) => setEditIsClosedInvoice(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#047857]"
                  />
                  <span className="font-semibold">Fatura Fechada do ciclo</span>
                </label>
              )}

              {editingTx.totalInstallments > 1 && (
                <div className="grid grid-cols-2 gap-1.5 pt-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setEditScope('single')}
                    className={`min-h-[36px] rounded-lg border font-bold ${
                      editScope === 'single'
                        ? 'bg-[#0057B8]/12 border-[#0057B8]/40 text-[#0057B8] dark:text-[#3B82F6]'
                        : 'border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                    }`}
                  >
                    Só esta parcela
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditScope('future')}
                    className={`min-h-[36px] rounded-lg border font-bold ${
                      editScope === 'future'
                        ? 'bg-[#0057B8]/12 border-[#0057B8]/40 text-[#0057B8] dark:text-[#3B82F6]'
                        : 'border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                    }`}
                  >
                    Esta e futuras abertas
                  </button>
                </div>
              )}

              <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                Ciclos travados (ex.: fechamentos anteriores) nunca são alterados nem recebem log de reabertura.
              </p>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => handleSaveCardEdit(false)}
                className="w-full min-h-[42px] rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-bold"
              >
                Salvar alterações
              </button>
              {!editingTx.checked && (
                <button
                  type="button"
                  onClick={() => handleSaveCardEdit(true)}
                  className="w-full min-h-[42px] rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Salvar e Promover para Pago / Confirmado</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="w-full min-h-[38px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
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
              <div className="flex items-center gap-2 text-[#B91C1C] dark:text-[#EF4444]">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Mover para Lixeira?
                </h3>
              </div>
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
                Excluir apenas este lançamento
              </button>
              {confirmDeleteTx.totalInstallments > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteTransaction(confirmDeleteTx, 'future');
                    setConfirmDeleteTx(null);
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-[#B91C1C]/40 text-[#B91C1C] dark:text-[#EF4444] text-xs font-semibold"
                >
                  Excluir esta parcela e futuras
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
      {/* Bulk Mark Paid Modal (with mandatory Backups snapshot confirmation) */}
      <BulkMarkPaidConfirmModal
        open={bulkMarkPaidModalOpen}
        onClose={() => setBulkMarkPaidModalOpen(false)}
        db={db}
        selectedTransactions={monthCardTxs.filter(
          (tx) => selectedIds.has(tx.id) && !tx.checked && !tx.linkedInvoiceId
        )}
        competencia={selectedCompetencia}
        hideValues={hideValues}
        isCycleLocked={cycleLocked}
        isMaster={isMaster}
        onConfirm={() => {
          const targets = monthCardTxs.filter(
            (tx) => selectedIds.has(tx.id) && !tx.checked && !tx.linkedInvoiceId
          );
          if (targets.length > 0 && onBulkMarkPaid) {
            onBeforeBatchImportSnapshot?.(
              `Snapshot pré-baixa em lote (${targets.length} item(ns) · ${selectedCompetencia})`
            );
            onBulkMarkPaid(targets);
            setSelectedIds(new Set());
          }
        }}
      />

      {/* Bulk Edit & Bulk Delete Modals (Cards) */}
      <BulkEditTransactionsModal
        open={bulkEditModalOpen}
        onClose={() => setBulkEditModalOpen(false)}
        selectedTransactions={monthCardTxs.filter((tx) => selectedIds.has(tx.id))}
        competencia={selectedCompetencia}
        categories={categories}
        cards={activeCards}
        hideValues={hideValues}
        isCycleLocked={cycleLocked}
        isMaster={isMaster}
        onConfirm={(payload) => {
          const targets = monthCardTxs.filter((tx) => selectedIds.has(tx.id));
          if (targets.length > 0 && onBulkEditTransactions) {
            onBulkEditTransactions(targets, payload, selectedCompetencia);
            setSelectedIds(new Set());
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
        selectedTransactions={monthCardTxs.filter((tx) => selectedIds.has(tx.id))}
        competencia={selectedCompetencia}
        filterLabel={bulkDeleteFilterLabel}
        hideValues={hideValues}
        isCycleLocked={cycleLocked}
        isMaster={isMaster}
        onConfirm={(scope, options) => {
          const targets = monthCardTxs.filter((tx) => selectedIds.has(tx.id));
          if (targets.length > 0 && onBulkDeleteTransactions) {
            onBulkDeleteTransactions(targets, scope, {
              downloadJson: options.downloadJson,
              downloadCsv: options.downloadCsv,
              competencia: selectedCompetencia,
              filterLabel: bulkDeleteFilterLabel,
            });
            setSelectedIds(new Set());
            setBulkDeleteFilterLabel(undefined);
          }
        }}
      />
    </div>
  );
}
