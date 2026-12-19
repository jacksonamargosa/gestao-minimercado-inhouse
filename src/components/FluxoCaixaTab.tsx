import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Lock,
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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  PALETTE,
  type CashflowCheckpoint,
  type LocalFinanceDB,
  type MainTab,
  type ShoppbudTracker,
  type UserRole,
} from '../types/finance';
import {
  computeRestockCeilingSummary,
  createCashflowCheckpoint,
  getCheckpointsForCompetencia,
  isCycleCloseWindowOpen,
  isCycleLocked,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompactBRL,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatMoney,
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

  const checkpoints = useMemo(
    () => getCheckpointsForCompetencia(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const closeWindowOpen = useMemo(
    () => isCycleCloseWindowOpen(selectedCompetencia),
    [selectedCompetencia]
  );

  // Checkpoint Modal State (Master-only)
  const [cpModalOpen, setCpModalOpen] = useState(false);
  const [grossInput, setGrossInput] = useState('');
  const [availInput, setAvailInput] = useState('');
  const [pagbankInput, setPagbankInput] = useState('');

  // Manual Ceiling Editor (Master-only)
  const [editingCeiling, setEditingCeiling] = useState(false);
  const [manualCeilingInput, setManualCeilingInput] = useState('');
  const [safetyMarginInput, setSafetyMarginInput] = useState('10');

  const openCheckpointModal = () => {
    const latest = summary.latestCheckpoint;
    setGrossInput(latest ? latest.grossSalesShoppbud.toFixed(2).replace('.', ',') : '');
    setAvailInput(latest ? latest.availableShoppbud.toFixed(2).replace('.', ',') : '');
    setPagbankInput(latest ? latest.pagbankBalance.toFixed(2).replace('.', ',') : '');
    setCpModalOpen(true);
  };

  const handleSaveCheckpoint = (e: FormEvent) => {
    e.preventDefault();
    const gross = parseBRL(grossInput);
    const avail = parseBRL(availInput);
    const pagbank = parseBRL(pagbankInput);
    if (gross <= 0 && avail <= 0 && pagbank <= 0) {
      onNotify('Informe pelo menos um valor válido para registrar o checkpoint.', 'warning');
      return;
    }
    const cp = createCashflowCheckpoint({
      competencia: selectedCompetencia,
      grossSalesShoppbud: gross,
      availableShoppbud: avail,
      pagbankBalance: pagbank,
      recordedBy: currentUserEmail,
    });
    onAddCheckpoint(cp);
    setCpModalOpen(false);
    onNotify('Checkpoint de caixa registrado com sucesso.');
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
      accumulatedSales: existing?.accumulatedSales || summary.latestCheckpoint?.grossSalesShoppbud || 0,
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

  const progressWidthPct = Math.min(100, Math.max(0, summary.percentUsed));
  const progressBarClass = summary.isExceeded
    ? 'bg-[#B91C1C] dark:bg-[#EF4444]'
    : summary.isWarning80
      ? 'bg-[#B45309] dark:bg-[#F59E0B]'
      : 'bg-[#047857] dark:bg-[#10B981]';

  // Preview values inside checkpoint modal
  const previewGross = parseBRL(grossInput);
  const previewAvail = parseBRL(availInput);
  const previewPagbank = parseBRL(pagbankInput);
  const previewNet = Number((previewAvail + previewPagbank).toFixed(2));
  const previewRetBRL = Number(Math.max(0, previewGross - previewNet).toFixed(2));
  const previewRetPct =
    previewGross > 0 ? Number(((1 - previewNet / previewGross) * 100).toFixed(2)) : 0;

  // ============================================================================
  // USUÁRIO (OPERACIONAL / EVANDRO) — VISÃO SIMPLIFICADA E ESTRITAMENTE RESTRITA
  // Nunca exibir faturamento bruto, margem, retenção, Shoppbud/PagBank, lucro ou 70/30!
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
        fill: summary.isExceeded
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
              <p
                className={`text-3xl font-extrabold num-value mt-1 ${
                  summary.disponivelReposicao < 0
                    ? 'text-[#B91C1C] dark:text-[#EF4444]'
                    : 'text-[#047857] dark:text-[#10B981]'
                }`}
              >
                {formatMoney(summary.disponivelReposicao, hideValues)}
              </p>
            </div>
            <span
              className={`text-xs font-bold num-value ${
                summary.isExceeded
                  ? 'text-[#B91C1C] dark:text-[#EF4444]'
                  : summary.isWarning80
                    ? 'text-[#B45309] dark:text-[#F59E0B]'
                    : 'text-[#047857] dark:text-[#10B981]'
              }`}
            >
              {summary.percentUsed}% usado
            </span>
          </div>

          <div className="w-full h-3 rounded-full bg-[#E2E8F0] dark:bg-[#243044] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${progressBarClass}`}
              style={{ width: `${progressWidthPct}%` }}
            />
          </div>

          {summary.isWarning80 && (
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
                {formatMoney(summary.tetoAtivo, hideValues)}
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

        {/* Simple Teto vs Consumido Chart */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Teto vs. Consumido ({formatCompetenciaShort(selectedCompetencia)})
          </h2>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={userChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                <XAxis dataKey="name" tick={{ fill: colors.muted, fontSize: 12 }} axisLine={false} tickLine={false} />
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
  // MASTER VIEW — FLUXO DE CAIXA (ENTRADAS, CHECKPOINTS, TETO E 2 GRÁFICOS)
  // ============================================================================
  const chart1Data = [
    {
      name: 'Líquido',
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
      fill: summary.isExceeded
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
      fill: summary.faltaPagarNoCiclo > summary.caixaDisponivelReceber ? colors.negative : colors.warning,
    },
    {
      name: 'Caixa disponível',
      valor: summary.caixaDisponivelReceber,
      fill: colors.positive,
    },
  ];

  const coverageGap = Number(
    (summary.caixaDisponivelReceber - summary.faltaPagarNoCiclo).toFixed(2)
  );

  return (
    <div className="space-y-4">
      {/* Top Month Navigation + Checkpoint Primary CTA */}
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
              {cycleLocked && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#047857] dark:text-[#10B981]">
                  <Lock className="w-3.5 h-3.5" />
                  Travado
                </span>
              )}
            </div>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              {summary.latestCheckpoint
                ? `Última atualização: ${formatDateTimeBR(summary.latestCheckpoint.recordedAt)}`
                : 'Nenhum checkpoint registrado neste ciclo ainda'}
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
            onClick={openCheckpointModal}
            disabled={cycleLocked}
            className="flex-1 sm:flex-initial min-h-[46px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Registrar Checkpoint</span>
          </button>
          {closeWindowOpen && !cycleLocked && (
            <button
              type="button"
              onClick={() => onNavigateTab('fechamento')}
              className="min-h-[46px] px-3.5 rounded-xl border border-[#047857]/40 dark:border-[#10B981]/40 text-[#047857] dark:text-[#10B981] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-[#047857]/8 transition-colors shrink-0"
              title="Fechar e travar este ciclo"
            >
              <CalendarClock className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Fechar ciclo</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Row: Total Líquido do Ciclo | Retenção Efetiva | Teto de Compras de Reposição */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
        {/* Card 1: Total Líquido do Ciclo */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
              Total Líquido do Ciclo (Shoppbud + PagBank)
            </p>
            <p className="text-2xl sm:text-3xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-1">
              {formatMoney(summary.totalLiquidoCiclo, hideValues)}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-[#E2E8F0] dark:border-[#243044] text-xs">
            <div>
              <p className="text-[#475569] dark:text-[#94A3B8]">Shoppbud disp.</p>
              <p className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(summary.latestCheckpoint?.availableShoppbud || 0, hideValues)}
              </p>
            </div>
            <div>
              <p className="text-[#475569] dark:text-[#94A3B8]">Saldo PagBank</p>
              <p className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(summary.latestCheckpoint?.pagbankBalance || 0, hideValues)}
              </p>
            </div>
          </div>
        </section>

        {/* Card 2: Retenção Efetiva */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
              Retenção Efetiva (1 − Líquido / Venda Bruta)
            </p>
            <div className="flex items-baseline gap-2.5 mt-1">
              <p className="text-2xl sm:text-3xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {hideValues ? '•••%' : `${summary.retencaoEfetivaPct.toFixed(1).replace('.', ',')}%`}
              </p>
              <span className="text-sm font-semibold num-value text-[#475569] dark:text-[#94A3B8]">
                {formatMoney(summary.retencaoEfetivaBRL, hideValues)}
              </span>
            </div>
          </div>
          <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between text-xs">
            <span className="text-[#475569] dark:text-[#94A3B8]">Venda Bruta (Shoppbud)</span>
            <span className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
              {formatMoney(summary.latestCheckpoint?.grossSalesShoppbud || 0, hideValues)}
            </span>
          </div>
        </section>

        {/* Card 3: Teto de Compras de Reposição */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Teto de Compras de Reposição
              </p>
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
            </div>
            <button
              type="button"
              onClick={openCeilingEditor}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
              title="Ajustar teto de compras"
              aria-label="Ajustar teto de compras"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                Usado: {formatMoney(summary.consumidoReposicao, hideValues)}
              </span>
              <span
                className={`num-value ${
                  summary.isExceeded
                    ? 'text-[#B91C1C] dark:text-[#EF4444]'
                    : summary.isWarning80
                      ? 'text-[#B45309] dark:text-[#F59E0B]'
                      : 'text-[#047857] dark:text-[#10B981]'
                }`}
              >
                {summary.percentUsed}%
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
      {summary.isWarning80 && (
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
                Líquido do ciclo × Compromissos × Teto de Reposição × Consumido
              </p>
            </div>
            {summary.isWarning80 && (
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
                O que falta pagar no ciclo × Caixa disponível para receber/resgatar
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
              {coverageGap >= 0 ? 'Folga estimada sobre o que falta pagar' : 'Falta de caixa p/ cobrir pendências'}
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

      {/* Histórico de Checkpoints */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
            <span>Histórico de Checkpoints ({checkpoints.length})</span>
          </h2>
          {!cycleLocked && (
            <button
              type="button"
              onClick={openCheckpointModal}
              className="text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
            >
              + Novo checkpoint
            </button>
          )}
        </div>

        {checkpoints.length === 0 ? (
          <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-4 text-center">
            Toque em <strong>Registrar Checkpoint</strong> para informar Venda Bruta (Shoppbud),
            Disponível para saque e Saldo PagBank. O sistema calcula Total Líquido e Retenção
            Efetiva automaticamente.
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
                    Bruto {formatMoney(cp.grossSalesShoppbud, hideValues)} · Shoppbud{' '}
                    {formatMoney(cp.availableShoppbud, hideValues)} · PagBank{' '}
                    {formatMoney(cp.pagbankBalance, hideValues)}
                  </p>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <div className="text-left sm:text-right">
                    <p className="font-bold num-value text-sm text-[#047857] dark:text-[#10B981]">
                      Líquido {formatMoney(cp.totalNetCycle, hideValues)}
                    </p>
                    <p className="text-[11px] num-value text-[#475569] dark:text-[#94A3B8]">
                      Retenção {hideValues ? '••%' : `${cp.retentionPct.toFixed(1).replace('.', ',')}%`} (
                      {formatMoney(cp.retentionAmount, hideValues)})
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

      {/* Modal: Registrar Checkpoint (strictly 3 fields + automatic date/time) */}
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
                  Registrar Checkpoint
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Ciclo {formatCompetenciaLong(selectedCompetencia)} · Data/hora gravadas
                  automaticamente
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

            <div className="p-5 space-y-4">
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
                  required
                  value={pagbankInput}
                  onChange={(e) => setPagbankInput(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              {/* Live Calculated Preview */}
              <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <p className="text-[#475569] dark:text-[#94A3B8]">Total Líquido do Ciclo</p>
                  <p className="text-base font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                    {formatMoney(previewNet, hideValues)}
                  </p>
                </div>
                <div>
                  <p className="text-[#475569] dark:text-[#94A3B8]">Retenção Efetiva</p>
                  <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {previewRetPct.toFixed(1).replace('.', ',')}%{' '}
                    <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                      ({formatMoney(previewRetBRL, hideValues)})
                    </span>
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
                className="min-h-[46px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-sm font-semibold"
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
