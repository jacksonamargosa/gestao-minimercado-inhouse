import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  CopyCheck,
  CreditCard,
  Database,
  Eye,
  FileText,
  HelpCircle,
  History,
  Info,
  Landmark,
  Lock,
  Plus,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  INTER_TRANSFER_ORIGINS,
  type CategoryConfig,
  type EvandroConferenciaStatus,
  type EvandroReportSnapshot,
  type FinanceTransaction,
  type HistoricalCashViewMode,
  type HistoricalClosingSummary,
  type InterTransferEntry,
  type InterTransferOrigin,
  type InterTransferStatus,
  type LocalFinanceDB,
  type MainTab,
  type MonthlyClosingRecord,
  type SheetComparisonReport,
} from '../types/finance';
import {
  buildEvandroAccountabilitySnapshot,
  classifyTransactionFlow,
  computeCycleBalanceAudit,
  computeCycleZeuReconciliation,
  computeEvandroAdvancesForCompetencia,
  computeInterCashSummary,
  computeMonthTotals,
  computePartnership7030Split,
  computeZeuRecoverySplit,
  createInterTransferEntry,
  determineCycleConsolidationOrigin,
  findCycleDuplicatePairs,
  getActiveCards,
  getCycleHistoricalFallback,
  getEffectiveTransactionsForCompetencia,
  getLatestCheckpointForCompetencia,
  getPaymentChannelLabel,
  getReconciliationToleranceBRL,
  getUnresolvedInvoiceReconciliationsForCycle,
  isCycleCloseWindowOpen,
  isCycleLocked,
  PARTNERSHIP_START_COMPETENCIA,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getTodayISO,
  parseBRL,
} from '../utils/format';
import { downloadDatedExcelBackup } from '../utils/backupWorkbook';
import type { ThemeMode } from '../hooks/useTheme';
import { CardsRecurringChart } from './CardsRecurringChart';
import { CategoryManagerSection } from './CategoryManagerSection';
import { EvandroAccountabilityReport } from './EvandroAccountabilityReport';
import { BusinessAnalysisCard } from './BusinessAnalysisCard';
import { CycleNavigationBar } from './CycleNavigationBar';
import { CycleVisualAnalysisAccordion } from './CycleVisualAnalysisAccordion';
import { FutureCommitmentThermometer } from './FutureCommitmentThermometer';
import { EvandroConferencePanel } from './EvandroConferencePanel';
import { DuplicityDryRunPanel } from './DuplicityDryRunPanel';
import { CycleSheetDiffCard } from './CycleSheetDiffCard';
import { ScopedCycleCleanupModal } from './ScopedCycleCleanupModal';
import { PartnerClosingReportModal } from './PartnerClosingReportModal';
import { ClosingChecklistCard } from './ClosingChecklistCard';
import {
  evaluateClosingChecklistGate,
  loadCycleClosingChecklist,
  type ClosingChecklistGateResult,
} from '../utils/closingChecklist';
import type { CleanupScopeId } from '../utils/scopedCleanup';
import type { QuickCapturePreset } from './QuickCaptureModal';
import type { AuditDrawerSection } from './AuditDetailsDrawer';
import {
  resolverConfigVisaoCiclo,
  sanitizarModoVisao,
} from '../utils/fechamentoGovernanca';

function formatCurrencyInputValue(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  return value.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getDefaultDateForCompetencia(competencia: string): string {
  const today = getTodayISO();
  return today.startsWith(competencia) ? today : `${competencia}-01`;
}

interface FechamentoConfigTabProps {
  db: LocalFinanceDB;
  currentUserEmail: string;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  theme: ThemeMode;
  hideValues: boolean;
  isSyncing: boolean;
  pendingSyncCount: number;
  isGoogleTokenValid: boolean;
  isOnline: boolean;
  onNavigateTab: (tab: MainTab) => void;
  onOpenInterExtract?: () => void;
  onOpenAuditDrawer?: (section?: AuditDrawerSection) => void;
  onSaveClosing: (record: MonthlyClosingRecord) => void;
  onSaveReportSnapshot: (snapshot: EvandroReportSnapshot) => void;
  onToggleCycleLock: (competencia: string, lock: boolean, reason?: string) => void;
  onUpdateTolerance: (toleranceBRL: number) => void;
  onTrashDuplicate: (txId: string) => void;
  onBulkTrashDuplicates: (txIds: string[], competencia: string) => void;
  onIgnoreDuplicatePairs: (pairIds: string[], competencia: string) => void;
  onSaveCategories: (categories: CategoryConfig[]) => void;
  onMigrateAndSaveCategories: (params: {
    sourceCategory: string;
    sourceSubcategory?: string;
    targetCategory: string;
    targetSubcategory: string;
    nextCategories: CategoryConfig[];
  }) => void;
  onOpenSyncModal: () => void;
  onOpenSettings: () => void;
  onCompareWithSheets?: (
    competencia?: string
  ) => Promise<{ report?: SheetComparisonReport; error?: string }>;
  onSaveHistoricalCycle?: (summary: HistoricalClosingSummary) => Promise<void> | void;
  onDeleteHistoricalCycle?: (ciclo: string) => Promise<void> | void;
  onRequestAddInterTransfer?: (entry: InterTransferEntry) => void;
  onPullRecurringFixedExpenses?: (competencia: string) => void;
  onConfirmInvoiceAdjustment?: (competencia: string, cardName: string) => void;
  onAddInvoiceAdjustmentLine?: (competencia: string, cardName: string, diffBRL: number) => void;
  onOpenQuickCapture?: (preset: QuickCapturePreset) => void;
  onOpenGlobalSearch?: () => void;
  focusProjectionSignal?: number;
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
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

export function FechamentoConfigTab({
  db,
  currentUserEmail,
  selectedCompetencia,
  onChangeCompetencia,
  theme,
  hideValues,
  isSyncing,
  pendingSyncCount,
  isGoogleTokenValid,
  isOnline,
  onNavigateTab,
  onOpenInterExtract,
  onOpenAuditDrawer,
  onSaveClosing,
  onSaveReportSnapshot,
  onToggleCycleLock,
  onUpdateTolerance,
  onTrashDuplicate,
  onBulkTrashDuplicates,
  onIgnoreDuplicatePairs,
  onSaveCategories,
  onMigrateAndSaveCategories,
  onOpenSyncModal,
  onOpenSettings,
  onCompareWithSheets,
  onSaveHistoricalCycle,
  onDeleteHistoricalCycle,
  onRequestAddInterTransfer,
  onPullRecurringFixedExpenses,
  onConfirmInvoiceAdjustment,
  onAddInvoiceAdjustmentLine,
  onOpenQuickCapture,
  onOpenGlobalSearch,
  focusProjectionSignal = 0,
  onUpdateEvandroStatus,
  onRegisterEvandroPixSettlement,
  onExecuteSafeDeduplication,
  onExecuteScopedCleanup,
  onNotify,
}: FechamentoConfigTabProps) {
  const projectionSectionRef = useRef<HTMLDivElement | null>(null);
  const [scopedCleanupOpen, setScopedCleanupOpen] = useState(false);
  const [partnerReportOpen, setPartnerReportOpen] = useState(false);

  useEffect(() => {
    if (focusProjectionSignal > 0) {
      window.setTimeout(() => {
        projectionSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    }
  }, [focusProjectionSignal]);

  const totals = useMemo(
    () => computeMonthTotals(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const interSummary = useMemo(
    () => computeInterCashSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const latestCheckpoint = useMemo(
    () => getLatestCheckpointForCompetencia(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const autoAdvances = useMemo(
    () => computeEvandroAdvancesForCompetencia(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const savedClosing = db.monthlyClosings[selectedCompetencia];
  const savedReportSnapshot = db.reportSnapshots?.[selectedCompetencia];
  const historicalFallback = useMemo(
    () => getCycleHistoricalFallback(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const isHistoricalFallback = Boolean(
    historicalFallback.isHistoricalConsolidatedFallback && historicalFallback.record
  );
  const histRec = isHistoricalFallback ? historicalFallback.record! : null;
  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia) || historicalFallback.isTravado,
    [db, selectedCompetencia, historicalFallback.isTravado]
  );
  const closeWindowOpen = useMemo(
    () => isCycleCloseWindowOpen(selectedCompetencia),
    [selectedCompetencia]
  );
  const toleranceBRL = useMemo(() => getReconciliationToleranceBRL(db), [db]);

  // Audit suspected duplicates within the cycle before closing (exact key: Cartão + Data exata + Valor exato + Parcela)
  const cycleTxs = useMemo(
    () => getEffectiveTransactionsForCompetencia(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const cycleDuplicatePairs = useMemo(
    () => findCycleDuplicatePairs(cycleTxs, db.ignoredDuplicatePairs),
    [cycleTxs, db.ignoredDuplicatePairs]
  );
  const [selectedDuplicatePairIds, setSelectedDuplicatePairIds] = useState<string[]>([]);

  // Keep selected duplicate IDs synced with currently visible pairs / cycle switches
  useEffect(() => {
    const validIds = new Set(cycleDuplicatePairs.map((p) => p.id));
    setSelectedDuplicatePairIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [cycleDuplicatePairs, selectedCompetencia]);

  const allDuplicatesSelected =
    cycleDuplicatePairs.length > 0 &&
    selectedDuplicatePairIds.length === cycleDuplicatePairs.length;

  const toggleSelectAllDuplicates = () => {
    if (cycleLocked) return;
    if (allDuplicatesSelected) {
      setSelectedDuplicatePairIds([]);
    } else {
      setSelectedDuplicatePairIds(cycleDuplicatePairs.map((p) => p.id));
    }
  };

  const toggleSelectDuplicatePair = (pairId: string) => {
    if (cycleLocked) return;
    setSelectedDuplicatePairIds((prev) =>
      prev.includes(pairId) ? prev.filter((id) => id !== pairId) : [...prev, pairId]
    );
  };

  const handleBatchRemoveSelectedDuplicates = () => {
    if (cycleLocked) {
      onNotify(
        `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está fechado. Reabra com motivo antes de remover cópias.`,
        'warning'
      );
      return;
    }
    const selectedSet = new Set(selectedDuplicatePairIds);
    const txIds = cycleDuplicatePairs
      .filter((p) => selectedSet.has(p.id))
      .map((p) => p.incomingTx.id);
    if (txIds.length === 0) return;
    onBulkTrashDuplicates(txIds, selectedCompetencia);
    setSelectedDuplicatePairIds([]);
  };

  const handleBatchIgnoreSelectedDuplicates = () => {
    if (cycleLocked) {
      onNotify(
        `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está fechado. Reabra com motivo antes de ignorar suspeitas.`,
        'warning'
      );
      return;
    }
    if (selectedDuplicatePairIds.length === 0) return;
    onIgnoreDuplicatePairs(selectedDuplicatePairIds, selectedCompetencia);
    setSelectedDuplicatePairIds([]);
  };

  const [grossInput, setGrossInput] = useState('');
  const [pwaInhouseInput, setPwaInhouseInput] = useState('');
  const [shoppbudAvailInput, setShoppbudAvailInput] = useState('');
  const [pagbankInput, setPagbankInput] = useState('');
  const [extraZeuInput, setExtraZeuInput] = useState('');
  const [zeuAdjustmentReason, setZeuAdjustmentReason] = useState('');
  const [advancesInput, setAdvancesInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [includeEvolution3Cycles, setIncludeEvolution3Cycles] = useState(false);
  const [localBackupDoneAt, setLocalBackupDoneAt] = useState<string | null>(null);
  const [showLagTooltip, setShowLagTooltip] = useState(false);
  const [activeTooltipKey, setActiveTooltipKey] = useState<string | null>(null);
  const [cashViewMode, setCashViewMode] = useState<HistoricalCashViewMode>('caixa_real');
  const visaoConfig = useMemo(
    () => resolverConfigVisaoCiclo(selectedCompetencia),
    [selectedCompetencia]
  );
  const isPreEvandroCycle = visaoConfig.mostrarToggleSemCrystian;
  const effectiveCashViewMode: HistoricalCashViewMode = isPreEvandroCycle
    ? sanitizarModoVisao(selectedCompetencia, cashViewMode)
    : 'caixa_real';
  const [showRawConsolidatedBreakdown, setShowRawConsolidatedBreakdown] = useState(false);
  const [categoriesDrawerOpen, setCategoriesDrawerOpen] = useState(false);

  useEffect(() => {
    setShowRawConsolidatedBreakdown(false);
    if (!visaoConfig.mostrarToggleSemCrystian) {
      setCashViewMode('caixa_real');
    }
  }, [selectedCompetencia, visaoConfig.mostrarToggleSemCrystian]);
  const [techDrawerOpen, setTechDrawerOpen] = useState(false);
  const [lockedDupDetailsOpen, setLockedDupDetailsOpen] = useState(false);
  const [copiedWhatsapp7030, setCopiedWhatsapp7030] = useState(false);
  const [reopenModalOpen, setReopenModalOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [quickInterModalOpen, setQuickInterModalOpen] = useState(false);
  const [quickInterOrigin, setQuickInterOrigin] =
    useState<InterTransferOrigin>('Shoppbud -> Inter');
  const [quickInterDate, setQuickInterDate] = useState(() =>
    getDefaultDateForCompetencia(selectedCompetencia)
  );
  const [quickInterAmount, setQuickInterAmount] = useState('');
  const [quickGrossSaleAmount, setQuickGrossSaleAmount] = useState('');
  const [quickInterStatus, setQuickInterStatus] = useState<InterTransferStatus>('confirmada');
  const [quickInterDescription, setQuickInterDescription] = useState('');
  const [toleranceInput, setToleranceInput] = useState(() =>
    toleranceBRL.toFixed(2).replace('.', ',')
  );

  // Quick App vs. Sheets (RESUMO / Pagamentos Mês) comparison state
  const [compareReport, setCompareReport] = useState<SheetComparisonReport | null>(null);
  const [isComparing, setIsComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [divergenceJustification, setDivergenceJustification] = useState('');

  useEffect(() => {
    setToleranceInput(toleranceBRL.toFixed(2).replace('.', ','));
  }, [toleranceBRL]);

  const syncAlertReasons = useMemo(() => {
    const reasons: string[] = [];
    if (!isOnline) reasons.push('Sem conexão com a internet');
    if (!isGoogleTokenValid) reasons.push('Sessão Google expirada (reautorize para sincronizar)');
    if (pendingSyncCount > 0) {
      reasons.push(`${pendingSyncCount} alteração(ões) local(is) pendente(s) na fila de sincronização`);
    }
    return reasons;
  }, [isOnline, isGoogleTokenValid, pendingSyncCount]);

  const hasSyncAlert = syncAlertReasons.length > 0;
  const lockBlockedBySync = hasSyncAlert && !localBackupDoneAt;

  useEffect(() => {
    const gross =
      histRec?.vendaBrutaRefMesAnt ??
      latestCheckpoint?.grossSalesShoppbud ??
      savedClosing?.grossSales ??
      0;
    const histInferredPwa =
      histRec && histRec.entradaShoppbudInter > 0
        ? Math.max(
            0,
            Number(
              (
                histRec.totalEntradasInter -
                histRec.entradaShoppbudInter -
                histRec.entradaPagBankInter -
                histRec.entradaZeuConfirmada
              ).toFixed(2)
            )
          )
        : 0;
    const pwaVal = histRec
      ? histInferredPwa
      : interSummary.pwaInhouseToInter > 0
        ? interSummary.pwaInhouseToInter
        : savedClosing?.interPwaInhouseTotal ?? 0;
    const shoppbudVal = histRec
      ? histRec.entradaShoppbudInter > 0
        ? histRec.entradaShoppbudInter
        : histRec.totalEntradasInter
      : interSummary.shoppbudToInter > 0
        ? interSummary.shoppbudToInter
        : latestCheckpoint?.availableShoppbud ??
          savedClosing?.shoppbudAvailable ??
          savedClosing?.netReceived ??
          totals.faturamento ??
          0;
    const pagbankVal = histRec
      ? histRec.entradaPagBankInter
      : interSummary.pagbankToInter > 0
        ? interSummary.pagbankToInter
        : latestCheckpoint?.pagbankBalance ??
          savedClosing?.pagbankBalance ??
          0;
    const hasSavedManualZeu = Boolean(savedClosing?.zeuManualAdjustmentReason?.trim());
    const zeuVal = histRec
      ? histRec.entradaZeuConfirmada
      : hasSavedManualZeu
        ? (savedClosing?.extraRecoveredByZeu ?? savedClosing?.totalRecoveredByZeu ?? interSummary.zeuGrossToInter)
        : interSummary.zeuGrossToInter;
    const advVal = histRec
      ? histRec.adiantamentosEvandro
      : savedClosing?.evandroAdvances !== undefined
        ? savedClosing.evandroAdvances
        : autoAdvances;

    setGrossInput(formatCurrencyInputValue(gross));
    setPwaInhouseInput(formatCurrencyInputValue(pwaVal));
    setShoppbudAvailInput(formatCurrencyInputValue(shoppbudVal));
    setPagbankInput(formatCurrencyInputValue(pagbankVal));
    setExtraZeuInput(formatCurrencyInputValue(zeuVal));
    setZeuAdjustmentReason(savedClosing?.zeuManualAdjustmentReason || '');
    setAdvancesInput(formatCurrencyInputValue(advVal));
    setNotesInput(histRec?.observacoes || savedClosing?.notes || '');
    setDivergenceJustification(savedClosing?.sheetDivergenceJustification || '');
    setActiveTooltipKey(null);
  }, [
    selectedCompetencia,
    histRec,
    latestCheckpoint,
    savedClosing,
    totals.faturamento,
    interSummary.pwaInhouseToInter,
    interSummary.shoppbudToInter,
    interSummary.pagbankToInter,
    interSummary.zeuGrossToInter,
    autoAdvances,
  ]);

  const grossSales = parseBRL(grossInput);
  const pwaInhouseEntry = parseBRL(pwaInhouseInput);
  const shoppbudEntry = parseBRL(shoppbudAvailInput);
  const pagbankEntry = parseBRL(pagbankInput);
  const netReceived = Number((pwaInhouseEntry + shoppbudEntry + pagbankEntry).toFixed(2));
  // Pure Shoppbud retention: 1 - (Shoppbud / Venda Bruta Shoppbud) — NEVER mixes PagBank, PWA or Zeu!
  const shoppbudRetentionBRL = Number(Math.max(0, grossSales - shoppbudEntry).toFixed(2));
  const shoppbudRetentionPct =
    grossSales > 0 ? Number(((1 - shoppbudEntry / grossSales) * 100).toFixed(2)) : 0;

  const zeuGrossVal = parseBRL(extraZeuInput);
  const confirmedZeuEntriesCount = useMemo(
    () => interSummary.confirmedTransfers.filter((t) => t.origin === 'Zeu -> Inter').length,
    [interSummary.confirmedTransfers]
  );
  const isZeuManuallyAdjusted = Math.abs(zeuGrossVal - interSummary.zeuGrossToInter) > 0.005;
  const zeuSplit = computeZeuRecoverySplit(zeuGrossVal);
  const zeuReconciliation = useMemo(
    () => computeCycleZeuReconciliation(db, selectedCompetencia, zeuGrossVal),
    [db, selectedCompetencia, zeuGrossVal]
  );
  const unresolvedInvoiceDiffs = useMemo(
    () => getUnresolvedInvoiceReconciliationsForCycle(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const activeCards = useMemo(() => getActiveCards(db), [db]);

  // All Resumo × Lancamentos records for the cycle (for the Invoice Conference Card)
  const cycleInvoiceReconciliations = useMemo(() => {
    const list = db.invoiceReconciliationByCycle?.[selectedCompetencia];
    if (!Array.isArray(list) || list.length === 0) return [];
    return [...list].sort((a, b) => a.cardName.localeCompare(b.cardName, 'pt-BR'));
  }, [db.invoiceReconciliationByCycle, selectedCompetencia]);

  // Unified per-card conference rows (Atacadão, Inter, Evandro) so Master can mark any card as Conferida
  const cardConferenceRows = useMemo(() => {
    const recByCard = new Map(cycleInvoiceReconciliations.map((r) => [r.cardName, r]));
    return activeCards.map((card) => {
      const cardTxs = cycleTxs.filter(
        (tx) =>
          (tx.cardName || '') === card.name &&
          !tx.linkedInvoiceId &&
          !classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida
      );
      const netTotal = Number(cardTxs.reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0).toFixed(2));
      const discountsTotal = Number(
        cardTxs
          .filter((tx) => tx.amount < 0)
          .reduce((acc, tx) => acc + Math.abs(tx.amount), 0)
          .toFixed(2)
      );
      const vozFotoCount = cardTxs.filter(
        (tx) => tx.origem === 'voz' || tx.origem === 'foto' || tx.origem === 'operador_evandro'
      ).length;
      const unpaidCount = cardTxs.filter((tx) => !tx.checked && !tx.excludedFromMonthCost).length;
      const rec = recByCard.get(card.name);
      const hasDiff = Boolean(rec && Math.abs(rec.diffBRL) > 0.01 && !rec.adjustmentConfirmed);
      const isConfirmed = Boolean(
        rec?.adjustmentConfirmed || (cardTxs.length > 0 && unpaidCount === 0 && !hasDiff)
      );
      return {
        cardName: card.name,
        itemCount: cardTxs.length,
        netTotal,
        discountsTotal,
        vozFotoCount,
        unpaidCount,
        rec,
        hasDiff,
        isConfirmed,
      };
    });
  }, [activeCards, cycleInvoiceReconciliations, cycleTxs, selectedCompetencia]);

  // Summary: "O que mudou desde o último fechamento" (novos itens, exclusões, abatimentos/descontos)
  const changesSinceLastClosing = useMemo(() => {
    const lastClosedIso = savedClosing?.closedAt || savedClosing?.lockedAt || null;
    const newItems = cycleTxs.filter((tx) => {
      if (classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida) return false;
      if (!lastClosedIso) return true;
      const ts = tx.updatedAt || tx.importedAt || '';
      return Boolean(ts && ts > lastClosedIso);
    });
    const newItemsTotal = Number(
      newItems.reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0).toFixed(2)
    );
    const vozFotoItemsCount = cycleTxs.filter(
      (tx) => tx.origem === 'voz' || tx.origem === 'foto' || tx.origem === 'operador_evandro'
    ).length;

    const deletedItems = (db.trash || []).filter((t) => {
      if (t.original.competencia !== selectedCompetencia) return false;
      if (!lastClosedIso) return true;
      return Boolean(t.deletedAt && t.deletedAt > lastClosedIso);
    });
    const deletedTotal = Number(
      deletedItems.reduce((acc, item) => acc + Math.abs(Number(item.original.amount) || 0), 0).toFixed(2)
    );

    const discountItems = cycleTxs.filter(
      (tx) => (tx.kind === 'cartao' || Boolean(tx.cardName)) && tx.amount < 0
    );
    const discountsTotal = Number(
      discountItems.reduce((acc, tx) => acc + Math.abs(Number(tx.amount) || 0), 0).toFixed(2)
    );

    return {
      lastClosedIso,
      newItemsCount: newItems.length,
      newItemsTotal,
      vozFotoItemsCount,
      deletedCount: deletedItems.length,
      deletedTotal,
      discountsCount: discountItems.length,
      discountsTotal,
    };
  }, [cycleTxs, db.trash, savedClosing?.closedAt, savedClosing?.lockedAt, selectedCompetencia]);

  // Projected vs Realized split in Saídas (for solid vs dashed visual distinction)
  const projectedSaidasSummary = useMemo(() => {
    let projectedCount = 0;
    let projectedTotal = 0;
    let realizedCount = 0;
    let realizedTotal = 0;
    for (const tx of cycleTxs) {
      const flow = classifyTransactionFlow(tx, selectedCompetencia);
      if (flow.isNaoSaida) continue;
      if (tx.projectedStatus === 'Previsto' && !tx.checked) {
        projectedCount += 1;
        projectedTotal += tx.amount;
      } else {
        realizedCount += 1;
        realizedTotal += tx.amount;
      }
    }
    return {
      projectedCount,
      projectedTotal: Number(projectedTotal.toFixed(2)),
      realizedCount,
      realizedTotal: Number(realizedTotal.toFixed(2)),
    };
  }, [cycleTxs, selectedCompetencia]);

  // Bloco 2: Explicit 4-part commitments breakdown (Fixas + Atacadão + Inter + Evandro)
  const commitmentBreakdown = useMemo(() => {
    let atacadao = 0;
    let inter = 0;
    let evandro = 0;
    let outrosCartoes = 0;
    for (const tx of cycleTxs) {
      if (tx.kind === 'cartao' || Boolean(tx.cardName)) {
        const cn = (tx.cardName || '').toLowerCase();
        if (cn.includes('atacad')) atacadao += tx.amount;
        else if (cn.includes('inter')) inter += tx.amount;
        else if (cn.includes('evandro')) evandro += tx.amount;
        else outrosCartoes += tx.amount;
      }
    }
    return {
      fixasBoletosPix: totals.boletosPixFixosTotal,
      atacadao: Number(atacadao.toFixed(2)),
      inter: Number(inter.toFixed(2)),
      evandro: Number(evandro.toFixed(2)),
      outrosCartoes: Number(outrosCartoes.toFixed(2)),
    };
  }, [cycleTxs, totals.boletosPixFixosTotal]);

  const outflowBreakdown = useMemo(() => {
    let fixas = 0;
    let cartoes = 0;
    let diversosReposicao = 0;
    for (const tx of cycleTxs) {
      if (tx.kind === 'cartao' || Boolean(tx.cardName)) {
        cartoes += tx.amount;
      } else if (
        tx.isRecurring ||
        tx.category === 'Contas Fixas' ||
        tx.category === 'Monitoramento'
      ) {
        fixas += tx.amount;
      } else {
        diversosReposicao += tx.amount;
      }
    }
    return {
      fixas: Number(fixas.toFixed(2)),
      cartoes: Number(cartoes.toFixed(2)),
      diversosReposicao: Number(diversosReposicao.toFixed(2)),
    };
  }, [cycleTxs]);

  const currentCycleRetiradaCrystian = Number(
    Math.max(
      0,
      db.historicoFechamento?.[selectedCompetencia]?.retiradaInvestimentoCrystian || 0
    ).toFixed(2)
  );

  // Canonical Total_Bruto_Entradas = 100% of all channels (PWA + Shoppbud + PagBank + Zeu bruto), never subtracting 20% of Zeu inside Entradas
  const editedEntriesSum = Number((netReceived + zeuGrossVal).toFixed(2));
  const totalDespesasCiclo =
    histRec && cycleLocked ? histRec.totalCompromissos : totals.custoOperacionalSaidas;
  const totalEntradasLiquidas =
    histRec && cycleLocked ? histRec.totalEntradasInter : editedEntriesSum;
  const netProfit =
    histRec && cycleLocked
      ? histRec.liquidoTotal
      : Number((totalEntradasLiquidas - totalDespesasCiclo).toFixed(2));

  // Balance Audit: if external reference exists and |Liquido_Calculado - Saldo_Referencia| > R$ 0,01, block 70/30 split & locking
  const saldoReferenciaForAudit = useMemo<number | null>(() => {
    if (compareReport?.cycleComparison?.hasHistoricoRow) {
      return compareReport.cycleComparison.sheetHistoricoLiquido;
    }
    if (!isHistoricalFallback && historicalFallback.hasDetailedData && histRec) {
      return histRec.liquidoTotal;
    }
    return null;
  }, [compareReport, isHistoricalFallback, historicalFallback.hasDetailedData, histRec]);

  const balanceAudit = useMemo(
    () =>
      computeCycleBalanceAudit({
        totalBrutoEntradas: totalEntradasLiquidas,
        custoOperacionalSaidas: totalDespesasCiclo,
        saldoReferencia: saldoReferenciaForAudit,
      }),
    [totalEntradasLiquidas, totalDespesasCiclo, saldoReferenciaForAudit]
  );

  const hasProfit = netProfit > 0;
  const semDistribuicaoDeficit = !hasProfit;
  const closingSplit = computePartnership7030Split(selectedCompetencia, netProfit);
  const masterShare70 = balanceAudit.isBlocked ? 0 : closingSplit.retidoLoja70;
  const evandroShare30 = balanceAudit.isBlocked ? 0 : closingSplit.repasseEvandro30;
  const evandroAdvances = Math.max(0, parseBRL(advancesInput));
  const evandroFinalToReceive = balanceAudit.isBlocked
    ? 0
    : Number(Math.max(0, evandroShare30 - evandroAdvances).toFixed(2));

  // Quick App vs. Sheets (Historico_Fechamento + legacy tabs) divergence check
  const cycleComp = compareReport?.cycleComparison;
  const hasSheetDivergence = Boolean(
    compareReport &&
      !(cycleComp?.isConsolidatedMode && cycleComp.hasHistoricoRow) &&
      (cycleComp && cycleComp.hasHistoricoRow
        ? !cycleComp.matchesWithinTolerance
        : compareReport.withinTolerance === false ||
          compareReport.conflictsCount > 0 ||
          Math.abs(compareReport.totalDiffBRL ?? (compareReport.appTxTotal - compareReport.sheetTxTotal)) >
            (compareReport.toleranceBRL ?? toleranceBRL))
  );
  const [closingChecklistGate, setClosingChecklistGate] = useState<ClosingChecklistGateResult>(() =>
    evaluateClosingChecklistGate(loadCycleClosingChecklist(selectedCompetencia))
  );

  useEffect(() => {
    setClosingChecklistGate(
      evaluateClosingChecklistGate(loadCycleClosingChecklist(selectedCompetencia))
    );
  }, [selectedCompetencia]);

  const lockBlockedByDivergence =
    hasSheetDivergence && divergenceJustification.trim().length < 5;
  const lockBlockedByBalanceAudit = balanceAudit.isBlocked;
  const lockBlockedByInvoiceDiff = unresolvedInvoiceDiffs.length > 0;
  const lockBlockedByChecklist = !cycleLocked && !closingChecklistGate.canLock;

  const handleRunSheetCompare = async () => {
    if (!onCompareWithSheets) return;
    setIsComparing(true);
    setCompareError(null);
    try {
      const res = await onCompareWithSheets(selectedCompetencia);
      if (res.error) {
        setCompareError(res.error);
      } else if (res.report) {
        setCompareReport(res.report);
      }
    } catch {
      setCompareError('Falha ao comparar com a planilha Google Sheets.');
    } finally {
      setIsComparing(false);
    }
  };

  const consolidationOriginInfo = useMemo(
    () =>
      determineCycleConsolidationOrigin(db, selectedCompetencia, {
        grossSales,
        shoppbudEntry,
        pagbankEntry,
      }),
    [db, selectedCompetencia, grossSales, shoppbudEntry, pagbankEntry]
  );
  const reopenHistory = savedClosing?.reopenHistory || [];

  const liveReportSnapshot = useMemo(
    () =>
      buildEvandroAccountabilitySnapshot(db, selectedCompetencia, {
        grossSalesShoppbud: grossSales,
        pwaInhouseEntry,
        shoppbudEntry,
        pagbankEntry,
        zeuGross: zeuGrossVal,
        evandroAdvances,
        includeEvolution3Cycles,
        emittedBy: currentUserEmail,
        unifiedTotalEntradas: totalEntradasLiquidas,
        unifiedTotalCommitments: totalDespesasCiclo,
        unifiedNetProfit: netProfit,
        unifiedMasterShare70: masterShare70,
        unifiedEvandroShare30: evandroShare30,
        balanceAuditBlocked: balanceAudit.isBlocked,
        balanceAuditDivergenceBRL: balanceAudit.divergenciaBRL,
        balanceAuditReason: balanceAudit.reason,
      }),
    [
      db,
      selectedCompetencia,
      grossSales,
      pwaInhouseEntry,
      shoppbudEntry,
      pagbankEntry,
      zeuGrossVal,
      evandroAdvances,
      includeEvolution3Cycles,
      currentUserEmail,
      totalEntradasLiquidas,
      totalDespesasCiclo,
      netProfit,
      masterShare70,
      evandroShare30,
      balanceAudit.isBlocked,
      balanceAudit.divergenciaBRL,
      balanceAudit.reason,
    ]
  );

  const handleSaveAndLock = (lockAfterSave: boolean) => {
    if (cycleLocked || historicalFallback.isTravado) {
      onNotify(
        `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está travado (Historico_Fechamento / Fechamento). Reabra com motivo para evitar sobrescrita acidental.`,
        'warning'
      );
      return;
    }
    if (isHistoricalFallback && !historicalFallback.hasDetailedData) {
      if (totalEntradasLiquidas === 0 && totalDespesasCiclo === 0) {
        onNotify(
          'Ciclo em Modo Histórico/Consolidado (sem lançamentos individuais). Protegido contra fechamento acidental com R$ 0,00.',
          'warning'
        );
        return;
      }
      if (histRec && onSaveHistoricalCycle) {
        const updatedSummary: HistoricalClosingSummary = {
          ...histRec,
          status: lockAfterSave ? 'Travado' : 'Aberto',
          vendaBrutaRefMesAnt: Number(grossSales.toFixed(2)),
          entradaShoppbudInter: Number(shoppbudEntry.toFixed(2)),
          entradaPagBankInter: Number(pagbankEntry.toFixed(2)),
          entradaZeuConfirmada: Number(zeuGrossVal.toFixed(2)),
          totalEntradasInter: totalEntradasLiquidas,
          totalCompromissos: totalDespesasCiclo,
          liquidoTotal: netProfit,
          retidoLoja70: masterShare70,
          repasseEvandro30: evandroShare30,
          adiantamentosEvandro: Number(evandroAdvances.toFixed(2)),
          observacoes: notesInput.trim() || undefined,
        };
        void onSaveHistoricalCycle(updatedSummary);
        if (lockAfterSave) {
          onToggleCycleLock(selectedCompetencia, true);
        }
        return;
      }
      onNotify(
        'Ciclo em Modo Histórico/Consolidado (sem lançamentos individuais). Protegido contra fechamento acidental com R$ 0,00.',
        'warning'
      );
      return;
    }
    if (
      lockAfterSave &&
      !historicalFallback.hasDetailedData &&
      totalEntradasLiquidas === 0 &&
      totalDespesasCiclo === 0
    ) {
      onNotify(
        'Não é permitido fechar e travar um ciclo completamente zerado (R$ 0,00) sem lançamentos.',
        'warning'
      );
      return;
    }
    if (lockAfterSave && lockBlockedBySync) {
      onNotify(
        'Sincronize com o Google Sheets ou faça o Backup em 1 clique antes de fechar e travar o ciclo.',
        'warning'
      );
      return;
    }
    if (lockAfterSave && lockBlockedByBalanceAudit) {
      onNotify(
        balanceAudit.reason ||
          'Divergência de saldo acima de R$ 0,01. Concilie o Líquido calculado com o saldo de referência antes de travar o ciclo.',
        'warning'
      );
      return;
    }
    if (lockAfterSave && lockBlockedByInvoiceDiff) {
      onNotify(
        `Existem ${unresolvedInvoiceDiffs.length} fatura(s) com diferença entre Resumo e Lançamentos (> R$ 0,01). Confirme a linha de Ajuste/Encargos antes de travar o ciclo.`,
        'warning'
      );
      return;
    }
    if (lockAfterSave && lockBlockedByDivergence) {
      onNotify(
        'Há divergência entre App e Planilha (Historico_Fechamento). Informe uma justificativa obrigatória (mín. 5 caracteres) antes de travar o ciclo.',
        'warning'
      );
      return;
    }
    if (lockAfterSave && cycleDuplicatePairs.length > 0) {
      onNotify(
        `Existem ${cycleDuplicatePairs.length} possível(is) duplicidade(s) no ciclo. Confira ou remova antes de travar.`,
        'warning'
      );
      return;
    }
    if (lockAfterSave && lockBlockedByChecklist) {
      onNotify(
        `Conclua os 5 itens obrigatórios do Checklist de Fechamento (${closingChecklistGate.checkedCount}/${closingChecklistGate.totalCount}) ou marque "Confirmar fechamento parcial" antes de travar o ciclo.`,
        'warning'
      );
      return;
    }

    if (isZeuManuallyAdjusted && zeuAdjustmentReason.trim().length < 5) {
      onNotify(
        'O valor "Zeu → Inter Bruto" difere do somatório confirmado no extrato Inter. Informe o motivo do ajuste manual (mín. 5 caracteres) ou use o somatório real.',
        'warning'
      );
      return;
    }

    const nowIso = new Date().toISOString();
    const record: MonthlyClosingRecord = {
      competencia: selectedCompetencia,
      salesCompetencia: addMonthsToCompetencia(selectedCompetencia, -1),
      grossSales: Number(grossSales.toFixed(2)),
      netReceived,
      shoppbudAvailable: Number(shoppbudEntry.toFixed(2)),
      pagbankBalance: Number(pagbankEntry.toFixed(2)),
      interPwaInhouseTotal: Number(pwaInhouseEntry.toFixed(2)),
      interShoppbudTotal: interSummary.shoppbudToInter,
      interPagBankTotal: interSummary.pagbankToInter,
      interZeuGrossTotal: interSummary.zeuGrossToInter,
      franchiseCostBRL: shoppbudRetentionBRL,
      franchiseCostPct: shoppbudRetentionPct,
      expectedRetentionPct: savedClosing?.expectedRetentionPct ?? 18,
      otherReceipts: savedClosing?.otherReceipts || [],
      otherReceiptsTotal: savedClosing?.otherReceiptsTotal || 0,
      extraRecoveredByZeu: Number(zeuGrossVal.toFixed(2)),
      zeuManualAdjustmentReason: isZeuManuallyAdjusted ? zeuAdjustmentReason.trim() : undefined,
      totalRecoveredByZeu: zeuSplit.totalRecovered,
      zeuCommission20: zeuSplit.zeuCommission20,
      restock50: zeuSplit.restock50,
      surplus30: zeuSplit.surplus30,
      zeuMonitoringAmount: totals.zeuMonitoringFixed,
      totalBillsFixed: totals.fixosOutrosTotal,
      totalCards: totals.totalCartoes,
      evandroCardFuel: totals.evandroFuelTotal,
      evandroCardSporadic: totals.evandroSporadicTotal,
      fuelTotal: totals.allFuelTotal,
      netProfit,
      masterShare70,
      evandroProLabore30: evandroShare30,
      evandroAdvances: Number(evandroAdvances.toFixed(2)),
      evandroFinalToReceive,
      semDistribuicaoDeficit,
      balanceAuditBlocked: balanceAudit.isBlocked,
      balanceAuditDivergenceBRL: balanceAudit.divergenciaBRL,
      invoiceSummaryDiffBRL: unresolvedInvoiceDiffs.reduce((sum, rec) => sum + rec.diffBRL, 0),
      invoiceAdjustmentConfirmed: unresolvedInvoiceDiffs.length === 0,
      sheetDivergenceJustification:
        hasSheetDivergence && divergenceJustification.trim()
          ? divergenceJustification.trim()
          : savedClosing?.sheetDivergenceJustification,
      consolidationOrigin: consolidationOriginInfo.origin,
      reopenHistory: savedClosing?.reopenHistory,
      cycleLocked: lockAfterSave ? true : cycleLocked,
      lockedAt: lockAfterSave ? nowIso : savedClosing?.lockedAt,
      lockedBy: lockAfterSave ? currentUserEmail : savedClosing?.lockedBy,
      status: lockAfterSave ? 'Fechado' : 'Conferido',
      notes: notesInput.trim() || undefined,
      closedAt: nowIso,
    };

    onSaveClosing(record);
    onSaveReportSnapshot({
      ...liveReportSnapshot,
      status: lockAfterSave || cycleLocked ? 'Consolidado' : 'Prévia',
    });
    if (lockAfterSave) {
      onToggleCycleLock(selectedCompetencia, true);
    }
  };

  const handleConfirmReopen = () => {
    const cleanReason = reopenReason.trim();
    if (cleanReason.length < 5) {
      onNotify('Informe um motivo com pelo menos 5 caracteres para reabrir o ciclo.', 'warning');
      return;
    }
    onToggleCycleLock(selectedCompetencia, false, cleanReason);
    setReopenReason('');
    setReopenModalOpen(false);
  };

  const handleApplyTolerance = (value: number) => {
    const clamped = Number(Math.min(1, Math.max(0, value)).toFixed(2));
    onUpdateTolerance(clamped);
    setToleranceInput(clamped.toFixed(2).replace('.', ','));
  };

  const handleOneClickExcelBackup = () => {
    const { filename } = downloadDatedExcelBackup(db);
    setLocalBackupDoneAt(new Date().toISOString());
    onNotify(`Backup Excel 4 abas "${filename}" salvo no dispositivo.`);
  };

  const openQuickInterModal = () => {
    if (cycleLocked) {
      onNotify('Reabra o ciclo para lançar novas entradas no Inter.', 'warning');
      return;
    }
    setQuickInterOrigin('Shoppbud -> Inter');
    setQuickInterDate(getDefaultDateForCompetencia(selectedCompetencia));
    setQuickInterAmount('');
    setQuickGrossSaleAmount(grossSales > 0 ? formatCurrencyInputValue(grossSales) : '');
    setQuickInterStatus('confirmada');
    setQuickInterDescription('');
    setQuickInterModalOpen(true);
  };

  const handleSubmitQuickInter = () => {
    const parsedEntry = parseBRL(quickInterAmount);
    const parsedGross = parseBRL(quickGrossSaleAmount);
    const hasEntry = Number.isFinite(parsedEntry) && parsedEntry > 0;
    const hasGross = Number.isFinite(parsedGross) && parsedGross > 0;

    if (!hasEntry && !hasGross) {
      onNotify('Informe o valor da entrada no Inter ou a Venda Bruta de referência.', 'warning');
      return;
    }

    if (hasGross) {
      setGrossInput(formatCurrencyInputValue(parsedGross));
    }

    if (hasEntry) {
      const entry = createInterTransferEntry({
        competencia: selectedCompetencia,
        origin: quickInterOrigin,
        date: quickInterDate || getDefaultDateForCompetencia(selectedCompetencia),
        grossAmount: Number(parsedEntry.toFixed(2)),
        status: quickInterStatus,
        note:
          quickInterDescription.trim() ||
          `${quickInterOrigin} (${formatCompetenciaShort(selectedCompetencia)})`,
        createdBy: currentUserEmail,
      });
      if (onRequestAddInterTransfer) {
        onRequestAddInterTransfer(entry);
      } else {
        onNotify('Ação de entrada no Inter indisponível nesta visualização.', 'warning');
      }
    } else if (hasGross) {
      onNotify(`Venda Bruta atualizada para ${formatMoney(parsedGross, hideValues)}.`);
    }

    setQuickInterModalOpen(false);
  };

  const toggleFieldTooltip = (key: string) => {
    setActiveTooltipKey((prev) => (prev === key ? null : key));
  };

  const isPartnershipActive = selectedCompetencia >= PARTNERSHIP_START_COMPETENCIA;
  const liquidoOperacionalLimpo = Number((netProfit + currentCycleRetiradaCrystian).toFixed(2));

  // 4-Step Guided Closing Stepper (visible when cycle is Aberto)
  const pendingInterCount = interSummary.pendingTransfers.length;
  const openRealSaidasCount = useMemo(
    () =>
      cycleTxs.filter(
        (tx) => !tx.checked && !classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida
      ).length,
    [cycleTxs, selectedCompetencia]
  );
  const recurringFixedTxsInCycle = useMemo(
    () =>
      cycleTxs.filter(
        (tx) =>
          tx.kind !== 'cartao' &&
          !tx.cardName &&
          (tx.isRecurring || tx.category === 'Contas Fixas' || tx.category === 'Monitoramento') &&
          !classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida
      ),
    [cycleTxs, selectedCompetencia]
  );
  const openRecurringFixedCount = useMemo(
    () => recurringFixedTxsInCycle.filter((tx) => !tx.checked).length,
    [recurringFixedTxsInCycle]
  );
  const cardsWithActivity = useMemo(
    () => cardConferenceRows.filter((c) => c.itemCount > 0),
    [cardConferenceRows]
  );
  const unconfirmedCardsCount = useMemo(
    () => cardsWithActivity.filter((c) => !c.isConfirmed).length,
    [cardsWithActivity]
  );

  const checklistStep1Done =
    (totalEntradasLiquidas > 0 || interSummary.confirmedTransfers.length > 0) &&
    pendingInterCount === 0;
  const checklistStep2Done =
    recurringFixedTxsInCycle.length > 0 && openRecurringFixedCount === 0;
  const checklistStep3Done =
    cardsWithActivity.length > 0 &&
    unconfirmedCardsCount === 0 &&
    unresolvedInvoiceDiffs.length === 0 &&
    cycleDuplicatePairs.length === 0;
  const checklistStep4Done =
    checklistStep1Done &&
    checklistStep2Done &&
    checklistStep3Done &&
    !lockBlockedBySync &&
    !lockBlockedByDivergence &&
    !lockBlockedByBalanceAudit &&
    !lockBlockedByInvoiceDiff &&
    !lockBlockedByChecklist;
  const checklistCompletedCount =
    (checklistStep1Done ? 1 : 0) +
    (checklistStep2Done ? 1 : 0) +
    (checklistStep3Done ? 1 : 0) +
    (checklistStep4Done ? 1 : 0);
  const isChecklistComplete = checklistCompletedCount === 4;

  const sheetRefPaidForAlert = useMemo(() => {
    if (
      compareReport?.cycleDiffDetails &&
      compareReport.cycleDiffDetails.competencia === selectedCompetencia
    ) {
      return compareReport.cycleDiffDetails.sheetTotalBRL;
    }
    const histForCycle = db.historicoFechamento?.[selectedCompetencia];
    if (histForCycle && histForCycle.pagoNoCiclo > 0) {
      return histForCycle.pagoNoCiclo;
    }
    return null;
  }, [compareReport, db.historicoFechamento, selectedCompetencia]);

  const appVsSheetPaidDiff =
    sheetRefPaidForAlert !== null
      ? Number((totalDespesasCiclo - sheetRefPaidForAlert).toFixed(2))
      : 0;
  const hasAppVsSheetPaidAlert =
    sheetRefPaidForAlert !== null && Math.abs(appVsSheetPaidDiff) > 0.01;

  const handleCopy7030WhatsappSummary = async () => {
    const compLabel = formatCompetenciaLong(selectedCompetencia);
    const lines = [
      `*Resumo Mensal — Minimercado InHouse (${compLabel})*`,
      `• Entradas (Inter): ${formatMoney(totalEntradasLiquidas, false)}`,
      `• Saídas / Compromissos: ${formatMoney(totalDespesasCiclo, false)}`,
      `• Líquido Total: ${formatMoney(netProfit, false)}`,
      '',
      `*Divisão 70/30 (${hasProfit ? 'Saldo positivo' : 'Sem distribuição por déficit'}):*`,
      `• 70% Loja (InHouse): ${formatMoney(masterShare70, false)}`,
      `• 30% Evandro: ${formatMoney(evandroShare30, false)}`,
    ];
    if (evandroAdvances > 0) {
      lines.push(`• Adiantamentos Evandro: ${formatMoney(evandroAdvances, false)}`);
      lines.push(`• Saldo a repassar Evandro: ${formatMoney(evandroFinalToReceive, false)}`);
    }
    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedWhatsapp7030(true);
      onNotify('Resumo 70/30 do mês copiado para colar no WhatsApp!');
      window.setTimeout(() => setCopiedWhatsapp7030(false), 2600);
    } catch {
      onNotify('Não foi possível copiar automaticamente. Tente novamente.', 'warning');
    }
  };

  return (
    <div className="space-y-4">
      {/* Clean Top Header: Cycle Selector (Ano / Mês / < >), Ver todo o histórico, and 1 Primary Action Button */}
      <div className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                <Calculator className="w-5 h-5 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
                <span>Fechamento — {formatCompetenciaLong(selectedCompetencia)}</span>
              </h1>
              {isHistoricalFallback && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#E0E7FF] dark:bg-[#4338CA]/30 text-[#3730A3] dark:text-[#A5B4FC] text-[10px] font-bold">
                  <Database className="w-3 h-3" />
                  Histórico/Consolidado
                </span>
              )}
            </div>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              {isHistoricalFallback
                ? 'Modo Histórico/Consolidado (Historico_Fechamento) · protegido contra sobrescrita'
                : 'Consolidação mensal, regra 70/30 e Relatório Fechamento Palm Ville'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <CycleNavigationBar
              db={db}
              selectedCompetencia={selectedCompetencia}
              onChangeCompetencia={onChangeCompetencia}
              hideValues={hideValues}
              isMaster={true}
              cashViewMode={effectiveCashViewMode}
              onChangeCashViewMode={setCashViewMode}
              onSaveHistoricalCycle={onSaveHistoricalCycle}
              onDeleteHistoricalCycle={onDeleteHistoricalCycle}
              onOpenGlobalSearch={onOpenGlobalSearch}
            />

            <button
              type="button"
              onClick={() => setPartnerReportOpen(true)}
              className="min-h-[42px] px-3.5 rounded-xl border border-[#0057B8]/40 dark:border-[#3B82F6]/45 bg-[#EFF6FF] hover:bg-[#DBEAFE] dark:bg-[#1E3A5F]/45 dark:hover:bg-[#1E3A5F]/75 text-[#0057B8] dark:text-[#93C5FD] text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              title="Abrir Relatório de Fechamento (Sócio) com pré-checagem, WhatsApp e PDF"
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>Relatório (Sócio)</span>
            </button>

            {cycleLocked ? (
              <button
                type="button"
                onClick={() => {
                  setReopenReason('');
                  setReopenModalOpen(true);
                }}
                className="min-h-[42px] px-4 rounded-xl bg-[#B45309] hover:bg-[#92400E] dark:bg-[#F59E0B] dark:hover:bg-[#D97706] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors whitespace-nowrap"
              >
                <Unlock className="w-4 h-4 shrink-0" />
                <span>Reabrir para editar</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={
                  lockBlockedBySync ||
                  lockBlockedByDivergence ||
                  lockBlockedByBalanceAudit ||
                  lockBlockedByInvoiceDiff ||
                  lockBlockedByChecklist
                }
                onClick={() => handleSaveAndLock(true)}
                className={`min-h-[42px] px-4 rounded-xl text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-all whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
                  isChecklistComplete
                    ? 'bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] dark:text-[#0B0F17] ring-2 ring-[#047857]/30 dark:ring-[#10B981]/35'
                    : 'bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB]'
                }`}
              >
                <Lock className="w-4 h-4 shrink-0" />
                <span>Salvar e Fechar Ciclo</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Read-Only Fallback Banner for Historico_Fechamento Consolidated Cycles */}
      {isHistoricalFallback && histRec && (
        <div className="print:hidden rounded-2xl p-3.5 border border-[#0057B8]/40 dark:border-[#3B82F6]/40 bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 text-[#0F172A] dark:text-[#F8FAFC] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 min-w-0">
            <Database className="w-4 h-4 shrink-0 mt-0.5 text-[#0057B8] dark:text-[#3B82F6]" />
            <div>
              <p className="font-bold flex flex-wrap items-center gap-2">
                <span>Modo Histórico/Consolidado (Historico_Fechamento)</span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-white dark:bg-[#141B29] border border-[#0057B8]/30 text-[#0057B8] dark:text-[#3B82F6]">
                  Status: {cycleLocked ? 'Travado' : 'Aberto'}
                </span>
              </p>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                {cycleLocked
                  ? 'Sem lançamentos individuais neste ciclo — exibindo totais consolidados protegidos contra sobrescrita acidental com R$ 0,00.'
                  : 'Ciclo reaberto para edição — ajuste os valores abaixo ou use os atalhos rápidos para registrar entradas, contas ou faturas.'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Resumo curto: O que mudou desde o último fechamento + alerta App × Planilha */}
      <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
            <History className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#60A5FA]" />
            <span>O que mudou desde o último fechamento</span>
          </h2>
          <span className="text-[11px] text-[#64748B]">
            {changesSinceLastClosing.lastClosedIso
              ? `Ref.: ${formatISOToBR(changesSinceLastClosing.lastClosedIso.slice(0, 10))}`
              : 'Ciclo ainda sem fechamento salvo'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Novos itens no ciclo
            </p>
            <p className="text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC] num-value mt-0.5">
              {changesSinceLastClosing.newItemsCount} item(ns) ·{' '}
              {formatMoney(changesSinceLastClosing.newItemsTotal, hideValues)}
            </p>
            <p className="text-[10px] text-[#64748B] mt-0.5">
              {changesSinceLastClosing.vozFotoItemsCount} via Voz/Foto/Sócio
            </p>
          </div>

          <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Exclusões (Lixeira do ciclo)
            </p>
            <p className="text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC] num-value mt-0.5">
              {changesSinceLastClosing.deletedCount} item(ns) ·{' '}
              {formatMoney(changesSinceLastClosing.deletedTotal, hideValues)}
            </p>
            <p className="text-[10px] text-[#64748B] mt-0.5">
              {changesSinceLastClosing.deletedCount === 0
                ? 'Nenhuma exclusão registrada'
                : 'Auditável na lixeira / tombstones'}
            </p>
          </div>

          <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Abatimentos / Descontos
            </p>
            <p className="text-sm font-extrabold text-[#047857] dark:text-[#34D399] num-value mt-0.5">
              {changesSinceLastClosing.discountsCount} crédito(s) · −
              {formatMoney(changesSinceLastClosing.discountsTotal, hideValues)}
            </p>
            <p className="text-[10px] text-[#64748B] mt-0.5">
              Abatidos no valor líquido das faturas
            </p>
          </div>
        </div>

        {(hasAppVsSheetPaidAlert || hasSheetDivergence) && (
          <div className="rounded-xl bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/12 border border-[#B45309]/35 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                <strong>Divergência App × Planilha:</strong>{' '}
                {sheetRefPaidForAlert !== null
                  ? `Saídas do App (${formatMoney(totalDespesasCiclo, hideValues)}) vs. Pago na Planilha (${formatMoney(sheetRefPaidForAlert, hideValues)}) — dif. ${appVsSheetPaidDiff > 0 ? '+' : '−'}${formatMoney(Math.abs(appVsSheetPaidDiff), hideValues)}.`
                  : 'Diferença detectada no comparativo App × Planilha.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPartnerReportOpen(true)}
              className="text-[11px] font-bold underline"
            >
              Ver no Relatório
            </button>
          </div>
        )}
      </section>

      {/* 4-Step Closing Checklist + Quick-Entry Shortcuts Bar (Visible when cycle is Aberto) */}
      {!cycleLocked && (
        <div className="print:hidden space-y-3">
          {/* Stepper de Fechamento Guiado (4 etapas diretas para Master) */}
          <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <CheckCircle2
                  className={`w-4 h-4 ${
                    isChecklistComplete
                      ? 'text-[#047857] dark:text-[#10B981]'
                      : 'text-[#0057B8] dark:text-[#3B82F6]'
                  }`}
                />
                <span>Rotina Simplificada de Fechamento ({checklistCompletedCount}/4 etapas)</span>
              </h2>
              {isChecklistComplete ? (
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-md bg-[#047857]/12 dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]">
                  Tudo conferido · pronto para travar e gerar relatório
                </span>
              ) : (
                <span className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  Siga 1 → 2 → 3 → 4 para fechar o ciclo sem divergências
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 text-xs">
              {[
                {
                  num: '1',
                  label: 'Revisar Entradas do mês',
                  state: checklistStep1Done
                    ? ('done' as const)
                    : pendingInterCount > 0
                      ? ('warn' as const)
                      : ('pending' as const),
                  hint: checklistStep1Done
                    ? `${formatMoney(totalEntradasLiquidas, hideValues)} confirmados`
                    : pendingInterCount > 0
                      ? `${pendingInterCount} transferência(s) pendente(s)`
                      : 'Edite ou lance as entradas no Inter',
                  actionLabel:
                    totalEntradasLiquidas <= 0 && pendingInterCount === 0
                      ? 'Lançar Entrada'
                      : 'Editar Entradas',
                  onAction: () =>
                    totalEntradasLiquidas <= 0 && pendingInterCount === 0
                      ? openQuickInterModal()
                      : onNavigateTab('entradas'),
                },
                {
                  num: '2',
                  label: 'Revisar Recorrentes / Fixos',
                  state: checklistStep2Done
                    ? ('done' as const)
                    : openRecurringFixedCount > 0
                      ? ('warn' as const)
                      : ('pending' as const),
                  hint: checklistStep2Done
                    ? `${recurringFixedTxsInCycle.length} fixo(s) conferido(s)`
                    : recurringFixedTxsInCycle.length === 0
                      ? 'Nenhum fixo/recorrente puxado'
                      : `${openRecurringFixedCount} conta(s) fixa(s) em aberto`,
                  actionLabel:
                    recurringFixedTxsInCycle.length === 0 && onPullRecurringFixedExpenses
                      ? 'Puxar Fixas'
                      : 'Revisar Fixos',
                  onAction: () =>
                    recurringFixedTxsInCycle.length === 0 && onPullRecurringFixedExpenses
                      ? onPullRecurringFixedExpenses(selectedCompetencia)
                      : onNavigateTab('compras_custos'),
                },
                {
                  num: '3',
                  label: 'Conferir Faturas (3 cartões)',
                  state: checklistStep3Done
                    ? ('done' as const)
                    : unconfirmedCardsCount > 0 ||
                        unresolvedInvoiceDiffs.length > 0 ||
                        cycleDuplicatePairs.length > 0
                      ? ('warn' as const)
                      : ('pending' as const),
                  hint: checklistStep3Done
                    ? `${cardsWithActivity.length} fatura(s) conferida(s)`
                    : [
                        unconfirmedCardsCount > 0
                          ? `${unconfirmedCardsCount} fatura(s) pendente(s)`
                          : 'Importe/confira Atacadão, Inter e Evandro',
                        changesSinceLastClosing.vozFotoItemsCount > 0
                          ? `${changesSinceLastClosing.vozFotoItemsCount} Voz/Foto`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · '),
                  actionLabel: 'Conferir Faturas',
                  onAction: () => {
                    const el = document.getElementById('card-conferencia-faturas');
                    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    else onNavigateTab('compras_custos');
                  },
                },
                {
                  num: '4',
                  label: 'Travar e Gerar Relatório',
                  state: checklistStep4Done
                    ? ('done' as const)
                    : lockBlockedByBalanceAudit ||
                        lockBlockedByInvoiceDiff ||
                        lockBlockedByDivergence ||
                        lockBlockedBySync ||
                        lockBlockedByChecklist
                      ? ('warn' as const)
                      : ('pending' as const),
                  hint: lockBlockedByBalanceAudit
                    ? `Auditoria bloqueou (dif. ${formatMoney(balanceAudit.divergenciaBRL, hideValues)})`
                    : lockBlockedByInvoiceDiff
                      ? `${unresolvedInvoiceDiffs.length} fatura(s) com ajuste pendente`
                      : lockBlockedByDivergence
                        ? 'Resolva divergência com a planilha'
                        : lockBlockedBySync
                          ? 'Sincronize alterações pendentes'
                          : lockBlockedByChecklist
                            ? `Checklist obrigatório ${closingChecklistGate.checkedCount}/${closingChecklistGate.totalCount}`
                            : isPartnershipActive
                              ? `Loja ${formatMoney(masterShare70, hideValues)} · Evandro ${formatMoney(evandroShare30, hideValues)}`
                              : `Líquido ${formatMoney(netProfit, hideValues)}`,
                  actionLabel: 'Travar Ciclo',
                  onAction: () => handleSaveAndLock(true),
                  disabled:
                    lockBlockedBySync ||
                    lockBlockedByDivergence ||
                    lockBlockedByBalanceAudit ||
                    lockBlockedByInvoiceDiff ||
                    lockBlockedByChecklist,
                },
              ].map((step) => {
                const containerCls =
                  step.state === 'done'
                    ? 'bg-[#047857]/8 dark:bg-[#10B981]/12 border-[#047857]/30 dark:border-[#10B981]/30'
                    : step.state === 'warn'
                      ? 'bg-[#FEF3C7]/60 dark:bg-[#F59E0B]/10 border-[#F59E0B]/40 dark:border-[#F59E0B]/30'
                      : 'bg-[#F8FAFC] dark:bg-[#0B0F17] border-[#E2E8F0] dark:border-[#243044]';
                const badgeCls =
                  step.state === 'done'
                    ? 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17]'
                    : step.state === 'warn'
                      ? 'bg-[#D97706] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17]'
                      : 'bg-[#E2E8F0] dark:bg-[#1E293B] text-[#475569] dark:text-[#94A3B8]';

                return (
                  <div
                    key={step.num}
                    className={`rounded-xl border px-3 py-2.5 flex flex-col justify-between gap-2 ${containerCls}`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-full text-[11px] font-extrabold flex items-center justify-center shrink-0 ${badgeCls}`}
                      >
                        {step.state === 'done' ? <Check className="w-3.5 h-3.5" /> : step.num}
                      </span>
                      <div className="min-w-0">
                        <p
                          className={`font-bold leading-snug ${
                            step.state === 'done'
                              ? 'text-[#047857] dark:text-[#34D399]'
                              : step.state === 'warn'
                                ? 'text-[#92400E] dark:text-[#FCD34D]'
                                : 'text-[#0F172A] dark:text-[#F8FAFC]'
                          }`}
                        >
                          {step.num}. {step.label}
                        </p>
                        <p className="text-[10px] text-[#475569] dark:text-[#94A3B8] mt-0.5 num-value">
                          {step.hint}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-1.5">
                      {step.num === '4' && (
                        <button
                          type="button"
                          onClick={() => setPartnerReportOpen(true)}
                          className="min-h-[30px] px-2.5 rounded-lg bg-[#EFF6FF] dark:bg-[#1E3A5F]/50 border border-[#0057B8]/35 text-[11px] font-bold text-[#0057B8] dark:text-[#93C5FD]"
                        >
                          Relatório
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={step.disabled}
                        onClick={step.onAction}
                        className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-bold shrink-0 transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                          step.num === '4' && checklistStep4Done
                            ? 'bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17]'
                            : 'bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0057B8]'
                        }`}
                      >
                        {step.actionLabel}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Checklist Obrigatório de Fechamento (5 itens essenciais ou confirmação parcial) */}
          <ClosingChecklistCard
            db={db}
            competencia={selectedCompetencia}
            pendingSyncCount={pendingSyncCount}
            onGateChange={setClosingChecklistGate}
          />

          {/* Inbox de Pendências do Ciclo (consolidado acionável em 1 clique) */}
          {(() => {
            const inboxItems: Array<{
              id: string;
              severity: 'error' | 'warn' | 'info';
              title: string;
              detail: string;
              actionLabel: string;
              onAction: () => void;
            }> = [];

            if (balanceAudit.isBlocked) {
              inboxItems.push({
                id: 'balance-audit',
                severity: 'error',
                title: `Auditoria de Saldo bloqueou o 70/30 (dif. ${formatMoney(balanceAudit.divergenciaBRL, hideValues)})`,
                detail: 'Concilie o Líquido calculado com a referência antes de fechar o ciclo.',
                actionLabel: 'Abrir Conciliação',
                onAction: () => setTechDrawerOpen(true),
              });
            }
            if (unresolvedInvoiceDiffs.length > 0) {
              inboxItems.push({
                id: 'invoice-diffs',
                severity: 'warn',
                title: `${unresolvedInvoiceDiffs.length} fatura(s) com diferença Resumo × Lançamentos (> R$ 0,01)`,
                detail: unresolvedInvoiceDiffs
                  .map((r) => `${r.cardName}: dif. ${formatMoney(r.diffBRL, hideValues)}`)
                  .join(' · '),
                actionLabel: 'Conferir Faturas',
                onAction: () => {
                  const el = document.getElementById('card-conferencia-faturas');
                  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                },
              });
            }
            if (pendingInterCount > 0) {
              inboxItems.push({
                id: 'pending-inter',
                severity: 'warn',
                title: `${pendingInterCount} transferência(s) pendente(s) no Inter`,
                detail: 'Confirme no extrato da aba Entradas para contabilizar no caixa real.',
                actionLabel: 'Ir para Entradas',
                onAction: () => onNavigateTab('entradas'),
              });
            }
            if (openRealSaidasCount > 0) {
              inboxItems.push({
                id: 'open-saidas',
                severity: 'info',
                title: `${openRealSaidasCount} saída(s) real(is) em aberto (${formatMoney(totals.faltaPagar, hideValues)})`,
                detail: 'Marque como pagas na aba Saídas conforme quitar no Banco Inter.',
                actionLabel: 'Ver Saídas',
                onAction: () => onNavigateTab('compras_custos'),
              });
            }
            if (cycleDuplicatePairs.length > 0) {
              inboxItems.push({
                id: 'dup-pairs',
                severity: 'warn',
                title: `${cycleDuplicatePairs.length} possível(is) duplicidade(s) detectada(s)`,
                detail: 'Revise os pares pela chave Cartão + Data + Valor + Parcela abaixo.',
                actionLabel: 'Revisar',
                onAction: () => onNavigateTab('compras_custos'),
              });
            }
            if (zeuReconciliation.hasManualOverrideDivergence) {
              inboxItems.push({
                id: 'zeu-override',
                severity: 'info',
                title: `Comissão Zeu em Saídas difere dos 20% sugeridos (overrideManual)`,
                detail: `Realizado ${formatMoney(zeuReconciliation.confirmedCommissionAmount, hideValues)} vs. sugerido ${formatMoney(zeuReconciliation.suggestedCommission20, hideValues)} — realizado preservado.`,
                actionLabel: 'Ver Entradas',
                onAction: () => onNavigateTab('entradas'),
              });
            }

            return (
              <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                    {inboxItems.length > 0 ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] dark:text-[#F59E0B]" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#047857] dark:text-[#10B981]" />
                    )}
                    <span>Inbox de Pendências ({inboxItems.length})</span>
                  </h2>
                  <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    {inboxItems.length === 0
                      ? 'Nenhuma pendência bloqueante neste ciclo'
                      : 'Resolva em 1 clique antes de travar'}
                  </span>
                </div>

                {inboxItems.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                    {inboxItems.map((item) => (
                      <div
                        key={item.id}
                        className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2.5 ${
                          item.severity === 'error'
                            ? 'bg-[#FEE2E2]/60 dark:bg-[#EF4444]/10 border-[#DC2626]/35'
                            : item.severity === 'warn'
                              ? 'bg-[#FEF3C7]/55 dark:bg-[#F59E0B]/10 border-[#B45309]/30'
                              : 'bg-[#F8FAFC] dark:bg-[#0B0F17] border-[#E2E8F0] dark:border-[#243044]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                            {item.title}
                          </p>
                          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate">
                            {item.detail}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={item.onAction}
                          className="min-h-[30px] px-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] text-[11px] font-bold text-[#0057B8] dark:text-[#60A5FA] hover:border-[#0057B8] shrink-0"
                        >
                          {item.actionLabel}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })()}

          {/* Barra de Atalhos Rápidos + Puxar Contas Fixas Recorrentes */}
          <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#3B82F6]" />
                  <span>Atalhos Rápidos ({formatCompetenciaShort(selectedCompetencia)})</span>
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  Parcelamentos 1/N projetam automaticamente nos meses seguintes em previsão sem
                  duplicar faturas fechadas.
                </p>
              </div>
              {onPullRecurringFixedExpenses && (
                <button
                  type="button"
                  onClick={() => onPullRecurringFixedExpenses(selectedCompetencia)}
                  className="min-h-[38px] px-3 rounded-xl border border-[#047857]/35 dark:border-[#10B981]/35 bg-[#047857]/10 dark:bg-[#10B981]/15 hover:bg-[#047857]/18 text-[#047857] dark:text-[#34D399] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                >
                  <CopyCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>Puxar contas fixas recorrentes</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={openQuickInterModal}
                className="min-h-[46px] px-3.5 py-2.5 rounded-xl border border-[#047857]/35 dark:border-[#10B981]/35 bg-[#047857]/8 dark:bg-[#10B981]/12 hover:bg-[#047857]/15 dark:hover:bg-[#10B981]/20 text-[#047857] dark:text-[#34D399] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Landmark className="w-4 h-4 shrink-0" />
                <span>+ Entrada / Venda Bruta</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenQuickCapture?.('fixed_debit')}
                className="min-h-[46px] px-3.5 py-2.5 rounded-xl border border-[#0057B8]/35 dark:border-[#3B82F6]/35 bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 hover:bg-[#0057B8]/15 dark:hover:bg-[#3B82F6]/20 text-[#0057B8] dark:text-[#60A5FA] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Receipt className="w-4 h-4 shrink-0" />
                <span>+ Conta Fixa / Débito</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenQuickCapture?.('card_installment')}
                className="min-h-[46px] px-3.5 py-2.5 rounded-xl border border-[#B45309]/35 dark:border-[#F59E0B]/35 bg-[#B45309]/8 dark:bg-[#F59E0B]/12 hover:bg-[#B45309]/15 dark:hover:bg-[#F59E0B]/20 text-[#B45309] dark:text-[#FBBF24] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <CreditCard className="w-4 h-4 shrink-0" />
                <span>+ Fatura / Compra no Cartão (1/N)</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Anti-Duplicity Audit Before Closing — Hides direct Remove/Ignore buttons when cycle is Travado */}
      {cycleDuplicatePairs.length > 0 && (
        <section className="print:hidden rounded-2xl border-2 border-[#B45309]/50 dark:border-[#F59E0B]/50 bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-[#B45309] dark:text-[#F59E0B] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Conferência Anti-Duplicidade — {cycleDuplicatePairs.length} suspeita(s) no ciclo
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  {cycleLocked
                    ? 'Ciclo travado: ações de remoção/ignorar ficam ocultas até reabrir o ciclo.'
                    : 'Revise os pares abaixo pela chave exata (Cartão + Data exata + Valor exato + Parcela) antes de fechar o ciclo.'}
                </p>
              </div>
            </div>

            {cycleLocked ? (
              <button
                type="button"
                onClick={() => setLockedDupDetailsOpen((v) => !v)}
                className="min-h-[38px] px-3.5 rounded-xl bg-white/90 dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] inline-flex items-center gap-1.5 shrink-0"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{lockedDupDetailsOpen ? 'Ocultar detalhes' : 'Ver detalhes'}</span>
              </button>
            ) : (
              <label className="inline-flex items-center gap-2 text-xs font-semibold px-3 py-2 rounded-xl bg-white/85 dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] shrink-0 select-none cursor-pointer text-[#0F172A] dark:text-[#F8FAFC]">
                <input
                  type="checkbox"
                  checked={allDuplicatesSelected}
                  onChange={toggleSelectAllDuplicates}
                  className="w-4 h-4 rounded accent-[#0057B8]"
                />
                <span>Selecionar todos</span>
              </label>
            )}
          </div>

          {!cycleLocked && selectedDuplicatePairIds.length > 0 && (
            <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#0057B8]/35 dark:border-[#3B82F6]/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-xs">
              <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] num-value">
                {selectedDuplicatePairIds.length} suspeita(s) selecionada(s)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleBatchRemoveSelectedDuplicates}
                  className="min-h-[38px] px-3 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] dark:bg-[#EF4444] text-white font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remover cópias selecionadas ({selectedDuplicatePairIds.length})</span>
                </button>
                <button
                  type="button"
                  onClick={handleBatchIgnoreSelectedDuplicates}
                  className="min-h-[38px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Ignorar selecionados ({selectedDuplicatePairIds.length})</span>
                </button>
              </div>
            </div>
          )}

          {(!cycleLocked || lockedDupDetailsOpen) && (
            <div className="space-y-2">
              {cycleDuplicatePairs.map((pair) => {
                const isSelected = selectedDuplicatePairIds.includes(pair.id);
                const parcelaLabel = `${Math.max(1, pair.incomingTx.installmentNumber || 1)}/${Math.max(1, pair.incomingTx.totalInstallments || 1)}`;
                return (
                  <div
                    key={pair.id}
                    className={`rounded-xl bg-white dark:bg-[#141B29] border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs transition-colors ${
                      !cycleLocked && isSelected
                        ? 'border-[#0057B8] dark:border-[#3B82F6] ring-1 ring-[#0057B8]/25'
                        : 'border-[#E2E8F0] dark:border-[#243044]'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {!cycleLocked && (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectDuplicatePair(pair.id)}
                          aria-label={`Selecionar suspeita ${pair.incomingTx.description}`}
                          className="mt-0.5 w-4 h-4 rounded accent-[#0057B8] shrink-0"
                        />
                      )}
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                          {pair.existingTx.description} —{' '}
                          <span className="num-value">
                            {formatMoney(pair.existingTx.amount, hideValues)}
                          </span>
                        </p>
                        <p className="text-[#475569] dark:text-[#94A3B8]">
                          {getPaymentChannelLabel(pair.existingTx)} · Data exata{' '}
                          <span className="num-value">
                            {formatISOToBR(pair.existingTx.purchaseDate)}
                          </span>{' '}
                          · Parcela <span className="num-value">{parcelaLabel}</span> · Cópia: &ldquo;
                          {pair.incomingTx.description}&rdquo;
                        </p>
                      </div>
                    </div>
                    {!cycleLocked && (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-6 sm:pl-0">
                        <button
                          type="button"
                          onClick={() => onTrashDuplicate(pair.incomingTx.id)}
                          className="min-h-[38px] px-3 rounded-xl border border-[#B91C1C]/40 text-[#B91C1C] dark:text-[#EF4444] font-semibold inline-flex items-center gap-1.5 hover:bg-[#B91C1C]/10 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remover cópia</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onIgnoreDuplicatePairs([pair.id], selectedCompetencia)}
                          className="min-h-[38px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#94A3B8] font-semibold inline-flex items-center gap-1.5 hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Ignorar</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Cycle Consolidation in 2 Clean Columns (Inputs/Commitments + 70/30 Card) */}
      <div className="print:hidden grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section className="lg:col-span-7 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Bloco 1 — Entradas no Inter &amp; Referência
            </h2>
            {cycleLocked ? (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-[#047857] dark:text-[#10B981]">
                <Lock className="w-3.5 h-3.5" />
                Ciclo Travado
              </span>
            ) : (
              <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                {closeWindowOpen
                  ? 'Janela de fechamento aberta (dia 30 / dia 1º+)'
                  : 'Ciclo aberto para conferência'}
              </span>
            )}
          </div>

          {/* Legenda visual: Realizado (sólido) vs. Projetado (tracejado) vs. Ref. M-1 */}
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#0F172A]/25 dark:border-[#94A3B8]/35 text-[#0F172A] dark:text-[#F8FAFC]">
              <span className="w-2 h-2 rounded-full bg-[#047857] dark:bg-[#10B981]" />
              Realizado (sólido)
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10 border border-dashed border-[#B45309]/55 dark:border-[#F59E0B]/55 text-[#92400E] dark:text-[#FCD34D]">
              <span className="w-2 h-2 rounded-full bg-[#D97706] dark:bg-[#F59E0B]" />
              Projetado ({projectedSaidasSummary.projectedCount})
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#F1F5F9] dark:bg-[#1E293B] border border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#CBD5E1]">
              Ref. M-1 (fora do 70/30)
            </span>
          </div>

          {/* Resumo compacto de Entradas Inter em ciclo Travado (oculta inputs zerados atrás de "Ver detalhamento bruto") */}
          {cycleLocked && !showRawConsolidatedBreakdown ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] p-3">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                      Venda Bruta
                    </p>
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#E2E8F0] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1]">
                      Ref. M-1
                    </span>
                  </div>
                  <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                    {formatMoney(grossSales, hideValues)}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#047857]/35 dark:border-[#10B981]/35 p-3">
                  <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Total Entradas Inter
                  </p>
                  <p className="text-base font-extrabold num-value text-[#047857] dark:text-[#10B981] mt-0.5">
                    {formatMoney(totalEntradasLiquidas, hideValues)}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
                  <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Total Compromissos
                  </p>
                  <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                    {formatMoney(totalDespesasCiclo, hideValues)}
                  </p>
                </div>
              </div>

              {/* Show only non-zero channels when Travado */}
              {(() => {
                const nonZeroChannels = [
                  { label: 'PWA InHouse', val: pwaInhouseEntry },
                  { label: 'Shoppbud → Inter', val: shoppbudEntry },
                  { label: 'PagBank → Inter', val: pagbankEntry },
                  { label: 'Zeu Confirmado', val: zeuGrossVal },
                  { label: 'Adiantamentos Evandro', val: evandroAdvances },
                ].filter((c) => c.val > 0.005);

                if (nonZeroChannels.length === 0) return null;
                return (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {nonZeroChannels.map((ch) => (
                      <span
                        key={ch.label}
                        className="px-2.5 py-1 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#CBD5E1]"
                      >
                        {ch.label}:{' '}
                        <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                          {formatMoney(ch.val, hideValues)}
                        </strong>
                      </span>
                    ))}
                  </div>
                );
              })()}

              <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-dashed border-[#CBD5E1] dark:border-[#334155] px-3.5 py-2 text-xs">
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  Campos zerados ocultos em ciclo travado para leitura limpa.
                </span>
                <button
                  type="button"
                  onClick={() => setShowRawConsolidatedBreakdown(true)}
                  className="text-xs font-bold text-[#0057B8] dark:text-[#60A5FA] hover:underline shrink-0"
                >
                  Ver detalhamento bruto
                </button>
              </div>
            </div>
          ) : (
            <>
          {cycleLocked && showRawConsolidatedBreakdown && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowRawConsolidatedBreakdown(false)}
                className="text-xs font-bold text-[#0057B8] dark:text-[#60A5FA] hover:underline"
              >
                Ocultar detalhamento bruto
              </button>
            </div>
          )}
          <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[#475569] dark:text-[#94A3B8]">
              Confirmadas no Inter ({interSummary.confirmedTransfers.length})
              {interSummary.pendingCount > 0 ? ` · ${interSummary.pendingCount} pendente(s)` : ''}
            </span>
            <strong className="num-value text-[#047857] dark:text-[#10B981]">
              {formatMoney(interSummary.interTotalAvailable, hideValues)}
            </strong>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Venda Bruta */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <label
                  htmlFor="fechamento-venda-bruta"
                  className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] flex flex-wrap items-center gap-1.5"
                >
                  <span>
                    Venda Bruta (Ref. {formatCompetenciaShort(addMonthsToCompetencia(selectedCompetencia, -1))})
                  </span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-[#E2E8F0] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1]">
                    Ref. M-1 · Fora do 70/30
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => toggleFieldTooltip('gross')}
                  title="Faturamento bruto Shoppbud do mês anterior de referência — apenas KPI informativo (teto de reposição e retenção), nunca entra no Líquido Total nem no 70/30."
                  aria-label="Ajuda sobre Venda Bruta"
                  className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[#64748B] hover:text-[#0057B8] dark:text-[#94A3B8] dark:hover:text-[#3B82F6]"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
              {activeTooltipKey === 'gross' && (
                <p className="text-[11px] leading-snug text-[#475569] dark:text-[#CBD5E1] bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] rounded-lg px-2.5 py-1.5">
                  Apenas referência/KPI do mês anterior (
                  {formatCompetenciaShort(addMonthsToCompetencia(selectedCompetencia, -1))}). Fica
                  totalmente fora do Líquido Total e da divisão 70/30 com o Evandro.
                </p>
              )}
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#64748B] dark:text-[#94A3B8]">
                  R$
                </span>
                <input
                  id="fechamento-venda-bruta"
                  type="text"
                  inputMode="decimal"
                  disabled={cycleLocked}
                  value={grossInput}
                  onChange={(e) => setGrossInput(e.target.value)}
                  onBlur={() => setGrossInput(formatCurrencyInputValue(parseBRL(grossInput)))}
                  placeholder="0,00"
                  className="w-full min-h-[48px] pl-10 pr-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#0057B8] dark:focus:border-[#3B82F6] focus:outline-none text-sm sm:text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-65"
                />
              </div>
            </div>

            {/* PWA InHouse */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <label
                  htmlFor="fechamento-pwa-inhouse"
                  className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  PWA InHouse
                </label>
                <button
                  type="button"
                  onClick={() => toggleFieldTooltip('pwa')}
                  title="Repasse PWA InHouse que cai no Banco Inter no dia 01 do ciclo."
                  aria-label="Ajuda sobre PWA InHouse"
                  className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[#64748B] hover:text-[#0057B8] dark:text-[#94A3B8] dark:hover:text-[#3B82F6]"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
              {activeTooltipKey === 'pwa' && (
                <p className="text-[11px] leading-snug text-[#475569] dark:text-[#CBD5E1] bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] rounded-lg px-2.5 py-1.5">
                  Entrada do PWA InHouse (dia 01) creditada diretamente no Banco Inter.
                </p>
              )}
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#64748B] dark:text-[#94A3B8]">
                  R$
                </span>
                <input
                  id="fechamento-pwa-inhouse"
                  type="text"
                  inputMode="decimal"
                  disabled={cycleLocked}
                  value={pwaInhouseInput}
                  onChange={(e) => setPwaInhouseInput(e.target.value)}
                  onBlur={() =>
                    setPwaInhouseInput(formatCurrencyInputValue(parseBRL(pwaInhouseInput)))
                  }
                  placeholder="0,00"
                  className="w-full min-h-[48px] pl-10 pr-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#0057B8] dark:focus:border-[#3B82F6] focus:outline-none text-sm sm:text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-65"
                />
              </div>
            </div>

            {/* Shoppbud -> Inter */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <label
                  htmlFor="fechamento-shoppbud-inter"
                  className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Shoppbud → Inter
                </label>
                <button
                  type="button"
                  onClick={() => toggleFieldTooltip('shoppbud')}
                  title="Valor líquido resgatado da Shoppbud que entrou na conta do Banco Inter neste ciclo."
                  aria-label="Ajuda sobre Shoppbud para Inter"
                  className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[#64748B] hover:text-[#0057B8] dark:text-[#94A3B8] dark:hover:text-[#3B82F6]"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
              {activeTooltipKey === 'shoppbud' && (
                <p className="text-[11px] leading-snug text-[#475569] dark:text-[#CBD5E1] bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] rounded-lg px-2.5 py-1.5">
                  Valor líquido transferido da Shoppbud para o Banco Inter. Usado no cálculo da
                  retenção pura da Shoppbud.
                </p>
              )}
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#64748B] dark:text-[#94A3B8]">
                  R$
                </span>
                <input
                  id="fechamento-shoppbud-inter"
                  type="text"
                  inputMode="decimal"
                  disabled={cycleLocked}
                  value={shoppbudAvailInput}
                  onChange={(e) => setShoppbudAvailInput(e.target.value)}
                  onBlur={() =>
                    setShoppbudAvailInput(formatCurrencyInputValue(parseBRL(shoppbudAvailInput)))
                  }
                  placeholder="0,00"
                  className="w-full min-h-[48px] pl-10 pr-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#0057B8] dark:focus:border-[#3B82F6] focus:outline-none text-sm sm:text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-65"
                />
              </div>
            </div>

            {/* PagBank -> Inter */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <label
                  htmlFor="fechamento-pagbank-inter"
                  className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  PagBank → Inter
                </label>
                <button
                  type="button"
                  onClick={() => toggleFieldTooltip('pagbank')}
                  title="Repasses recebidos do PagBank na conta do Banco Inter durante este ciclo."
                  aria-label="Ajuda sobre PagBank para Inter"
                  className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[#64748B] hover:text-[#0057B8] dark:text-[#94A3B8] dark:hover:text-[#3B82F6]"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
              {activeTooltipKey === 'pagbank' && (
                <p className="text-[11px] leading-snug text-[#475569] dark:text-[#CBD5E1] bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] rounded-lg px-2.5 py-1.5">
                  Saldo transferido do PagBank para o Banco Inter (não distorce o percentual de
                  retenção da Shoppbud).
                </p>
              )}
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#64748B] dark:text-[#94A3B8]">
                  R$
                </span>
                <input
                  id="fechamento-pagbank-inter"
                  type="text"
                  inputMode="decimal"
                  disabled={cycleLocked}
                  value={pagbankInput}
                  onChange={(e) => setPagbankInput(e.target.value)}
                  onBlur={() => setPagbankInput(formatCurrencyInputValue(parseBRL(pagbankInput)))}
                  placeholder="0,00"
                  className="w-full min-h-[48px] pl-10 pr-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#0057B8] dark:focus:border-[#3B82F6] focus:outline-none text-sm sm:text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-65"
                />
              </div>
            </div>

            {/* Zeu Confirmado */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <label
                  htmlFor="fechamento-zeu-confirmado"
                  className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Zeu Confirmado
                </label>
                <button
                  type="button"
                  onClick={() => toggleFieldTooltip('zeu')}
                  title="Recuperações Zeu já confirmadas no extrato do Banco Inter (rateio automático 50% reposição / 20% comissão Zeu / 30% excedente)."
                  aria-label="Ajuda sobre Zeu Confirmado"
                  className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[#64748B] hover:text-[#0057B8] dark:text-[#94A3B8] dark:hover:text-[#3B82F6]"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
              {activeTooltipKey === 'zeu' && (
                <p className="text-[11px] leading-snug text-[#475569] dark:text-[#CBD5E1] bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] rounded-lg px-2.5 py-1.5">
                  Bruto 100% recuperado pela Zeu confirmado no Inter (entra integral nas Entradas).
                  O rateio 50% Reposição / 20% Comissão / 30% Saldo serve de referência e a
                  comissão confirmada é lida em Saídas.
                </p>
              )}
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#64748B] dark:text-[#94A3B8]">
                  R$
                </span>
                <input
                  id="fechamento-zeu-confirmado"
                  type="text"
                  inputMode="decimal"
                  disabled={cycleLocked}
                  value={extraZeuInput}
                  onChange={(e) => setExtraZeuInput(e.target.value)}
                  onBlur={() => setExtraZeuInput(formatCurrencyInputValue(parseBRL(extraZeuInput)))}
                  placeholder="0,00"
                  className="w-full min-h-[48px] pl-10 pr-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#0057B8] dark:focus:border-[#3B82F6] focus:outline-none text-sm sm:text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-65"
                />
              </div>
            </div>

            {/* Adiantamentos Evandro */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <label
                  htmlFor="fechamento-adiantamentos-evandro"
                  className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Adiantamentos Evandro
                </label>
                <button
                  type="button"
                  onClick={() => toggleFieldTooltip('advances')}
                  title="Valores adiantados ao Evandro no ciclo — descontados apenas da parte dele (30%), sem alterar o Resultado Líquido da loja."
                  aria-label="Ajuda sobre Adiantamentos Evandro"
                  className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[#64748B] hover:text-[#0057B8] dark:text-[#94A3B8] dark:hover:text-[#3B82F6]"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
              {activeTooltipKey === 'advances' && (
                <p className="text-[11px] leading-snug text-[#475569] dark:text-[#CBD5E1] bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] rounded-lg px-2.5 py-1.5">
                  Controlado separado das despesas da loja: abate somente o repasse final (30%) do
                  Evandro.
                </p>
              )}
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#64748B] dark:text-[#94A3B8]">
                  R$
                </span>
                <input
                  id="fechamento-adiantamentos-evandro"
                  type="text"
                  inputMode="decimal"
                  disabled={cycleLocked}
                  value={advancesInput}
                  onChange={(e) => setAdvancesInput(e.target.value)}
                  onBlur={() => setAdvancesInput(formatCurrencyInputValue(parseBRL(advancesInput)))}
                  placeholder="0,00"
                  className="w-full min-h-[48px] pl-10 pr-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#0057B8] dark:focus:border-[#3B82F6] focus:outline-none text-sm sm:text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-65"
                />
              </div>
            </div>

            {/* Observações */}
            <div className="md:col-span-2 space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <label
                  htmlFor="fechamento-observacoes"
                  className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Observações
                </label>
                <button
                  type="button"
                  onClick={() => toggleFieldTooltip('notes')}
                  title="Anotações curtas de conferência que ficam salvas junto ao fechamento e à planilha."
                  aria-label="Ajuda sobre Observações"
                  className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[#64748B] hover:text-[#0057B8] dark:text-[#94A3B8] dark:hover:text-[#3B82F6]"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
              {activeTooltipKey === 'notes' && (
                <p className="text-[11px] leading-snug text-[#475569] dark:text-[#CBD5E1] bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] rounded-lg px-2.5 py-1.5">
                  Notas de conferência do fechamento (ex.: extrato Inter conferido, ajuste de
                  fatura).
                </p>
              )}
              <input
                id="fechamento-observacoes"
                type="text"
                disabled={cycleLocked}
                value={notesInput}
                onChange={(e) => setNotesInput(e.target.value)}
                placeholder="Ex.: Conferido com extrato do Banco Inter"
                className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#0057B8] dark:focus:border-[#3B82F6] focus:outline-none text-sm text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-65"
              />
            </div>
          </div>

          {/* Pending Zeu Guard Notice */}
          {interSummary.pendingZeuCount > 0 && (
            <div className="rounded-xl bg-[#FEF3C7]/60 dark:bg-[#F59E0B]/12 border border-[#B45309]/35 px-3 py-2 text-[11px] text-[#92400E] dark:text-[#FCD34D] flex items-center justify-between gap-2">
              <span>
                <strong>{interSummary.pendingZeuCount} repasse(s) Zeu pendente(s)</strong> (
                {formatMoney(interSummary.pendingZeuGross, hideValues)}) — valores pendentes nunca
                são somados ao caixa nem ao rateio 50/20/30 até confirmação no extrato.
              </span>
              <button
                type="button"
                onClick={() => (onOpenInterExtract ? onOpenInterExtract() : onNavigateTab('entradas'))}
                className="font-bold underline shrink-0"
              >
                Conferir
              </button>
            </div>
          )}

          {/* Mandatory reason when Zeu -> Inter Bruto is manually adjusted */}
          {isZeuManuallyAdjusted && (
            <div className="rounded-xl bg-[#FEF3C7]/60 dark:bg-[#F59E0B]/12 border border-[#B45309]/40 dark:border-[#F59E0B]/40 p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[#92400E] dark:text-[#FBBF24]">
                  Ajuste manual detectado no Zeu → Inter (Extrato confirmado:{' '}
                  {formatMoney(interSummary.zeuGrossToInter, hideValues)})
                </span>
                {!cycleLocked && (
                  <button
                    type="button"
                    onClick={() => {
                      setExtraZeuInput(
                        interSummary.zeuGrossToInter > 0
                          ? interSummary.zeuGrossToInter.toFixed(2).replace('.', ',')
                          : ''
                      );
                      setZeuAdjustmentReason('');
                    }}
                    className="text-[11px] font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                  >
                    Usar somatório confirmado do Inter
                  </button>
                )}
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[#78350F] dark:text-[#FCD34D]">
                  Motivo obrigatório do ajuste manual do Zeu *
                </span>
                <input
                  type="text"
                  disabled={cycleLocked}
                  value={zeuAdjustmentReason}
                  onChange={(e) => setZeuAdjustmentReason(e.target.value)}
                  placeholder="Ex.: Acerto de repasse Zeu ainda não lançado no extrato..."
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B0F17] border border-[#B45309]/35 dark:border-[#F59E0B]/35 text-xs text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60"
                />
              </label>
            </div>
          )}

          {/* Bloco Zeu detalhado agora fica recolhido na gaveta "Detalhes Técnicos & Conciliação" */}

          {/* BLOCO 2: Compromissos / Saídas (Fixas + Atacadão + Inter + Evandro) */}
          <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Bloco 2 — Compromissos / Saídas do Ciclo
              </h3>
              <span className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Pago:{' '}
                <strong className="num-value text-[#047857] dark:text-[#10B981]">
                  {formatMoney(totals.totalPago, hideValues)}
                </strong>{' '}
                · Pendente:{' '}
                <strong className="num-value text-[#B45309] dark:text-[#F59E0B]">
                  {formatMoney(totals.faltaPagar, hideValues)}
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">Fixas / Boletos e Pix</p>
                <p className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                  {formatMoney(commitmentBreakdown.fixasBoletosPix, hideValues)}
                </p>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">Cartão Atacadão</p>
                <p className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                  {formatMoney(commitmentBreakdown.atacadao, hideValues)}
                </p>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">Cartão Inter</p>
                <p className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                  {formatMoney(commitmentBreakdown.inter, hideValues)}
                </p>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">Cartão Evandro</p>
                <p className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                  {formatMoney(commitmentBreakdown.evandro, hideValues)}
                </p>
              </div>
            </div>

            {/* Realizado (sólido) vs. Projetado (tracejado) summary strip */}
            {projectedSaidasSummary.projectedCount > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#047857]/35 dark:border-[#10B981]/35 px-3 py-2 flex items-center justify-between">
                  <span className="font-semibold text-[#047857] dark:text-[#34D399]">
                    Realizado ({projectedSaidasSummary.realizedCount} item(ns))
                  </span>
                  <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(projectedSaidasSummary.realizedTotal, hideValues)}
                  </strong>
                </div>
                <div className="rounded-lg bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10 border border-dashed border-[#B45309]/55 dark:border-[#F59E0B]/55 px-3 py-2 flex items-center justify-between">
                  <span className="font-semibold text-[#92400E] dark:text-[#FCD34D]">
                    Projetado ({projectedSaidasSummary.projectedCount} item(ns))
                  </span>
                  <strong className="num-value text-[#92400E] dark:text-[#FCD34D]">
                    {formatMoney(projectedSaidasSummary.projectedTotal, hideValues)}
                  </strong>
                </div>
              </div>
            )}

            {/* Card de Conferência de Faturas (Atacadão, Inter, Evandro + Marcar como conferida) */}
            <div
              id="card-conferencia-faturas"
              className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#3B82F6]" />
                  <span>Conferência de Faturas (Atacadão, Inter e Evandro)</span>
                </span>
                <span className="text-[10px] font-semibold text-[#64748B]">
                  Confronta Voz/Foto do Sócio · Tolerância R$ 0,01
                </span>
              </div>
              <div className="space-y-2">
                {cardConferenceRows.map((row) => {
                  const rec = row.rec;
                  const resolved = row.isConfirmed || row.itemCount === 0;
                  return (
                    <div
                      key={`${selectedCompetencia}-${row.cardName}`}
                      className={`rounded-lg border px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] ${
                        resolved
                          ? 'bg-[#F8FAFC] dark:bg-[#0B0F17] border-[#E2E8F0] dark:border-[#243044]'
                          : 'bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10 border-[#B45309]/40'
                      }`}
                    >
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC] flex flex-wrap items-center gap-1.5">
                          <span>{row.cardName}</span>
                          {row.itemCount === 0 ? (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#E2E8F0]/70 dark:bg-[#243044] text-[#475569] dark:text-[#94A3B8]">
                              Sem lançamentos
                            </span>
                          ) : row.isConfirmed ? (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#DCFCE7] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]">
                              Fatura conferida
                            </span>
                          ) : row.hasDiff && rec ? (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D]">
                              Dif. {formatMoney(rec.diffBRL, hideValues)}
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D]">
                              Conferência pendente ({row.unpaidCount} aberto)
                            </span>
                          )}
                          {row.vozFotoCount > 0 && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#1E3A5F]/50 text-[#0057B8] dark:text-[#93C5FD]">
                              {row.vozFotoCount} Voz/Foto/Sócio
                            </span>
                          )}
                        </p>
                        <p className="text-[#475569] dark:text-[#94A3B8] num-value">
                          Líquido: <strong>{formatMoney(row.netTotal, hideValues)}</strong> ({row.itemCount}{' '}
                          itens
                          {row.discountsTotal > 0.005
                            ? ` · desc. −${formatMoney(row.discountsTotal, hideValues)}`
                            : ''}
                          )
                          {rec ? (
                            <>
                              {' '}
                              · Resumo oficial:{' '}
                              <strong>{formatMoney(rec.resumoTotalBRL, hideValues)}</strong>
                            </>
                          ) : null}
                        </p>
                      </div>

                      {!cycleLocked && row.itemCount > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {row.hasDiff && rec && onAddInvoiceAdjustmentLine && !rec.adjustmentLineAdded && (
                            <button
                              type="button"
                              onClick={() =>
                                onAddInvoiceAdjustmentLine(
                                  selectedCompetencia,
                                  row.cardName,
                                  rec.diffBRL
                                )
                              }
                              className="min-h-[30px] px-2.5 rounded-lg bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Ajuste/Encargos</span>
                            </button>
                          )}
                          {onConfirmInvoiceAdjustment && !row.isConfirmed && (
                            <button
                              type="button"
                              onClick={() =>
                                onConfirmInvoiceAdjustment(selectedCompetencia, row.cardName)
                              }
                              className="min-h-[30px] px-2.5 rounded-lg bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
                              title="Zera o alerta de conferência pendente sem alterar os valores líquidos da fatura"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Marcar fatura como conferida</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0] dark:border-[#243044] text-[11px] text-[#475569] dark:text-[#94A3B8]">
              <span>
                Retenção Shoppbud (pura):{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                  {grossSales > 0
                    ? hideValues
                      ? '••%'
                      : `${shoppbudRetentionPct.toFixed(1).replace('.', ',')}%`
                    : 'Aguardando'}
                </strong>
              </span>
              <span>
                Origem Fixas:{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                  {totals.boletosOriginBreakdown.originSummaryText}
                </strong>
              </span>
            </div>
          </div>
            </>
          )}
        </section>

        {/* BLOCO 3: Sobra / Resultado Líquido & Divisão 70/30 + Comparativo App vs Planilha + Trava */}
        <section className="lg:col-span-5 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-4">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
            <span>Bloco 3 — Sobra / Resultado Líquido (70 / 30)</span>
          </h2>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                Total Bruto de Entradas (100% canais)
              </span>
              <span className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totalEntradasLiquidas, hideValues)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                Custo Operacional (Saídas)
              </span>
              <span className="font-bold num-value text-[#B91C1C] dark:text-[#EF4444]">
                − {formatMoney(totalDespesasCiclo, hideValues)}
              </span>
            </div>
            <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between">
              <span className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {isPreEvandroCycle &&
                effectiveCashViewMode === 'operacional_limpa' &&
                currentCycleRetiradaCrystian > 0
                  ? 'Líquido Operacional Ajustado'
                  : 'Líquido Total do Ciclo'}
              </span>
              <span
                className={`text-xl font-extrabold num-value ${
                  (isPreEvandroCycle &&
                  effectiveCashViewMode === 'operacional_limpa' &&
                  currentCycleRetiradaCrystian > 0
                    ? liquidoOperacionalLimpo > 0
                    : hasProfit)
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              >
                {formatMoney(
                  isPreEvandroCycle &&
                    effectiveCashViewMode === 'operacional_limpa' &&
                    currentCycleRetiradaCrystian > 0
                    ? liquidoOperacionalLimpo
                    : netProfit,
                  hideValues
                )}
              </span>
            </div>

            {/* Discreet investment withdrawal notice below Resultado Líquido when > 0 (apenas ciclos pré-2026-03) */}
            {isPreEvandroCycle && currentCycleRetiradaCrystian > 0 && (
              <div className="rounded-xl bg-[#FEF3C7]/65 dark:bg-[#F59E0B]/12 border border-[#B45309]/30 dark:border-[#F59E0B]/30 px-3 py-2 text-[11px] text-[#92400E] dark:text-[#FCD34D] space-y-0.5">
                <p className="font-bold">
                  Retirada de Investimento registrada no histórico:{' '}
                  {formatMoney(currentCycleRetiradaCrystian, hideValues)}
                </p>
                <p>
                  Caixa Real: <strong>{formatMoney(netProfit, hideValues)}</strong> · Operacional
                  Ajustado:{' '}
                  <strong>{formatMoney(liquidoOperacionalLimpo, hideValues)}</strong>
                </p>
              </div>
            )}
          </div>

          {balanceAudit.isBlocked && (
            <div className="p-3 rounded-xl bg-[#FEE2E2] dark:bg-[#EF4444]/15 border border-[#DC2626]/40 text-[#B91C1C] dark:text-[#FCA5A5] text-xs space-y-1">
              <div className="flex items-start gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p>Divisão 70/30 bloqueada pela Auditoria de Saldo (&gt; R$ 0,01)</p>
                  <p className="text-[11px] font-medium mt-0.5">
                    Líquido calculado: <strong>{formatMoney(balanceAudit.liquidoCalculado, hideValues)}</strong>{' '}
                    · Saldo referência:{' '}
                    <strong>{formatMoney(balanceAudit.saldoReferencia ?? 0, hideValues)}</strong> ·
                    Divergência:{' '}
                    <strong>{formatMoney(balanceAudit.divergenciaBRL, hideValues)}</strong>
                  </p>
                </div>
              </div>
            </div>
          )}

          {unresolvedInvoiceDiffs.length > 0 && (
            <div className="p-3 rounded-xl bg-[#FEF3C7] dark:bg-[#F59E0B]/15 border border-[#B45309]/35 text-[#92400E] dark:text-[#FCD34D] text-xs space-y-2">
              <div className="flex items-start gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p>Diferença Resumo × Lançamentos (&gt; R$ 0,01) pendente de confirmação</p>
                  <p className="text-[11px] font-medium mt-0.5">
                    Confirme o Ajuste/Encargos de cada fatura abaixo para liberar o travamento do ciclo.
                  </p>
                </div>
              </div>
              <div className="space-y-1.5">
                {unresolvedInvoiceDiffs.map((rec) => (
                  <div
                    key={`${rec.competencia}-${rec.cardName}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/80 dark:bg-[#141B29] border border-[#B45309]/25 px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="text-[#0F172A] dark:text-[#F8FAFC]">
                      <strong>{rec.cardName}</strong>: Resumo{' '}
                      {formatMoney(rec.resumoTotalBRL, hideValues)} × Itens{' '}
                      {formatMoney(rec.lancamentosTotalBRL, hideValues)} (dif.{' '}
                      <strong>{formatMoney(rec.diffBRL, hideValues)}</strong>)
                    </span>
                    {!cycleLocked && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onAddInvoiceAdjustmentLine && !rec.adjustmentLineAdded && (
                          <button
                            type="button"
                            onClick={() =>
                              onAddInvoiceAdjustmentLine(
                                selectedCompetencia,
                                rec.cardName,
                                rec.diffBRL
                              )
                            }
                            className="px-2.5 py-1 rounded-lg bg-[#0057B8] hover:bg-[#004694] text-white text-[11px] font-bold transition-colors"
                          >
                            + Ajuste/Encargos
                          </button>
                        )}
                        {onConfirmInvoiceAdjustment && (
                          <button
                            type="button"
                            onClick={() => onConfirmInvoiceAdjustment(selectedCompetencia, rec.cardName)}
                            className="px-2.5 py-1 rounded-lg bg-[#B45309] hover:bg-[#92400E] text-white text-[11px] font-bold transition-colors"
                          >
                            Confirmar ajuste
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {semDistribuicaoDeficit && !balanceAudit.isBlocked && (
            <div className="p-2.5 rounded-xl bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D] text-xs font-bold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p>Sem distribuição por déficit (Liquido_Total ≤ 0)</p>
                <p className="text-[11px] font-medium mt-0.5">
                  Retido Loja 70% e Repasse Evandro 30% zerados (R$ 0,00). Adiantamentos registrados
                  separadamente sem mascarar o déficit.
                </p>
              </div>
            </div>
          )}

          {/* 70 / 30 Split Cards + WhatsApp Copy Button (>= 2026-03) */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 border border-[#0057B8]/25 dark:border-[#3B82F6]/30 p-3">
              <p className="text-[11px] font-bold text-[#0057B8] dark:text-[#3B82F6]">
                Retido Loja (70%)
              </p>
              <p className="text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(masterShare70, hideValues)}
              </p>
              <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">InHouse Palm Ville</p>
            </div>
            <div className="rounded-xl bg-[#047857]/8 dark:bg-[#10B981]/12 border border-[#047857]/25 dark:border-[#10B981]/30 p-3">
              <p className="text-[11px] font-bold text-[#047857] dark:text-[#10B981]">
                Repasse Evandro (30%)
              </p>
              <p className="text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(evandroShare30, hideValues)}
              </p>
              <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                A pagar: {formatMoney(evandroFinalToReceive, hideValues)}
              </p>
            </div>
          </div>

          {isPartnershipActive && (
            <button
              type="button"
              onClick={() => void handleCopy7030WhatsappSummary()}
              className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#047857]/10 hover:bg-[#047857]/18 dark:bg-[#10B981]/15 dark:hover:bg-[#10B981]/25 border border-[#047857]/35 dark:border-[#10B981]/35 text-[#047857] dark:text-[#34D399] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              {copiedWhatsapp7030 ? (
                <>
                  <Check className="w-4 h-4 shrink-0" />
                  <span>Resumo copiado para o WhatsApp!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 shrink-0" />
                  <span>Copiar resumo do mês (WhatsApp)</span>
                </>
              )}
            </button>
          )}

          {evandroAdvances > 0 && (
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2 flex items-center justify-between text-xs">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                Adiantamentos Evandro (registrado à parte)
              </span>
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(evandroAdvances, hideValues)}
              </strong>
            </div>
          )}

          {/* Action Buttons: Save / Lock / Unlock / Sync */}
          <div className="space-y-2 pt-1">
            {!cycleLocked ? (
              <>
                <button
                  type="button"
                  onClick={() => handleSaveAndLock(false)}
                  className="w-full min-h-[44px] px-4 rounded-xl border border-[#0057B8]/40 dark:border-[#3B82F6]/40 text-[#0057B8] dark:text-[#3B82F6] text-xs font-bold inline-flex items-center justify-center gap-2 hover:bg-[#0057B8]/8"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Salvar conferência (manter aberto)</span>
                </button>
                <button
                  type="button"
                  disabled={
                    lockBlockedBySync ||
                    lockBlockedByDivergence ||
                    lockBlockedByBalanceAudit ||
                    lockBlockedByInvoiceDiff ||
                    lockBlockedByChecklist
                  }
                  onClick={() => handleSaveAndLock(true)}
                  className={`w-full min-h-[48px] px-4 rounded-xl text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                    isChecklistComplete
                      ? 'bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] dark:text-[#0B0F17]'
                      : 'bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6]'
                  }`}
                >
                  <Lock className="w-4 h-4" />
                  <span>Salvar e Fechar Ciclo</span>
                </button>
                {lockBlockedByChecklist && (
                  <p className="text-[11px] font-semibold text-[#B45309] dark:text-[#FCD34D] text-center">
                    Confirme os 5 itens do Checklist Obrigatório de Fechamento (
                    {closingChecklistGate.checkedCount}/{closingChecklistGate.totalCount}) ou marque
                    &ldquo;Confirmar fechamento parcial&rdquo; para travar o ciclo.
                  </p>
                )}
                {lockBlockedByBalanceAudit && (
                  <p className="text-[11px] font-semibold text-[#B91C1C] dark:text-[#FCA5A5] text-center">
                    Concilie a divergência de saldo (&gt; R$ 0,01) acima para liberar o 70/30 e o
                    fechamento.
                  </p>
                )}
                {lockBlockedByInvoiceDiff && (
                  <p className="text-[11px] font-semibold text-[#B45309] dark:text-[#F59E0B] text-center">
                    Confirme o Ajuste/Encargos das faturas com diferença Resumo × Lançamentos antes
                    de fechar.
                  </p>
                )}
                {lockBlockedByDivergence && (
                  <p className="text-[11px] font-semibold text-[#B45309] dark:text-[#F59E0B] text-center">
                    Preencha a justificativa da divergência App × Planilha em &ldquo;Detalhes
                    Técnicos &amp; Conciliação&rdquo; para liberar o fechamento.
                  </p>
                )}
                {lockBlockedBySync && (
                  <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] text-center">
                    Sincronize com a planilha ou salve um{' '}
                    <button
                      type="button"
                      onClick={handleOneClickExcelBackup}
                      className="font-bold text-[#047857] dark:text-[#10B981] hover:underline"
                    >
                      Backup Excel local
                    </button>{' '}
                    para liberar o fechamento.
                  </p>
                )}
                {localBackupDoneAt && hasSyncAlert && (
                  <p className="text-[11px] font-semibold text-[#047857] dark:text-[#10B981] text-center">
                    Backup local salvo — fechamento liberado.
                  </p>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setReopenReason('');
                  setReopenModalOpen(true);
                }}
                className="w-full min-h-[46px] px-4 rounded-xl border border-[#B45309]/45 dark:border-[#F59E0B]/45 text-[#B45309] dark:text-[#F59E0B] text-xs font-bold inline-flex items-center justify-center gap-2 hover:bg-[#B45309]/10"
              >
                <Unlock className="w-4 h-4" />
                <span>Reabrir para editar</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenSyncModal}
              disabled={isSyncing}
              className="w-full min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#94A3B8] inline-flex items-center justify-center gap-2 hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>Sincronizar agora com Google Sheets</span>
            </button>
          </div>
        </section>
      </div>

      {/* Projeção de Comprometimento (Próximos 3 Meses) — movida de Saídas para manter o topo operacional limpo */}
      <div
        id="projecao-comprometimento"
        ref={projectionSectionRef}
        className="print:hidden scroll-mt-20"
      >
        <FutureCommitmentThermometer
          db={db}
          selectedCompetencia={selectedCompetencia}
          hideValues={hideValues}
          onSelectCompetencia={onChangeCompetencia}
        />
      </div>

      {/* Gaveta Recolhível 1: Detalhes Técnicos & Conciliação (App vs. Planilha, Bloco Zeu 50/20/30, Tolerância e Auditoria/Logs) */}
      <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setTechDrawerOpen((v) => !v)}
          aria-expanded={techDrawerOpen}
          className="w-full px-4 py-3.5 flex items-center justify-between gap-2.5 bg-[#F8FAFC] dark:bg-[#0B0F17]/70 hover:bg-[#F1F5F9] dark:hover:bg-[#141B29] transition-colors text-left"
        >
          <div className="flex items-center gap-2 min-w-0">
            <SlidersHorizontal className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex flex-wrap items-center gap-2">
                <span>Detalhes Técnicos &amp; Conciliação</span>
                {hasSheetDivergence && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D]">
                    Divergência Planilha
                  </span>
                )}
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate">
                Comparativo App vs. Planilha, Bloco Zeu (50/20/30), Tolerância de centavos e
                Auditoria/Logs
              </p>
            </div>
          </div>
          <span className="p-1 rounded-lg text-[#475569] dark:text-[#94A3B8] shrink-0">
            {techDrawerOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </button>

        {techDrawerOpen && (
          <div className="p-4 border-t border-[#E2E8F0] dark:border-[#243044] space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Comparativo App vs. Planilha */}
              {onCompareWithSheets && (
                <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Comparativo App vs. Planilha (Historico_Fechamento)
                    </span>
                    <button
                      type="button"
                      disabled={isComparing}
                      onClick={() => void handleRunSheetCompare()}
                      className="text-[11px] font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline disabled:opacity-50"
                    >
                      {isComparing ? 'Comparando...' : compareReport ? 'Recomparar' : 'Comparar agora'}
                    </button>
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Confronta os lançamentos do ciclo com a aba <strong>Historico_Fechamento</strong>.
                  </p>
                  {compareError && (
                    <p className="text-[11px] font-semibold text-[#B45309] dark:text-[#F59E0B]">
                      {compareError}
                    </p>
                  )}
                  {compareReport && (
                    <div className="space-y-2 pt-1.5 border-t border-[#E2E8F0] dark:border-[#243044]">
                      {compareReport.cycleComparison && (
                        <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5 space-y-1.5 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                              Ciclo {formatCompetenciaShort(compareReport.cycleComparison.competencia)}{' '}
                              × Historico_Fechamento
                            </span>
                            {compareReport.cycleComparison.isConsolidatedMode && (
                              <span className="font-bold text-[#0057B8] dark:text-[#3B82F6]">
                                Modo Consolidado
                              </span>
                            )}
                          </div>
                          {compareReport.cycleComparison.hasHistoricoRow ? (
                            <div className="grid grid-cols-3 gap-1.5 pt-1">
                              <div>
                                <span className="text-[10px] text-[#475569] dark:text-[#94A3B8] block">
                                  Entradas (App × Hist.)
                                </span>
                                <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC] block">
                                  {formatMoney(compareReport.cycleComparison.appEntradas, hideValues)}
                                </strong>
                                <span className="num-value text-[10px] text-[#475569] dark:text-[#94A3B8]">
                                  {formatMoney(
                                    compareReport.cycleComparison.sheetHistoricoEntradas,
                                    hideValues
                                  )}
                                </span>
                              </div>
                              <div>
                                <span className="text-[10px] text-[#475569] dark:text-[#94A3B8] block">
                                  Saídas (App × Hist.)
                                </span>
                                <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC] block">
                                  {formatMoney(compareReport.cycleComparison.appSaidas, hideValues)}
                                </strong>
                                <span className="num-value text-[10px] text-[#475569] dark:text-[#94A3B8]">
                                  {formatMoney(
                                    compareReport.cycleComparison.sheetHistoricoSaidas,
                                    hideValues
                                  )}
                                </span>
                              </div>
                              <div>
                                <span className="text-[10px] text-[#475569] dark:text-[#94A3B8] block">
                                  Líquido (App × Hist.)
                                </span>
                                <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC] block">
                                  {formatMoney(compareReport.cycleComparison.appLiquido, hideValues)}
                                </strong>
                                <span className="num-value text-[10px] text-[#475569] dark:text-[#94A3B8]">
                                  {formatMoney(
                                    compareReport.cycleComparison.sheetHistoricoLiquido,
                                    hideValues
                                  )}
                                </span>
                              </div>
                            </div>
                          ) : null}
                          {compareReport.cycleComparison.hasHistoricoRow &&
                            ((compareReport.cycleComparison.appVendaBrutaRef || 0) > 0.005 ||
                              (compareReport.cycleComparison.sheetHistoricoVendaBrutaRef || 0) >
                                0.005) && (
                              <div
                                className={`mt-1.5 pt-1.5 border-t border-[#E2E8F0] dark:border-[#243044] flex flex-wrap items-center justify-between gap-2 text-[10px] ${
                                  Math.abs(compareReport.cycleComparison.vendaBrutaRefDiff || 0) >
                                  0.05
                                    ? 'text-[#B45309] dark:text-[#FBBF24] font-bold'
                                    : 'text-[#475569] dark:text-[#94A3B8]'
                                }`}
                              >
                                <span>
                                  Venda Bruta (Ref.{' '}
                                  {formatCompetenciaShort(
                                    addMonthsToCompetencia(
                                      compareReport.cycleComparison.competencia,
                                      -1
                                    )
                                  )}
                                  {' · fora do 70/30'}):
                                </span>
                                <span className="num-value">
                                  App{' '}
                                  {formatMoney(
                                    compareReport.cycleComparison.appVendaBrutaRef || 0,
                                    hideValues
                                  )}{' '}
                                  × Planilha{' '}
                                  {formatMoney(
                                    compareReport.cycleComparison.sheetHistoricoVendaBrutaRef || 0,
                                    hideValues
                                  )}
                                  {Math.abs(compareReport.cycleComparison.vendaBrutaRefDiff || 0) >
                                  0.05
                                    ? ' (Divergência)'
                                    : ' · OK'}
                                </span>
                              </div>
                            )}
                          <p
                            className={`text-[11px] font-semibold ${
                              compareReport.cycleComparison.isConsolidatedMode
                                ? 'text-[#0057B8] dark:text-[#3B82F6]'
                                : compareReport.cycleComparison.matchesWithinTolerance
                                  ? 'text-[#047857] dark:text-[#10B981]'
                                  : 'text-[#B45309] dark:text-[#F59E0B]'
                            }`}
                          >
                            {compareReport.cycleComparison.summaryMessage}
                          </p>
                        </div>
                      )}
                      {compareReport.cycleDiffDetails && (
                        <CycleSheetDiffCard
                          diff={compareReport.cycleDiffDetails}
                          hideValues={hideValues}
                        />
                      )}
                      {hasSheetDivergence ? (
                        <div className="rounded-lg bg-[#FEF3C7]/80 dark:bg-[#F59E0B]/15 border border-[#B45309]/40 p-2.5 space-y-1.5">
                          <p className="text-[11px] font-bold text-[#92400E] dark:text-[#FCD34D]">
                            Divergência detectada. Justificativa obrigatória para fechar:
                          </p>
                          <input
                            type="text"
                            disabled={cycleLocked}
                            value={divergenceJustification}
                            onChange={(e) => setDivergenceJustification(e.target.value)}
                            placeholder="Ex.: Lançamento novo ainda não enviado para a planilha..."
                            className="w-full min-h-[38px] px-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#B45309]/40 text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                          />
                        </div>
                      ) : (
                        <p className="text-[11px] font-bold text-[#047857] dark:text-[#10B981] flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            {compareReport.cycleComparison?.isConsolidatedMode
                              ? 'Ciclo consolidado de Historico_Fechamento verificado.'
                              : `App e Planilha conferem dentro da tolerância (±${formatMoney(toleranceBRL, false)}).`}
                          </span>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Bloco Zeu Confirmado (Referência 50/20/30 + Leitura Confirmada em Saídas) */}
              <div className="rounded-xl bg-[#0057B8]/6 dark:bg-[#3B82F6]/10 border border-[#0057B8]/25 dark:border-[#3B82F6]/30 p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-[#0057B8] dark:text-[#3B82F6]">
                    Bloco Zeu (Ref. 50/20/30 · Bruto 100% em Entradas) · {confirmedZeuEntriesCount}{' '}
                    repasse(s)
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenInterExtract ? onOpenInterExtract() : onNavigateTab('entradas')
                    }
                    className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                  >
                    Abrir extrato ({formatMoney(interSummary.zeuGrossToInter, hideValues)})
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      50% Reposição (ref.)
                    </p>
                    <p className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(zeuSplit.restock50, hideValues)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      20% Comissão (sug.)
                    </p>
                    <p className="font-extrabold num-value text-[#B45309] dark:text-[#F59E0B]">
                      {formatMoney(zeuSplit.zeuCommission20, hideValues)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      30% Saldo (ref.)
                    </p>
                    <p className="font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                      {formatMoney(zeuSplit.surplus30, hideValues)}
                    </p>
                  </div>
                </div>
                <div className="pt-2 border-t border-[#0057B8]/15 dark:border-[#3B82F6]/20 grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg bg-white/80 dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-2.5 py-1.5">
                    <span className="text-[#475569] dark:text-[#94A3B8] block">
                      Confirmado em Saídas · Comissão 20%
                    </span>
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(zeuReconciliation.confirmedCommissionAmount, hideValues)}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-white/80 dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-2.5 py-1.5">
                    <span className="text-[#475569] dark:text-[#94A3B8] block">
                      Confirmado em Saídas · Fixo mensal
                    </span>
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(zeuReconciliation.confirmedFixedAmount, hideValues)}
                    </strong>
                  </div>
                </div>
                {zeuReconciliation.hasManualOverrideDivergence && (
                  <div className="rounded-lg bg-[#FEF3C7] dark:bg-[#F59E0B]/15 border border-[#B45309]/40 px-2.5 py-2 text-[11px] text-[#92400E] dark:text-[#FCD34D] flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      <strong>Divergência de override manual (preservado):</strong> Saída de
                      Comissão Zeu está em{' '}
                      <strong>
                        {formatMoney(zeuReconciliation.confirmedCommissionAmount, hideValues)}
                      </strong>{' '}
                      vs. 20% sugerido de{' '}
                      <strong>
                        {formatMoney(zeuReconciliation.suggestedCommission20, hideValues)}
                      </strong>{' '}
                      (dif.{' '}
                      <strong>
                        {formatMoney(zeuReconciliation.commissionDivergenceBRL, hideValues)}
                      </strong>
                      ). O valor manual não foi sobrescrito.
                    </span>
                  </div>
                )}
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  Comissão Zeu (20%) e monitoramento fixo mensal possuem chaves independentes em
                  Saídas (`comissao_20` e `fixo_mensal`).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Origem do Saldo & Defasagem + Tolerância de centavos */}
              <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Origem do saldo:
                    </span>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-[#0057B8] dark:text-[#3B82F6]">
                      {consolidationOriginInfo.label}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowLagTooltip((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                  >
                    <Info className="w-3.5 h-3.5" />
                    <span>Defasagem venda × repasse</span>
                  </button>
                </div>

                {showLagTooltip && (
                  <p className="text-[11px] leading-relaxed text-[#475569] dark:text-[#CBD5E1] bg-white dark:bg-[#141B29] border border-[#0057B8]/25 rounded-lg p-2.5">
                    O Checkpoint registra a venda/retenção do mês de referência, enquanto o extrato
                    do Banco Inter registra o caixa que efetivamente entrou no ciclo para pagar as
                    contas.
                  </p>
                )}

                <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Tolerância de centavos (conciliação)
                    </span>
                    <span className="font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                      ±{formatMoney(toleranceBRL, false)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[0, 0.05, 0.1, 0.25].map((preset) => {
                      const active = Math.abs(toleranceBRL - preset) < 0.001;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => handleApplyTolerance(preset)}
                          className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold border transition-colors ${
                            active
                              ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                              : 'bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                          }`}
                        >
                          R$ {preset.toFixed(2).replace('.', ',')}
                        </button>
                      );
                    })}
                    <div className="flex items-center gap-1 ml-auto">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={toleranceInput}
                        onChange={(e) => setToleranceInput(e.target.value)}
                        onBlur={() => handleApplyTolerance(parseBRL(toleranceInput))}
                        aria-label="Tolerância personalizada em reais"
                        className="w-16 min-h-[32px] px-2 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] text-right"
                      />
                      <button
                        type="button"
                        onClick={() => handleApplyTolerance(parseBRL(toleranceInput))}
                        className="min-h-[32px] px-2 rounded-lg border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                      >
                        OK
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Auditoria, Logs & Histórico de Reaberturas */}
              <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Auditoria, Logs &amp; Configurações
                  </span>
                  <div className="flex items-center gap-1.5">
                    {onOpenAuditDrawer && (
                      <button
                        type="button"
                        onClick={() => onOpenAuditDrawer('logs')}
                        className="min-h-[32px] px-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] inline-flex items-center gap-1"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Auditoria / Logs</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="min-h-[32px] px-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-semibold text-[#475569] dark:text-[#CBD5E1] inline-flex items-center gap-1"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      <span>Planilha &amp; Cartões</span>
                    </button>
                  </div>
                </div>

                {reopenHistory.length > 0 ? (
                  <div className="space-y-1 max-h-28 overflow-y-auto">
                    <p className="text-[11px] font-bold text-[#B45309] dark:text-[#F59E0B]">
                      Reaberturas registradas ({reopenHistory.length})
                    </p>
                    {reopenHistory.slice(0, 5).map((item, idx) => (
                      <div
                        key={`${item.reopenedAt}-${idx}`}
                        className="rounded-lg bg-white dark:bg-[#141B29] px-2.5 py-1.5 text-[11px] text-[#475569] dark:text-[#94A3B8]"
                      >
                        <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                          {item.reason}
                        </p>
                        <p className="text-[10px]">
                          {formatISOToBR(item.reopenedAt.slice(0, 10))} · {item.reopenedBy}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Nenhuma reabertura registrada neste ciclo. O backup global (Excel 4 abas e JSON)
                    está disponível em Configurações → Backup &amp; Exportação.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Accordion Recolhível: Análise Visual do Período (3 Gráficos + Resumo Estatístico Determinístico) */}
      <CycleVisualAnalysisAccordion
        db={db}
        selectedCompetencia={selectedCompetencia}
        theme={theme}
        hideValues={hideValues}
        cashViewMode={effectiveCashViewMode}
        onChangeCashViewMode={setCashViewMode}
        vendaBruta={grossSales}
        entradasInter={totalEntradasLiquidas}
        totalSaidas={totalDespesasCiclo}
        liquidoReal={netProfit}
        retiradaCrystian={isPreEvandroCycle ? currentCycleRetiradaCrystian : 0}
        masterShare70={masterShare70}
        evandroShare30={evandroShare30}
        isHistoricalFallback={isHistoricalFallback}
        outflowBreakdown={outflowBreakdown}
      />

      {/* Alerta de Governança 70/30 — Recolhido por padrão e filtrado exclusivamente para a parceria (2026-03+) */}
      <BusinessAnalysisCard
        db={db}
        hideValues={hideValues}
        selectedCompetencia={selectedCompetencia}
        cashViewMode={effectiveCashViewMode}
        partnershipOnly={true}
        defaultCollapsed={!visaoConfig.governancaExpandidaPorPadrao}
        onSelectCompetencia={onChangeCompetencia}
      />

      {/* Resumo Visual Compacto — Faturas por Cartão & Recorrentes (Ciclo Atual vs. Próximo — Exclusivo Master) */}
      <div className="print:hidden">
        <CardsRecurringChart
          db={db}
          selectedCompetencia={selectedCompetencia}
          onChangeCompetencia={onChangeCompetencia}
          theme={theme}
          hideValues={hideValues}
          compact
        />
      </div>

      {/* Auditoria Dry-Run de Duplicidades (PC vs. Mobile) + Limpeza Seletiva por Escopo/Cartão */}
      <div className="space-y-3">
        <DuplicityDryRunPanel
          db={db}
          competencia={selectedCompetencia}
          hideValues={hideValues}
          onExecuteSafeDeduplication={onExecuteSafeDeduplication}
          onNotify={onNotify}
        />

        {onExecuteScopedCleanup && (
          <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <Trash2 className="w-4 h-4 text-[#B91C1C] dark:text-[#F87171] shrink-0" />
                <span>Limpeza Seletiva por Escopo / Cartão ({formatCompetenciaShort(selectedCompetencia)})</span>
                {cycleLocked && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]">
                    <Lock className="w-2.5 h-2.5" />
                    Travado
                  </span>
                )}
              </p>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                {cycleLocked
                  ? 'Bloqueada enquanto o ciclo estiver Travado. Reabra formalmente com motivo para liberar.'
                  : 'Limpe cartão individual (Atacadão, Inter, Evandro) ou bloco do ciclo com snapshot em Backups e anti-reidratação.'}
              </p>
            </div>
            <button
              type="button"
              disabled={cycleLocked}
              onClick={() => setScopedCleanupOpen(true)}
              className="min-h-[36px] px-3.5 rounded-xl border border-[#B91C1C]/40 dark:border-[#EF4444]/40 bg-[#FEF2F2] dark:bg-[#EF4444]/12 text-[#B91C1C] dark:text-[#FCA5A5] hover:bg-[#FEE2E2] disabled:opacity-45 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              {cycleLocked ? <Lock className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
              <span>Limpar por escopo / cartão</span>
            </button>
          </section>
        )}
      </div>

      {onExecuteScopedCleanup && (
        <ScopedCycleCleanupModal
          open={scopedCleanupOpen}
          db={db}
          competencia={selectedCompetencia}
          hideValues={hideValues}
          onClose={() => setScopedCleanupOpen(false)}
          onConfirmExecute={(params) => {
            onExecuteScopedCleanup(params);
            setScopedCleanupOpen(false);
          }}
        />
      )}

      {/* Conferência Colaborativa Evandro & Análise da Conta (Cartão Operacional + Pró-labore = Pix) */}
      <EvandroConferencePanel
        db={db}
        competencia={selectedCompetencia}
        effectiveRole="master"
        hideValues={hideValues}
        onUpdateEvandroStatus={onUpdateEvandroStatus}
        onRegisterEvandroPixSettlement={onRegisterEvandroPixSettlement}
      />

      {/* Relatório de Prestação de Contas — Evandro (WhatsApp e PDF A4) */}
      <EvandroAccountabilityReport
        snapshot={liveReportSnapshot}
        savedSnapshot={savedReportSnapshot}
        includeEvolution3Cycles={includeEvolution3Cycles}
        onToggleEvolution3Cycles={setIncludeEvolution3Cycles}
        hideValues={hideValues}
        onSaveSnapshot={onSaveReportSnapshot}
        onNotify={onNotify}
      />

      {/* Collapsed-by-default Accordion Drawer: Categorias e Subcategorias (Master-only) */}
      <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setCategoriesDrawerOpen((v) => !v)}
          aria-expanded={categoriesDrawerOpen}
          className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left bg-[#F8FAFC] dark:bg-[#0B0F17]/70 hover:bg-[#F1F5F9] dark:hover:bg-[#141B29] transition-colors"
        >
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Categorias e Subcategorias (Configuração)
            </h2>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
              Gerenciar taxonomia de despesas e migração segura entre categorias
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0057B8] dark:text-[#60A5FA] shrink-0">
            <span>{categoriesDrawerOpen ? 'Recolher' : 'Abrir'}</span>
            {categoriesDrawerOpen ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </span>
        </button>
        {categoriesDrawerOpen && (
          <div className="p-4 sm:p-5 border-t border-[#E2E8F0] dark:border-[#243044]">
            <CategoryManagerSection
              db={db}
              hideValues={hideValues}
              onSaveCategories={onSaveCategories}
              onMigrateAndSaveCategories={onMigrateAndSaveCategories}
              onNotify={onNotify}
            />
          </div>
        )}
      </section>

      {/* Modal: Reabrir Ciclo para Ajuste (com registro obrigatório de motivo) */}
      {reopenModalOpen && (
        <div
          className="print:hidden fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reopen-cycle-modal-title"
          onClick={() => setReopenModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
              <div>
                <h3
                  id="reopen-cycle-modal-title"
                  className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2"
                >
                  <Unlock className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B]" />
                  <span>Reabrir para ajuste</span>
                </h3>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Ciclo {formatCompetenciaLong(selectedCompetencia)} · registro obrigatório na
                  auditoria
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReopenModalOpen(false)}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8]"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <div className="rounded-xl bg-[#FEF3C7]/80 dark:bg-[#F59E0B]/15 border border-[#B45309]/35 dark:border-[#F59E0B]/35 p-3 text-xs text-[#92400E] dark:text-[#FCD34D]">
                Ao reabrir, lançamentos, checkpoints e transferências deste ciclo voltarão a ficar
                editáveis até que você trave novamente no Fechamento.
              </div>
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Motivo da reabertura (obrigatório)
                </span>
                <textarea
                  rows={3}
                  value={reopenReason}
                  onChange={(e) => setReopenReason(e.target.value)}
                  placeholder="Ex.: Ajuste de tarifa no extrato do Inter ou correção de parcela da fatura Atacadão..."
                  className="w-full p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>
            </div>

            <div className="px-5 py-4 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReopenModalOpen(false)}
                className="min-h-[44px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={reopenReason.trim().length < 5}
                onClick={handleConfirmReopen}
                className="min-h-[44px] px-5 rounded-xl bg-[#B45309] hover:bg-[#92400E] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Confirmar reabertura
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: + Nova Entrada (Inter) — Atalho Rápido no Fechamento */}
      {quickInterModalOpen && (
        <div
          className="print:hidden fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-inter-modal-title"
          onClick={() => setQuickInterModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
              <div>
                <h3
                  id="quick-inter-modal-title"
                  className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2"
                >
                  <Landmark className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
                  <span>Entrada / Venda Bruta</span>
                </h3>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Ciclo {formatCompetenciaLong(selectedCompetencia)} · lance uma entrada no Inter
                  e/ou atualize a Venda Bruta de referência
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickInterModalOpen(false)}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8]"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Venda Bruta de referência (opcional — separado do caixa)
                </span>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-[#64748B] dark:text-[#94A3B8]">
                    R$
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={quickGrossSaleAmount}
                    onChange={(e) => setQuickGrossSaleAmount(e.target.value)}
                    onBlur={() =>
                      setQuickGrossSaleAmount(formatCurrencyInputValue(parseBRL(quickGrossSaleAmount)))
                    }
                    placeholder="0,00"
                    className="w-full min-h-[46px] pl-9 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-sm font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </div>
              </label>

              <div className="border-t border-[#E2E8F0] dark:border-[#243044] pt-3 space-y-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Origem da entrada no Inter
                  </span>
                  <select
                    value={quickInterOrigin}
                    onChange={(e) => setQuickInterOrigin(e.target.value as InterTransferOrigin)}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {INTER_TRANSFER_ORIGINS.map((orig) => (
                      <option key={orig} value={orig}>
                        {orig}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Data
                    </span>
                    <input
                      type="date"
                      value={quickInterDate}
                      onChange={(e) => setQuickInterDate(e.target.value)}
                      className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Valor da Entrada (Inter)
                    </span>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-[#64748B] dark:text-[#94A3B8]">
                        R$
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={quickInterAmount}
                        onChange={(e) => setQuickInterAmount(e.target.value)}
                        onBlur={() =>
                          setQuickInterAmount(formatCurrencyInputValue(parseBRL(quickInterAmount)))
                        }
                        placeholder="0,00"
                        className="w-full min-h-[46px] pl-9 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-sm font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                      />
                    </div>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(['confirmada', 'pendente'] as InterTransferStatus[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setQuickInterStatus(st)}
                    className={`min-h-[42px] rounded-xl text-xs font-bold border transition-colors ${
                      quickInterStatus === st
                        ? st === 'confirmada'
                          ? 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] border-transparent'
                          : 'bg-[#B45309] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] border-transparent'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                    }`}
                  >
                    {st === 'confirmada' ? 'Confirmado no extrato' : 'Pendente (aguardando)'}
                  </button>
                ))}
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Descrição (opcional)
                </span>
                <input
                  type="text"
                  value={quickInterDescription}
                  onChange={(e) => setQuickInterDescription(e.target.value)}
                  placeholder="Ex.: Resgate Shoppbud / Repasse PWA dia 01"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>
            </div>

            <div className="px-5 py-4 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickInterModalOpen(false)}
                className="min-h-[44px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSubmitQuickInter}
                className="min-h-[44px] px-5 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-sm font-bold"
              >
                Salvar entrada
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Módulo Nativo: Relatório de Fechamento (Sócio) — Pré-checagem, WhatsApp e PDF */}
      <PartnerClosingReportModal
        open={partnerReportOpen}
        db={db}
        competencia={selectedCompetencia}
        hideValues={hideValues}
        overrides={{
          totalEntradas: totalEntradasLiquidas,
          totalSaidas: totalDespesasCiclo,
          saldo: netProfit,
          notes: notesInput,
          compareReport,
        }}
        onCompareWithSheets={onCompareWithSheets}
        onClose={() => setPartnerReportOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}
