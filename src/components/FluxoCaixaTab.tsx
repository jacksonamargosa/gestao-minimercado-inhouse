import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Info,
  Landmark,
  LineChart as LineChartIcon,
  Lock,
  Pencil,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  INTER_TRANSFER_ORIGINS,
  PALETTE,
  type CashflowCheckpoint,
  type InterTransferEntry,
  type InterTransferOrigin,
  type LocalFinanceDB,
  type MainTab,
  type ShoppbudTracker,
  type UserRole,
} from '../types/finance';
import {
  buildSelectableCycles,
  computeInterCashSummary,
  computeMasterEvolutionSeries,
  computeMonthTotals,
  computeNextCycleOperationalSummary,
  computeRestockCeilingSummary,
  computeZeuRecoverySplit,
  createCashflowCheckpoint,
  createInterTransferEntry,
  getCheckpointsForCompetencia,
  isCycleCloseWindowOpen,
  isCycleLocked,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompactBRL,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getTodayISO,
  parseBRL,
} from '../utils/format';
import type { ThemeMode } from '../hooks/useTheme';

interface FluxoCaixaTabProps {
  db: LocalFinanceDB;
  effectiveRole: UserRole;
  currentUserEmail: string;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  theme: ThemeMode;
  hideValues: boolean;
  onAddCheckpoint: (checkpoint: CashflowCheckpoint) => void;
  onDeleteCheckpoint: (checkpointId: string) => void;
  onRequestAddInterTransfer: (entry: InterTransferEntry) => void;
  onUpdateInterTransfer: (entry: InterTransferEntry) => void;
  onDeleteInterTransfer: (transferId: string) => void;
  onUpdateShoppbud: (tracker: ShoppbudTracker) => void;
  onNavigateTab: (tab: MainTab) => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

function formatDateTimeBR(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} às ${hh}:${min}`;
}

export function FluxoCaixaTab({
  db,
  effectiveRole,
  currentUserEmail,
  selectedCompetencia,
  onChangeCompetencia,
  theme,
  hideValues,
  onAddCheckpoint,
  onDeleteCheckpoint,
  onRequestAddInterTransfer,
  onUpdateInterTransfer,
  onDeleteInterTransfer,
  onUpdateShoppbud,
  onNavigateTab,
  onNotify,
}: FluxoCaixaTabProps) {
  const isMaster = effectiveRole === 'master';
  const colors = theme === 'dark' ? PALETTE.dark : PALETTE.light;

  const summary = useMemo(
    () => computeRestockCeilingSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const interSummary = useMemo(
    () => computeInterCashSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const monthTotals = useMemo(
    () => computeMonthTotals(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const checkpoints = useMemo(
    () => getCheckpointsForCompetencia(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const evolutionSeries = useMemo(
    () => (isMaster ? computeMasterEvolutionSeries(db, selectedCompetencia, 6) : []),
    [db, selectedCompetencia, isMaster]
  );

  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const closeWindowOpen = useMemo(
    () => isCycleCloseWindowOpen(selectedCompetencia),
    [selectedCompetencia]
  );

  const selectableCycles = useMemo(
    () => buildSelectableCycles(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const nextCycleOps = useMemo(
    () => computeNextCycleOperationalSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  // Checkpoint Modal State (Master-only)
  const [cpModalOpen, setCpModalOpen] = useState(false);
  const [cpCompetencia, setCpCompetencia] = useState(selectedCompetencia);
  const [cpDate, setCpDate] = useState(getTodayISO());
  const [cpCycleMismatchConfirmed, setCpCycleMismatchConfirmed] = useState(false);
  const [grossInput, setGrossInput] = useState('');
  const [availInput, setAvailInput] = useState('');
  const [pagbankInput, setPagbankInput] = useState('');

  // Inter Transfer Modal State (Master-only: Add or Edit)
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [editingTransferId, setEditingTransferId] = useState<string | null>(null);
  const [trfDate, setTrfDate] = useState(getTodayISO());
  const [trfOrigin, setTrfOrigin] = useState<InterTransferOrigin>('PagBank -> Inter');
  const [trfAmount, setTrfAmount] = useState('');
  const [trfCompetencia, setTrfCompetencia] = useState(selectedCompetencia);
  const [trfCycleMismatchConfirmed, setTrfCycleMismatchConfirmed] = useState(false);
  const [trfNote, setTrfNote] = useState('');

  // Manual Ceiling Editor (Master-only)
  const [editingCeiling, setEditingCeiling] = useState(false);
  const [manualCeilingInput, setManualCeilingInput] = useState('');
  const [safetyMarginInput, setSafetyMarginInput] = useState('10');
  const [showLagTooltip, setShowLagTooltip] = useState(false);

  const cpDateComp = /^\d{4}-\d{2}/.test(cpDate) ? cpDate.slice(0, 7) : '';
  const cpDateDiffersFromCycle = Boolean(cpDateComp && cpDateComp !== cpCompetencia);
  const cpTargetLocked = isCycleLocked(db, cpCompetencia);

  const trfDateComp = /^\d{4}-\d{2}/.test(trfDate) ? trfDate.slice(0, 7) : '';
  const trfDateDiffersFromCycle = Boolean(trfDateComp && trfDateComp !== trfCompetencia);
  const trfTargetLocked = isCycleLocked(db, trfCompetencia);

  const openCheckpointModal = () => {
    const latest = summary.latestCheckpoint;
    setCpCompetencia(selectedCompetencia);
    setCpDate(getTodayISO());
    setCpCycleMismatchConfirmed(false);
    setGrossInput(latest ? latest.grossSalesShoppbud.toFixed(2).replace('.', ',') : '');
    setAvailInput(latest ? latest.availableShoppbud.toFixed(2).replace('.', ',') : '');
    setPagbankInput(latest ? latest.pagbankBalance.toFixed(2).replace('.', ',') : '');
    setCpModalOpen(true);
  };

  const handleSaveCheckpoint = (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-\d{2}$/.test(cpCompetencia)) {
      onNotify('Selecione um ciclo de competência válido.', 'warning');
      return;
    }
    if (isCycleLocked(db, cpCompetencia)) {
      onNotify(
        `O ciclo ${formatCompetenciaLong(cpCompetencia)} está travado. Selecione outro ciclo ou destrave no Fechamento.`,
        'warning'
      );
      return;
    }
    if (cpDateDiffersFromCycle && !cpCycleMismatchConfirmed) {
      onNotify(
        'Confirme o aviso de que a data pertence a outro ciclo antes de salvar o checkpoint.',
        'warning'
      );
      return;
    }
    const gross = parseBRL(grossInput);
    const avail = parseBRL(availInput);
    const pagbank = parseBRL(pagbankInput);
    if (gross <= 0 && avail <= 0 && pagbank <= 0) {
      onNotify('Informe pelo menos um valor válido para registrar o checkpoint.', 'warning');
      return;
    }
    const today = getTodayISO();
    const recordedAt =
      cpDate && cpDate !== today ? `${cpDate}T12:00:00.000Z` : new Date().toISOString();
    const cp = createCashflowCheckpoint({
      competencia: cpCompetencia,
      grossSalesShoppbud: gross,
      availableShoppbud: avail,
      pagbankBalance: pagbank,
      recordedAt,
      recordedBy: currentUserEmail,
    });
    onAddCheckpoint(cp);
    setCpModalOpen(false);
    onNotify(
      `Checkpoint Shoppbud registrado no ciclo ${formatCompetenciaLong(cpCompetencia)}.`
    );
  };

  const openNewTransferModal = (defaultOrigin: InterTransferOrigin = 'PagBank -> Inter') => {
    setEditingTransferId(null);
    setTrfOrigin(defaultOrigin);
    setTrfCompetencia(selectedCompetencia);
    setTrfCycleMismatchConfirmed(false);
    setTrfDate(
      defaultOrigin === 'Shoppbud -> Inter'
        ? `${selectedCompetencia}-01`
        : getTodayISO().slice(0, 7) === selectedCompetencia
          ? getTodayISO()
          : `${selectedCompetencia}-01`
    );
    setTrfAmount('');
    setTrfNote('');
    setTransferModalOpen(true);
  };

  const openEditTransferModal = (entry: InterTransferEntry) => {
    setEditingTransferId(entry.id);
    setTrfOrigin(entry.origin);
    setTrfCompetencia(entry.competencia);
    setTrfDate(entry.date);
    setTrfCycleMismatchConfirmed(false);
    setTrfAmount(entry.grossAmount.toFixed(2).replace('.', ','));
    setTrfNote(entry.note || '');
    setTransferModalOpen(true);
  };

  const handleSubmitTransfer = (e: FormEvent) => {
    e.preventDefault();
    const amount = parseBRL(trfAmount);
    if (amount <= 0) {
      onNotify('Informe um valor bruto maior que zero.', 'warning');
      return;
    }
    if (!/^\d{4}-\d{2}$/.test(trfCompetencia)) {
      onNotify('Informe um ciclo de competência válido (AAAA-MM).', 'warning');
      return;
    }
    if (isCycleLocked(db, trfCompetencia)) {
      onNotify(
        `O ciclo ${formatCompetenciaLong(trfCompetencia)} está travado. Selecione outro ciclo ou destrave no Fechamento.`,
        'warning'
      );
      return;
    }
    if (trfDateDiffersFromCycle && !trfCycleMismatchConfirmed) {
      onNotify(
        'Confirme o aviso de que a data pertence a outro ciclo antes de salvar a entrada.',
        'warning'
      );
      return;
    }
    const entry = createInterTransferEntry({
      id: editingTransferId || undefined,
      competencia: trfCompetencia,
      date: trfDate,
      origin: trfOrigin,
      grossAmount: amount,
      note: trfNote,
      createdBy: currentUserEmail,
    });

    setTransferModalOpen(false);
    if (editingTransferId) {
      onUpdateInterTransfer(entry);
    } else {
      onRequestAddInterTransfer(entry);
    }
  };

  const openCeilingEditor = () => {
    const existing = db.shoppbudByMonth?.[selectedCompetencia];
    setManualCeilingInput(
      existing?.manualBudgetLimit !== null && existing?.manualBudgetLimit !== undefined
        ? existing.manualBudgetLimit.toFixed(2).replace('.', ',')
        : ''
    );
    setSafetyMarginInput(String(existing?.safetyMarginPct ?? 10));
    setEditingCeiling(true);
  };

  const handleSaveCeiling = (e: FormEvent) => {
    e.preventDefault();
    const existing = db.shoppbudByMonth?.[selectedCompetencia];
    const manualVal = manualCeilingInput.trim() === '' ? null : parseBRL(manualCeilingInput);
    const marginVal = Math.max(0, Math.min(50, parseBRL(safetyMarginInput) || 10));
    onUpdateShoppbud({
      competencia: selectedCompetencia,
      accumulatedSales:
        existing?.accumulatedSales || summary.latestCheckpoint?.grossSalesShoppbud || 0,
      updatedUntilDay: existing?.updatedUntilDay || new Date().getDate(),
      manualBudgetLimit: manualVal,
      safetyMarginPct: marginVal,
      updatedAt: new Date().toISOString(),
    });
    setEditingCeiling(false);
    onNotify(
      manualVal !== null
        ? 'Teto manual de Compras de Reposição atualizado.'
        : 'Teto automático de Compras de Reposição reativado.'
    );
  };

  const progressWidthPct = summary.hasActiveCeiling
    ? Math.min(100, Math.max(0, summary.percentUsed))
    : 0;
  const progressBarClass = !summary.hasActiveCeiling
    ? 'bg-[#94A3B8] dark:bg-[#475569]'
    : summary.isExceeded
      ? 'bg-[#B91C1C] dark:bg-[#EF4444]'
      : summary.isWarning80
        ? 'bg-[#B45309] dark:bg-[#F59E0B]'
        : 'bg-[#047857] dark:bg-[#10B981]';

  // Preview values inside checkpoint modal (PURE Shoppbud retention: never mixes PagBank/Zeu!)
  const previewGross = parseBRL(grossInput);
  const previewAvail = parseBRL(availInput);
  const previewPagbank = parseBRL(pagbankInput);
  const previewNetCombined = Number((previewAvail + previewPagbank).toFixed(2));
  const previewShoppbudRetBRL = Number(Math.max(0, previewGross - previewAvail).toFixed(2));
  const previewShoppbudRetPct =
    previewGross > 0 ? Number(((1 - previewAvail / previewGross) * 100).toFixed(2)) : 0;

  // Live Zeu 50/20/30 preview inside transfer modal
  const previewTrfAmount = parseBRL(trfAmount);
  const previewZeuSplit = computeZeuRecoverySplit(previewTrfAmount);

  // ============================================================================
  // USUÁRIO (OPERACIONAL / EVANDRO) — VISÃO SIMPLIFICADA E ESTRITAMENTE RESTRITA
  // Nunca exibir faturamento bruto, margem, retenção, entradas Inter, lucro ou 70/30!
  // ============================================================================
  if (!isMaster) {
    const userChartData = [
      {
        name: 'Teto Ativo',
        valor: summary.tetoAtivo,
        fill: colors.accent,
      },
      {
        name: 'Consumido',
        valor: summary.consumidoReposicao,
        fill: !summary.hasActiveCeiling
          ? colors.muted
          : summary.isExceeded
            ? colors.negative
            : summary.isWarning80
              ? colors.warning
              : colors.positive,
      },
    ];

    return (
      <div className="space-y-4">
        {/* Month selector */}
        <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl px-3 py-2.5">
          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Mês anterior"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="text-center">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
              Teto de Reposição
            </p>
            <p className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {formatCompetenciaLong(selectedCompetencia)}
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

        {/* Main Teto de Compras de Reposição Card (ONLY allowed info for Usuário) */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Disponível para Compras de Reposição
              </p>
              {summary.hasActiveCeiling ? (
                <p
                  className={`text-3xl font-extrabold num-value mt-1 ${
                    summary.disponivelReposicao < 0
                      ? 'text-[#B91C1C] dark:text-[#EF4444]'
                      : 'text-[#047857] dark:text-[#10B981]'
                  }`}
                >
                  {formatMoney(summary.disponivelReposicao, hideValues)}
                </p>
              ) : (
                <p className="text-lg font-bold text-[#475569] dark:text-[#94A3B8] mt-1">
                  Aguardando checkpoint / teto
                </p>
              )}
            </div>
            <span
              className={`text-xs font-bold num-value ${
                !summary.hasActiveCeiling
                  ? 'text-[#475569] dark:text-[#94A3B8]'
                  : summary.isExceeded
                    ? 'text-[#B91C1C] dark:text-[#EF4444]'
                    : summary.isWarning80
                      ? 'text-[#B45309] dark:text-[#F59E0B]'
                      : 'text-[#047857] dark:text-[#10B981]'
              }`}
            >
              {summary.hasActiveCeiling ? `${summary.percentUsed}% usado` : 'Sem teto ativo'}
            </span>
          </div>

          <div className="w-full h-3 rounded-full bg-[#E2E8F0] dark:bg-[#243044] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${progressBarClass}`}
              style={{ width: `${progressWidthPct}%` }}
            />
          </div>

          {summary.hasActiveCeiling && summary.isWarning80 && (
            <div
              className={`p-3 rounded-xl flex items-start gap-2.5 text-xs font-semibold ${
                summary.isExceeded
                  ? 'bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5]'
                  : 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]'
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {summary.isExceeded
                  ? 'Atenção: o Teto de Compras de Reposição foi atingido ou ultrapassado neste ciclo.'
                  : 'Alerta: mais de 80% do Teto de Compras de Reposição já foi utilizado.'}
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
            <div>
              <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Teto ativo do mês
              </p>
              <p className="text-lg font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {summary.hasActiveCeiling
                  ? formatMoney(summary.tetoAtivo, hideValues)
                  : 'Aguardando'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Já usado em reposição
              </p>
              <p className="text-lg font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(summary.consumidoReposicao, hideValues)}
              </p>
            </div>
          </div>

          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
            Somente compras classificadas em <strong>Compras de Reposição</strong> abatem deste
            teto.
          </p>
        </section>

        {/* Card Operacional: Compromissos do Próximo Ciclo (SOMENTE 2 totais agregados + Margem estimada) */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Compromissos do Próximo Ciclo
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Previsão agregada para {formatCompetenciaLong(nextCycleOps.nextCompetencia)}
              </p>
            </div>
            <CalendarClock className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
              <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Parcelas futuras dos cartões
              </p>
              <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(nextCycleOps.futureCardInstallmentsTotal, hideValues)}
              </p>
              <p className="text-[10px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                {nextCycleOps.futureCardInstallmentsCount} parcela(s) de compras em Nx
              </p>
            </div>

            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
              <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Recorrentes mensais previstos
              </p>
              <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(nextCycleOps.nextCycleRecurringTotal, hideValues)}
              </p>
              <p className="text-[10px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                Total previsto de Boletos e Pix
              </p>
            </div>
          </div>

          <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
              Margem estimada para compra
            </span>
            {summary.hasActiveCeiling ? (
              <strong
                className={`text-sm font-extrabold num-value ${
                  summary.disponivelReposicao < 0
                    ? 'text-[#B91C1C] dark:text-[#EF4444]'
                    : 'text-[#047857] dark:text-[#10B981]'
                }`}
              >
                {formatMoney(summary.disponivelReposicao, hideValues)}
              </strong>
            ) : (
              <span className="text-xs font-bold text-[#475569] dark:text-[#94A3B8]">
                Aguardando definição do Master
              </span>
            )}
          </div>
        </section>

        {/* Simple Teto vs Consumido Chart */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Teto vs. Consumido ({formatCompetenciaShort(selectedCompetencia)})
          </h2>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={userChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: colors.muted, fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: colors.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => (hideValues ? '•••' : formatCompactBRL(v))}
                />
                <Tooltip
                  formatter={(v) => formatMoney(Number(v ?? 0), hideValues)}
                  contentStyle={{
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderRadius: 12,
                    color: colors.text,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="valor" radius={[8, 8, 0, 0]} maxBarSize={64}>
                  {userChartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Primary Action CTA for Evandro */}
        <button
          type="button"
          onClick={() => onNavigateTab('cartoes')}
          className="w-full min-h-[52px] px-5 rounded-2xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-colors"
        >
          <CreditCard className="w-5 h-5" />
          <span>Lançar compra no cartão</span>
        </button>
      </div>
    );
  }

  // ============================================================================
  // MASTER VIEW — ENTRADAS NO INTER, RETENÇÃO SHOPPBUD PURA, TETO E EVOLUÇÃO
  // ============================================================================
  const interVsCommitmentsGap = Number(
    (interSummary.totalCycleCashAvailable - monthTotals.totalContasPagar).toFixed(2)
  );

  const chart1Data = [
    {
      name: 'Caixa Ciclo',
      valor: summary.totalLiquidoCiclo,
      fill: colors.accent,
    },
    {
      name: 'Compromissos',
      valor: summary.totalParcelasBoletosFixos,
      fill: colors.fixos,
    },
    {
      name: 'Teto Rep.',
      valor: summary.tetoAtivo,
      fill: colors.evandro,
    },
    {
      name: 'Consumido',
      valor: summary.consumidoReposicao,
      fill: !summary.hasActiveCeiling
        ? colors.muted
        : summary.isExceeded
          ? colors.negative
          : summary.isWarning80
            ? colors.warning
            : colors.positive,
    },
  ];

  const chart2Data = [
    {
      name: 'Falta pagar',
      valor: summary.faltaPagarNoCiclo,
      fill:
        summary.faltaPagarNoCiclo > summary.caixaDisponivelReceber
          ? colors.negative
          : colors.warning,
    },
    {
      name: 'Caixa Inter / disp.',
      valor: summary.caixaDisponivelReceber,
      fill: colors.positive,
    },
  ];

  const coverageGap = Number(
    (summary.caixaDisponivelReceber - summary.faltaPagarNoCiclo).toFixed(2)
  );

  return (
    <div className="space-y-4">
      {/* Top Month Navigation + Primary Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5">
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
            <div className="flex items-center justify-center sm:justify-start gap-2">
              <h1 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {formatCompetenciaLong(selectedCompetencia)}
              </h1>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                  cycleLocked
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#0057B8] dark:text-[#3B82F6]'
                }`}
              >
                {cycleLocked && <Lock className="w-3.5 h-3.5" />}
                {cycleLocked ? 'Ciclo fechado' : 'Ciclo aberto'}
              </span>
            </div>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              {summary.latestCheckpoint
                ? `Último checkpoint Shoppbud: ${formatDateTimeBR(summary.latestCheckpoint.recordedAt)}`
                : 'Registre transferências para o Inter e checkpoints do Shoppbud'}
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

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openNewTransferModal('PagBank -> Inter')}
            className="flex-1 sm:flex-initial min-h-[44px] px-3.5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <ArrowDownLeft className="w-4 h-4 shrink-0" />
            <span>Entrada no Inter</span>
          </button>
          <button
            type="button"
            onClick={openCheckpointModal}
            className="flex-1 sm:flex-initial min-h-[44px] px-3.5 rounded-xl border border-[#0057B8]/40 dark:border-[#3B82F6]/40 text-[#0057B8] dark:text-[#3B82F6] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#0057B8]/8 transition-colors"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Checkpoint Shoppbud</span>
          </button>
          {closeWindowOpen && !cycleLocked && (
            <button
              type="button"
              onClick={() => onNavigateTab('fechamento')}
              className="min-h-[44px] px-3 rounded-xl border border-[#047857]/40 dark:border-[#10B981]/40 text-[#047857] dark:text-[#10B981] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#047857]/8 transition-colors shrink-0"
              title="Fechar ciclo e emitir Prestação de Contas"
            >
              <CalendarClock className="w-4 h-4 shrink-0" />
              <span className="hidden lg:inline">Fechar ciclo</span>
            </button>
          )}
        </div>
      </div>

      {/* Closed-cycle lock notice (blocks direct edits/deletes; requires explicit Reabrir para ajuste) */}
      {cycleLocked && (
        <div className="rounded-2xl p-3.5 border border-[#B45309]/40 dark:border-[#F59E0B]/40 bg-[#FEF3C7]/80 dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309] dark:text-[#F59E0B]" />
            <div>
              <p className="font-bold">
                Ciclo {formatCompetenciaLong(selectedCompetencia)} fechado (somente leitura)
              </p>
              <p className="opacity-90">
                Edições e exclusões diretas neste ciclo estão bloqueadas. Para ajustar, acesse o
                Fechamento e utilize <strong>"Reabrir para ajuste"</strong> com registro de motivo.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('fechamento')}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#B45309] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] text-xs font-bold shrink-0"
          >
            Ir para Fechamento
          </button>
        </div>
      )}

      {/* Regime de Caixa (Inter) × Regime de Competência (Checkpoint) — Separação Explícita */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Separação Caixa (Inter) × Competência (Checkpoint) —{' '}
            {formatCompetenciaShort(selectedCompetencia)}
          </p>
          <button
            type="button"
            onClick={() => setShowLagTooltip((v) => !v)}
            title="O Checkpoint registra a fotografia de venda/retenção do ciclo de referência (competência). As Entradas no Banco Inter registram o regime de caixa do mês em que o repasse efetivamente cai para pagar contas."
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
          >
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span>Entender defasagem venda × repasse</span>
          </button>
        </div>

        {showLagTooltip && (
          <div className="rounded-xl bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 border border-[#0057B8]/25 dark:border-[#3B82F6]/30 px-3 py-2.5 text-[11px] text-[#0F172A] dark:text-[#E2E8F0] leading-relaxed">
            <strong>Defasagem entre venda e repasse:</strong> o{' '}
            <strong>Checkpoint Shoppbud</strong> registra a fotografia de vendas e retenção do
            ciclo de referência (ex.: vendas de Outubro) — <em>não substitui o extrato de caixa</em>
            . Já as <strong>Entradas no Banco Inter</strong> seguem o{' '}
            <strong>regime de caixa do mês</strong> em que o repasse efetivamente cai na conta para
            pagar as faturas e boletos (ex.: resgate de Outubro caindo no caixa de Novembro).
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Entradas de caixa no ciclo (Inter)
              </p>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Regime de caixa · {interSummary.transfers.length} transferência(s) no extrato Inter
              </p>
            </div>
            <strong className="text-sm sm:text-base font-extrabold num-value text-[#047857] dark:text-[#10B981] shrink-0">
              {formatMoney(interSummary.interTotalAvailable, hideValues)}
            </strong>
          </div>

          <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Checkpoint de referência do ciclo
              </p>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Referência de venda/retenção — não substitui o extrato de caixa
              </p>
            </div>
            <div className="text-right shrink-0">
              {summary.latestCheckpoint ? (
                <>
                  <p className="text-sm sm:text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(summary.latestCheckpoint.grossSalesShoppbud, hideValues)}
                  </p>
                  <p className="text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8] num-value">
                    Disp. {formatMoney(summary.latestCheckpoint.availableShoppbud, hideValues)} (
                    {hideValues
                      ? '••%'
                      : `Ret. ${summary.latestCheckpoint.retentionPct.toFixed(1).replace('.', ',')}%`}
                    )
                  </p>
                </>
              ) : (
                <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Sem checkpoint
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Shoppbud Drop Alert (when Disponível para saque drops without a day-01 Shoppbud -> Inter withdrawal) */}
      {interSummary.shoppbudDropAlert && (
        <div className="rounded-2xl p-4 border border-[#B91C1C]/40 dark:border-[#EF4444]/40 bg-[#FEE2E2]/80 dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm space-y-0.5">
              <p className="font-bold">
                Alerta Shoppbud: queda de{' '}
                {formatMoney(interSummary.shoppbudDropAlert.dropAmount, hideValues)} no saldo
                disponível sem resgate do dia 01 registrado
              </p>
              <p className="text-xs opacity-90">
                Disponível caiu de{' '}
                <strong>{formatMoney(interSummary.shoppbudDropAlert.droppedFrom, hideValues)}</strong>{' '}
                para{' '}
                <strong>{formatMoney(interSummary.shoppbudDropAlert.droppedTo, hideValues)}</strong>.
                Verifique estorno/retenção ou registre a transferência{' '}
                <strong>Shoppbud → Inter</strong>.
              </p>
            </div>
          </div>
          {!cycleLocked && (
            <button
              type="button"
              onClick={() => openNewTransferModal('Shoppbud -> Inter')}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#B91C1C] dark:bg-[#EF4444] text-white text-xs font-bold shrink-0"
            >
              Registrar resgate Shoppbud
            </button>
          )}
        </div>
      )}

      {/* KPI Row: Saldo no Inter vs Compromissos | Retenção Shoppbud (Pura) | Teto de Reposição */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
        {/* Card 1: Saldo Disponível no Inter vs. Compromissos a Pagar */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
              Saldo Disponível no Inter (Conta Central)
            </p>
            <p className="text-2xl sm:text-3xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-1">
              {formatMoney(interSummary.interTotalAvailable, hideValues)}
            </p>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
              {interSummary.shoppbudPendingWithdrawal > 0 || interSummary.pagbankPendingTransfer > 0
                ? `+ ${formatMoney(interSummary.shoppbudPendingWithdrawal + interSummary.pagbankPendingTransfer, hideValues)} a sacar/transferir = ${formatMoney(interSummary.totalCycleCashAvailable, hideValues)}`
                : `Total líquido disponível no ciclo`}
            </p>
          </div>
          <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#475569] dark:text-[#94A3B8]">Compromissos a pagar no ciclo</span>
              <span className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(monthTotals.totalContasPagar, hideValues)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                {interVsCommitmentsGap >= 0 ? 'Saldo projetado após pagar' : 'Diferença a cobrir'}
              </span>
              <span
                className={`font-bold num-value ${
                  interVsCommitmentsGap >= 0
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              >
                {interVsCommitmentsGap >= 0 ? '+' : '−'}{' '}
                {formatMoney(Math.abs(interVsCommitmentsGap), hideValues)}
              </span>
            </div>
          </div>
        </section>

        {/* Card 2: Retenção Shoppbud (PURA — sem PagBank nem Zeu) */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
              Retenção Shoppbud (sem PagBank nem Zeu)
            </p>
            {interSummary.grossSalesShoppbud > 0 ? (
              <div className="flex items-baseline gap-2.5 mt-1">
                <p className="text-2xl sm:text-3xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {hideValues
                    ? '•••%'
                    : `${interSummary.shoppbudRetentionPct.toFixed(1).replace('.', ',')}%`}
                </p>
                <span className="text-sm font-semibold num-value text-[#475569] dark:text-[#94A3B8]">
                  {formatMoney(interSummary.shoppbudRetentionBRL, hideValues)}
                </span>
              </div>
            ) : (
              <p className="text-lg font-bold text-[#475569] dark:text-[#94A3B8] mt-1.5">
                Aguardando checkpoint
              </p>
            )}
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
              1 − ({interSummary.shoppbudToInter > 0 ? 'Resgate' : 'Disponível'} Shoppbud ÷ Venda Bruta)
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-[#E2E8F0] dark:border-[#243044] text-xs">
            <div>
              <p className="text-[#475569] dark:text-[#94A3B8]">Venda Bruta</p>
              <p className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(interSummary.grossSalesShoppbud, hideValues)}
              </p>
            </div>
            <div>
              <p className="text-[#475569] dark:text-[#94A3B8]">
                {interSummary.shoppbudToInter > 0 ? 'Resgate Inter' : 'Disp. saque'}
              </p>
              <p className="font-bold num-value text-[#047857] dark:text-[#10B981]">
                {formatMoney(interSummary.shoppbudReferenceNet, hideValues)}
              </p>
            </div>
          </div>
        </section>

        {/* Card 3: Teto de Compras de Reposição */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Teto de Compras de Reposição
              </p>
              {summary.hasActiveCeiling ? (
                <>
                  <p
                    className={`text-2xl sm:text-3xl font-extrabold num-value mt-0.5 ${
                      summary.disponivelReposicao < 0
                        ? 'text-[#B91C1C] dark:text-[#EF4444]'
                        : 'text-[#047857] dark:text-[#10B981]'
                    }`}
                  >
                    {formatMoney(summary.disponivelReposicao, hideValues)}
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    disponível de {formatMoney(summary.tetoAtivo, hideValues)} (
                    {summary.isManualTeto ? 'manual' : 'automático'})
                  </p>
                </>
              ) : (
                <>
                  <p className="text-lg font-bold text-[#475569] dark:text-[#94A3B8] mt-1">
                    Aguardando checkpoint / teto
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                    Registre um checkpoint ou defina um teto manual
                  </p>
                </>
              )}
            </div>
            {!cycleLocked && (
              <button
                type="button"
                onClick={openCeilingEditor}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
                title="Ajustar teto de compras"
                aria-label="Ajustar teto de compras"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                Usado: {formatMoney(summary.consumidoReposicao, hideValues)}
              </span>
              <span
                className={`num-value ${
                  !summary.hasActiveCeiling
                    ? 'text-[#475569] dark:text-[#94A3B8]'
                    : summary.isExceeded
                      ? 'text-[#B91C1C] dark:text-[#EF4444]'
                      : summary.isWarning80
                        ? 'text-[#B45309] dark:text-[#F59E0B]'
                        : 'text-[#047857] dark:text-[#10B981]'
                }`}
              >
                {summary.hasActiveCeiling ? `${summary.percentUsed}%` : 'Sem teto'}
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-[#E2E8F0] dark:bg-[#243044] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${progressBarClass}`}
                style={{ width: `${progressWidthPct}%` }}
              />
            </div>
          </div>
        </section>
      </div>

      {/* Visual Alert Banner when Restock Ceiling exceeds 80% */}
      {summary.hasActiveCeiling && summary.isWarning80 && (
        <div
          className={`rounded-2xl p-3.5 border flex items-start gap-3 text-xs sm:text-sm font-semibold ${
            summary.isExceeded
              ? 'bg-[#FEE2E2]/80 dark:bg-[#EF4444]/15 border-[#B91C1C]/35 dark:border-[#EF4444]/35 text-[#B91C1C] dark:text-[#FCA5A5]'
              : 'bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border-[#B45309]/35 dark:border-[#F59E0B]/35 text-[#B45309] dark:text-[#FCD34D]'
          }`}
        >
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <p>
              {summary.isExceeded
                ? `Teto de Reposição ultrapassado (${summary.percentUsed}% consumido)`
                : `Alerta de Teto de Reposição: ${summary.percentUsed}% já consumido`}
            </p>
            <p className="text-xs font-normal opacity-90 mt-0.5">
              Consumido em Compras de Reposição: {formatMoney(summary.consumidoReposicao, hideValues)}{' '}
              de {formatMoney(summary.tetoAtivo, hideValues)}.
            </p>
          </div>
        </div>
      )}

      {/* Inline Manual Ceiling Adjustment Drawer */}
      {editingCeiling && (
        <form
          onSubmit={handleSaveCeiling}
          className="bg-white dark:bg-[#141B29] border border-[#0057B8]/40 dark:border-[#3B82F6]/40 rounded-2xl p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Configurar Teto de Compras de Reposição
            </h2>
            <button
              type="button"
              onClick={() => setEditingCeiling(false)}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Teto manual (R$) — deixe vazio p/ automático (
                {formatMoney(summary.tetoSugerido, hideValues)})
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={manualCeilingInput}
                onChange={(e) => setManualCeilingInput(e.target.value)}
                placeholder="Ex.: 4500,00"
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Margem de segurança p/ teto automático (%)
              </span>
              <input
                type="number"
                min={0}
                max={50}
                step={1}
                value={safetyMarginInput}
                onChange={(e) => setSafetyMarginInput(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingCeiling(false)}
              className="min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#94A3B8]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="min-h-[42px] px-4 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-semibold"
            >
              Salvar teto
            </button>
          </div>
        </form>
      )}

      {/* Extrato Editável de Transferências para o Banco Inter (Conta Central) */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <Landmark className="w-4 h-4 text-[#EA580C] dark:text-[#FB923C]" />
              <span>Entradas no Banco Inter ({interSummary.transfers.length})</span>
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Conta central onde convergem PagBank, resgate do Shoppbud (dia 01) e Zeu para pagar o
              ciclo
            </p>
          </div>
          {!cycleLocked && (
            <div className="flex flex-wrap items-center gap-1.5">
              {INTER_TRANSFER_ORIGINS.map((origin) => (
                <button
                  key={origin}
                  type="button"
                  onClick={() => openNewTransferModal(origin)}
                  className="min-h-[36px] px-2.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] hover:border-[#0057B8] dark:hover:border-[#3B82F6] text-[11px] font-semibold text-[#0F172A] dark:text-[#F8FAFC] transition-colors"
                >
                  + {origin.replace(' -> Inter', '')}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Summary Strip by Origin */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
            <p className="text-[#475569] dark:text-[#94A3B8]">PagBank → Inter</p>
            <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
              {formatMoney(interSummary.pagbankToInter, hideValues)}
            </p>
          </div>
          <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
            <p className="text-[#475569] dark:text-[#94A3B8]">Shoppbud → Inter (resgate dia 01)</p>
            <p className="text-base font-extrabold num-value text-[#047857] dark:text-[#10B981] mt-0.5">
              {formatMoney(interSummary.shoppbudToInter, hideValues)}
            </p>
          </div>
          <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
            <p className="text-[#475569] dark:text-[#94A3B8]">Zeu → Inter (Bruto / 80% Empresa)</p>
            <p className="text-base font-extrabold num-value text-[#0057B8] dark:text-[#3B82F6] mt-0.5">
              {formatMoney(interSummary.zeuGrossToInter, hideValues)}
            </p>
            {interSummary.zeuGrossToInter > 0 && (
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-1">
                50% Reposição {formatMoney(interSummary.zeuRestock50, hideValues)} · 20% Com. Zeu{' '}
                {formatMoney(interSummary.zeuCommission20, hideValues)} · 30% Líq.{' '}
                {formatMoney(interSummary.zeuSurplus30, hideValues)}
              </p>
            )}
          </div>
        </div>

        {/* Transfers List */}
        {interSummary.transfers.length === 0 ? (
          <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-4 text-center">
            Nenhuma transferência registrada neste ciclo. Registre entradas de{' '}
            <strong>PagBank → Inter</strong>, <strong>Shoppbud → Inter</strong> ou{' '}
            <strong>Zeu → Inter</strong> acima.
          </p>
        ) : (
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
            {interSummary.transfers.map((trf) => {
              const isZeu = trf.origin === 'Zeu -> Inter';
              const split = isZeu ? computeZeuRecoverySplit(trf.grossAmount) : null;
              return (
                <div
                  key={trf.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        {trf.origin}
                      </span>
                      <span className="text-[#475569] dark:text-[#94A3B8]">
                        · {formatISOToBR(trf.date)} · Ciclo {formatCompetenciaShort(trf.competencia)}
                      </span>
                    </div>
                    {trf.note && (
                      <p className="text-[#475569] dark:text-[#94A3B8] break-words">{trf.note}</p>
                    )}
                    {split && (
                      <p className="text-[11px] text-[#0057B8] dark:text-[#3B82F6] font-medium">
                        50% Reposição: {formatMoney(split.restock50, hideValues)} · 20% Comissão
                        Zeu: {formatMoney(split.zeuCommission20, hideValues)} (separada do fixo R$
                        100,00) · 30% Líquido p/ resultado:{' '}
                        {formatMoney(split.surplus30, hideValues)}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                    <span className="text-sm font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                      + {formatMoney(trf.grossAmount, hideValues)}
                    </span>
                    {!cycleLocked && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditTransferModal(trf)}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
                          aria-label="Editar entrada"
                          title="Editar entrada"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteInterTransfer(trf.id)}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-[#B91C1C] dark:text-[#EF4444] hover:bg-[#B91C1C]/10"
                          aria-label="Excluir entrada"
                          title="Excluir entrada"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2 Objective Recharts Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Gráfico 1: Teto vs. Compromissos */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                <span>Teto vs. Compromissos</span>
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Caixa do ciclo × Compromissos × Teto de Reposição × Consumido
              </p>
            </div>
            {summary.hasActiveCeiling && summary.isWarning80 && (
              <span
                className={`text-xs font-bold num-value ${
                  summary.isExceeded
                    ? 'text-[#B91C1C] dark:text-[#EF4444]'
                    : 'text-[#B45309] dark:text-[#F59E0B]'
                }`}
              >
                {summary.percentUsed}% do teto
              </span>
            )}
          </div>

          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart1Data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: colors.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: colors.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => (hideValues ? '•••' : formatCompactBRL(v))}
                />
                <Tooltip
                  formatter={(v) => formatMoney(Number(v ?? 0), hideValues)}
                  contentStyle={{
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderRadius: 12,
                    color: colors.text,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="valor" radius={[8, 8, 0, 0]} maxBarSize={52}>
                  {chart1Data.map((entry) => (
                    <Cell key={entry.name} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Gráfico 2: Cobertura do Ciclo */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
                <span>Cobertura do Ciclo</span>
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                O que falta pagar no ciclo × Caixa disponível no Inter / a resgatar
              </p>
            </div>
            <span
              className={`text-xs font-bold num-value ${
                coverageGap >= 0
                  ? 'text-[#047857] dark:text-[#10B981]'
                  : 'text-[#B91C1C] dark:text-[#EF4444]'
              }`}
            >
              {summary.coberturaPct}% coberto
            </span>
          </div>

          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart2Data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: colors.muted, fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: colors.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => (hideValues ? '•••' : formatCompactBRL(v))}
                />
                <Tooltip
                  formatter={(v) => formatMoney(Number(v ?? 0), hideValues)}
                  contentStyle={{
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderRadius: 12,
                    color: colors.text,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="valor" radius={[8, 8, 0, 0]} maxBarSize={68}>
                  {chart2Data.map((entry) => (
                    <Cell key={entry.name} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between text-xs">
            <span className="text-[#475569] dark:text-[#94A3B8]">
              {coverageGap >= 0
                ? 'Folga estimada sobre o que falta pagar'
                : 'Falta de caixa p/ cobrir pendências'}
            </span>
            <span
              className={`font-bold num-value ${
                coverageGap >= 0
                  ? 'text-[#047857] dark:text-[#10B981]'
                  : 'text-[#B91C1C] dark:text-[#EF4444]'
              }`}
            >
              {formatMoney(Math.abs(coverageGap), hideValues)}
            </span>
          </div>
        </section>
      </div>

      {/* Painel Interno de Evolução do Master (Exclusivo Master — nunca exibido ao Usuário/WhatsApp) */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <LineChartIcon className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
              <span>Painel Interno de Evolução (Exclusivo Master)</span>
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Histórico de Venda Bruta, Retenção Shoppbud (%), Resultado Líquido e Lucro 70/30 por
              ciclo
            </p>
          </div>
          <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
            Últimos {evolutionSeries.length} ciclos
          </span>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={evolutionSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: colors.muted, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                yAxisId="brl"
                tick={{ fill: colors.muted, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => (hideValues ? '•••' : formatCompactBRL(v))}
              />
              <YAxis
                yAxisId="pct"
                orientation="right"
                tick={{ fill: colors.warning, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => (hideValues ? '••%' : `${v}%`)}
              />
              <Tooltip
                formatter={(v, name) => {
                  const num = Number(v ?? 0);
                  if (name === 'Retenção Shoppbud %') {
                    return hideValues ? '•••%' : `${num.toFixed(1).replace('.', ',')}%`;
                  }
                  return formatMoney(num, hideValues);
                }}
                contentStyle={{
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  borderRadius: 12,
                  color: colors.text,
                  fontSize: 12,
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar
                yAxisId="brl"
                dataKey="grossSales"
                name="Venda Bruta"
                fill={colors.accent}
                radius={[6, 6, 0, 0]}
                maxBarSize={28}
              />
              <Bar
                yAxisId="brl"
                dataKey="netProfit"
                name="Resultado Líquido"
                fill={colors.positive}
                radius={[6, 6, 0, 0]}
                maxBarSize={28}
              />
              <Bar
                yAxisId="brl"
                dataKey="evandroShare30"
                name="30% Evandro"
                fill={colors.evandro}
                radius={[6, 6, 0, 0]}
                maxBarSize={24}
              />
              <Line
                yAxisId="pct"
                type="monotone"
                dataKey="shoppbudRetentionPct"
                name="Retenção Shoppbud %"
                stroke={colors.warning}
                strokeWidth={2.5}
                dot={{ r: 3.5 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        {/* Compact Historical Cycles Table */}
        <div className="overflow-x-auto scroll-strip pt-1 border-t border-[#E2E8F0] dark:border-[#243044]">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="text-[#475569] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#243044]">
                <th className="py-2 pr-3 font-semibold">Ciclo</th>
                <th className="py-2 px-2 font-semibold text-right">Venda Bruta</th>
                <th className="py-2 px-2 font-semibold text-right">Ret. Shoppbud</th>
                <th className="py-2 px-2 font-semibold text-right">Resultado Líq.</th>
                <th className="py-2 pl-2 font-semibold text-right">70% / 30%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#243044]/70">
              {evolutionSeries.map((pt) => (
                <tr key={pt.competencia}>
                  <td className="py-2 pr-3 font-semibold text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                    {pt.label}{' '}
                    <span className="text-[10px] font-normal text-[#475569] dark:text-[#94A3B8]">
                      · {pt.status}
                    </span>
                  </td>
                  <td className="py-2 px-2 text-right num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(pt.grossSales, hideValues)}
                  </td>
                  <td className="py-2 px-2 text-right num-value text-[#B45309] dark:text-[#F59E0B]">
                    {hideValues ? '••%' : `${pt.shoppbudRetentionPct.toFixed(1).replace('.', ',')}%`}
                  </td>
                  <td
                    className={`py-2 px-2 text-right font-bold num-value ${
                      pt.netProfit >= 0
                        ? 'text-[#047857] dark:text-[#10B981]'
                        : 'text-[#B91C1C] dark:text-[#EF4444]'
                    }`}
                  >
                    {formatMoney(pt.netProfit, hideValues)}
                  </td>
                  <td className="py-2 pl-2 text-right num-value text-[#475569] dark:text-[#94A3B8] whitespace-nowrap">
                    {formatMoney(pt.masterShare70, hideValues)} /{' '}
                    {formatMoney(pt.evandroShare30, hideValues)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Histórico de Checkpoints Shoppbud */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
              <span>Histórico de Checkpoints Shoppbud ({checkpoints.length})</span>
            </h2>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Referência de venda/retenção — não substitui o extrato de caixa
            </p>
          </div>
          {!cycleLocked && (
            <button
              type="button"
              onClick={openCheckpointModal}
              className="text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline shrink-0"
            >
              + Novo checkpoint
            </button>
          )}
        </div>

        {checkpoints.length === 0 ? (
          <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-4 text-center">
            Toque em <strong>Checkpoint Shoppbud</strong> para informar Venda Bruta (Shoppbud),
            Disponível para saque e eventual saldo PagBank pendente. O app acompanha a Retenção
            Shoppbud pura e alerta quedas sem resgate do dia 01.
          </p>
        ) : (
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
            {checkpoints.map((cp, idx) => (
              <div
                key={cp.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatDateTimeBR(cp.recordedAt)}
                    {idx === 0 && (
                      <span className="ml-2 text-[#047857] dark:text-[#10B981] font-semibold">
                        · Mais recente
                      </span>
                    )}
                  </p>
                  <p className="text-[#475569] dark:text-[#94A3B8]">
                    Venda Bruta {formatMoney(cp.grossSalesShoppbud, hideValues)} · Disp. Shoppbud{' '}
                    {formatMoney(cp.availableShoppbud, hideValues)}
                    {cp.pagbankBalance > 0
                      ? ` · PagBank pendente ${formatMoney(cp.pagbankBalance, hideValues)}`
                      : ''}
                  </p>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <div className="text-left sm:text-right">
                    <p className="font-bold num-value text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                      Ret. Shoppbud{' '}
                      {hideValues ? '••%' : `${cp.retentionPct.toFixed(1).replace('.', ',')}%`}
                    </p>
                    <p className="text-[11px] num-value text-[#475569] dark:text-[#94A3B8]">
                      Retido {formatMoney(cp.retentionAmount, hideValues)}
                    </p>
                  </div>
                  {!cycleLocked && (
                    <button
                      type="button"
                      onClick={() => onDeleteCheckpoint(cp.id)}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#B91C1C] dark:text-[#EF4444] hover:bg-[#B91C1C]/10"
                      aria-label="Excluir checkpoint"
                      title="Excluir checkpoint"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Modal: Adicionar / Editar Transferência para o Banco Inter */}
      {transferModalOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inter-transfer-modal-title"
          onClick={() => setTransferModalOpen(false)}
        >
          <form
            onSubmit={handleSubmitTransfer}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
              <div>
                <h2
                  id="inter-transfer-modal-title"
                  className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  {editingTransferId ? 'Editar Entrada no Inter' : 'Registrar Entrada no Inter'}
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Regime de caixa do mês · define em qual ciclo o repasse entra para pagar contas
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8]"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 max-h-[75vh] overflow-y-auto">
              {/* Origin selector */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">Origem</span>
                <div className="grid grid-cols-3 gap-2">
                  {INTER_TRANSFER_ORIGINS.map((origin) => {
                    const active = trfOrigin === origin;
                    return (
                      <button
                        key={origin}
                        type="button"
                        onClick={() => setTrfOrigin(origin)}
                        className={`min-h-[42px] px-2 rounded-xl text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                            : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                        }`}
                      >
                        {origin.replace(' -> Inter', '')}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Data da transferência
                  </span>
                  <input
                    type="date"
                    required
                    value={trfDate}
                    onChange={(e) => {
                      setTrfDate(e.target.value);
                      setTrfCycleMismatchConfirmed(false);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Ciclo de competência
                  </span>
                  <select
                    required
                    value={trfCompetencia}
                    onChange={(e) => {
                      setTrfCompetencia(e.target.value);
                      setTrfCycleMismatchConfirmed(false);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {Array.from(new Set([trfCompetencia, ...selectableCycles]))
                      .sort((a, b) => b.localeCompare(a))
                      .map((comp) => (
                        <option key={comp} value={comp}>
                          {formatCompetenciaLong(comp)}
                        </option>
                      ))}
                  </select>
                </label>
              </div>

              {trfTargetLocked && (
                <div className="rounded-xl bg-[#FEE2E2]/80 dark:bg-[#EF4444]/15 border border-[#B91C1C]/35 dark:border-[#EF4444]/35 p-3 text-xs font-semibold text-[#B91C1C] dark:text-[#FCA5A5] flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>
                    O ciclo {formatCompetenciaLong(trfCompetencia)} está travado. Selecione outro
                    ciclo ou destrave na aba Fechamento.
                  </span>
                </div>
              )}

              {trfDateDiffersFromCycle && !trfTargetLocked && (
                <div className="rounded-xl bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border border-[#B45309]/40 dark:border-[#F59E0B]/40 p-3 space-y-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309] dark:text-[#F59E0B]" />
                    <span>
                      A data informada ({formatISOToBR(trfDate)}) pertence a{' '}
                      <strong>{formatCompetenciaLong(trfDateComp)}</strong>, diferente do ciclo
                      selecionado (<strong>{formatCompetenciaLong(trfCompetencia)}</strong>).
                    </span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    <input
                      type="checkbox"
                      checked={trfCycleMismatchConfirmed}
                      onChange={(e) => setTrfCycleMismatchConfirmed(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#B45309] shrink-0"
                    />
                    <span>
                      Confirmo lançar no ciclo {formatCompetenciaLong(trfCompetencia)} mesmo com
                      data de {formatCompetenciaLong(trfDateComp)}
                    </span>
                  </label>
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Valor bruto recebido no Inter (R$)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={trfAmount}
                  onChange={(e) => setTrfAmount(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              {/* Automatic 50/20/30 Split Preview for Zeu -> Inter */}
              {trfOrigin === 'Zeu -> Inter' && (
                <div className="rounded-xl bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 border border-[#0057B8]/25 dark:border-[#3B82F6]/30 p-3.5 space-y-1.5 text-xs">
                  <p className="font-bold text-[#0057B8] dark:text-[#3B82F6]">
                    Rateio automático Zeu (50% / 20% / 30%)
                  </p>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569] dark:text-[#94A3B8]">
                      50% Reposição de mercadoria (empresa)
                    </span>
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(previewZeuSplit.restock50, hideValues)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569] dark:text-[#94A3B8]">
                      20% Comissão Zeu (separada do fixo R$ 100)
                    </span>
                    <strong className="num-value text-[#B45309] dark:text-[#F59E0B]">
                      {formatMoney(previewZeuSplit.zeuCommission20, hideValues)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-[#0057B8]/20 dark:border-[#3B82F6]/25">
                    <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      30% Saldo p/ o mês (entra no caixa; 70/30 só se lucro &gt; 0)
                    </span>
                    <strong className="num-value text-[#047857] dark:text-[#10B981]">
                      {formatMoney(previewZeuSplit.surplus30, hideValues)}
                    </strong>
                  </div>
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Observação (opcional)
                </span>
                <input
                  type="text"
                  value={trfNote}
                  onChange={(e) => setTrfNote(e.target.value)}
                  placeholder={
                    trfOrigin === 'Shoppbud -> Inter'
                      ? 'Ex.: Resgate geral do dia 01'
                      : trfOrigin === 'Zeu -> Inter'
                        ? 'Ex.: Repasse Zeu quinzena 1'
                        : 'Ex.: Transferência Pix PagBank'
                  }
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>
            </div>

            <div className="px-5 py-4 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="min-h-[46px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={trfTargetLocked || (trfDateDiffersFromCycle && !trfCycleMismatchConfirmed)}
                className="min-h-[46px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {editingTransferId ? 'Salvar alterações' : 'Salvar entrada'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Registrar Checkpoint Shoppbud */}
      {cpModalOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkpoint-modal-title"
          onClick={() => setCpModalOpen(false)}
        >
          <form
            onSubmit={handleSaveCheckpoint}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
              <div>
                <h2
                  id="checkpoint-modal-title"
                  className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Checkpoint Shoppbud
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Ciclo {formatCompetenciaLong(cpCompetencia)} · Referência de venda/retenção — não
                  substitui o extrato de caixa
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCpModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8]"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Explicit Competência Cycle Selector + Checkpoint Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Ciclo de Competência
                  </span>
                  <select
                    required
                    value={cpCompetencia}
                    onChange={(e) => {
                      setCpCompetencia(e.target.value);
                      setCpCycleMismatchConfirmed(false);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {Array.from(new Set([cpCompetencia, ...selectableCycles]))
                      .sort((a, b) => b.localeCompare(a))
                      .map((comp) => (
                        <option key={comp} value={comp}>
                          {formatCompetenciaLong(comp)}
                        </option>
                      ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Data do checkpoint
                  </span>
                  <input
                    type="date"
                    required
                    value={cpDate}
                    onChange={(e) => {
                      setCpDate(e.target.value);
                      setCpCycleMismatchConfirmed(false);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>
              </div>

              {cpTargetLocked && (
                <div className="rounded-xl bg-[#FEE2E2]/80 dark:bg-[#EF4444]/15 border border-[#B91C1C]/35 dark:border-[#EF4444]/35 p-3 text-xs font-semibold text-[#B91C1C] dark:text-[#FCA5A5] flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>
                    O ciclo {formatCompetenciaLong(cpCompetencia)} está travado. Selecione outro
                    ciclo ou destrave na aba Fechamento.
                  </span>
                </div>
              )}

              {cpDateDiffersFromCycle && !cpTargetLocked && (
                <div className="rounded-xl bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border border-[#B45309]/40 dark:border-[#F59E0B]/40 p-3 space-y-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309] dark:text-[#F59E0B]" />
                    <span>
                      A data informada ({formatISOToBR(cpDate)}) pertence a{' '}
                      <strong>{formatCompetenciaLong(cpDateComp)}</strong>, diferente do ciclo
                      selecionado (<strong>{formatCompetenciaLong(cpCompetencia)}</strong>).
                    </span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    <input
                      type="checkbox"
                      checked={cpCycleMismatchConfirmed}
                      onChange={(e) => setCpCycleMismatchConfirmed(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#B45309] shrink-0"
                    />
                    <span>
                      Confirmo registrar no ciclo {formatCompetenciaLong(cpCompetencia)} mesmo com
                      data de {formatCompetenciaLong(cpDateComp)}
                    </span>
                  </label>
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  1. Venda Bruta (Shoppbud)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={grossInput}
                  onChange={(e) => setGrossInput(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  2. Disponível para saque (Shoppbud)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={availInput}
                  onChange={(e) => setAvailInput(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  3. Saldo PagBank (Pix + cartão PWA)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={pagbankInput}
                  onChange={(e) => setPagbankInput(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              {/* Live Calculated Preview (Pure Shoppbud Retention!) */}
              <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <p className="text-[#475569] dark:text-[#94A3B8]">Retenção Shoppbud (pura)</p>
                  <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {previewShoppbudRetPct.toFixed(1).replace('.', ',')}%{' '}
                    <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                      ({formatMoney(previewShoppbudRetBRL, hideValues)})
                    </span>
                  </p>
                </div>
                <div>
                  <p className="text-[#475569] dark:text-[#94A3B8]">Disp. + PagBank pendente</p>
                  <p className="text-base font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                    {formatMoney(previewNetCombined, hideValues)}
                  </p>
                </div>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCpModalOpen(false)}
                className="min-h-[46px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={cpTargetLocked || (cpDateDiffersFromCycle && !cpCycleMismatchConfirmed)}
                className="min-h-[46px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Salvar Checkpoint
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
