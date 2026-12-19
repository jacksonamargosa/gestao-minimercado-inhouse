import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Lock,
  RefreshCw,
  Settings,
  ShieldCheck,
  Trash2,
  Unlock,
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
  findCycleDuplicatePairs,
  getEffectiveTransactionsForCompetencia,
  getLatestCheckpointForCompetencia,
  getPaymentChannelLabel,
  isCycleCloseWindowOpen,
  isCycleLocked,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompetenciaLong,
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
  onSaveClosing: (record: MonthlyClosingRecord) => void;
  onSaveReportSnapshot: (snapshot: EvandroReportSnapshot) => void;
  onToggleCycleLock: (competencia: string, lock: boolean) => void;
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
  onSaveClosing,
  onSaveReportSnapshot,
  onToggleCycleLock,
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

  // Audit suspected duplicates within the cycle before closing
  const cycleTxs = useMemo(
    () => getEffectiveTransactionsForCompetencia(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const cycleDuplicatePairs = useMemo(
    () => findCycleDuplicatePairs(cycleTxs),
    [cycleTxs]
  );

  const [grossInput, setGrossInput] = useState('');
  const [shoppbudAvailInput, setShoppbudAvailInput] = useState('');
  const [pagbankInput, setPagbankInput] = useState('');
  const [extraZeuInput, setExtraZeuInput] = useState('');
  const [advancesInput, setAdvancesInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [includeEvolution3Cycles, setIncludeEvolution3Cycles] = useState(false);
  const [localBackupDoneAt, setLocalBackupDoneAt] = useState<string | null>(null);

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
    const zeuVal = Math.max(
      interSummary.zeuGrossToInter,
      savedClosing?.totalRecoveredByZeu ?? savedClosing?.extraRecoveredByZeu ?? 0,
      totals.zeuRecoveredMonthTotal
    );
    const advVal =
      savedClosing?.evandroAdvances !== undefined ? savedClosing.evandroAdvances : autoAdvances;

    setGrossInput(gross > 0 ? gross.toFixed(2).replace('.', ',') : '');
    setShoppbudAvailInput(shoppbudVal > 0 ? shoppbudVal.toFixed(2).replace('.', ',') : '');
    setPagbankInput(pagbankVal > 0 ? pagbankVal.toFixed(2).replace('.', ',') : '');
    setExtraZeuInput(zeuVal > 0 ? zeuVal.toFixed(2).replace('.', ',') : '');
    setAdvancesInput(advVal > 0 ? advVal.toFixed(2).replace('.', ',') : '');
    setNotesInput(savedClosing?.notes || '');
  }, [
    selectedCompetencia,
    latestCheckpoint,
    savedClosing,
    totals.faturamento,
    totals.zeuRecoveredMonthTotal,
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

      {/* Trava de Sincronização & Backup antes do Fechamento */}
      {hasSyncAlert && (
        <section
          className={`print:hidden rounded-2xl border-2 p-4 space-y-3 ${
            localBackupDoneAt
              ? 'border-[#047857]/45 dark:border-[#10B981]/45 bg-[#ECFDF5]/60 dark:bg-[#10B981]/10'
              : 'border-[#B91C1C]/45 dark:border-[#EF4444]/45 bg-[#FEE2E2]/60 dark:bg-[#EF4444]/10'
          }`}
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  localBackupDoneAt
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              />
              <div className="text-xs space-y-1">
                <p className="font-bold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                  {localBackupDoneAt
                    ? 'Backup JSON local garantido — fechamento liberado (sincronize assim que possível)'
                    : 'Atenção: Sincronização pendente ou sessão Google expirada'}
                </p>
                <p className="text-[#475569] dark:text-[#94A3B8]">
                  {syncAlertReasons.join(' · ')}. Para evitar perda de dados ao fechar o ciclo,
                  sincronize com o Google Sheets ou salve um Backup JSON em 1 clique.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenSyncModal}
                disabled={isSyncing}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>Sincronizar agora</span>
              </button>
              <button
                type="button"
                onClick={handleOneClickBackup}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Backup em 1 clique</span>
              </button>
            </div>
          </div>
        </section>
      )}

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
                className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {pair.incomingTx.description} — {formatMoney(pair.incomingTx.amount, hideValues)}
                  </p>
                  <p className="text-[#475569] dark:text-[#94A3B8]">
                    {formatISOToBR(pair.incomingTx.purchaseDate)} ·{' '}
                    {getPaymentChannelLabel(pair.incomingTx)} · Similar a "
                    {pair.existingTx.description}" ({formatISOToBR(pair.existingTx.purchaseDate)})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onTrashDuplicate(pair.incomingTx.id)}
                  className="min-h-[38px] px-3 rounded-xl border border-[#B91C1C]/40 text-[#B91C1C] dark:text-[#EF4444] font-semibold inline-flex items-center gap-1.5 shrink-0 hover:bg-[#B91C1C]/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remover duplicata</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Cycle Consolidation + 70/30 Division */}
      <div className="print:hidden grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section className="lg:col-span-7 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Entradas no Inter & Retenção Shoppbud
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
                  : 'Em andamento (trava oficial a partir do dia 30/dia 1º)'}
              </span>
            )}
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

          {/* Live Bloco Zeu 50 / 20 / 30 Preview linked to Entradas no Inter */}
          <div className="rounded-xl bg-[#0057B8]/6 dark:bg-[#3B82F6]/10 border border-[#0057B8]/25 dark:border-[#3B82F6]/30 p-3.5 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-[#0057B8] dark:text-[#3B82F6]">
                Bloco Zeu no Fechamento (50% / 20% / 30%)
              </p>
              <button
                type="button"
                onClick={() => onNavigateTab('fluxo')}
                className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
              >
                Ver entradas Zeu → Inter ({formatMoney(interSummary.zeuGrossToInter, hideValues)})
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
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">30% Líq. Resultado</p>
                <p className="font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                  {formatMoney(zeuSplit.surplus30, hideValues)}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
              Comissão Zeu (20%) é separada do monitoramento fixo mensal (R$ 100,00). 80% empresa (50% + 30%) entra no caixa líquido do ciclo.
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
                  <p className="text-[11px] font-semibold text-[#B91C1C] dark:text-[#FCA5A5] text-center">
                    Bloqueado até sincronizar ou clicar em "Backup em 1 clique".
                  </p>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={() => onToggleCycleLock(selectedCompetencia, false)}
                className="w-full min-h-[46px] px-4 rounded-xl border border-[#B45309]/45 dark:border-[#F59E0B]/45 text-[#B45309] dark:text-[#F59E0B] text-xs font-bold inline-flex items-center justify-center gap-2 hover:bg-[#B45309]/10"
              >
                <Unlock className="w-4 h-4" />
                <span>Destravar Ciclo para Edição (Master)</span>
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
    </div>
  );
}
