import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  History,
  Lock,
  Plus,
  Receipt,
  X,
} from 'lucide-react';
import {
  type BillEditScope,
  type BillOrPixEditPayload,
  type BulkTransactionEditPayload,
  type CardOrProjectionEditPayload,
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
  classifyTransactionFlow,
  computeCycleBillsBreakdown,
  computeMonthTotals,
  computeRestockCeilingSummary,
  createBillOrPixTransactions,
  getCategories,
  getTransactionCategory,
  getTransactionOriginBadge,
  getTransactionSubcategory,
  isCycleLocked,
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
import { FutureCommitmentThermometer } from './FutureCommitmentThermometer';
import { FutureCashRadarCard } from './FutureCashRadarCard';
import {
  RecurringBatchLauncher,
  type RecurringBatchItemPayload,
} from './RecurringBatchLauncher';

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
  onNavigateTab: (tab: MainTab) => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

const FILTER_OPTIONS: {
  id: OfficialPaymentFilter;
  label: string;
  masterOnly?: boolean;
}[] = [
  { id: 'Todos', label: 'Todos' },
  { id: 'Cartão Atacadão', label: 'Atacadão' },
  { id: 'Banco Inter', label: 'Inter' },
  { id: 'Cartão Evandro', label: 'Evandro' },
  { id: 'Boletos e Pix', label: 'Fixos/Pix', masterOnly: true },
];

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
  onNavigateTab,
  onNotify,
}: ComprasCustosTabProps) {
  const isMaster = effectiveRole === 'master';
  const [originFilter, setOriginFilter] = useState<PurchaseOriginFilter>('todos');
  const [recurringLauncherOpen, setRecurringLauncherOpen] = useState(false);
  const [bulkModeSignal, setBulkModeSignal] = useState(0);
  const [pendingEditBillTx, setPendingEditBillTx] = useState<FinanceTransaction | null>(null);
  const [blockBanner, setBlockBanner] = useState<{
    message: string;
    existingTx?: FinanceTransaction;
  } | null>(null);
  const categories = useMemo(() => getCategories(db), [db]);
  const effectiveFilter: OfficialPaymentFilter =
    !isMaster && selectedPaymentFilter === 'Boletos e Pix' ? 'Todos' : selectedPaymentFilter;

  const handleSelectOriginFilter = (nextOrigin: PurchaseOriginFilter) => {
    setOriginFilter(nextOrigin);
    if (nextOrigin === 'recorrentes' && isMaster && effectiveFilter !== 'Boletos e Pix') {
      onChangePaymentFilter('Boletos e Pix');
    } else if (
      (nextOrigin === 'parcelas' || nextOrigin === 'faturas_fechadas') &&
      effectiveFilter === 'Boletos e Pix'
    ) {
      onChangePaymentFilter('Todos');
    }
  };

  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const restockSummary = useMemo(
    () => computeRestockCeilingSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const monthTotals = useMemo(
    () => (isMaster ? computeMonthTotals(db, selectedCompetencia) : null),
    [db, selectedCompetencia, isMaster]
  );

  const billsBreakdown = useMemo(
    () => (isMaster ? computeCycleBillsBreakdown(db, selectedCompetencia) : null),
    [db, selectedCompetencia, isMaster]
  );

  const visibleFilters = useMemo(
    () => FILTER_OPTIONS.filter((opt) => isMaster || !opt.masterOnly),
    [isMaster]
  );

  const handleImportClick = () => {
    if (cycleLocked) {
      setBlockBanner({
        message: `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está Travado — importação bloqueada para preservar o histórico.`,
      });
      return;
    }
    if (effectiveFilter === 'Boletos e Pix') {
      onChangePaymentFilter('Todos');
    }
    onTriggerImportInvoice();
  };

  const handleOpenExistingBillForEdit = (tx: FinanceTransaction) => {
    setBlockBanner(null);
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
      const day = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? Number.parseInt(rawDate.slice(8, 10), 10) || 10 : 10;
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
    const day = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? Number.parseInt(rawDate.slice(8, 10), 10) || 10 : 10;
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
      note: tx.note ? `${tx.note} (duplicado)` : `Duplicado em ${formatCompetenciaShort(selectedCompetencia)}`,
      createdBy: currentUserEmail,
    });
    onRequestAddTransactions(
      created.transactions,
      undefined,
      `"${tx.description}" duplicado em ${formatCompetenciaShort(selectedCompetencia)}.`
    );
  };

  return (
    <div className="space-y-4">
      {/* Unified Header + Filter Bar (Todos, Atacadão, Inter, Evandro, Fixos/Pix) + Importar Fatura */}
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

          <div className="text-center min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center justify-center gap-1.5">
              <span className="truncate">
                {isMaster ? 'Saídas' : 'Saídas / Cartões'} ·{' '}
                {formatCompetenciaLong(selectedCompetencia)}
              </span>
              {cycleLocked && <Lock className="w-4 h-4 text-[#047857] dark:text-[#10B981] shrink-0" />}
            </h1>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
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

        {/* Unified Filter Bar + Master Quick Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div
            className="flex items-center gap-1.5 overflow-x-auto scroll-strip pb-0.5 min-w-0"
            role="tablist"
            aria-label="Filtros de Saídas"
          >
            {visibleFilters.map((opt) => {
              const active = effectiveFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onChangePaymentFilter(opt.id)}
                  className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                    active
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  {opt.label}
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
                  className="min-h-[40px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap border transition-colors bg-[#047857]/10 dark:bg-[#10B981]/15 border-[#047857]/35 dark:border-[#10B981]/40 text-[#047857] dark:text-[#34D399] hover:bg-[#047857]/18"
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
                    className="min-h-[40px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap border transition-colors bg-[#047857]/10 dark:bg-[#10B981]/15 border-[#047857]/35 dark:border-[#10B981]/40 text-[#047857] dark:text-[#34D399] hover:bg-[#047857]/18"
                  >
                    <History className="w-4 h-4 shrink-0" />
                    <span>Puxar do Histórico / Série</span>
                  </button>
                )
              )}
              <button
                type="button"
                onClick={handleImportClick}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap border transition-colors bg-[#7C3AED]/10 dark:bg-[#8B5CF6]/15 border-[#7C3AED]/35 dark:border-[#8B5CF6]/40 text-[#6D28D9] dark:text-[#C4B5FD] hover:bg-[#7C3AED]/18 ${
                  cycleLocked ? 'opacity-50' : ''
                }`}
              >
                <FileSpreadsheet className="w-4 h-4 shrink-0" />
                <span>Importar fatura</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (cycleLocked) {
                    setBlockBanner({
                      message: `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está Travado — ações em lote bloqueadas para preservar o histórico.`,
                    });
                    onNotify('Ciclo travado — Reabra o ciclo no perfil Master para alterar.', 'warning');
                    return;
                  }
                  setBulkModeSignal((n) => n + 1);
                }}
                title={
                  cycleLocked
                    ? 'Reabra o ciclo no perfil Master para alterar'
                    : 'Selecionar, editar ou limpar lançamentos em lote neste mês'
                }
                className={`min-h-[40px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap border transition-colors ${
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
            </div>
          )}
        </div>

        {/* Quick Origin Filter Bar: Todos | Faturas Fechadas | Recorrentes | Manuais | Parcelas k/N | Saídas | Não saída */}
        <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-[#64748B] dark:text-[#94A3B8] mr-1">
            Filtro:
          </span>
          {(
            [
              { id: 'todos', label: 'Todos' },
              { id: 'faturas_fechadas', label: 'Faturas Fechadas' },
              ...(isMaster ? [{ id: 'recorrentes', label: 'Recorrentes' } as const] : []),
              { id: 'manuais', label: 'Manuais' },
              { id: 'parcelas', label: 'Parcelas k/N' },
              { id: 'saidas', label: 'Saídas' },
              { id: 'nao_saida', label: 'Não saída' },
              ...(isMaster ? [{ id: 'adiantamento_socio', label: 'Adiantamento Sócio' } as const] : []),
            ] as const
          ).map((opt) => {
            const active = originFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectOriginFilter(opt.id)}
                className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold border transition-colors ${
                  active
                    ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent'
                    : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:border-[#94A3B8]'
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
              className="min-h-[30px] px-2.5 rounded-lg bg-white/90 dark:bg-[#141B29] border border-[#B45309]/35 text-[11px] font-bold text-[#92400E] dark:text-[#FCD34D]"
            >
              Abrir Fechamento
            </button>
            {onOpenAuditDrawer && (
              <button
                type="button"
                onClick={() => onOpenAuditDrawer()}
                className="min-h-[30px] px-2.5 rounded-lg bg-white/90 dark:bg-[#141B29] border border-[#B45309]/35 text-[11px] font-bold text-[#92400E] dark:text-[#FCD34D]"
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

      {/* Future Cycle Cash Radar (2027-01+ / open projection cycles) */}
      {isMaster && (
        <FutureCashRadarCard
          db={db}
          selectedCompetencia={selectedCompetencia}
          hideValues={hideValues}
        />
      )}

      {/* Master Combined KPI Strip when viewing "Todos" */}
      {isMaster && effectiveFilter === 'Todos' && monthTotals && billsBreakdown && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5">
            <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
              Total de Saídas
            </p>
            <p className="text-lg sm:text-xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
              {formatMoney(monthTotals.totalContasPagar, hideValues)}
            </p>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Cartões + Fixos/Pix
            </p>
          </div>

          <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5">
            <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
              Faturas dos Cartões (1/N)
            </p>
            <p className="text-lg sm:text-xl font-extrabold num-value text-[#0057B8] dark:text-[#3B82F6] mt-0.5">
              {formatMoney(monthTotals.totalCartoes, hideValues)}
            </p>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Atacadão + Inter + Evandro
            </p>
          </div>

          <button
            type="button"
            onClick={() => onChangePaymentFilter('Boletos e Pix')}
            className="text-left bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] hover:border-[#0057B8]/40 dark:hover:border-[#3B82F6]/40 rounded-2xl p-3.5 transition-colors"
          >
            <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
              Fixos / Boletos / Pix
            </p>
            <p className="text-lg sm:text-xl font-extrabold num-value text-[#B45309] dark:text-[#F59E0B] mt-0.5">
              {formatMoney(billsBreakdown.total, hideValues)}
            </p>
            <p className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] mt-0.5">
              {billsBreakdown.items.length} item(ns) · abrir filtro →
            </p>
          </button>

          <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5">
            <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
              Em aberto no ciclo
            </p>
            <p className="text-lg sm:text-xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
              {formatMoney(monthTotals.faltaPagar, hideValues)}
            </p>
            <p className="text-[11px] text-[#047857] dark:text-[#10B981] font-semibold num-value mt-0.5">
              Pago: {formatMoney(monthTotals.totalPago, hideValues)}
            </p>
          </div>
        </div>
      )}

      {/* Main Content Area: Fixos/Pix vs Cartões */}
      {isMaster && effectiveFilter === 'Boletos e Pix' ? (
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
          externalEditTx={pendingEditBillTx}
          onClearExternalEditTx={() => setPendingEditBillTx(null)}
          onOpenAuditDrawer={onOpenAuditDrawer}
          onNotify={onNotify}
        />
      ) : (
        <>
          <FutureCommitmentThermometer
            db={db}
            selectedCompetencia={selectedCompetencia}
            hideValues={hideValues}
            onSelectCompetencia={onChangeCompetencia}
          />

          <FaturasCartoesTab
            embedded
            db={db}
            effectiveRole={effectiveRole}
            currentUserEmail={currentUserEmail}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={onChangeCompetencia}
            selectedPaymentFilter={effectiveFilter}
            onChangePaymentFilter={onChangePaymentFilter}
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
            onBulkEditTransactions={onBulkEditTransactions}
            onBulkDeleteTransactions={onBulkDeleteTransactions}
            bulkModeSignal={bulkModeSignal}
            onNavigateTab={onNavigateTab}
            onNotify={onNotify}
            openImportSignal={openImportSignal}
          />

          {/* Compact Fixos/Boletos/Pix Preview inside "Todos" (Master-only) */}
          {isMaster && effectiveFilter === 'Todos' && billsBreakdown && (
            <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                    <Receipt className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B]" />
                    <span>Fixos, Boletos e Pix do ciclo ({billsBreakdown.items.length})</span>
                  </h2>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                    {billsBreakdown.originSummaryText}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onChangePaymentFilter('Boletos e Pix')}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#3B82F6] hover:bg-[#0057B8]/15 text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <span>Gerenciar Fixos/Pix</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {billsBreakdown.items.length === 0 ? (
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-3 text-center">
                  Nenhum boleto, Pix ou custo fixo registrado neste ciclo.
                </p>
              ) : (
                <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
                  {billsBreakdown.items.slice(0, 6).map((tx) => {
                    const badge = getTransactionOriginBadge(tx);
                    const flowClass = classifyTransactionFlow(tx, selectedCompetencia);
                    const hasEditedAmount =
                      tx.originalAmount !== undefined &&
                      Math.abs(tx.originalAmount - tx.amount) > 0.005;
                    return (
                      <div
                        key={tx.id}
                        className="py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                              {tx.description}
                            </p>
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1]">
                              {badge}
                            </span>
                            {tx.projectedStatus === 'Previsto' && !tx.checked && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]">
                                Projetado
                              </span>
                            )}
                            {flowClass.isNaoSaida && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] border border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#CBD5E1]">
                                Não saída
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                            {tx.boletoPixType || tx.paymentMethod || 'Pix'} · Venc.{' '}
                            {formatISOToBR(tx.dueDate || tx.purchaseDate)}
                          </p>
                          {hasEditedAmount && (
                            <p className="text-[10px] font-medium text-[#64748B] dark:text-[#94A3B8] num-value">
                              Original: {formatMoney(tx.originalAmount!, hideValues)} → Ajustado:{' '}
                              {formatMoney(tx.amount, hideValues)}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {(tx.excludedFromMonthCost ||
                            tx.amount <= 0 ||
                            tx.id.startsWith('VIRTUAL-')) && (
                            <button
                              type="button"
                              onClick={() => handlePreviewIncludeInCost(tx)}
                              className="min-h-[30px] px-2 rounded-lg border border-[#0057B8]/35 bg-[#0057B8]/10 text-[#0057B8] dark:text-[#60A5FA] text-[10px] font-bold inline-flex items-center gap-1 hover:bg-[#0057B8]/18"
                              title="Incluir no custo deste mês sem abrir o formulário lateral"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Incluir</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handlePreviewDuplicateCard(tx)}
                            className="min-h-[30px] px-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#CBD5E1] text-[10px] font-semibold inline-flex items-center gap-1 hover:border-[#0057B8] hover:text-[#0057B8]"
                            title="Duplicar neste mês"
                          >
                            <Copy className="w-3 h-3" />
                            <span className="hidden sm:inline">Duplicar</span>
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
                  {billsBreakdown.items.length > 6 && (
                    <div className="pt-2.5 text-center">
                      <button
                        type="button"
                        onClick={() => onChangePaymentFilter('Boletos e Pix')}
                        className="text-xs font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                      >
                        Ver todos os {billsBreakdown.items.length} itens de Fixos/Pix
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </>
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
