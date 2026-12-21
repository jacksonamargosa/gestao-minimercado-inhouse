import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  CreditCard,
  Database,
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
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  INTER_TRANSFER_ORIGINS,
  type CategoryConfig,
  type EvandroReportSnapshot,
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
  computeEvandroAdvancesForCompetencia,
  computeInterCashSummary,
  computeMonthTotals,
  computePartnership7030Split,
  computeZeuRecoverySplit,
  createInterTransferEntry,
  determineCycleConsolidationOrigin,
  findCycleDuplicatePairs,
  getCycleHistoricalFallback,
  getEffectiveTransactionsForCompetencia,
  getLatestCheckpointForCompetencia,
  getPaymentChannelLabel,
  getReconciliationToleranceBRL,
  isCycleCloseWindowOpen,
  isCycleLocked,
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
import type { QuickCapturePreset } from './QuickCaptureModal';
import type { AuditDrawerSection } from './AuditDetailsDrawer';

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
  onOpenQuickCapture?: (preset: QuickCapturePreset) => void;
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
  onOpenQuickCapture,
  onNotify,
}: FechamentoConfigTabProps) {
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
  const [reopenModalOpen, setReopenModalOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [quickInterModalOpen, setQuickInterModalOpen] = useState(false);
  const [quickInterOrigin, setQuickInterOrigin] =
    useState<InterTransferOrigin>('Shoppbud -> Inter');
  const [quickInterDate, setQuickInterDate] = useState(() =>
    getDefaultDateForCompetencia(selectedCompetencia)
  );
  const [quickInterAmount, setQuickInterAmount] = useState('');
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
    const histZeuSplit = histRec
      ? computeZeuRecoverySplit(histRec.entradaZeuConfirmada)
      : null;
    const histInferredPwa =
      histRec && histRec.entradaShoppbudInter > 0 && histZeuSplit
        ? Math.max(
            0,
            Number(
              (
                histRec.totalEntradasInter -
                histRec.entradaShoppbudInter -
                histRec.entradaPagBankInter -
                histZeuSplit.restock50 -
                histZeuSplit.surplus30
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
  const zeuNetCash = Number((zeuSplit.restock50 + zeuSplit.surplus30).toFixed(2));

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

  const editedEntriesSum = Number((netReceived + zeuNetCash).toFixed(2));
  const totalDespesasCiclo = histRec ? histRec.totalCompromissos : totals.totalContasPagar;
  const totalEntradasLiquidas =
    histRec && cycleLocked ? histRec.totalEntradasInter : editedEntriesSum;
  const netProfit =
    histRec && cycleLocked
      ? histRec.liquidoTotal
      : Number((totalEntradasLiquidas - totalDespesasCiclo).toFixed(2));
  const hasProfit = netProfit > 0;
  const semDistribuicaoDeficit = !hasProfit;
  const closingSplit = computePartnership7030Split(selectedCompetencia, netProfit);
  const masterShare70 = closingSplit.retidoLoja70;
  const evandroShare30 = closingSplit.repasseEvandro30;
  const evandroAdvances = Math.max(0, parseBRL(advancesInput));
  const evandroFinalToReceive = Number(Math.max(0, evandroShare30 - evandroAdvances).toFixed(2));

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
  const lockBlockedByDivergence =
    hasSheetDivergence && divergenceJustification.trim().length < 5;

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
    setQuickInterStatus('confirmada');
    setQuickInterDescription('');
    setQuickInterModalOpen(true);
  };

  const handleSubmitQuickInter = () => {
    const parsed = parseBRL(quickInterAmount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      onNotify('Informe um valor válido maior que R$ 0,00 para a entrada no Inter.', 'warning');
      return;
    }
    const entry = createInterTransferEntry({
      competencia: selectedCompetencia,
      origin: quickInterOrigin,
      date: quickInterDate || getDefaultDateForCompetencia(selectedCompetencia),
      grossAmount: Number(parsed.toFixed(2)),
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
    setQuickInterModalOpen(false);
  };

  const toggleFieldTooltip = (key: string) => {
    setActiveTooltipKey((prev) => (prev === key ? null : key));
  };

  return (
    <div className="space-y-4">
      {/* Header + Year/Month/Full History Navigation */}
      <div className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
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
                ? 'Modo Histórico/Consolidado (Historico_Fechamento) · visualização protegida contra sobrescrita'
                : 'Consolidação do ciclo, regra 70/30, Prestação de Contas Evandro e categorias'}
            </p>
          </div>

          <CycleNavigationBar
            db={db}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={onChangeCompetencia}
            hideValues={hideValues}
            isMaster={true}
            cashViewMode={cashViewMode}
            onChangeCashViewMode={setCashViewMode}
            onSaveHistoricalCycle={onSaveHistoricalCycle}
            onDeleteHistoricalCycle={onDeleteHistoricalCycle}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
          <div className="flex flex-wrap items-center gap-2">
            {cycleLocked ? (
              <button
                type="button"
                onClick={() => {
                  setReopenReason('');
                  setReopenModalOpen(true);
                }}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#B45309] hover:bg-[#92400E] dark:bg-[#F59E0B] dark:hover:bg-[#D97706] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors"
              >
                <Unlock className="w-3.5 h-3.5 shrink-0" />
                <span>Reabrir para editar</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={lockBlockedBySync || lockBlockedByDivergence}
                onClick={() => handleSaveAndLock(true)}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>Salvar e Travar Ciclo</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenAuditDrawer && (
              <button
                type="button"
                onClick={() => onOpenAuditDrawer('logs')}
                className="min-h-[38px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] inline-flex items-center gap-1.5 hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] hover:text-[#0F172A] dark:hover:text-[#F8FAFC] transition-colors"
              >
                <History className="w-3.5 h-3.5 shrink-0 text-[#0057B8] dark:text-[#3B82F6]" />
                <span>Auditoria / Logs</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              className="min-h-[38px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] inline-flex items-center gap-1.5 hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] hover:text-[#0F172A] dark:hover:text-[#F8FAFC] transition-colors"
            >
              <Settings className="w-3.5 h-3.5 shrink-0" />
              <span>Planilha & Cartões</span>
            </button>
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
                  : 'Ciclo reaberto para edição — altere os valores abaixo ou use os atalhos rápidos para registrar entradas, contas ou faturas.'}
              </p>
            </div>
          </div>
          {cycleLocked && (
            <button
              type="button"
              onClick={() => {
                setReopenReason('');
                setReopenModalOpen(true);
              }}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#B45309] hover:bg-[#92400E] dark:bg-[#F59E0B] dark:hover:bg-[#D97706] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
            >
              <Unlock className="w-3.5 h-3.5 shrink-0" />
              <span>Reabrir para editar</span>
            </button>
          )}
        </div>
      )}

      {/* Locked Banner for Non-Historical Closed Cycles */}
      {cycleLocked && !isHistoricalFallback && (
        <div className="print:hidden rounded-2xl p-3.5 border border-[#047857]/35 dark:border-[#10B981]/35 bg-[#047857]/8 dark:bg-[#10B981]/12 text-[#0F172A] dark:text-[#F8FAFC] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 min-w-0">
            <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#047857] dark:text-[#10B981]" />
            <div>
              <p className="font-bold text-[#047857] dark:text-[#10B981]">
                Ciclo fechado e travado
              </p>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                Campos e lançamentos de {formatCompetenciaLong(selectedCompetencia)} estão
                protegidos. Clique em &ldquo;Reabrir para editar&rdquo; caso precise ajustar este
                mês.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setReopenReason('');
              setReopenModalOpen(true);
            }}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#B45309] hover:bg-[#92400E] dark:bg-[#F59E0B] dark:hover:bg-[#D97706] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
          >
            <Unlock className="w-3.5 h-3.5 shrink-0" />
            <span>Reabrir para editar</span>
          </button>
        </div>
      )}

      {/* Quick-Entry Shortcuts Bar (Visible whenever cycle is Aberto / unlocked) */}
      {!cycleLocked && (
        <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#3B82F6]" />
                <span>Atalhos Rápidos do Ciclo ({formatCompetenciaShort(selectedCompetencia)})</span>
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Lance diretamente neste mês aberto — compras parceladas (1/N) são projetadas
                automaticamente nos ciclos futuros.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={openQuickInterModal}
              className="min-h-[46px] px-3.5 py-2.5 rounded-xl border border-[#047857]/35 dark:border-[#10B981]/35 bg-[#047857]/8 dark:bg-[#10B981]/12 hover:bg-[#047857]/15 dark:hover:bg-[#10B981]/20 text-[#047857] dark:text-[#34D399] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Landmark className="w-4 h-4 shrink-0" />
              <span>+ Nova Entrada (Inter)</span>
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
              <span>+ Fatura / Compra Cartão (1/N)</span>
            </button>
          </div>
        </section>
      )}

      {/* Anti-Duplicity Audit Before Closing */}
      {cycleDuplicatePairs.length > 0 && (
        <section className="print:hidden rounded-2xl border-2 border-[#B45309]/50 dark:border-[#F59E0B]/50 bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-[#B45309] dark:text-[#F59E0B] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Conferência Anti-Duplicidade — {cycleDuplicatePairs.length} suspeita(s) no ciclo
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Revise os pares abaixo pela chave exata (Cartão + Data exata + Valor exato +
                  Parcela) antes de fechar e travar o ciclo.
                </p>
              </div>
            </div>

            <label
              className={`inline-flex items-center gap-2 text-xs font-semibold px-3 py-2 rounded-xl bg-white/85 dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] shrink-0 select-none ${
                cycleLocked
                  ? 'opacity-50 cursor-not-allowed text-[#64748B]'
                  : 'cursor-pointer text-[#0F172A] dark:text-[#F8FAFC]'
              }`}
            >
              <input
                type="checkbox"
                checked={allDuplicatesSelected}
                disabled={cycleLocked}
                onChange={toggleSelectAllDuplicates}
                className="w-4 h-4 rounded accent-[#0057B8]"
              />
              <span>Selecionar todos</span>
            </label>
          </div>

          {cycleLocked && (
            <div className="rounded-xl bg-[#FEF3C7] dark:bg-[#F59E0B]/15 border border-[#B45309]/35 px-3 py-2 text-xs font-semibold text-[#92400E] dark:text-[#FCD34D] flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Ciclo fechado: reabra o ciclo com motivo antes de remover cópias ou ignorar
                suspeitas.
              </span>
            </div>
          )}

          {selectedDuplicatePairIds.length > 0 && !cycleLocked && (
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

          <div className="space-y-2">
            {cycleDuplicatePairs.map((pair) => {
              const isSelected = selectedDuplicatePairIds.includes(pair.id);
              const parcelaLabel = `${Math.max(1, pair.incomingTx.installmentNumber || 1)}/${Math.max(1, pair.incomingTx.totalInstallments || 1)}`;
              return (
                <div
                  key={pair.id}
                  className={`rounded-xl bg-white dark:bg-[#141B29] border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs transition-colors ${
                    isSelected
                      ? 'border-[#0057B8] dark:border-[#3B82F6] ring-1 ring-[#0057B8]/25'
                      : 'border-[#E2E8F0] dark:border-[#243044]'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={cycleLocked}
                      onChange={() => toggleSelectDuplicatePair(pair.id)}
                      aria-label={`Selecionar suspeita ${pair.incomingTx.description}`}
                      className="mt-0.5 w-4 h-4 rounded accent-[#0057B8] shrink-0 disabled:opacity-50"
                    />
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
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-6 sm:pl-0">
                    <button
                      type="button"
                      disabled={cycleLocked}
                      onClick={() => onTrashDuplicate(pair.incomingTx.id)}
                      className="min-h-[38px] px-3 rounded-xl border border-[#B91C1C]/40 text-[#B91C1C] dark:text-[#EF4444] font-semibold inline-flex items-center gap-1.5 hover:bg-[#B91C1C]/10 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remover cópia</span>
                    </button>
                    <button
                      type="button"
                      disabled={cycleLocked}
                      onClick={() => onIgnoreDuplicatePairs([pair.id], selectedCompetencia)}
                      className="min-h-[38px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#94A3B8] font-semibold inline-flex items-center gap-1.5 hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Ignorar</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Cycle Consolidation in 3 Clear Blocks + 70/30 Division + App vs Sheets Guard */}
      <div className="print:hidden grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section className="lg:col-span-7 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Bloco 1 — Entradas no Inter (PWA InHouse + PagBank/Shoppbud + Zeu)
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
                  : 'Ciclo aberto (trava oficial a partir do dia 30/dia 1º)'}
              </span>
            )}
          </div>

          {/* Origem do Saldo no RESUMO / Fechamento + Separação Caixa (Inter) × Competência (Checkpoint) */}
          <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Origem do saldo (RESUMO):
                </span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                    consolidationOriginInfo.origin === 'checkpoint_inter'
                      ? 'bg-[#047857]/10 border-[#047857]/30 text-[#047857] dark:text-[#10B981]'
                      : consolidationOriginInfo.origin === 'manual_retroactive'
                        ? 'bg-[#B45309]/10 border-[#B45309]/30 text-[#B45309] dark:text-[#F59E0B]'
                        : 'bg-[#0057B8]/10 border-[#0057B8]/30 text-[#0057B8] dark:text-[#3B82F6]'
                  }`}
                >
                  {consolidationOriginInfo.label}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowLagTooltip((v) => !v)}
                title="O Checkpoint registra a fotografia de venda/retenção daquele ciclo de referência. As Entradas de caixa (Inter) registram quando o dinheiro entra efetivamente na conta para pagar contas do mês."
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline shrink-0"
              >
                <Info className="w-3.5 h-3.5" />
                <span>Defasagem venda × repasse</span>
              </button>
            </div>

            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
              {consolidationOriginInfo.detail}
            </p>

            {showLagTooltip && (
              <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#0057B8]/30 dark:border-[#3B82F6]/30 p-2.5 text-[11px] text-[#0F172A] dark:text-[#E2E8F0] leading-relaxed">
                <strong>Competência × Caixa:</strong> o <strong>Checkpoint de referência</strong>{' '}
                mostra a venda bruta e retenção do mês de referência (ex.: Outubro) sem substituir
                o extrato bancário. Já <strong>Entradas de caixa no ciclo (Inter)</strong> mostra o
                que efetivamente entrou no Banco Inter naquele mês de pagamento (ex.: resgate de
                Outubro caindo no caixa de Novembro).
              </div>
            )}

            <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  Entradas de caixa no ciclo (Inter) · {interSummary.confirmedTransfers.length}{' '}
                  confirmada(s)
                  {interSummary.pendingCount > 0
                    ? ` · ${interSummary.pendingCount} pendente(s) (fora do caixa)`
                    : ''}
                </span>
                <strong className="num-value text-[#047857] dark:text-[#10B981]">
                  {formatMoney(interSummary.interTotalAvailable, hideValues)}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  Checkpoint de referência do ciclo ({formatCompetenciaShort(selectedCompetencia)})
                </span>
                <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {latestCheckpoint
                    ? `Bruto ${formatMoney(latestCheckpoint.grossSalesShoppbud, hideValues)} · Disp. ${formatMoney(latestCheckpoint.availableShoppbud, hideValues)}`
                    : 'Sem checkpoint no ciclo'}
                </strong>
              </div>
              {interSummary.previousCheckpointComparison.hasPreviousCheckpoint && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Conferência visual vs. Checkpoint{' '}
                    {formatCompetenciaShort(
                      interSummary.previousCheckpointComparison.prevCompetencia
                    )}{' '}
                    (Disp. + PagBank:{' '}
                    {formatMoney(
                      interSummary.previousCheckpointComparison.prevExpectedDispPlusPagbank,
                      hideValues
                    )}
                    )
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold border ${
                      interSummary.previousCheckpointComparison.matches
                        ? 'bg-[#047857]/10 dark:bg-[#10B981]/15 text-[#047857] dark:text-[#10B981] border-[#047857]/25 dark:border-[#10B981]/30'
                        : 'bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FBBF24] border-[#B45309]/30 dark:border-[#F59E0B]/35'
                    }`}
                  >
                    {interSummary.previousCheckpointComparison.matches
                      ? 'Bate com o Checkpoint anterior'
                      : `Diferença de ${formatMoney(interSummary.previousCheckpointComparison.absDiffBRL, hideValues)}`}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Venda Bruta */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <label
                  htmlFor="fechamento-venda-bruta"
                  className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Venda Bruta
                </label>
                <button
                  type="button"
                  onClick={() => toggleFieldTooltip('gross')}
                  title="Faturamento bruto Shoppbud do mês anterior de referência (base para calcular o teto de reposição e a retenção da franquia)."
                  aria-label="Ajuda sobre Venda Bruta"
                  className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[#64748B] hover:text-[#0057B8] dark:text-[#94A3B8] dark:hover:text-[#3B82F6]"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
              {activeTooltipKey === 'gross' && (
                <p className="text-[11px] leading-snug text-[#475569] dark:text-[#CBD5E1] bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] rounded-lg px-2.5 py-1.5">
                  Faturamento bruto de referência (mês anterior). Separado do caixa do Inter;
                  calcula a retenção Shoppbud e o teto de reposição.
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
                  Bruto recuperado pela Zeu já confirmado no Inter. Aplica automaticamente o rateio
                  50/20/30 (80% efetivo no caixa).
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

          {/* Live Bloco Zeu 50 / 20 / 30 Preview linked to Entradas no Inter */}
          <div className="rounded-xl bg-[#0057B8]/6 dark:bg-[#3B82F6]/10 border border-[#0057B8]/25 dark:border-[#3B82F6]/30 p-3.5 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-[#0057B8] dark:text-[#3B82F6]">
                Bloco Zeu Confirmado (50% / 20% / 30%) · {confirmedZeuEntriesCount} repasse(s)
              </p>
              <button
                type="button"
                onClick={() => (onOpenInterExtract ? onOpenInterExtract() : onNavigateTab('entradas'))}
                className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
              >
                Abrir extrato Zeu → Inter ({formatMoney(interSummary.zeuGrossToInter, hideValues)})
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">50% Reposição</p>
                <p className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(zeuSplit.restock50, hideValues)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">20% Com. Zeu</p>
                <p className="font-extrabold num-value text-[#B45309] dark:text-[#F59E0B]">
                  {formatMoney(zeuSplit.zeuCommission20, hideValues)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">30% Saldo p/ o mês</p>
                <p className="font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                  {formatMoney(zeuSplit.surplus30, hideValues)}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
              Rateio 50/20/30 aplicado somente sobre recuperações recebidas e confirmadas. Comissão
              Zeu (20%) é separada do monitoramento fixo mensal (R$ 100,00).
            </p>
          </div>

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
                Total Entradas no Inter (c/ Zeu 80%)
              </span>
              <span className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totalEntradasLiquidas, hideValues)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                Total Compromissos / Saídas
              </span>
              <span className="font-bold num-value text-[#B91C1C] dark:text-[#EF4444]">
                − {formatMoney(totalDespesasCiclo, hideValues)}
              </span>
            </div>
            <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between">
              <span className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Líquido Total do Ciclo
              </span>
              <span
                className={`text-xl font-extrabold num-value ${
                  hasProfit
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              >
                {formatMoney(netProfit, hideValues)}
              </span>
            </div>
          </div>

          {semDistribuicaoDeficit && (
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

          {/* 70 / 30 Split Cards + Separate Evandro Advances */}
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

          {/* Comparativo Rápido App vs. Planilha (Historico_Fechamento + abas detalhadas) */}
          {onCompareWithSheets && (
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-2 text-xs">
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
                Confronta os lançamentos detalhados do ciclo com a aba{' '}
                <strong>Historico_Fechamento</strong> e sinaliza quando o ciclo está em modo
                consolidado.
              </p>
              {compareError && (
                <p className="text-[11px] font-semibold text-[#B45309] dark:text-[#F59E0B]">
                  {compareError}
                </p>
              )}
              {compareReport && (
                <div className="space-y-2 pt-1.5 border-t border-[#E2E8F0] dark:border-[#243044]">
                  {/* Cycle-specific Historico_Fechamento Comparison */}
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

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div>
                      <span className="text-[#475569] dark:text-[#94A3B8]">
                        Lanç. App ({compareReport.appTxCount}):
                      </span>{' '}
                      <strong className="num-value">
                        {formatMoney(compareReport.appTxTotal, hideValues)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[#475569] dark:text-[#94A3B8]">
                        Lanç. Planilha ({compareReport.sheetTxCount}):
                      </span>{' '}
                      <strong className="num-value">
                        {formatMoney(compareReport.sheetTxTotal, hideValues)}
                      </strong>
                    </div>
                  </div>
                  {hasSheetDivergence ? (
                    <div className="rounded-lg bg-[#FEF3C7]/80 dark:bg-[#F59E0B]/15 border border-[#B45309]/40 p-2.5 space-y-1.5">
                      <p className="text-[11px] font-bold text-[#92400E] dark:text-[#FCD34D]">
                        Divergência detectada (dif.{' '}
                        {formatMoney(
                          Math.abs(
                            compareReport.cycleComparison?.hasHistoricoRow
                              ? compareReport.cycleComparison.liquidoDiff
                              : (compareReport.totalDiffBRL ??
                                  compareReport.appTxTotal - compareReport.sheetTxTotal)
                          ),
                          hideValues
                        )}
                        {compareReport.conflictsCount > 0
                          ? ` · ${compareReport.conflictsCount} conflito(s)`
                          : ''}
                        ). Justificativa obrigatória para travar:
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
                  disabled={lockBlockedBySync || lockBlockedByDivergence}
                  onClick={() => handleSaveAndLock(true)}
                  className="w-full min-h-[48px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Lock className="w-4 h-4" />
                  <span>Fechar e Travar Ciclo</span>
                </button>
                {lockBlockedByDivergence && (
                  <p className="text-[11px] font-semibold text-[#B45309] dark:text-[#F59E0B] text-center">
                    Preencha a justificativa da divergência App × Planilha acima para liberar o
                    travamento.
                  </p>
                )}
                {lockBlockedBySync && (
                  <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] text-center">
                    Para travar o ciclo com segurança, sincronize com a planilha ou clique em{' '}
                    <button
                      type="button"
                      onClick={handleOneClickExcelBackup}
                      className="font-bold text-[#047857] dark:text-[#10B981] hover:underline"
                    >
                      Backup Excel (4 abas)
                    </button>
                    .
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
                <span>Reabrir para ajuste (com motivo)</span>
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

          {/* Tolerância de centavos (Anti-duplicidade e Batimento RESUMO / Planilha) */}
          <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#243044] space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Tolerância de centavos (conciliação)
              </span>
              <span className="font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                ±{formatMoney(toleranceBRL, false)}
              </span>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
              Absorve arredondamentos e tarifas na conferência anti-duplicidade e no batimento com
              a planilha (RESUMO / Pagamentos Mês).
            </p>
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
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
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
                  className="w-16 min-h-[32px] px-2 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] text-right"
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

          {/* Auditoria de Reaberturas do Ciclo */}
          {reopenHistory.length > 0 && (
            <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1.5 text-[11px]">
              <p className="font-bold text-[#B45309] dark:text-[#F59E0B]">
                Histórico de reaberturas para ajuste ({reopenHistory.length})
              </p>
              <div className="space-y-1 max-h-28 overflow-y-auto">
                {reopenHistory.slice(0, 5).map((item, idx) => (
                  <div
                    key={`${item.reopenedAt}-${idx}`}
                    className="rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17] px-2.5 py-1.5 text-[#475569] dark:text-[#94A3B8]"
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
            </div>
          )}
        </section>
      </div>

      {/* Accordion Recolhível: Análise Visual do Período (3 Gráficos + Resumo Estatístico Determinístico) */}
      <CycleVisualAnalysisAccordion
        db={db}
        selectedCompetencia={selectedCompetencia}
        theme={theme}
        hideValues={hideValues}
        cashViewMode={cashViewMode}
        onChangeCashViewMode={setCashViewMode}
        vendaBruta={grossSales}
        entradasInter={totalEntradasLiquidas}
        totalSaidas={totalDespesasCiclo}
        liquidoReal={netProfit}
        retiradaCrystian={currentCycleRetiradaCrystian}
        masterShare70={masterShare70}
        evandroShare30={evandroShare30}
        isHistoricalFallback={isHistoricalFallback}
        outflowBreakdown={outflowBreakdown}
      />

      {/* Caixa Executiva: Análise do Negócio (Histórico) */}
      <BusinessAnalysisCard
        db={db}
        hideValues={hideValues}
        cashViewMode={cashViewMode}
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

      {/* Inline Categorias & Migração Segura (Master-only) */}
      <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5">
        <CategoryManagerSection
          db={db}
          hideValues={hideValues}
          onSaveCategories={onSaveCategories}
          onMigrateAndSaveCategories={onMigrateAndSaveCategories}
          onNotify={onNotify}
        />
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
                  <span>Nova Entrada (Banco Inter)</span>
                </h3>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Ciclo {formatCompetenciaLong(selectedCompetencia)} · reflete imediatamente no
                  fechamento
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
                  Origem da entrada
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
                    Valor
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
    </div>
  );
}
