import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Info,
  Lock,
  RefreshCw,
  Settings,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type {
  CategoryConfig,
  EvandroReportSnapshot,
  LocalFinanceDB,
  MainTab,
  MonthlyClosingRecord,
} from '../types/finance';
import {
  buildEvandroAccountabilitySnapshot,
  computeEvandroAdvancesForCompetencia,
  computeInterCashSummary,
  computeMonthTotals,
  computeZeuRecoverySplit,
  createDatedBackupSnapshot,
  determineCycleConsolidationOrigin,
  findCycleDuplicatePairs,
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
  parseBRL,
} from '../utils/format';
import type { ThemeMode } from '../hooks/useTheme';
import { CardsRecurringChart } from './CardsRecurringChart';
import { CategoryManagerSection } from './CategoryManagerSection';
import { EvandroAccountabilityReport } from './EvandroAccountabilityReport';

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
  onSaveClosing: (record: MonthlyClosingRecord) => void;
  onSaveReportSnapshot: (snapshot: EvandroReportSnapshot) => void;
  onToggleCycleLock: (competencia: string, lock: boolean, reason?: string) => void;
  onUpdateTolerance: (toleranceBRL: number) => void;
  onTrashDuplicate: (txId: string) => void;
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
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

function downloadJson(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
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
  onSaveClosing,
  onSaveReportSnapshot,
  onToggleCycleLock,
  onUpdateTolerance,
  onTrashDuplicate,
  onSaveCategories,
  onMigrateAndSaveCategories,
  onOpenSyncModal,
  onOpenSettings,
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
  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const closeWindowOpen = useMemo(
    () => isCycleCloseWindowOpen(selectedCompetencia),
    [selectedCompetencia]
  );
  const toleranceBRL = useMemo(() => getReconciliationToleranceBRL(db), [db]);

  // Audit suspected duplicates within the cycle before closing (respecting configurable cent tolerance)
  const cycleTxs = useMemo(
    () => getEffectiveTransactionsForCompetencia(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const cycleDuplicatePairs = useMemo(
    () => findCycleDuplicatePairs(cycleTxs, toleranceBRL),
    [cycleTxs, toleranceBRL]
  );

  const [grossInput, setGrossInput] = useState('');
  const [shoppbudAvailInput, setShoppbudAvailInput] = useState('');
  const [pagbankInput, setPagbankInput] = useState('');
  const [extraZeuInput, setExtraZeuInput] = useState('');
  const [zeuAdjustmentReason, setZeuAdjustmentReason] = useState('');
  const [advancesInput, setAdvancesInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [includeEvolution3Cycles, setIncludeEvolution3Cycles] = useState(false);
  const [localBackupDoneAt, setLocalBackupDoneAt] = useState<string | null>(null);
  const [showLagTooltip, setShowLagTooltip] = useState(false);
  const [reopenModalOpen, setReopenModalOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [toleranceInput, setToleranceInput] = useState(() =>
    toleranceBRL.toFixed(2).replace('.', ',')
  );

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
      latestCheckpoint?.grossSalesShoppbud ??
      savedClosing?.grossSales ??
      0;
    const shoppbudVal =
      interSummary.shoppbudToInter > 0
        ? interSummary.shoppbudToInter
        : latestCheckpoint?.availableShoppbud ??
          savedClosing?.shoppbudAvailable ??
          savedClosing?.netReceived ??
          totals.faturamento ??
          0;
    const pagbankVal =
      interSummary.pagbankToInter > 0
        ? interSummary.pagbankToInter
        : latestCheckpoint?.pagbankBalance ??
          savedClosing?.pagbankBalance ??
          0;
    const hasSavedManualZeu = Boolean(savedClosing?.zeuManualAdjustmentReason?.trim());
    const zeuVal = hasSavedManualZeu
      ? (savedClosing?.extraRecoveredByZeu ?? savedClosing?.totalRecoveredByZeu ?? interSummary.zeuGrossToInter)
      : interSummary.zeuGrossToInter;
    const advVal =
      savedClosing?.evandroAdvances !== undefined ? savedClosing.evandroAdvances : autoAdvances;

    setGrossInput(gross > 0 ? gross.toFixed(2).replace('.', ',') : '');
    setShoppbudAvailInput(shoppbudVal > 0 ? shoppbudVal.toFixed(2).replace('.', ',') : '');
    setPagbankInput(pagbankVal > 0 ? pagbankVal.toFixed(2).replace('.', ',') : '');
    setExtraZeuInput(zeuVal > 0 ? zeuVal.toFixed(2).replace('.', ',') : '');
    setZeuAdjustmentReason(savedClosing?.zeuManualAdjustmentReason || '');
    setAdvancesInput(advVal > 0 ? advVal.toFixed(2).replace('.', ',') : '');
    setNotesInput(savedClosing?.notes || '');
  }, [
    selectedCompetencia,
    latestCheckpoint,
    savedClosing,
    totals.faturamento,
    interSummary.shoppbudToInter,
    interSummary.pagbankToInter,
    interSummary.zeuGrossToInter,
    autoAdvances,
  ]);

  const grossSales = parseBRL(grossInput);
  const shoppbudEntry = parseBRL(shoppbudAvailInput);
  const pagbankEntry = parseBRL(pagbankInput);
  const netReceived = Number((shoppbudEntry + pagbankEntry).toFixed(2));
  // Pure Shoppbud retention: 1 - (Shoppbud / Venda Bruta Shoppbud) — NEVER mixes PagBank or Zeu!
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

  const totalDespesasCiclo = totals.totalContasPagar;
  const totalEntradasLiquidas = Number((netReceived + zeuNetCash).toFixed(2));
  const netProfit = Number((totalEntradasLiquidas - totalDespesasCiclo).toFixed(2));
  const hasProfit = netProfit > 0;
  const masterShare70 = hasProfit ? Number((netProfit * 0.7).toFixed(2)) : 0;
  const evandroShare30 = hasProfit ? Number((netProfit * 0.3).toFixed(2)) : 0;
  const evandroAdvances = Math.max(0, parseBRL(advancesInput));
  const evandroFinalToReceive = Number(Math.max(0, evandroShare30 - evandroAdvances).toFixed(2));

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
      shoppbudEntry,
      pagbankEntry,
      zeuGrossVal,
      evandroAdvances,
      includeEvolution3Cycles,
      currentUserEmail,
    ]
  );

  const handleSaveAndLock = (lockAfterSave: boolean) => {
    if (lockAfterSave && lockBlockedBySync) {
      onNotify(
        'Sincronize com o Google Sheets ou faça o Backup em 1 clique (JSON) antes de fechar e travar o ciclo.',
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

  const handleOneClickBackup = () => {
    const snap = createDatedBackupSnapshot(db);
    downloadJson(snap.filename, snap.json);
    setLocalBackupDoneAt(new Date().toISOString());
    onNotify(`Backup "${snap.filename}" salvo no dispositivo.`);
  };

  return (
    <div className="space-y-4">
      {/* Header + Month Selector */}
      <div className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center justify-between sm:justify-start gap-2">
          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Mês anterior"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="text-center sm:text-left">
            <h1 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center justify-center sm:justify-start gap-2">
              <Calculator className="w-5 h-5 text-[#0057B8] dark:text-[#3B82F6]" />
              <span>Fechamento — {formatCompetenciaLong(selectedCompetencia)}</span>
            </h1>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Consolidação do ciclo, regra 70/30, Prestação de Contas Evandro, categorias e backup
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

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleOneClickBackup}
            className="flex-1 sm:flex-initial min-h-[44px] px-3.5 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Backup em 1 clique</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="min-h-[44px] px-3.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] inline-flex items-center gap-1.5 hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
          >
            <Settings className="w-4 h-4 shrink-0" />
            <span>Planilha & Cartões</span>
          </button>
        </div>
      </div>

      {/* Anti-Duplicity Audit Before Closing */}
      {cycleDuplicatePairs.length > 0 && (
        <section className="print:hidden rounded-2xl border-2 border-[#B45309]/50 dark:border-[#F59E0B]/50 bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10 p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-[#B45309] dark:text-[#F59E0B] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Conferência Anti-Duplicidade — {cycleDuplicatePairs.length} suspeita(s) no ciclo
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Revise os pares abaixo (mesma data ±1 dia, valor e meio) antes de fechar e travar o
                ciclo.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {cycleDuplicatePairs.map((pair) => (
              <div
                key={pair.id}
                className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {pair.incomingTx.description} — {formatMoney(pair.incomingTx.amount, hideValues)}
                  </p>
                  <p className="text-[#475569] dark:text-[#94A3B8]">
                    {formatISOToBR(pair.incomingTx.purchaseDate)} ·{' '}
                    {getPaymentChannelLabel(pair.incomingTx)} · Cópia similar: "
                    {pair.existingTx.description}" ({formatISOToBR(pair.existingTx.purchaseDate)})
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onTrashDuplicate(pair.existingTx.id)}
                    className="min-h-[38px] px-3 rounded-xl border border-[#047857]/40 dark:border-[#10B981]/40 text-[#047857] dark:text-[#10B981] font-semibold inline-flex items-center gap-1.5 hover:bg-[#047857]/10 transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Manter este e remover cópia</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onTrashDuplicate(pair.incomingTx.id)}
                    className="min-h-[38px] px-3 rounded-xl border border-[#B91C1C]/40 text-[#B91C1C] dark:text-[#EF4444] font-semibold inline-flex items-center gap-1.5 hover:bg-[#B91C1C]/10 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remover duplicata</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Cycle Consolidation + 70/30 Division */}
      <div className="print:hidden grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section className="lg:col-span-7 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Entradas no Inter & Retenção Shoppbud
            </h2>
            {cycleLocked ? (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-[#047857] dark:text-[#10B981]">
                <Lock className="w-3.5 h-3.5" />
                Ciclo Fechado
              </span>
            ) : (
              <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                {closeWindowOpen
                  ? 'Janela de fechamento aberta (dia 30 / dia 1º+)'
                  : 'Em andamento (trava oficial a partir do dia 30/dia 1º)'}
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
                    ? ` · ${interSummary.pendingCount} pendente(s)`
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Venda Bruta (Shoppbud)
              </span>
              <input
                type="text"
                inputMode="decimal"
                disabled={cycleLocked}
                value={grossInput}
                onChange={(e) => setGrossInput(e.target.value)}
                placeholder="R$ 0,00"
                className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Shoppbud → Inter (ou disp.)
              </span>
              <input
                type="text"
                inputMode="decimal"
                disabled={cycleLocked}
                value={shoppbudAvailInput}
                onChange={(e) => setShoppbudAvailInput(e.target.value)}
                placeholder="R$ 0,00"
                className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                PagBank → Inter
              </span>
              <input
                type="text"
                inputMode="decimal"
                disabled={cycleLocked}
                value={pagbankInput}
                onChange={(e) => setPagbankInput(e.target.value)}
                placeholder="R$ 0,00"
                className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Zeu → Inter Bruto (50/20/30)
              </span>
              <input
                type="text"
                inputMode="decimal"
                disabled={cycleLocked}
                value={extraZeuInput}
                onChange={(e) => setExtraZeuInput(e.target.value)}
                placeholder="R$ 0,00"
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Adiantamentos / Acertos Evandro
              </span>
              <input
                type="text"
                inputMode="decimal"
                disabled={cycleLocked}
                value={advancesInput}
                onChange={(e) => setAdvancesInput(e.target.value)}
                placeholder="R$ 0,00"
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Observações do fechamento
              </span>
              <input
                type="text"
                disabled={cycleLocked}
                value={notesInput}
                onChange={(e) => setNotesInput(e.target.value)}
                placeholder="Ex.: Conferido com extrato Inter"
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60"
              />
            </label>
          </div>

          {/* Mandatory reason when Zeu -> Inter Bruto is manually adjusted */}
          {isZeuManuallyAdjusted && (
            <div className="rounded-xl bg-[#FEF3C7]/60 dark:bg-[#F59E0B]/12 border border-[#B45309]/40 dark:border-[#F59E0B]/40 p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[#92400E] dark:text-[#FBBF24]">
                  Ajuste manual detectado no Zeu → Inter (Extrato real:{' '}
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
                    Usar somatório real do Inter
                  </button>
                )}
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[#78350F] dark:text-[#FCD34D]">
                  Motivo do ajuste manual do Zeu (obrigatório para salvar) *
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
                Bloco Zeu no Fechamento (50% / 20% / 30%) · {confirmedZeuEntriesCount} repasse(s)
              </p>
              <button
                type="button"
                onClick={() => (onOpenInterExtract ? onOpenInterExtract() : onNavigateTab('fluxo'))}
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
              Reflete automaticamente o somatório real dos repasses confirmados Zeu → Inter no ciclo.
              Comissão Zeu (20%) é separada do monitoramento fixo mensal (R$ 100,00).
            </p>
          </div>

          <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2.5 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <p className="text-[#475569] dark:text-[#94A3B8]">Inter (Shop. + PagB.)</p>
                <p className="text-sm font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                  {formatMoney(netReceived, hideValues)}
                </p>
              </div>
              <div>
                <p className="text-[#475569] dark:text-[#94A3B8]">Ret. Shoppbud (pura)</p>
                <p className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {grossSales > 0
                    ? hideValues
                      ? '••%'
                      : `${shoppbudRetentionPct.toFixed(1).replace('.', ',')}%`
                    : 'Aguardando'}
                </p>
              </div>
              <div>
                <p className="text-[#475569] dark:text-[#94A3B8]">Cartões</p>
                <p className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(totals.totalCartoes, hideValues)}
                </p>
              </div>
              <div>
                <p className="text-[#475569] dark:text-[#94A3B8]">Boletos / Pix / Fixos</p>
                <p className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(totals.boletosPixFixosTotal, hideValues)}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
              Origem Boletos/Pix/Fixos (mesmo total da aba Boletos e Pix):{' '}
              <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                {totals.boletosOriginBreakdown.originSummaryText}
              </strong>
            </p>
          </div>
        </section>

        {/* Resultado & Divisão 70/30 + Trava do Ciclo */}
        <section className="lg:col-span-5 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-4">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
            <span>Resultado & Divisão 70 / 30</span>
          </h2>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                Entradas líquidas (Inter + Zeu 80%)
              </span>
              <span className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totalEntradasLiquidas, hideValues)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#475569] dark:text-[#94A3B8]">Total despesas / compromissos</span>
              <span className="font-bold num-value text-[#B91C1C] dark:text-[#EF4444]">
                − {formatMoney(totalDespesasCiclo, hideValues)}
              </span>
            </div>
            <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between">
              <span className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Resultado Líquido do Ciclo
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

          {!hasProfit && (
            <div className="p-2.5 rounded-xl bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D] text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Sem lucro no mês — pró-labore R$ 0,00</span>
            </div>
          )}

          {/* 70 / 30 Split Cards */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 border border-[#0057B8]/25 dark:border-[#3B82F6]/30 p-3">
              <p className="text-[11px] font-bold text-[#0057B8] dark:text-[#3B82F6]">
                70% InHouse Palm Ville
              </p>
              <p className="text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(masterShare70, hideValues)}
              </p>
            </div>
            <div className="rounded-xl bg-[#047857]/8 dark:bg-[#10B981]/12 border border-[#047857]/25 dark:border-[#10B981]/30 p-3">
              <p className="text-[11px] font-bold text-[#047857] dark:text-[#10B981]">
                30% Evandro (Final {formatMoney(evandroFinalToReceive, hideValues)})
              </p>
              <p className="text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(evandroShare30, hideValues)}
              </p>
            </div>
          </div>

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
                  disabled={lockBlockedBySync}
                  onClick={() => handleSaveAndLock(true)}
                  className="w-full min-h-[48px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Lock className="w-4 h-4" />
                  <span>Fechar e Travar Ciclo</span>
                </button>
                {lockBlockedBySync && (
                  <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] text-center">
                    Para travar o ciclo com segurança, sincronize com a planilha ou clique em{' '}
                    <button
                      type="button"
                      onClick={handleOneClickBackup}
                      className="font-bold text-[#047857] dark:text-[#10B981] hover:underline"
                    >
                      Backup em 1 clique
                    </button>
                    .
                  </p>
                )}
                {localBackupDoneAt && hasSyncAlert && (
                  <p className="text-[11px] font-semibold text-[#047857] dark:text-[#10B981] text-center">
                    Backup JSON local salvo — fechamento liberado.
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
    </div>
  );
}
