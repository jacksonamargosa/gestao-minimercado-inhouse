import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  CloudCheck,
  CloudOff,
  FlaskConical,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {
  ClosingStatus,
  CycleOtherReceipt,
  DisplayMode,
  LocalFinanceDB,
  MonthlyClosingRecord,
  ShoppbudTracker,
} from '../types/finance';
import {
  computeMonthTotals,
  computeShoppbudProjection,
  computeZeuRecoverySplit,
  getEffectiveZeuRecoveries,
  getPendingZeuRecoveries,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  generateId,
  getTodayISO,
  parseBRL,
} from '../utils/format';
import { StoreEvolutionPanel } from './StoreEvolutionPanel';

export type ClosingSyncState = 'idle' | 'syncing' | 'synced' | 'offline';

interface ReceitasFechamentoTabProps {
  db: LocalFinanceDB;
  displayMode?: DisplayMode;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  theme: 'light' | 'dark';
  hideValues: boolean;
  closingSyncState: ClosingSyncState;
  onSaveClosing: (record: MonthlyClosingRecord) => void;
  onUpdateShoppbud: (tracker: ShoppbudTracker) => void;
  onAddRevenueEntry: (competencia: string, amount: number, label: string) => void;
  onOpenSyncModal: () => void;
}

function parseSignedBRL(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const isNeg = trimmed.startsWith('-');
  const val = parseBRL(trimmed.replace(/^[+-]\s*/, ''));
  return isNeg ? -val : val;
}

function formatInputFromNumber(n: number): string {
  return n > 0 ? n.toFixed(2).replace('.', ',') : '';
}

export function ReceitasFechamentoTab({
  db,
  displayMode = 'auto',
  selectedCompetencia,
  onChangeCompetencia,
  theme,
  hideValues,
  closingSyncState,
  onSaveClosing,
  onUpdateShoppbud,
  onAddRevenueEntry,
  onOpenSyncModal,
}: ReceitasFechamentoTabProps) {
  const existing = db.monthlyClosings[selectedCompetencia];
  const existingShoppbud = db.shoppbudByMonth?.[selectedCompetencia];
  const totals = useMemo(
    () => computeMonthTotals(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const shoppbudProj = useMemo(
    () => computeShoppbudProjection(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const [shoppbudSalesInput, setShoppbudSalesInput] = useState(() =>
    formatInputFromNumber(existingShoppbud?.accumulatedSales ?? 0)
  );
  const [shoppbudDayInput, setShoppbudDayInput] = useState(() =>
    String(existingShoppbud?.updatedUntilDay ?? new Date().getDate())
  );
  const [shoppbudMarginInput, setShoppbudMarginInput] = useState(() =>
    String(existingShoppbud?.safetyMarginPct ?? 10)
  );
  const [manualCeilingInput, setManualCeilingInput] = useState(() =>
    existingShoppbud?.manualBudgetLimit !== null &&
    existingShoppbud?.manualBudgetLimit !== undefined
      ? formatInputFromNumber(existingShoppbud.manualBudgetLimit)
      : ''
  );
  const [quickTransferAmount, setQuickTransferAmount] = useState('');
  const [quickTransferLabel, setQuickTransferLabel] = useState('');

  const effectiveRecoveries = useMemo(
    () => getEffectiveZeuRecoveries(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const pendingRecoveries = useMemo(() => getPendingZeuRecoveries(db), [db]);

  const loggedRecoverySum = useMemo(
    () => Number(effectiveRecoveries.reduce((acc, r) => acc + r.amount, 0).toFixed(2)),
    [effectiveRecoveries]
  );
  const pendingPortfolioSum = useMemo(
    () => Number(pendingRecoveries.reduce((acc, r) => acc + r.amount, 0).toFixed(2)),
    [pendingRecoveries]
  );

  // Cycle form state — re-initialized whenever selectedCompetencia changes
  const [salesCompetencia, setSalesCompetencia] = useState(
    () => existing?.salesCompetencia || addMonthsToCompetencia(selectedCompetencia, -1)
  );
  const [grossSalesInput, setGrossSalesInput] = useState(() =>
    formatInputFromNumber(existing?.grossSales ?? 0)
  );
  const [netReceivedInput, setNetReceivedInput] = useState(() =>
    formatInputFromNumber(existing !== undefined ? existing.netReceived : totals.faturamento)
  );
  const [expectedRetentionInput, setExpectedRetentionInput] = useState(() =>
    String(existing?.expectedRetentionPct ?? 18).replace('.', ',')
  );

  // Itemized "Outros recebimentos / transferências de cartões / acertos" (kept strictly separate from main InHouse transfer)
  const [otherReceipts, setOtherReceipts] = useState<CycleOtherReceipt[]>(
    () => existing?.otherReceipts ?? []
  );
  const [newOtherLabel, setNewOtherLabel] = useState('');
  const [newOtherAmount, setNewOtherAmount] = useState('');
  const [newOtherDate, setNewOtherDate] = useState(getTodayISO);

  const [extraRecoveryInput, setExtraRecoveryInput] = useState(() =>
    formatInputFromNumber(existing?.extraRecoveredByZeu ?? 0)
  );
  const [zeuMonitoringInput, setZeuMonitoringInput] = useState(() =>
    (existing?.zeuMonitoringAmount ?? totals.zeuMonitoringFixed).toFixed(2).replace('.', ',')
  );

  const [status, setStatus] = useState<ClosingStatus>(existing?.status ?? 'Aberto');
  const [confirmLockClose, setConfirmLockClose] = useState(false);
  const [notes, setNotes] = useState(existing?.notes ?? '');

  // Draft Simulator (never saved unless applied)
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [simRepasseDeltaInput, setSimRepasseDeltaInput] = useState('');
  const [simExtraBillsInput, setSimExtraBillsInput] = useState('');

  // Sync form fields when user switches month
  useEffect(() => {
    const rec = db.monthlyClosings[selectedCompetencia];
    const sp = db.shoppbudByMonth?.[selectedCompetencia];
    const monthTotals = computeMonthTotals(db, selectedCompetencia);
    setSalesCompetencia(rec?.salesCompetencia || addMonthsToCompetencia(selectedCompetencia, -1));
    setGrossSalesInput(formatInputFromNumber(rec?.grossSales ?? 0));
    setNetReceivedInput(
      formatInputFromNumber(rec !== undefined ? rec.netReceived : monthTotals.faturamento)
    );
    setExpectedRetentionInput(String(rec?.expectedRetentionPct ?? 18).replace('.', ','));
    setOtherReceipts(rec?.otherReceipts ?? []);
    setExtraRecoveryInput(formatInputFromNumber(rec?.extraRecoveredByZeu ?? 0));
    setZeuMonitoringInput(
      (rec?.zeuMonitoringAmount ?? monthTotals.zeuMonitoringFixed).toFixed(2).replace('.', ',')
    );
    setStatus(rec?.status ?? 'Aberto');
    setConfirmLockClose(false);
    setNotes(rec?.notes ?? '');
    setSimRepasseDeltaInput('');
    setSimExtraBillsInput('');
    setShoppbudSalesInput(formatInputFromNumber(sp?.accumulatedSales ?? 0));
    setShoppbudDayInput(String(sp?.updatedUntilDay ?? new Date().getDate()));
    setShoppbudMarginInput(String(sp?.safetyMarginPct ?? 10));
    setManualCeilingInput(
      sp?.manualBudgetLimit !== null && sp?.manualBudgetLimit !== undefined
        ? formatInputFromNumber(sp.manualBudgetLimit)
        : ''
    );
  }, [selectedCompetencia, db]);

  const handleSaveShoppbud = (useSuggestedAsManual = false) => {
    const accSales = Math.max(0, parseBRL(shoppbudSalesInput));
    const dayNum = Math.max(
      1,
      Math.min(31, Number.parseInt(shoppbudDayInput, 10) || new Date().getDate())
    );
    const marginPct = Math.max(0, Math.min(50, parseBRL(shoppbudMarginInput) || 0));
    const manualVal = useSuggestedAsManual
      ? null
      : manualCeilingInput.trim() !== ''
        ? Math.max(0, parseBRL(manualCeilingInput))
        : null;

    if (useSuggestedAsManual) {
      setManualCeilingInput('');
    }

    onUpdateShoppbud({
      competencia: selectedCompetencia,
      accumulatedSales: Number(accSales.toFixed(2)),
      updatedUntilDay: dayNum,
      safetyMarginPct: Number(marginPct.toFixed(2)),
      manualBudgetLimit: manualVal !== null ? Number(manualVal.toFixed(2)) : null,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleQuickAddTransfer = () => {
    const val = parseBRL(quickTransferAmount);
    if (val <= 0) return;
    onAddRevenueEntry(
      selectedCompetencia,
      val,
      quickTransferLabel.trim() || `Repasse InHouse (${formatCompetenciaShort(salesCompetencia)})`
    );
    setQuickTransferAmount('');
    setQuickTransferLabel('');
  };

  // 1. Venda Bruta × Transferência InHouse (Retenção / Custo Franquia)
  const grossSales = Number(Math.max(0, parseBRL(grossSalesInput)).toFixed(2));
  const netReceived = Number(Math.max(0, parseBRL(netReceivedInput)).toFixed(2));
  const expectedRetentionPct = Math.min(
    60,
    Math.max(0, Number(parseBRL(expectedRetentionInput).toFixed(2)) || 0)
  );

  const rawDiffBRL = grossSales > 0 ? Number((grossSales - netReceived).toFixed(2)) : 0;
  const franchiseCostBRL = grossSales > 0 ? Number(Math.max(0, rawDiffBRL).toFixed(2)) : 0;
  const franchiseCostPct =
    grossSales > 0 ? Number(((franchiseCostBRL / grossSales) * 100).toFixed(2)) : 0;

  let reconciliationAlert: {
    tone: 'ok' | 'warning' | 'danger';
    title: string;
    detail: string;
  } | null = null;

  if (grossSales > 0) {
    if (netReceived > grossSales) {
      reconciliationAlert = {
        tone: 'danger',
        title: 'Líquido recebido acima da venda bruta',
        detail: `Diferença de +${formatMoney(netReceived - grossSales, hideValues)}. Separe acertos extras no bloco "Outros recebimentos" abaixo.`,
      };
    } else if (netReceived === 0) {
      reconciliationAlert = {
        tone: 'danger',
        title: 'Repasse líquido InHouse ainda não informado',
        detail: 'Preencha o valor creditado no extrato bancário para apurar a retenção real.',
      };
    } else if (franchiseCostPct > expectedRetentionPct + 5) {
      reconciliationAlert = {
        tone: 'danger',
        title: 'Retenção acima da faixa ou repasse parcial',
        detail: `Apurado ${franchiseCostPct.toFixed(2).replace('.', ',')}% (referência ${expectedRetentionPct.toFixed(1).replace('.', ',')}% ±5%). Verifique se falta cair alguma transferência.`,
      };
    } else if (franchiseCostPct < Math.max(0, expectedRetentionPct - 6)) {
      reconciliationAlert = {
        tone: 'warning',
        title: 'Retenção abaixo da faixa esperada',
        detail: `Apurado ${franchiseCostPct.toFixed(2).replace('.', ',')}% vs. referência ${expectedRetentionPct.toFixed(1).replace('.', ',')}%. Confira se todas as taxas da franquia já foram descontadas.`,
      };
    } else {
      reconciliationAlert = {
        tone: 'ok',
        title: 'Repasse InHouse conciliado dentro da faixa',
        detail: `Retenção de ${franchiseCostPct.toFixed(2).replace('.', ',')}% compatível com a referência (${expectedRetentionPct.toFixed(1).replace('.', ',')}% ±5%).`,
      };
    }
  }

  // 2. Outros recebimentos / acertos (separado do repasse principal InHouse)
  const otherReceiptsTotal = useMemo(
    () => Number(otherReceipts.reduce((acc, item) => acc + item.amount, 0).toFixed(2)),
    [otherReceipts]
  );

  const handleAddOtherReceipt = () => {
    const val = parseBRL(newOtherAmount);
    if (val <= 0) return;
    const label = newOtherLabel.trim() || 'Transferência / acerto do ciclo';
    setOtherReceipts((prev) => [
      ...prev,
      {
        id: generateId('OTR'),
        label,
        amount: Number(val.toFixed(2)),
        date: newOtherDate || getTodayISO(),
      },
    ]);
    setNewOtherLabel('');
    setNewOtherAmount('');
  };

  const handleRemoveOtherReceipt = (id: string) => {
    setOtherReceipts((prev) => prev.filter((item) => item.id !== id));
  };

  // 3. Recuperação Zeu (20% Comissão / 50% Reposição / 30% Sobra)
  const extraRecovery = Number(Math.max(0, parseBRL(extraRecoveryInput)).toFixed(2));
  const totalRecoveredByZeu = Number((loggedRecoverySum + extraRecovery).toFixed(2));
  const zeuMonitoringAmount = Number(Math.max(0, parseBRL(zeuMonitoringInput)).toFixed(2));
  const split = computeZeuRecoverySplit(totalRecoveredByZeu);
  const zeuNetCash80 = Number((split.restock50 + split.surplus30).toFixed(2));
  const totalZeuToPay = Number((zeuMonitoringAmount + split.zeuCommission20).toFixed(2));

  // 4. Lado a lado: Total Recebido no Ciclo vs. Total de Contas / Faturas / Fixos / Combustível
  const totalReceivedCycle = Number(
    (netReceived + otherReceiptsTotal + zeuNetCash80).toFixed(2)
  );

  const totalBillsFixed = totals.fixosOutrosTotal;
  const totalCards = totals.totalCartoes;
  const fuelTotal = totals.combustivelTotal;
  const totalOutflows = Number(
    (totalBillsFixed + totalCards + fuelTotal + zeuMonitoringAmount).toFixed(2)
  );

  const paidPct =
    totalOutflows > 0 ? Math.min(100, Math.round((totals.totalPago / totalOutflows) * 100)) : 0;

  // 5. Lucro Líquido + Pró-labore Evandro (30%)
  const netProfit = Number((totalReceivedCycle - totalOutflows).toFixed(2));
  const evandroProLabore30 =
    netProfit > 0 ? Number((netProfit * 0.3).toFixed(2)) : 0;
  const storeReserve70 =
    netProfit > 0 ? Number((netProfit - evandroProLabore30).toFixed(2)) : netProfit;

  // 6. Simulador de Fechamento (Rascunho)
  const simRepasseDelta = parseSignedBRL(simRepasseDeltaInput);
  const simExtraBills = parseSignedBRL(simExtraBillsInput);
  const simNetReceived = Number(Math.max(0, netReceived + simRepasseDelta).toFixed(2));
  const simOutflows = Number(Math.max(0, totalOutflows + simExtraBills).toFixed(2));
  const simProfit = Number(
    (simNetReceived + otherReceiptsTotal + zeuNetCash80 - simOutflows).toFixed(2)
  );
  const simEvandro30 = simProfit > 0 ? Number((simProfit * 0.3).toFixed(2)) : 0;

  const isLockBlocked = status === 'Fechado' && !confirmLockClose;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isLockBlocked) return;

    const record: MonthlyClosingRecord = {
      competencia: selectedCompetencia,
      salesCompetencia,
      grossSales,
      netReceived,
      franchiseCostBRL,
      franchiseCostPct,
      expectedRetentionPct,
      otherReceipts,
      otherReceiptsTotal,
      extraRecoveredByZeu: extraRecovery,
      totalRecoveredByZeu,
      zeuCommission20: split.zeuCommission20,
      restock50: split.restock50,
      surplus30: split.surplus30,
      zeuMonitoringAmount,
      totalBillsFixed,
      totalCards,
      evandroCardFuel: totals.evandroFuelTotal,
      evandroCardSporadic: totals.evandroSporadicTotal,
      fuelTotal,
      netProfit,
      evandroProLabore30,
      status,
      notes: notes.trim() || undefined,
      closedAt: new Date().toISOString(),
    };
    onSaveClosing(record);
    setConfirmLockClose(false);
  };

  return (
    <div className="space-y-6">
      {/* Top Cycle Navigator + Background Sync Indicator */}
      <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center justify-between sm:justify-start gap-2">
          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
            className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#0B0F17] transition-colors"
            aria-label="Ciclo anterior"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <div className="text-center sm:text-left px-2">
            <div className="flex items-center justify-center sm:justify-start gap-2">
              <Calculator className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
              <h1 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC] capitalize">
                Fechamento de {formatCompetenciaLong(selectedCompetencia)}
              </h1>
            </div>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Ciclo de receitas: Vendas de{' '}
              <span className="font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                {formatCompetenciaShort(salesCompetencia)}
              </span>{' '}
              → Contas de{' '}
              <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                {formatCompetenciaShort(selectedCompetencia)}
              </span>
            </p>
          </div>

          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, 1))}
            className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#0B0F17] transition-colors"
            aria-label="Próximo ciclo"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        {/* Non-blocking Background Sync Status */}
        <div className="flex items-center justify-between sm:justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-[#E2E8F0] dark:border-[#243044]">
          {closingSyncState === 'syncing' && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Enviando para Fechamento_Mensal...</span>
            </span>
          )}
          {closingSyncState === 'synced' && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#047857] dark:text-[#10B981]">
              <CloudCheck className="w-4 h-4" />
              <span>Fechamento_Mensal atualizado</span>
            </span>
          )}
          {closingSyncState === 'offline' && (
            <button
              type="button"
              onClick={onOpenSyncModal}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B45309] dark:text-[#F59E0B] hover:underline"
            >
              <CloudOff className="w-3.5 h-3.5" />
              <span>Salvo localmente · Sincronizar com planilha</span>
            </button>
          )}
          {closingSyncState === 'idle' && existing && (
            <span className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Último registro: {formatISOToBR(existing.closedAt.slice(0, 10))}
            </span>
          )}
        </div>
      </div>

      {/* ACOMPANHAMENTO PARCIAL SHOPPBUD & TETO DE COMPRAS EVANDRO (EXCLUSIVO MASTER) */}
      <section className="bg-white dark:bg-[#141B29] border border-[#0057B8]/30 dark:border-[#3B82F6]/30 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Acompanhamento Parcial (Shoppbud) & Teto de Compras do Mês
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Projeta venda bruta e líquido esperado pela retenção média histórica (
              {shoppbudProj.historicalRetentionPct.toFixed(1).replace('.', ',')}%) e define o teto
              visível para Evandro sem expor faturamento ou lucro.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleSaveShoppbud(false)}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Salvar projeção & teto</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Shoppbud Inputs */}
          <div className="lg:col-span-6 space-y-3">
            <div className="grid grid-cols-12 gap-2.5">
              <div className="col-span-7">
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                  Vendas acumuladas (Shoppbud) (R$)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={shoppbudSalesInput}
                  onChange={(e) => setShoppbudSalesInput(e.target.value)}
                  placeholder="0,00"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base sm:text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
              <div className="col-span-5">
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                  Até o dia (1–{shoppbudProj.daysInSalesMonth})
                </label>
                <input
                  type="number"
                  min={1}
                  max={shoppbudProj.daysInSalesMonth}
                  value={shoppbudDayInput}
                  onChange={(e) => setShoppbudDayInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base sm:text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
            </div>

            {/* Live Shoppbud Projection KPIs */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
                <p className="text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Média diária
                </p>
                <p className="mt-0.5 text-sm font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(shoppbudProj.dailyAverage, hideValues)}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
                <p className="text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Bruta Projetada
                </p>
                <p className="mt-0.5 text-sm font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                  {formatMoney(shoppbudProj.projectedGrossSales, hideValues)}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
                <p className="text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Líquido Projetado
                </p>
                <p className="mt-0.5 text-sm font-bold num-value text-[#047857] dark:text-[#10B981]">
                  {formatMoney(shoppbudProj.projectedNetReceived, hideValues)}
                </p>
              </div>
            </div>

            {/* + Somar entrada rápida (transferências já recebidas) */}
            <div className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-2">
              <p className="text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                + Somar entrada / transferência recebida ({formatMoney(totals.faturamento, hideValues)}{' '}
                no ciclo)
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Valor R$"
                  value={quickTransferAmount}
                  onChange={(e) => setQuickTransferAmount(e.target.value)}
                  className="sm:w-32 min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-base sm:text-xs font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
                <input
                  type="text"
                  placeholder="Descrição (ex: Repasse InHouse #1)"
                  value={quickTransferLabel}
                  onChange={(e) => setQuickTransferLabel(e.target.value)}
                  className="flex-1 min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-base sm:text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                />
                <button
                  type="button"
                  onClick={handleQuickAddTransfer}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center justify-center gap-1 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Somar entrada</span>
                </button>
              </div>
            </div>
          </div>

          {/* Teto de Compras do Mês (Evandro) */}
          <div className="lg:col-span-6 p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Teto de Compras do Mês (visível para Evandro)
              </p>
              <button
                type="button"
                onClick={() => handleSaveShoppbud(true)}
                className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
              >
                Usar sugestão automática
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                  Teto manual (opcional, R$)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={manualCeilingInput}
                  onChange={(e) => setManualCeilingInput(e.target.value)}
                  placeholder={
                    shoppbudProj.suggestedCeiling > 0
                      ? shoppbudProj.suggestedCeiling.toFixed(2).replace('.', ',')
                      : 'Automático'
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-base sm:text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                  Margem segurança (%)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={shoppbudMarginInput}
                  onChange={(e) => setShoppbudMarginInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-base sm:text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
            </div>

            <div className="space-y-1 text-[11px] num-value text-[#475569] dark:text-[#94A3B8] pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
              <div className="flex justify-between">
                <span>Sugestão (Líquido − Fixos/Comb./Parc. − Margem)</span>
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(shoppbudProj.suggestedCeiling, hideValues)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span>Teto ativo · Já usado · Disponível</span>
                <strong
                  className={
                    shoppbudProj.remainingToBuy >= 0
                      ? 'text-[#047857] dark:text-[#10B981]'
                      : 'text-[#B91C1C] dark:text-[#EF4444]'
                  }
                >
                  {formatMoney(shoppbudProj.effectiveCeiling, hideValues)} ·{' '}
                  {formatMoney(shoppbudProj.usedPurchasesThisMonth, hideValues)} ·{' '}
                  {formatMoney(shoppbudProj.remainingToBuy, hideValues)}
                </strong>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Structured Form + Side-by-Side Cycle Summary */}
      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN (7 cols): Organized Cycle Receipts Form */}
        <div className="lg:col-span-7 space-y-5">
          {/* Block 1: Venda Bruta, Transferência InHouse & Retenção Franquia */}
          <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  1. Receitas do Ciclo & Repasse InHouse
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                  Conferência da venda bruta frente à transferência líquida recebida no extrato
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="cycle-sales-comp"
                  className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]"
                >
                  Vendas ref.:
                </label>
                <input
                  id="cycle-sales-comp"
                  type="month"
                  value={salesCompetencia}
                  onChange={(e) => setSalesCompetencia(e.target.value)}
                  className="h-9 px-2.5 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="cycle-gross"
                  className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5"
                >
                  Venda Bruta do período (R$)
                </label>
                <input
                  id="cycle-gross"
                  type="text"
                  inputMode="decimal"
                  value={grossSalesInput}
                  onChange={(e) => setGrossSalesInput(e.target.value)}
                  placeholder="0,00"
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:border-[#0057B8] dark:focus:border-[#3B82F6]"
                />
              </div>

              <div>
                <label
                  htmlFor="cycle-net"
                  className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5"
                >
                  Líquido Recebido / Transferência InHouse (R$)
                </label>
                <input
                  id="cycle-net"
                  type="text"
                  inputMode="decimal"
                  value={netReceivedInput}
                  onChange={(e) => setNetReceivedInput(e.target.value)}
                  placeholder="0,00"
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-semibold num-value text-[#047857] dark:text-[#10B981] focus:outline-none focus:border-[#0057B8] dark:focus:border-[#3B82F6]"
                />
                {totals.faturamento > 0 && Math.abs(totals.faturamento - netReceived) > 0.01 && (
                  <button
                    type="button"
                    onClick={() => setNetReceivedInput(formatInputFromNumber(totals.faturamento))}
                    className="mt-1 text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                  >
                    Usar entradas do Resumo ({formatMoney(totals.faturamento, hideValues)})
                  </button>
                )}
              </div>
            </div>

            {/* Auto-calculated Retention / Franchise Cost Strip */}
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                  Retenção / Custo Franquia & Taxas (Bruto − Líquido)
                </p>
                <div className="mt-1 flex items-baseline gap-2.5 num-value">
                  <span className="text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(franchiseCostBRL, hideValues)}
                  </span>
                  <span className="text-sm font-semibold text-[#B45309] dark:text-[#F59E0B]">
                    {hideValues ? '•••' : `${franchiseCostPct.toFixed(2).replace('.', ',')}%`}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor="cycle-expected-ret"
                  className="text-[11px] font-medium text-[#475569] dark:text-[#94A3B8]"
                >
                  Faixa ref. (%)
                </label>
                <input
                  id="cycle-expected-ret"
                  type="text"
                  inputMode="decimal"
                  value={expectedRetentionInput}
                  onChange={(e) => setExpectedRetentionInput(e.target.value)}
                  className="w-16 h-9 px-2 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-right num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
            </div>

            {reconciliationAlert && (
              <div
                className={`rounded-xl p-3 border text-xs flex items-start gap-2.5 ${
                  reconciliationAlert.tone === 'ok'
                    ? 'bg-[#047857]/8 dark:bg-[#10B981]/10 border-[#047857]/30 dark:border-[#10B981]/30 text-[#047857] dark:text-[#10B981]'
                    : reconciliationAlert.tone === 'warning'
                      ? 'bg-[#B45309]/8 dark:bg-[#F59E0B]/10 border-[#B45309]/30 dark:border-[#F59E0B]/30 text-[#B45309] dark:text-[#F59E0B]'
                      : 'bg-[#B91C1C]/8 dark:bg-[#EF4444]/10 border-[#B91C1C]/30 dark:border-[#EF4444]/30 text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              >
                {reconciliationAlert.tone === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="font-bold">{reconciliationAlert.title}</p>
                  <p className="opacity-90 mt-0.5">{reconciliationAlert.detail}</p>
                </div>
              </div>
            )}
          </section>

          {/* Block 2: Outros Recebimentos / Transferências de Cartões / Acertos (Separado do Repasse Principal) */}
          <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  2. Outros Recebimentos & Acertos do Ciclo
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                  Opcional · Transferências de cartões, estornos ou acertos separados do repasse InHouse
                </p>
              </div>
              <span className="text-sm font-semibold num-value text-[#047857] dark:text-[#10B981] whitespace-nowrap">
                {formatMoney(otherReceiptsTotal, hideValues)}
              </span>
            </div>

            {otherReceipts.length > 0 && (
              <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#E2E8F0] dark:border-[#243044] rounded-xl overflow-hidden">
                {otherReceipts.map((item) => (
                  <li
                    key={item.id}
                    className="px-3.5 py-2.5 bg-[#F4F6F8]/60 dark:bg-[#0B0F17]/60 flex items-center justify-between gap-3 text-xs sm:text-sm"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {item.label}
                      </p>
                      <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                        {formatISOToBR(item.date)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-semibold num-value text-[#047857] dark:text-[#10B981]">
                        +{formatMoney(item.amount, hideValues)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveOtherReceipt(item.id)}
                        className="p-1.5 rounded-lg text-[#475569] hover:text-[#B91C1C] dark:text-[#94A3B8] dark:hover:text-[#EF4444] transition-colors"
                        aria-label={`Remover ${item.label}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-5">
                <label
                  htmlFor="other-rec-label"
                  className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1"
                >
                  Descrição do acerto / transferência
                </label>
                <input
                  id="other-rec-label"
                  type="text"
                  value={newOtherLabel}
                  onChange={(e) => setNewOtherLabel(e.target.value)}
                  placeholder="Ex.: Transferência cartão / acerto Pix"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
              <div className="sm:col-span-3">
                <label
                  htmlFor="other-rec-amount"
                  className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1"
                >
                  Valor (R$)
                </label>
                <input
                  id="other-rec-amount"
                  type="text"
                  inputMode="decimal"
                  value={newOtherAmount}
                  onChange={(e) => setNewOtherAmount(e.target.value)}
                  placeholder="0,00"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base sm:text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="other-rec-date"
                  className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1"
                >
                  Data
                </label>
                <input
                  id="other-rec-date"
                  type="date"
                  value={newOtherDate}
                  onChange={(e) => setNewOtherDate(e.target.value)}
                  className="w-full min-h-[42px] px-2 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="button"
                  onClick={handleAddOtherReceipt}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#0057B8]/10 hover:bg-[#0057B8]/15 dark:bg-[#3B82F6]/15 dark:hover:bg-[#3B82F6]/25 text-[#0057B8] dark:text-[#3B82F6] text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Incluir</span>
                </button>
              </div>
            </div>
          </section>

          {/* Block 3: Recuperação Zeu (20% / 50% / 30%) & Monitoramento */}
          <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  3. Recuperação Zeu (20% / 50% / 30%) & Monitoramento
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                  Apenas valores efetivamente recuperados entram no rateio do ciclo
                </p>
              </div>
              {pendingPortfolioSum > 0 && (
                <span className="text-[11px] font-semibold text-[#B45309] dark:text-[#F59E0B] num-value">
                  Carteira pendente: {formatMoney(pendingPortfolioSum, hideValues)} ({pendingRecoveries.length})
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="cycle-extra-zeu"
                  className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5"
                >
                  Recuperação Zeu adicional no ciclo (R$)
                </label>
                <input
                  id="cycle-extra-zeu"
                  type="text"
                  inputMode="decimal"
                  value={extraRecoveryInput}
                  onChange={(e) => setExtraRecoveryInput(e.target.value)}
                  placeholder="0,00"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
                <p className="mt-1 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                  Lançado no mês: {formatMoney(loggedRecoverySum, hideValues)} · Total no rateio:{' '}
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(totalRecoveredByZeu, hideValues)}
                  </strong>
                </p>
              </div>

              <div>
                <label
                  htmlFor="cycle-zeu-fixed"
                  className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5"
                >
                  Pró-labore Zeu Fixo / Monitoramento (R$)
                </label>
                <input
                  id="cycle-zeu-fixed"
                  type="text"
                  inputMode="decimal"
                  value={zeuMonitoringInput}
                  onChange={(e) => setZeuMonitoringInput(e.target.value)}
                  placeholder="100,00"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
                <p className="mt-1 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                  Total a pagar ao Zeu (Fixo + 20%):{' '}
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(totalZeuToPay, hideValues)}
                  </strong>
                </p>
              </div>
            </div>

            {/* Automatic 20% / 50% / 30% Split Grid */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
                <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Comissão Zeu (20%)
                </p>
                <p className="mt-1 text-sm sm:text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(split.zeuCommission20, hideValues)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
                <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Reposição (50%)
                </p>
                <p className="mt-1 text-sm sm:text-base font-bold num-value text-[#047857] dark:text-[#10B981]">
                  {formatMoney(split.restock50, hideValues)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
                <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Sobra Loja (30%)
                </p>
                <p className="mt-1 text-sm sm:text-base font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                  {formatMoney(split.surplus30, hideValues)}
                </p>
              </div>
            </div>
          </section>

          {/* Block 4: Observações, Simulador (Rascunho) & Status de Fechamento */}
          <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                4. Conferência, Status & Gravação
              </h2>
              <button
                type="button"
                onClick={() => setSimulatorOpen((v) => !v)}
                className="min-h-[36px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:bg-[#F4F6F8] dark:hover:bg-[#0B0F17] inline-flex items-center gap-1.5 transition-colors"
              >
                <FlaskConical className="w-3.5 h-3.5" />
                <span>{simulatorOpen ? 'Ocultar simulador' : 'Simular cenários (rascunho)'}</span>
              </button>
            </div>

            {simulatorOpen && (
              <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#0057B8]/30 dark:border-[#3B82F6]/30 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[#0057B8] dark:text-[#3B82F6]">
                    Simulador de Fechamento (não altera o registro oficial)
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSimRepasseDeltaInput('');
                      setSimExtraBillsInput('');
                    }}
                    className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] inline-flex items-center gap-1 hover:underline"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Limpar
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="sim-repasse-delta"
                      className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1"
                    >
                      Ajuste no repasse (+ ou − R$)
                    </label>
                    <input
                      id="sim-repasse-delta"
                      type="text"
                      inputMode="decimal"
                      value={simRepasseDeltaInput}
                      onChange={(e) => setSimRepasseDeltaInput(e.target.value)}
                      placeholder="Ex.: +500,00 ou -200,00"
                      className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold num-value"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="sim-bills-delta"
                      className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1"
                    >
                      Ajuste nas contas (+ ou − R$)
                    </label>
                    <input
                      id="sim-bills-delta"
                      type="text"
                      inputMode="decimal"
                      value={simExtraBillsInput}
                      onChange={(e) => setSimExtraBillsInput(e.target.value)}
                      placeholder="Ex.: +300,00"
                      className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold num-value"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#E2E8F0] dark:border-[#243044] text-xs">
                  <div>
                    <span className="text-[#475569] dark:text-[#94A3B8]">Lucro Simulado</span>
                    <p
                      className={`text-base font-bold num-value ${
                        simProfit >= 0
                          ? 'text-[#047857] dark:text-[#10B981]'
                          : 'text-[#B91C1C] dark:text-[#EF4444]'
                      }`}
                    >
                      {formatMoney(simProfit, hideValues)}
                    </p>
                  </div>
                  <div>
                    <span className="text-[#475569] dark:text-[#94A3B8]">Evandro 30% Simulado</span>
                    <p className="text-base font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                      {formatMoney(simEvandro30, hideValues)}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="cycle-notes"
                className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5"
              >
                Observações do fechamento
              </label>
              <textarea
                id="cycle-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ex.: Repasse conferido com extrato Itaú; faturas Atacadão e Inter pagas integralmente."
                className="w-full p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] resize-none focus:outline-none focus:border-[#0057B8] dark:focus:border-[#3B82F6]"
              />
            </div>

            {/* 3-State Status Selector */}
            <div className="space-y-2.5">
              <span className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Status do ciclo
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'Aberto', label: 'Aberto', icon: Clock },
                    { id: 'Conferido', label: 'Conferido', icon: ClipboardCheck },
                    { id: 'Fechado', label: 'Fechado', icon: Lock },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = status === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setStatus(item.id);
                        if (item.id !== 'Fechado') setConfirmLockClose(false);
                      }}
                      className={`min-h-[44px] px-3 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                        active
                          ? item.id === 'Fechado'
                            ? 'bg-[#047857] dark:bg-[#10B981] border-[#047857] dark:border-[#10B981] text-white dark:text-[#0B0F17]'
                            : item.id === 'Conferido'
                              ? 'bg-[#0057B8] dark:bg-[#3B82F6] border-[#0057B8] dark:border-[#3B82F6] text-white'
                              : 'bg-[#B45309] dark:bg-[#F59E0B] border-[#B45309] dark:border-[#F59E0B] text-white dark:text-[#0B0F17]'
                          : 'bg-[#F4F6F8] dark:bg-[#0B0F17] border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {status === 'Fechado' && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#047857]/8 dark:bg-[#10B981]/10 border border-[#047857]/30 dark:border-[#10B981]/30 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmLockClose}
                    onChange={(e) => setConfirmLockClose(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#047857]"
                  />
                  <span className="text-xs text-[#0F172A] dark:text-[#F8FAFC] leading-relaxed">
                    <strong>Confirmar encerramento do mês:</strong> conferi a venda bruta, o
                    repasse líquido, os cartões e contas para registrar o resultado oficial e o
                    pró-labore Evandro (30%).
                  </span>
                </label>
              )}
            </div>

            <button
              type="submit"
              disabled={isLockBlocked}
              className="w-full min-h-[48px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Save className="w-4 h-4" />
              <span>
                {status === 'Fechado'
                  ? `Salvar e Fechar ${formatCompetenciaShort(selectedCompetencia)}`
                  : `Salvar Receitas & Fechamento (${status})`}
              </span>
            </button>
          </section>
        </div>

        {/* RIGHT COLUMN (5 cols): Side-by-Side Cycle Audit Summary */}
        <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-[72px]">
          {/* Side-by-Side Comparison Card: Total Recebido vs. Total de Contas */}
          <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 space-y-4">
            <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Resumo Lado a Lado do Ciclo
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-3">
              {/* Total Recebido no Ciclo */}
              <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#047857] dark:text-[#10B981]">
                  Total Recebido no Ciclo
                </p>
                <p className="text-xl font-bold num-value text-[#047857] dark:text-[#10B981]">
                  {formatMoney(totalReceivedCycle, hideValues)}
                </p>
                <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1 text-xs num-value text-[#475569] dark:text-[#94A3B8]">
                  <div className="flex justify-between gap-2">
                    <span>Repasse InHouse</span>
                    <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(netReceived, hideValues)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Outros recebimentos</span>
                    <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(otherReceiptsTotal, hideValues)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Recup. Zeu (80%)</span>
                    <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(zeuNetCash80, hideValues)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Total de Contas / Faturas / Fixos / Combustível */}
              <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#B45309] dark:text-[#F59E0B]">
                  Total de Contas do Ciclo
                </p>
                <p className="text-xl font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(totalOutflows, hideValues)}
                </p>
                <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1 text-xs num-value text-[#475569] dark:text-[#94A3B8]">
                  <div className="flex justify-between gap-2">
                    <span>Cartões (3)</span>
                    <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(totalCards, hideValues)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Boletos / Fixos</span>
                    <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(totalBillsFixed, hideValues)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Combustível + Zeu Fixo</span>
                    <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(fuelTotal + zeuMonitoringAmount, hideValues)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Pago vs. Pendente Indicator */}
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  Andamento dos pagamentos
                </span>
                <span className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {paidPct}% pago
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-[#E2E8F0] dark:bg-[#243044] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#047857] dark:bg-[#10B981] transition-all"
                  style={{ width: `${paidPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-xs num-value pt-0.5">
                <span className="text-[#047857] dark:text-[#10B981] font-semibold">
                  Pago: {formatMoney(totals.totalPago, hideValues)}
                </span>
                <span className="text-[#B45309] dark:text-[#F59E0B] font-semibold">
                  Pendente: {formatMoney(totals.faltaPagar, hideValues)}
                </span>
              </div>
            </div>
          </section>

          {/* Final Result Card: Lucro Líquido + Pró-labore Evandro (30%) */}
          <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Resultado Líquido & Divisão (Master)
              </h3>
              <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Exclusivo Master
              </span>
            </div>

            <div className="p-4 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
              <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Lucro Líquido do Ciclo
              </p>
              <p
                className={`mt-1 text-2xl sm:text-3xl font-bold num-value ${
                  netProfit >= 0
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              >
                {formatMoney(netProfit, hideValues)}
              </p>
              {netProfit < 0 && (
                <p className="mt-1.5 text-xs text-[#B91C1C] dark:text-[#EF4444] inline-flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                  <span>Ciclo negativo — Pró-labore Evandro (30%) zerado automaticamente.</span>
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 border border-[#0057B8]/25 dark:border-[#3B82F6]/30">
                <p className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                  Pró-labore Evandro (30%)
                </p>
                <p className="mt-1 text-lg font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                  {formatMoney(evandroProLabore30, hideValues)}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
                <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Saldo Loja / Reserva (70%)
                </p>
                <p className="mt-1 text-lg font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(storeReserve70, hideValues)}
                </p>
              </div>
            </div>

            {/* Cartão Evandro Breakdown Note */}
            <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] text-[11px] text-[#475569] dark:text-[#94A3B8] space-y-1 num-value">
              <div className="flex justify-between">
                <span>Atacadão + Inter</span>
                <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(totals.mainCardsTotal, hideValues)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Cartão Evandro (Combustível + Esporádicas)</span>
                <span className="font-medium text-[#0284C7] dark:text-[#38BDF8]">
                  {formatMoney(totals.evandroCardTotal, hideValues)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Repasse total ao Zeu (Fixo + 20% recup.)</span>
                <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(totalZeuToPay, hideValues)}
                </span>
              </div>
            </div>
          </section>
        </div>
      </form>

      {/* Historical Evolution Dashboard right below for immediate performance evaluation */}
      <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
        <StoreEvolutionPanel
          db={db}
          theme={theme}
          hideValues={hideValues}
          selectedCompetencia={selectedCompetencia}
          displayMode={displayMode}
          onSelectCompetencia={onChangeCompetencia}
        />
      </div>
    </div>
  );
}
