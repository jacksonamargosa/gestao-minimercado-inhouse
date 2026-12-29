import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  History,
  Lock,
  Plus,
  Receipt,
  Trash2,
  X,
} from 'lucide-react';
import {
  type BillEditScope,
  type BillOrPixEditPayload,
  type BulkTransactionEditPayload,
  type CardOrProjectionEditPayload,
  type EvandroConferenciaStatus,
  type FinanceTransaction,
  type InterTransferEntry,
  type InvoiceReconciliationRecord,
  type LocalFinanceDB,
  type MainTab,
  type OfficialPaymentFilter,
  type PurchaseOriginFilter,
  type RecurringExpenseRule,
  type UserRole,
} from '../types/finance';
import {
  classifyAvulsoSubcategory,
  classifyTransactionFlow,
  computeCycleBillsBreakdown,
  computeCyclePayableBreakdown,
  computeRestockCeilingSummary,
  createBillOrPixTransactions,
  getCategories,
  getOriginMonthPostDatedBoletoTrails,
  getTransactionCategory,
  getTransactionOriginBadge,
  getTransactionSubcategory,
  isAvulsoPixBill,
  isCycleLocked,
  isRecurringMonthlySeriesBill,
  type ManualInvoiceLinkPatch,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  clampDateInCompetencia,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
} from '../utils/format';
import type { ThemeMode } from '../hooks/useTheme';
import { FaturasCartoesTab } from './FaturasCartoesTab';
import { BoletosPixTab } from './BoletosPixTab';
import { FutureCashRadarCard } from './FutureCashRadarCard';
import {
  CyclePayableStackedChart,
  type PayableSliceKey,
} from './CyclePayableStackedChart';
import { CycleCardsStrip } from './CycleCardsStrip';
import {
  RecurringBatchLauncher,
  type RecurringBatchItemPayload,
} from './RecurringBatchLauncher';
import { EvandroConferencePanel } from './EvandroConferencePanel';
import { DuplicityDryRunPanel } from './DuplicityDryRunPanel';
import { ScopedCycleCleanupModal } from './ScopedCycleCleanupModal';
import type { CleanupScopeId } from '../utils/scopedCleanup';

type CostFormTab = 'todos' | 'cartoes' | 'recorrentes' | 'avulsos_pix' | 'adiantamento_socio';

interface ComprasCustosTabProps {
  db: LocalFinanceDB;
  effectiveRole: UserRole;
  currentUserEmail: string;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  selectedPaymentFilter: OfficialPaymentFilter;
  onChangePaymentFilter: (filter: OfficialPaymentFilter) => void;
  theme: ThemeMode;
  hideValues: boolean;
  openImportSignal: number;
  onTriggerImportInvoice: () => void;
  onRequestAddTransactions: (
    txs: FinanceTransaction[],
    recurringRule?: RecurringExpenseRule,
    successMessage?: string,
    replaceTransactionIds?: string[]
  ) => void;
  onToggleChecked: (tx: FinanceTransaction) => void;
  onEditBillTransaction: (
    tx: FinanceTransaction,
    updates: BillOrPixEditPayload,
    scope: BillEditScope
  ) => void;
  onEditCardTransaction?: (
    tx: FinanceTransaction,
    updates: CardOrProjectionEditPayload,
    scope: 'single' | 'future'
  ) => void;
  onReconcileInvoice?: (invoiceId: string, itemIds: string[]) => void;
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
  onPullRecurringFixedExpenses?: (competencia: string) => void;
  onSaveRecurringRules?: (rules: RecurringExpenseRule[], logSummary?: string) => void;
  onBatchInsertRecurring?: (items: RecurringBatchItemPayload[]) => void;
  onToggleExcludedFromMonthCost?: (tx: FinanceTransaction) => void;
  onLinkManualInvoiceMatches?: (patches: ManualInvoiceLinkPatch[]) => void;
  onBeforeBatchImportSnapshot?: (reason: string) => void;
  onRecordInvoiceReconciliation?: (rec: InvoiceReconciliationRecord) => void;
  onOpenAuditDrawer?: () => void;
  onOpenProjectionInFechamento?: () => void;
  onOpenInvoiceConference?: (cardName?: string) => void;
  onConfirmInvoiceAdjustment?: (competencia: string, cardName: string) => void;
  focusDueAlertsSignal?: number;
  onUpdateEvandroStatus?: (
    tx: FinanceTransaction,
    nextStatus: EvandroConferenciaStatus,
    note?: string
  ) => void;
  onRegisterEvandroPixSettlement?: (params: {
    competencia: string;
    reembolsoCartaoOperacional: number;
    proLaboreAmount: number;
    settledTransactionIds: string[];
  }) => void;
  onExecuteSafeDeduplication?: (params: {
    competencia: string;
    txIds: string[];
    downloadBackup: boolean;
  }) => void;
  onExecuteScopedCleanup?: (params: {
    competencia: string;
    scope: CleanupScopeId;
    confirmCycleCode: string;
    syncDeletionToSheets: boolean;
  }) => void;
  onNavigateTab: (tab: MainTab) => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

const COST_FORM_STYLES: Record<
  CostFormTab,
  {
    dot: string;
    active: string;
    idle: string;
  }
> = {
  todos: {
    dot: 'bg-[#64748B] dark:bg-[#94A3B8]',
    active:
      'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent',
    idle:
      'bg-[#F8FAFC] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#2A384C] hover:border-[#94A3B8]',
  },
  cartoes: {
    dot: 'bg-[#2563EB] dark:bg-[#60A5FA]',
    active:
      'bg-[#EFF6FF] dark:bg-[#1E3A5F] text-[#1D4ED8] dark:text-[#DBEAFE] border-[#2563EB]/60 dark:border-[#60A5FA]/70',
    idle:
      'bg-[#F8FAFC] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] border-[#2563EB]/25 dark:border-[#2A384C] hover:border-[#2563EB]/55 dark:hover:border-[#60A5FA]/55',
  },
  recorrentes: {
    dot: 'bg-[#6D28D9] dark:bg-[#A78BFA]',
    active:
      'bg-[#F5F3FF] dark:bg-[#2B2242] text-[#5B21B6] dark:text-[#EDE9FE] border-[#6D28D9]/60 dark:border-[#A78BFA]/70',
    idle:
      'bg-[#F8FAFC] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] border-[#6D28D9]/25 dark:border-[#2A384C] hover:border-[#6D28D9]/55 dark:hover:border-[#A78BFA]/55',
  },
  avulsos_pix: {
    dot: 'bg-[#0F766E] dark:bg-[#2DD4BF]',
    active:
      'bg-[#F0FDFA] dark:bg-[#163338] text-[#115E59] dark:text-[#CCFBF1] border-[#0F766E]/60 dark:border-[#2DD4BF]/70',
    idle:
      'bg-[#F8FAFC] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] border-[#0F766E]/25 dark:border-[#2A384C] hover:border-[#0F766E]/55 dark:hover:border-[#2DD4BF]/55',
  },
  adiantamento_socio: {
    dot: 'bg-[#B45309] dark:bg-[#F59E0B]',
    active:
      'bg-[#FFFBEB] dark:bg-[#332718] text-[#92400E] dark:text-[#FDE68A] border-[#B45309]/60 dark:border-[#F59E0B]/70',
    idle:
      'bg-[#F8FAFC] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] border-[#B45309]/25 dark:border-[#2A384C] hover:border-[#B45309]/55 dark:hover:border-[#F59E0B]/55',
  },
};

export function ComprasCustosTab({
  db,
  effectiveRole,
  currentUserEmail,
  selectedCompetencia,
  onChangeCompetencia,
  selectedPaymentFilter,
  onChangePaymentFilter,
  theme,
  hideValues,
  openImportSignal,
  onTriggerImportInvoice,
  onRequestAddTransactions,
  onToggleChecked,
  onEditBillTransaction,
  onEditCardTransaction,
  onReconcileInvoice,
  onDeleteTransaction,
  onBulkMarkPaid,
  onBulkEditTransactions,
  onBulkDeleteTransactions,
  onPullRecurringFixedExpenses,
  onSaveRecurringRules,
  onBatchInsertRecurring,
  onToggleExcludedFromMonthCost,
  onLinkManualInvoiceMatches,
  onBeforeBatchImportSnapshot,
  onRecordInvoiceReconciliation,
  onOpenAuditDrawer,
  onOpenProjectionInFechamento,
  onOpenInvoiceConference,
  onConfirmInvoiceAdjustment,
  focusDueAlertsSignal = 0,
  onUpdateEvandroStatus,
  onRegisterEvandroPixSettlement,
  onExecuteSafeDeduplication,
  onExecuteScopedCleanup,
  onNavigateTab,
  onNotify,
}: ComprasCustosTabProps) {
  const isMaster = effectiveRole === 'master';
  const [costForm, setCostForm] = useState<CostFormTab>(() =>
    selectedPaymentFilter === 'Boletos e Pix'
      ? 'recorrentes'
      : selectedPaymentFilter !== 'Todos'
        ? 'cartoes'
        : 'todos'
  );
  const [originFilter, setOriginFilter] = useState<PurchaseOriginFilter>('todos');
  const [recurringLauncherOpen, setRecurringLauncherOpen] = useState(false);
  const [scopedCleanupOpen, setScopedCleanupOpen] = useState(false);
  const [bulkModeSignal, setBulkModeSignal] = useState(0);
  const [pendingEditBillTx, setPendingEditBillTx] = useState<FinanceTransaction | null>(null);
  const [blockBanner, setBlockBanner] = useState<{
    message: string;
    existingTx?: FinanceTransaction;
  } | null>(null);

  useEffect(() => {
    if (focusDueAlertsSignal > 0 && isMaster) {
      setCostForm('todos');
      setOriginFilter('todos');
      onChangePaymentFilter('Todos');
    }
  }, [focusDueAlertsSignal, isMaster]);

  const categories = useMemo(() => getCategories(db), [db]);

  const effectiveFilter: OfficialPaymentFilter =
    !isMaster && selectedPaymentFilter === 'Boletos e Pix' ? 'Todos' : selectedPaymentFilter;

  // Keep costForm synchronized when external shortcuts (Global Search, Extrato, Inbox) set selectedPaymentFilter
  useEffect(() => {
    if (!isMaster) {
      if (costForm === 'recorrentes' || costForm === 'avulsos_pix' || costForm === 'adiantamento_socio') {
        setCostForm('todos');
      }
      return;
    }
    if (
      selectedPaymentFilter === 'Cartão Atacadão' ||
      selectedPaymentFilter === 'Banco Inter' ||
      selectedPaymentFilter === 'Cartão Evandro'
    ) {
      setCostForm('cartoes');
    } else if (
      selectedPaymentFilter === 'Boletos e Pix' &&
      costForm !== 'recorrentes' &&
      costForm !== 'avulsos_pix' &&
      costForm !== 'adiantamento_socio'
    ) {
      setCostForm('recorrentes');
    }
  }, [selectedPaymentFilter, isMaster]);

  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const restockSummary = useMemo(
    () => computeRestockCeilingSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const billsBreakdown = useMemo(
    () => (isMaster ? computeCycleBillsBreakdown(db, selectedCompetencia) : null),
    [db, selectedCompetencia, isMaster]
  );

  const payableBreakdown = useMemo(
    () => (isMaster ? computeCyclePayableBreakdown(db, selectedCompetencia) : null),
    [db, selectedCompetencia, isMaster]
  );

  const originBoletoTrails = useMemo(
    () => (isMaster ? getOriginMonthPostDatedBoletoTrails(db, selectedCompetencia) : []),
    [db, selectedCompetencia, isMaster]
  );

  // Split preview items cleanly into Recorrentes vs Avulsos / Boleto / Pix for the "Todos" overview
  const { recurringPreviewItems, avulsoPreviewItems } = useMemo(() => {
    if (!billsBreakdown) {
      return { recurringPreviewItems: [], avulsoPreviewItems: [] };
    }
    const recurring: FinanceTransaction[] = [];
    const avulsos: FinanceTransaction[] = [];
    for (const tx of billsBreakdown.items) {
      if (isRecurringMonthlySeriesBill(tx)) recurring.push(tx);
      else if (isAvulsoPixBill(tx)) avulsos.push(tx);
    }
    return { recurringPreviewItems: recurring, avulsoPreviewItems: avulsos };
  }, [billsBreakdown]);

  const handleSelectCostForm = (nextForm: CostFormTab) => {
    setCostForm(nextForm);
    if (nextForm === 'todos') {
      setOriginFilter('todos');
      onChangePaymentFilter('Todos');
    } else if (nextForm === 'cartoes') {
      setOriginFilter('todos');
      if (effectiveFilter === 'Boletos e Pix') {
        onChangePaymentFilter('Todos');
      }
    } else if (nextForm === 'recorrentes') {
      setOriginFilter('recorrentes');
      onChangePaymentFilter('Boletos e Pix');
    } else if (nextForm === 'avulsos_pix') {
      setOriginFilter('avulsos_pix');
      onChangePaymentFilter('Boletos e Pix');
    } else if (nextForm === 'adiantamento_socio') {
      setOriginFilter('adiantamento_socio');
      onChangePaymentFilter('Boletos e Pix');
    }
  };

  const activeChartSlice: PayableSliceKey | null =
    costForm === 'cartoes'
      ? 'cartoes'
      : costForm === 'recorrentes'
        ? 'recorrentes'
        : costForm === 'avulsos_pix'
          ? 'avulsos_pix'
          : null;

  const handleSelectChartSlice = (slice: PayableSliceKey | null) => {
    if (!slice) {
      handleSelectCostForm('todos');
      return;
    }
    handleSelectCostForm(slice);
  };

  const handleSelectOriginFilter = (nextOrigin: PurchaseOriginFilter) => {
    setOriginFilter(nextOrigin);
    if (nextOrigin === 'recorrentes' && isMaster) {
      setCostForm('recorrentes');
      onChangePaymentFilter('Boletos e Pix');
    } else if (nextOrigin === 'avulsos_pix' && isMaster) {
      setCostForm('avulsos_pix');
      onChangePaymentFilter('Boletos e Pix');
    } else if (nextOrigin === 'adiantamento_socio' && isMaster) {
      setCostForm('adiantamento_socio');
      onChangePaymentFilter('Boletos e Pix');
    } else if (
      (nextOrigin === 'parcelas' || nextOrigin === 'faturas_fechadas') &&
      effectiveFilter === 'Boletos e Pix'
    ) {
      setCostForm('cartoes');
      onChangePaymentFilter('Todos');
    }
  };

  const handleImportClick = () => {
    if (cycleLocked) {
      setBlockBanner({
        message: `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está Travado — importação bloqueada para preservar o histórico.`,
      });
      return;
    }
    if (effectiveFilter === 'Boletos e Pix') {
      setCostForm('cartoes');
      onChangePaymentFilter('Todos');
    }
    onTriggerImportInvoice();
  };

  const handleOpenExistingBillForEdit = (tx: FinanceTransaction) => {
    setBlockBanner(null);
    setCostForm(isRecurringMonthlySeriesBill(tx) ? 'recorrentes' : 'avulsos_pix');
    setOriginFilter(isRecurringMonthlySeriesBill(tx) ? 'recorrentes' : 'avulsos_pix');
    onChangePaymentFilter('Boletos e Pix');
    setPendingEditBillTx(tx);
  };

  const handlePreviewIncludeInCost = (tx: FinanceTransaction) => {
    if (cycleLocked) {
      setBlockBanner({
        message: `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está Travado — alteração bloqueada.`,
      });
      return;
    }
    if (tx.amount <= 0) {
      handleOpenExistingBillForEdit(tx);
      onNotify(`Informe o valor de "${tx.description}" para incluir no custo do mês.`, 'warning');
      return;
    }
    if (tx.excludedFromMonthCost && onToggleExcludedFromMonthCost) {
      onToggleExcludedFromMonthCost(tx);
      return;
    }
    if (tx.id.startsWith('VIRTUAL-')) {
      const rawDate = tx.dueDate || tx.purchaseDate || `${selectedCompetencia}-10`;
      const day = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? Number.parseInt(rawDate.slice(8, 10), 10) || 10
        : 10;
      const created = createBillOrPixTransactions({
        description: tx.description,
        paymentMethod: tx.boletoPixType === 'Pix' || tx.paymentMethod === 'Pix' ? 'Pix' : 'Boleto',
        amount: tx.amount,
        dueDate: clampDateInCompetencia(selectedCompetencia, day),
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

  const handlePreviewDuplicateCard = (tx: FinanceTransaction) => {
    if (cycleLocked) {
      setBlockBanner({
        message: `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está Travado — duplicação bloqueada.`,
      });
      return;
    }
    if (tx.amount <= 0) {
      handleOpenExistingBillForEdit(tx);
      onNotify(`Informe um valor válido antes de duplicar "${tx.description}".`, 'warning');
      return;
    }
    const rawDate = tx.dueDate || tx.purchaseDate || `${selectedCompetencia}-10`;
    const day = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
      ? Number.parseInt(rawDate.slice(8, 10), 10) || 10
      : 10;
    const created = createBillOrPixTransactions({
      description: tx.description,
      paymentMethod: tx.boletoPixType === 'Pix' || tx.paymentMethod === 'Pix' ? 'Pix' : 'Boleto',
      amount: tx.amount,
      dueDate: clampDateInCompetencia(selectedCompetencia, day),
      forcedCompetencia: selectedCompetencia,
      totalInstallments: 1,
      isRecurring: false,
      recurringRuleId: tx.recurringRuleId || tx.serieRecorrenciaId,
      isPartnerAdvance: tx.isPartnerAdvance,
      excludedFromMonthCost: false,
      category: getTransactionCategory(tx),
      subcategory: getTransactionSubcategory(tx),
      note: tx.note
        ? `${tx.note} (duplicado)`
        : `Duplicado em ${formatCompetenciaShort(selectedCompetencia)}`,
      createdBy: currentUserEmail,
    });
    onRequestAddTransactions(
      created.transactions,
      undefined,
      `"${tx.description}" duplicado em ${formatCompetenciaShort(selectedCompetencia)}.`
    );
  };

  const isBillsMode =
    isMaster &&
    (effectiveFilter === 'Boletos e Pix' ||
      costForm === 'recorrentes' ||
      costForm === 'avulsos_pix' ||
      costForm === 'adiantamento_socio');

  const costFormTabs: { id: CostFormTab; label: string; count?: number; masterOnly?: boolean }[] = [
    { id: 'todos', label: 'Todos' },
    {
      id: 'cartoes',
      label: 'Cartões',
      count: payableBreakdown?.cartoes.count,
    },
    {
      id: 'recorrentes',
      label: 'Recorrentes',
      count: payableBreakdown?.recorrentes.count,
      masterOnly: true,
    },
    {
      id: 'avulsos_pix',
      label: 'Avulsos / Boleto / Pix',
      count: payableBreakdown?.avulsosPix.count,
      masterOnly: true,
    },
    {
      id: 'adiantamento_socio',
      label: 'Adiantamento Sócio',
      count: payableBreakdown?.adiantamentoSocioCount,
      masterOnly: true,
    },
  ];

  const visibleCostTabs = costFormTabs.filter((t) => isMaster || !t.masterOnly);

  return (
    <div className="space-y-4">
      {/* Clean Header + Cost-Form Tabs (with discreet distinct colors) + Discreet 3-Month Projection Link */}
      <div className="bg-white dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#2A384C] rounded-2xl p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#2A384C]"
            aria-label="Mês anterior"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <div className="text-center min-w-0 flex-1 space-y-0.5 px-1">
            <h1 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC] flex flex-wrap items-center justify-center gap-1.5 leading-tight">
              <span className="sm:hidden">
                {isMaster ? 'Saídas' : 'Cartões'} · {formatCompetenciaShort(selectedCompetencia)}
              </span>
              <span className="hidden sm:inline">
                {isMaster ? 'Saídas' : 'Saídas / Cartões'} ·{' '}
                {formatCompetenciaLong(selectedCompetencia)}
              </span>
              {cycleLocked && <Lock className="w-4 h-4 text-[#047857] dark:text-[#10B981] shrink-0" />}
            </h1>
            <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs text-[#475569] dark:text-[#94A3B8]">
              <span>
                {restockSummary.hasActiveCeiling ? (
                  <>
                    Teto de Reposição livre:{' '}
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
                      {isMaster ? 'Aguardando checkpoint / teto' : 'Aguardando definição do Master'}
                    </strong>
                  </>
                )}
              </span>
              {isMaster && (
                <>
                  <span aria-hidden="true" className="opacity-40">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenProjectionInFechamento) {
                        onOpenProjectionInFechamento();
                      } else {
                        onNavigateTab('fechamento');
                      }
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0057B8] dark:text-[#60A5FA] hover:underline whitespace-nowrap"
                    title="Abrir Termômetro de Comprometimento (Próximos 3 Meses) na aba Fechamento"
                  >
                    <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                    <span>Projeção 3 meses (Fechamento)</span>
                    <ArrowRight className="w-3 h-3 shrink-0" />
                  </button>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, 1))}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#2A384C]"
            aria-label="Próximo mês"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        {/* Cost-Form Filter Tabs (Discreet distinct colors) + Master Quick Actions */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
          <div
            className="flex items-center gap-1.5 overflow-x-auto scroll-strip pb-0.5 min-w-0"
            role="tablist"
            aria-label="Formas de custo em Saídas"
          >
            {visibleCostTabs.map((tab) => {
              const active = costForm === tab.id;
              const style = COST_FORM_STYLES[tab.id];
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectCostForm(tab.id)}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors inline-flex items-center gap-1.5 ${
                    active ? style.active : style.idle
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && tab.count > 0 && (
                    <span className="text-[10px] font-bold num-value opacity-75">
                      ({tab.count})
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {isMaster && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onBatchInsertRecurring ? (
                <button
                  type="button"
                  onClick={() => setRecurringLauncherOpen(true)}
                  className="min-h-[38px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap border transition-colors bg-[#047857]/10 dark:bg-[#10B981]/15 border-[#047857]/35 dark:border-[#10B981]/40 text-[#047857] dark:text-[#34D399] hover:bg-[#047857]/18"
                >
                  <History className="w-4 h-4 shrink-0" />
                  <span>Puxar do Histórico / Série</span>
                </button>
              ) : (
                onPullRecurringFixedExpenses &&
                !cycleLocked && (
                  <button
                    type="button"
                    onClick={() => onPullRecurringFixedExpenses(selectedCompetencia)}
                    className="min-h-[38px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap border transition-colors bg-[#047857]/10 dark:bg-[#10B981]/15 border-[#047857]/35 dark:border-[#10B981]/40 text-[#047857] dark:text-[#34D399] hover:bg-[#047857]/18"
                  >
                    <History className="w-4 h-4 shrink-0" />
                    <span>Puxar do Histórico / Série</span>
                  </button>
                )
              )}
              <button
                type="button"
                onClick={handleImportClick}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap border transition-colors bg-[#7C3AED]/10 dark:bg-[#8B5CF6]/15 border-[#7C3AED]/35 dark:border-[#8B5CF6]/40 text-[#6D28D9] dark:text-[#C4B5FD] hover:bg-[#7C3AED]/18 ${
                  cycleLocked ? 'opacity-50' : ''
                }`}
              >
                <FileSpreadsheet className="w-4 h-4 shrink-0" />
                <span>Importar fatura</span>
              </button>
              {onOpenInvoiceConference && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenInvoiceConference(
                      effectiveFilter !== 'Todos' && effectiveFilter !== 'Boletos e Pix'
                        ? effectiveFilter
                        : undefined
                    )
                  }
                  className="min-h-[38px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap border transition-colors bg-[#EFF6FF] dark:bg-[#1E3A5F]/60 border-[#2563EB]/35 dark:border-[#60A5FA]/40 text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#DBEAFE] dark:hover:bg-[#1E3A5F]"
                >
                  <span>Conferir Faturas</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (cycleLocked) {
                    setBlockBanner({
                      message: `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está Travado — ações em lote bloqueadas para preservar o histórico.`,
                    });
                    onNotify(
                      'Ciclo travado — Reabra o ciclo no perfil Master para alterar.',
                      'warning'
                    );
                    return;
                  }
                  setBulkModeSignal((n) => n + 1);
                }}
                title={
                  cycleLocked
                    ? 'Reabra o ciclo no perfil Master para alterar'
                    : 'Selecionar, editar ou limpar lançamentos em lote neste mês'
                }
                className={`min-h-[38px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap border transition-colors ${
                  cycleLocked
                    ? 'bg-[#FEF3C7]/65 dark:bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#92400E] dark:text-[#FCD34D]'
                    : 'bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 border-[#0057B8]/35 dark:border-[#3B82F6]/40 text-[#0057B8] dark:text-[#60A5FA] hover:bg-[#0057B8]/18'
                }`}
              >
                {cycleLocked ? (
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <CheckSquare className="w-4 h-4 shrink-0" />
                )}
                <span>Ações em Lote do Mês</span>
              </button>
              {onExecuteScopedCleanup && (
                <button
                  type="button"
                  onClick={() => {
                    if (cycleLocked) {
                      setBlockBanner({
                        message: `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está Travado — limpeza seletiva bloqueada até reabertura formal.`,
                      });
                      onNotify(
                        'Ciclo travado — Reabra formalmente com motivo no Fechamento para limpar por escopo.',
                        'warning'
                      );
                      return;
                    }
                    setScopedCleanupOpen(true);
                  }}
                  title={
                    cycleLocked
                      ? 'Ciclo Travado — reabra no Fechamento para liberar limpeza seletiva'
                      : 'Limpar lançamentos por escopo ou cartão individual com backup automático'
                  }
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap border transition-colors ${
                    cycleLocked
                      ? 'bg-[#FEF3C7]/65 dark:bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#92400E] dark:text-[#FCD34D]'
                      : 'bg-[#FEF2F2] dark:bg-[#EF4444]/12 border-[#B91C1C]/35 dark:border-[#EF4444]/40 text-[#B91C1C] dark:text-[#FCA5A5] hover:bg-[#FEE2E2]'
                  }`}
                >
                  {cycleLocked ? (
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Limpar por escopo</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Compact Refinement Strip (only non-redundant operational flags) */}
        <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#2A384C] flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8] mr-1">
            Refinar:
          </span>
          {(
            [
              { id: 'todos', label: 'Tudo no recorte' },
              { id: 'faturas_fechadas', label: 'Faturas Fechadas' },
              { id: 'parcelas', label: 'Parcelas k/N' },
              { id: 'saidas', label: 'Somente Saídas' },
              { id: 'nao_saida', label: 'Não saída' },
            ] as const
          ).map((opt) => {
            const active =
              opt.id === 'todos'
                ? originFilter === 'todos' ||
                  originFilter === 'recorrentes' ||
                  originFilter === 'avulsos_pix' ||
                  originFilter === 'adiantamento_socio'
                : originFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  if (opt.id === 'todos') {
                    if (costForm === 'recorrentes') setOriginFilter('recorrentes');
                    else if (costForm === 'avulsos_pix') setOriginFilter('avulsos_pix');
                    else if (costForm === 'adiantamento_socio')
                      setOriginFilter('adiantamento_socio');
                    else setOriginFilter('todos');
                  } else {
                    handleSelectOriginFilter(opt.id);
                  }
                }}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent'
                    : 'bg-[#F8FAFC] dark:bg-[#0F172A] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#2A384C] hover:border-[#94A3B8]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Explicit 1-line block feedback banner with Edit / Fechamento / Audit shortcuts */}
      {blockBanner && (
        <div
          role="alert"
          className="rounded-2xl border border-[#B45309]/40 bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/15 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#92400E] dark:text-[#FCD34D]"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Lock className="w-4 h-4 shrink-0" />
            <span className="truncate">{blockBanner.message}</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {blockBanner.existingTx && (
              <button
                type="button"
                onClick={() => handleOpenExistingBillForEdit(blockBanner.existingTx!)}
                className="min-h-[30px] px-2.5 rounded-lg bg-[#0057B8] text-white text-[11px] font-bold"
              >
                Abrir / Editar existente
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigateTab('fechamento')}
              className="min-h-[30px] px-2.5 rounded-lg bg-white/90 dark:bg-[#1E293B] border border-[#B45309]/35 text-[11px] font-bold text-[#92400E] dark:text-[#FCD34D]"
            >
              Abrir Fechamento
            </button>
            {onOpenAuditDrawer && (
              <button
                type="button"
                onClick={() => onOpenAuditDrawer()}
                className="min-h-[30px] px-2.5 rounded-lg bg-white/90 dark:bg-[#1E293B] border border-[#B45309]/35 text-[11px] font-bold text-[#92400E] dark:text-[#FCD34D]"
              >
                Ver Auditoria
              </button>
            )}
            <button
              type="button"
              onClick={() => setBlockBanner(null)}
              aria-label="Fechar aviso"
              className="p-1 hover:opacity-75"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 2. Faixa de Cartões: Atacadão, Inter, Evandro + Total Cartões (acima do gráfico) */}
      <CycleCardsStrip
        db={db}
        selectedCompetencia={selectedCompetencia}
        selectedPaymentFilter={effectiveFilter}
        onSelectCardFilter={(nextFilter) => {
          onChangePaymentFilter(nextFilter);
          if (nextFilter === 'Todos') {
            setCostForm('todos');
            setOriginFilter('todos');
          } else if (nextFilter !== 'Boletos e Pix') {
            setCostForm('cartoes');
            setOriginFilter('todos');
          }
        }}
        hideValues={hideValues}
        isMaster={isMaster}
        onOpenInvoiceConference={onOpenInvoiceConference}
        onConfirmInvoiceAdjustment={onConfirmInvoiceAdjustment}
      />

      {/* 3. Gráfico único "Total a Pagar no Ciclo" (Cartões + Recorrentes + Avulsos / Pix) */}
      {isMaster && (
        <CyclePayableStackedChart
          db={db}
          selectedCompetencia={selectedCompetencia}
          hideValues={hideValues}
          activeSlice={activeChartSlice}
          onSelectSlice={handleSelectChartSlice}
        />
      )}

      {/* Future Cycle Cash Radar (2027-01+ / open projection cycles only) */}
      {isMaster && (
        <FutureCashRadarCard
          db={db}
          selectedCompetencia={selectedCompetencia}
          hideValues={hideValues}
        />
      )}

      {/* Main Content Area: Recorrentes / Avulsos & Pix / Adiantamento Sócio vs Cartões */}
      {isBillsMode ? (
        <BoletosPixTab
          embedded
          db={db}
          currentUserEmail={currentUserEmail}
          selectedCompetencia={selectedCompetencia}
          onChangeCompetencia={onChangeCompetencia}
          hideValues={hideValues}
          originFilter={originFilter}
          onRequestAddTransactions={onRequestAddTransactions}
          onToggleChecked={onToggleChecked}
          onToggleExcludedFromMonthCost={onToggleExcludedFromMonthCost}
          onOpenRecurringLauncher={
            onBatchInsertRecurring ? () => setRecurringLauncherOpen(true) : undefined
          }
          onEditTransaction={onEditBillTransaction}
          onDeleteTransaction={onDeleteTransaction}
          onBulkMarkPaid={onBulkMarkPaid}
          onBulkEditTransactions={onBulkEditTransactions}
          onBulkDeleteTransactions={onBulkDeleteTransactions}
          bulkModeSignal={bulkModeSignal}
          focusDueAlertsSignal={focusDueAlertsSignal}
          externalEditTx={pendingEditBillTx}
          onClearExternalEditTx={() => setPendingEditBillTx(null)}
          onOpenAuditDrawer={onOpenAuditDrawer}
          onNotify={onNotify}
        />
      ) : (
        <>
          <FaturasCartoesTab
            embedded
            db={db}
            effectiveRole={effectiveRole}
            currentUserEmail={currentUserEmail}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={onChangeCompetencia}
            selectedPaymentFilter={effectiveFilter}
            onChangePaymentFilter={(nextFilter) => {
              onChangePaymentFilter(nextFilter);
              if (nextFilter === 'Boletos e Pix') {
                setCostForm('recorrentes');
                setOriginFilter('recorrentes');
              } else if (nextFilter !== 'Todos') {
                setCostForm('cartoes');
              }
            }}
            originFilter={originFilter}
            theme={theme}
            hideValues={hideValues}
            onRequestAddTransactions={onRequestAddTransactions}
            onToggleChecked={onToggleChecked}
            onEditCardTransaction={onEditCardTransaction}
            onReconcileInvoice={onReconcileInvoice}
            onLinkManualInvoiceMatches={onLinkManualInvoiceMatches}
            onBeforeBatchImportSnapshot={onBeforeBatchImportSnapshot}
            onRecordInvoiceReconciliation={onRecordInvoiceReconciliation}
            onDeleteTransaction={onDeleteTransaction}
            onBulkMarkPaid={onBulkMarkPaid}
            onBulkEditTransactions={onBulkEditTransactions}
            onBulkDeleteTransactions={onBulkDeleteTransactions}
            onOpenBillForEdit={isMaster ? handleOpenExistingBillForEdit : undefined}
            includeAllTypesInTodos={isMaster && costForm === 'todos' && effectiveFilter === 'Todos'}
            bulkModeSignal={bulkModeSignal}
            focusDueAlertsSignal={focusDueAlertsSignal}
            onNavigateTab={onNavigateTab}
            onNotify={onNotify}
            openImportSignal={openImportSignal}
          />

          {/* Discreet Non-Summing Origin Trail for Post-Dated Boletos purchased in this cycle */}
          {isMaster && originBoletoTrails.length > 0 && (
            <section
              aria-label="Rastro de compras a prazo com vencimento futuro"
              className="rounded-2xl border border-dashed border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A]/60 px-4 py-3 space-y-1.5"
            >
              <p className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Rastro informativo · Compras em {formatCompetenciaShort(selectedCompetencia)} com
                boleto vencendo em outro mês (não somam neste ciclo):
              </p>
              <div className="space-y-1">
                {originBoletoTrails.map((trail) => (
                  <div
                    key={trail.id}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs py-1"
                  >
                    <span className="text-[#334155] dark:text-[#CBD5E1] min-w-0">
                      <strong className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        {trail.description}
                      </strong>{' '}
                      · Compra {formatISOToBR(trail.purchaseDate)} → Venc.{' '}
                      {formatISOToBR(trail.dueDate || trail.purchaseDate)} (
                      {formatCompetenciaShort(trail.competencia)}) ·{' '}
                      <strong className="num-value">{formatMoney(trail.amount, hideValues)}</strong>
                    </span>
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
            </section>
          )}

          {/* Compact Split Overview inside "Todos": Recorrentes (Séries + Zeu) & Avulsos / Boleto / Pix */}
          {isMaster && costForm === 'todos' && billsBreakdown && payableBreakdown && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Recorrentes Preview */}
              <section className="bg-white dark:bg-[#1E293B] border border-[#6D28D9]/25 dark:border-[#2A384C] rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#6D28D9] dark:bg-[#A78BFA] shrink-0" />
                      <span>
                        Recorrentes ({recurringPreviewItems.length}) ·{' '}
                        <span className="num-value">
                          {formatMoney(payableBreakdown.recorrentes.total, hideValues)}
                        </span>
                      </span>
                    </h2>
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      Séries mensais fixas + vínculo Zeu (2 linhas repasseZeuId)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectCostForm('recorrentes')}
                    className="min-h-[34px] px-3 rounded-xl bg-[#F5F3FF] dark:bg-[#2B2242] text-[#5B21B6] dark:text-[#DDD6FE] border border-[#6D28D9]/30 text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <span>Abrir Recorrentes</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {recurringPreviewItems.length === 0 ? (
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-3 text-center">
                    Nenhuma série mensal recorrente lançada neste ciclo.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E2E8F0] dark:divide-[#2A384C]">
                    {recurringPreviewItems.slice(0, 5).map((tx) => {
                      const badge = getTransactionOriginBadge(tx);
                      const flowClass = classifyTransactionFlow(tx, selectedCompetencia);
                      return (
                        <div
                          key={tx.id}
                          className="py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                              {tx.description}
                            </p>
                            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate">
                              {badge} · Venc. {formatISOToBR(tx.dueDate || tx.purchaseDate)}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {(tx.excludedFromMonthCost ||
                              tx.amount <= 0 ||
                              tx.id.startsWith('VIRTUAL-')) && (
                              <button
                                type="button"
                                onClick={() => handlePreviewIncludeInCost(tx)}
                                className="min-h-[28px] px-2 rounded-lg border border-[#0057B8]/35 bg-[#0057B8]/10 text-[#0057B8] dark:text-[#60A5FA] text-[10px] font-bold inline-flex items-center gap-1"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Incluir</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handlePreviewDuplicateCard(tx)}
                              className="min-h-[28px] px-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#CBD5E1] text-[10px] font-semibold inline-flex items-center gap-1"
                              title="Duplicar neste mês"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                            <div className="text-right">
                              <p
                                className={`font-extrabold num-value ${
                                  flowClass.isNaoSaida
                                    ? 'line-through text-[#94A3B8]'
                                    : 'text-[#0F172A] dark:text-[#F8FAFC]'
                                }`}
                              >
                                {formatMoney(tx.amount, hideValues)}
                              </p>
                              <p
                                className={`text-[10px] font-bold ${
                                  tx.checked
                                    ? 'text-[#047857] dark:text-[#10B981]'
                                    : 'text-[#B45309] dark:text-[#F59E0B]'
                                }`}
                              >
                                {tx.checked ? 'Pago' : 'Em aberto'}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Avulsos / Boleto / Pix Preview */}
              <section className="bg-white dark:bg-[#1E293B] border border-[#0F766E]/25 dark:border-[#2A384C] rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#0F766E] dark:bg-[#2DD4BF] shrink-0" />
                      <span>
                        Avulsos / Boleto / Pix ({avulsoPreviewItems.length}) ·{' '}
                        <span className="num-value">
                          {formatMoney(payableBreakdown.avulsosPix.total, hideValues)}
                        </span>
                      </span>
                    </h2>
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      Compras manuais / sazonais e boletos a prazo (Picolé, Marmitas, Manutenção, Diversos)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectCostForm('avulsos_pix')}
                    className="min-h-[34px] px-3 rounded-xl bg-[#F0FDFA] dark:bg-[#163338] text-[#115E59] dark:text-[#99F6E4] border border-[#0F766E]/30 text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    <span>Abrir Avulsos / Boleto / Pix</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {avulsoPreviewItems.length === 0 ? (
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-3 text-center">
                    Nenhuma compra avulsa ou Pix sazonal (ex.: Picolé, Marmita) neste ciclo.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E2E8F0] dark:divide-[#2A384C]">
                    {avulsoPreviewItems.slice(0, 5).map((tx) => {
                      const avulsoGroup = classifyAvulsoSubcategory(tx);
                      return (
                        <div
                          key={tx.id}
                          className="py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                              {tx.description}
                            </p>
                            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate">
                              {avulsoGroup} · {tx.boletoPixType || tx.paymentMethod || 'Pix'} ·{' '}
                              {formatISOToBR(tx.dueDate || tx.purchaseDate)}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handlePreviewDuplicateCard(tx)}
                              className="min-h-[28px] px-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#CBD5E1] text-[10px] font-semibold inline-flex items-center gap-1"
                              title="Duplicar neste mês"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                            <div className="text-right">
                              <p className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                                {formatMoney(tx.amount, hideValues)}
                              </p>
                              <p
                                className={`text-[10px] font-bold ${
                                  tx.checked
                                    ? 'text-[#047857] dark:text-[#10B981]'
                                    : 'text-[#B45309] dark:text-[#F59E0B]'
                                }`}
                              >
                                {tx.checked ? 'Pago' : 'Em aberto'}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}

      <EvandroConferencePanel
        db={db}
        competencia={selectedCompetencia}
        effectiveRole={effectiveRole}
        hideValues={hideValues}
        compact
        onUpdateEvandroStatus={onUpdateEvandroStatus}
        onRegisterEvandroPixSettlement={onRegisterEvandroPixSettlement}
      />

      {isMaster && (
        <DuplicityDryRunPanel
          db={db}
          competencia={selectedCompetencia}
          hideValues={hideValues}
          compact
          onExecuteSafeDeduplication={onExecuteSafeDeduplication}
          onOpenFechamentoToReopen={() => onNavigateTab('fechamento')}
          onNotify={onNotify}
        />
      )}

      {isMaster && onExecuteScopedCleanup && (
        <ScopedCycleCleanupModal
          open={scopedCleanupOpen}
          db={db}
          competencia={selectedCompetencia}
          hideValues={hideValues}
          initialScope={
            effectiveFilter === 'Banco Inter'
              ? 'banco_inter'
              : effectiveFilter === 'Cartão Evandro'
                ? 'cartao_evandro'
                : effectiveFilter === 'Cartão Atacadão'
                  ? 'cartao_atacadao'
                  : costForm === 'recorrentes'
                    ? 'recorrentes'
                    : costForm === 'avulsos_pix'
                      ? 'avulsos_boleto_pix'
                      : 'cartao_atacadao'
          }
          onClose={() => setScopedCleanupOpen(false)}
          onConfirmExecute={(params) => {
            onExecuteScopedCleanup(params);
            setScopedCleanupOpen(false);
          }}
        />
      )}

      {isMaster && onBatchInsertRecurring && onSaveRecurringRules && (
        <RecurringBatchLauncher
          isOpen={recurringLauncherOpen}
          onClose={() => setRecurringLauncherOpen(false)}
          db={db}
          competencia={selectedCompetencia}
          categories={categories}
          isMonthLocked={cycleLocked}
          canEditCatalog={isMaster}
          onBatchInsert={onBatchInsertRecurring}
          onSaveRecurringRules={onSaveRecurringRules}
          onOpenExistingTransaction={handleOpenExistingBillForEdit}
          onOpenAuditDrawer={onOpenAuditDrawer}
        />
      )}
    </div>
  );
}
