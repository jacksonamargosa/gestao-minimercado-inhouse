import { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Lock,
  Minus,
  TrendingUp,
} from 'lucide-react';
import {
  PALETTE,
  type ClosingStatus,
  type DisplayMode,
  type LocalFinanceDB,
  type MonthlyClosingRecord,
} from '../types/finance';
import { computeMonthTotals } from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompetenciaShort,
  formatMoney,
} from '../utils/format';

interface StoreEvolutionPanelProps {
  db: LocalFinanceDB;
  theme: 'light' | 'dark';
  hideValues: boolean;
  selectedCompetencia: string;
  displayMode?: DisplayMode;
  onSelectCompetencia?: (comp: string) => void;
  onOpenClosingTab?: (comp: string) => void;
  compactHeader?: boolean;
}

interface EvolutionRow {
  competencia: string;
  salesCompetencia: string;
  label: string;
  grossSales: number;
  netReceived: number;
  otherReceiptsTotal: number;
  totalReceived: number;
  totalOutflows: number;
  franchiseCostBRL: number;
  franchiseCostPct: number;
  netProfit: number;
  evandroProLabore30: number;
  status: ClosingStatus;
  hasOfficialClosing: boolean;
  grossVarPct: number | null;
  netVarPct: number | null;
}

function formatCompactAxisBRL(value: number, hideValues: boolean): string {
  if (hideValues) return '•••';
  if (Math.abs(value) >= 1000) {
    return `R$${(value / 1000).toFixed(1).replace('.', ',')}k`;
  }
  return `R$${Math.round(value)}`;
}

function formatPctBR(value: number, decimals = 1): string {
  return `${value.toFixed(decimals).replace('.', ',')}%`;
}

function calcVarPct(current: number, previous: number | null): number | null {
  if (previous === null || previous <= 0 || current <= 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

function StatusCell({ status, isOfficial }: { status: ClosingStatus; isOfficial: boolean }) {
  if (!isOfficial) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#475569] dark:text-[#94A3B8]">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>Previsto</span>
      </span>
    );
  }
  if (status === 'Fechado') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#047857] dark:text-[#10B981]">
        <Lock className="w-3.5 h-3.5 shrink-0" />
        <span>Fechado</span>
      </span>
    );
  }
  if (status === 'Conferido') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6]">
        <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
        <span>Conferido</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B45309] dark:text-[#F59E0B]">
      <Clock className="w-3.5 h-3.5 shrink-0" />
      <span>Aberto</span>
    </span>
  );
}

export function StoreEvolutionPanel({
  db,
  theme,
  hideValues,
  selectedCompetencia,
  displayMode = 'auto',
  onSelectCompetencia,
  onOpenClosingTab,
  compactHeader = false,
}: StoreEvolutionPanelProps) {
  const isCompactMode = displayMode === 'compact';
  const colors = theme === 'dark' ? PALETTE.dark : PALETTE.light;
  const gridStroke = theme === 'dark' ? '#243044' : '#E2E8F0';
  const axisColor = theme === 'dark' ? '#94A3B8' : '#475569';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#141B29' : '#FFFFFF',
    borderColor: theme === 'dark' ? '#243044' : '#E2E8F0',
    borderRadius: '12px',
    fontSize: '12px',
    color: theme === 'dark' ? '#F8FAFC' : '#0F172A',
  };

  const [rangeFilter, setRangeFilter] = useState<'6m' | '12m' | 'all'>('12m');

  // Build chronological evolution series strictly from Fechamento_Mensal records
  const allClosingRows = useMemo<EvolutionRow[]>(() => {
    const records: MonthlyClosingRecord[] = Object.values(db.monthlyClosings).sort((a, b) =>
      a.competencia.localeCompare(b.competencia)
    );

    return records.map((rec, idx) => {
      const prev = idx > 0 ? records[idx - 1] : null;
      const otherReceiptsTotal = Number((rec.otherReceiptsTotal || 0).toFixed(2));
      const zeuNet80 = Number(((rec.restock50 || 0) + (rec.surplus30 || 0)).toFixed(2));
      const totalReceived = Number((rec.netReceived + otherReceiptsTotal + zeuNet80).toFixed(2));
      const totalOutflows = Number(
        (
          (rec.totalBillsFixed || 0) +
          (rec.totalCards || 0) +
          (rec.fuelTotal || 0) +
          (rec.zeuMonitoringAmount || 0)
        ).toFixed(2)
      );

      return {
        competencia: rec.competencia,
        salesCompetencia: rec.salesCompetencia || addMonthsToCompetencia(rec.competencia, -1),
        label: formatCompetenciaShort(rec.competencia),
        grossSales: Number(rec.grossSales.toFixed(2)),
        netReceived: Number(rec.netReceived.toFixed(2)),
        otherReceiptsTotal,
        totalReceived,
        totalOutflows,
        franchiseCostBRL: Number(rec.franchiseCostBRL.toFixed(2)),
        franchiseCostPct: Number(rec.franchiseCostPct.toFixed(2)),
        netProfit: Number(rec.netProfit.toFixed(2)),
        evandroProLabore30: Number(rec.evandroProLabore30.toFixed(2)),
        status: rec.status,
        hasOfficialClosing: true,
        grossVarPct: calcVarPct(rec.grossSales, prev ? prev.grossSales : null),
        netVarPct: calcVarPct(rec.netReceived, prev ? prev.netReceived : null),
      };
    });
  }, [db.monthlyClosings]);

  // Slice according to rangeFilter
  const visibleRows = useMemo(() => {
    if (rangeFilter === '6m') return allClosingRows.slice(-6);
    if (rangeFilter === '12m') return allClosingRows.slice(-12);
    return allClosingRows;
  }, [allClosingRows, rangeFilter]);

  // KPI summary over visible period
  const periodSummary = useMemo(() => {
    if (visibleRows.length === 0) return null;
    const count = visibleRows.length;
    const totalGross = visibleRows.reduce((acc, r) => acc + r.grossSales, 0);
    const totalNet = visibleRows.reduce((acc, r) => acc + r.netReceived, 0);
    const totalOutflows = visibleRows.reduce((acc, r) => acc + r.totalOutflows, 0);
    const totalProfit = visibleRows.reduce((acc, r) => acc + r.netProfit, 0);
    const totalEvandro = visibleRows.reduce((acc, r) => acc + r.evandroProLabore30, 0);
    const avgRetentionPct =
      totalGross > 0 ? Number((((totalGross - totalNet) / totalGross) * 100).toFixed(2)) : 0;
    const positiveMonths = visibleRows.filter((r) => r.netProfit >= 0).length;
    const avgMonthlyProfit = Number((totalProfit / count).toFixed(2));
    return {
      count,
      totalGross: Number(totalGross.toFixed(2)),
      totalNet: Number(totalNet.toFixed(2)),
      totalOutflows: Number(totalOutflows.toFixed(2)),
      totalProfit: Number(totalProfit.toFixed(2)),
      totalEvandro: Number(totalEvandro.toFixed(2)),
      avgRetentionPct,
      positiveMonths,
      avgMonthlyProfit,
    };
  }, [visibleRows]);

  const currentMonthTotals = useMemo(
    () => computeMonthTotals(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  // Empty state when no closings have been saved yet
  if (allClosingRows.length === 0) {
    return (
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#0057B8] dark:text-[#3B82F6]">
              <TrendingUp className="w-4 h-4" />
              <span>Evolução Histórica da Loja (Master)</span>
            </div>
            <h2 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Ainda não há ciclos registrados em Fechamento_Mensal
            </h2>
            <p className="text-xs sm:text-sm text-[#475569] dark:text-[#94A3B8] max-w-2xl leading-relaxed">
              Assim que você salvar a Venda Bruta e o Líquido Recebido do primeiro ciclo (ex.:{' '}
              <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                {formatCompetenciaShort(selectedCompetencia)}
              </span>{' '}
              — contas atuais de{' '}
              <span className="num-value font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(currentMonthTotals.totalContasPagar, hideValues)}
              </span>
              ), os gráficos comparativos e a tabela mês a mês aparecerão automaticamente aqui.
            </p>
          </div>
          {onOpenClosingTab && (
            <button
              type="button"
              onClick={() => onOpenClosingTab(selectedCompetencia)}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
            >
              Registrar primeiro ciclo
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header + Period Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#0057B8] dark:text-[#3B82F6]">
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Painel Master · Saúde & Evolução da Loja</span>
          </div>
          {!compactHeader && (
            <h2 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
              Histórico de Vendas, Retenção e Resultado Líquido
            </h2>
          )}
        </div>

        <div className="inline-flex items-center bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-xl p-1 self-start sm:self-auto">
          {(
            [
              { id: '6m', label: '6 meses' },
              { id: '12m', label: '12 meses' },
              { id: 'all', label: `Tudo (${allClosingRows.length})` },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setRangeFilter(opt.id)}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                rangeFilter === opt.id
                  ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                  : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Period Summary Strip */}
      {periodSummary && (
        <div
          className={`grid gap-3 ${
            isCompactMode ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
          }`}
        >
          <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
              Venda Bruta ({periodSummary.count} {periodSummary.count === 1 ? 'mês' : 'meses'})
            </p>
            <p className="mt-1.5 text-lg sm:text-xl font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
              {formatMoney(periodSummary.totalGross, hideValues)}
            </p>
            <p className="mt-1 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
              Líquido: {formatMoney(periodSummary.totalNet, hideValues)}
            </p>
          </div>

          <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
              Retenção Média Franquia
            </p>
            <p className="mt-1.5 text-lg sm:text-xl font-semibold num-value text-[#B45309] dark:text-[#F59E0B]">
              {hideValues ? '•••' : formatPctBR(periodSummary.avgRetentionPct, 2)}
            </p>
            <p className="mt-1 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
              Saídas: {formatMoney(periodSummary.totalOutflows, hideValues)}
            </p>
          </div>

          <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
              Lucro Líquido Acumulado
            </p>
            <p
              className={`mt-1.5 text-lg sm:text-xl font-semibold num-value ${
                periodSummary.totalProfit >= 0
                  ? 'text-[#047857] dark:text-[#10B981]'
                  : 'text-[#B91C1C] dark:text-[#EF4444]'
              }`}
            >
              {formatMoney(periodSummary.totalProfit, hideValues)}
            </p>
            <p className="mt-1 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
              Média/mês: {formatMoney(periodSummary.avgMonthlyProfit, hideValues)}
            </p>
          </div>

          <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
              Consistência & Evandro 30%
            </p>
            <p className="mt-1.5 text-lg sm:text-xl font-semibold num-value text-[#0057B8] dark:text-[#3B82F6]">
              {formatMoney(periodSummary.totalEvandro, hideValues)}
            </p>
            <p className="mt-1 text-[11px] text-[#475569] dark:text-[#94A3B8] inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#047857] dark:text-[#10B981] shrink-0" />
              <span>
                {periodSummary.positiveMonths}/{periodSummary.count} ciclos no azul
              </span>
            </p>
          </div>
        </div>
      )}

      {/* Charts Grid: Chart 1 (Bruta x Líquido x Saídas) + Chart 2 (Retenção % x Resultado Líquido) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Chart 1: Venda Bruta x Líquido Recebido x Saídas Totais */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5">
          <div className="mb-3">
            <h3 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Venda Bruta × Líquido Recebido × Saídas Totais
            </h3>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Acompanhe o faturamento do minimercado frente às despesas totais por ciclo
            </p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={visibleRows} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => formatCompactAxisBRL(Number(v), hideValues)}
                  width={56}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(value: unknown, name: unknown) => [
                    formatMoney(Number(value || 0), hideValues),
                    String(name || ''),
                  ]}
                  labelFormatter={(label) => `Ciclo: ${label}`}
                />
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                <Bar
                  dataKey="grossSales"
                  name="Venda Bruta"
                  fill={colors.accent}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={24}
                />
                <Bar
                  dataKey="netReceived"
                  name="Líquido Recebido"
                  fill={colors.positive}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={24}
                />
                <Line
                  type="monotone"
                  dataKey="totalOutflows"
                  name="Saídas Totais"
                  stroke={colors.warning}
                  strokeWidth={2.5}
                  dot={{ r: 3.5, fill: colors.warning }}
                  activeDot={{ r: 5 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Chart 2: Margem / Retenção (%) e Resultado Líquido do Ciclo (R$) */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5">
          <div className="mb-3">
            <h3 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Custo da Franquia (%) × Resultado Líquido (R$)
            </h3>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Veja se a retenção da franquia está sob controle e se sobra lucro todo mês
            </p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={visibleRows} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="left"
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => formatCompactAxisBRL(Number(v), hideValues)}
                  width={56}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fill: colors.fixos, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => (hideValues ? '••' : `${Number(v).toFixed(0)}%`)}
                  width={40}
                />
                <ReferenceLine yAxisId="left" y={0} stroke={gridStroke} strokeWidth={1.5} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(value: unknown, name: unknown) => {
                    const labelStr = String(name || '');
                    const num = Number(value || 0);
                    if (labelStr.includes('%')) {
                      return [hideValues ? '•••' : formatPctBR(num, 2), labelStr];
                    }
                    return [formatMoney(num, hideValues), labelStr];
                  }}
                  labelFormatter={(label) => `Ciclo: ${label}`}
                />
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                <Bar
                  yAxisId="left"
                  dataKey="netProfit"
                  name="Resultado Líquido (R$)"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={28}
                >
                  {visibleRows.map((entry) => (
                    <Cell
                      key={entry.competencia}
                      fill={entry.netProfit >= 0 ? colors.positive : colors.negative}
                    />
                  ))}
                </Bar>
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="franchiseCostPct"
                  name="Custo Franquia (%)"
                  stroke={colors.fixos}
                  strokeWidth={2.5}
                  dot={{ r: 3.5, fill: colors.fixos }}
                  activeDot={{ r: 5 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Compact Month-by-Month Historical Table */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#243044] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Evolução Mês a Mês (Fechamento_Mensal)
            </h3>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Toque em qualquer linha para abrir e auditar o fechamento daquele ciclo
            </p>
          </div>
          <span className="text-xs font-medium text-[#475569] dark:text-[#94A3B8] num-value">
            {visibleRows.length} {visibleRows.length === 1 ? 'ciclo' : 'ciclos'}
          </span>
        </div>

        {/* Mobile Stacked Cards (shown on < md, or forced when displayMode === 'compact') */}
        <div
          className={`${
            isCompactMode ? 'block' : 'block md:hidden'
          } divide-y divide-[#E2E8F0] dark:divide-[#243044]`}
        >
          {[...visibleRows].reverse().map((row) => {
            const isSelected = row.competencia === selectedCompetencia;
            const handleCardClick = () => {
              if (onSelectCompetencia) onSelectCompetencia(row.competencia);
              if (onOpenClosingTab) onOpenClosingTab(row.competencia);
            };
            return (
              <button
                key={row.competencia}
                type="button"
                onClick={handleCardClick}
                className={`w-full text-left p-4 space-y-3 transition-colors ${
                  isSelected
                    ? 'bg-[#0057B8]/6 dark:bg-[#3B82F6]/10'
                    : 'hover:bg-[#F4F6F8] dark:hover:bg-[#0B0F17]/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] capitalize">
                      {row.label}
                    </p>
                    <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                      Vendas {formatCompetenciaShort(row.salesCompetencia)}
                    </p>
                  </div>
                  <StatusCell status={row.status} isOfficial={row.hasOfficialClosing} />
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">Venda Bruta</p>
                    <p className="mt-0.5 font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(row.grossSales, hideValues)}
                    </p>
                    {row.grossVarPct !== null && !hideValues && (
                      <p
                        className={`text-[11px] font-semibold num-value mt-0.5 ${
                          row.grossVarPct >= 0
                            ? 'text-[#047857] dark:text-[#10B981]'
                            : 'text-[#B91C1C] dark:text-[#EF4444]'
                        }`}
                      >
                        {row.grossVarPct >= 0 ? '+' : ''}
                        {formatPctBR(row.grossVarPct, 1)} vs mês ant.
                      </p>
                    )}
                  </div>

                  <div className="p-2.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      Líquido · Ret. {hideValues ? '•••' : formatPctBR(row.franchiseCostPct, 1)}
                    </p>
                    <p className="mt-0.5 font-semibold num-value text-[#047857] dark:text-[#10B981]">
                      {formatMoney(row.netReceived, hideValues)}
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] num-value mt-0.5">
                      Saídas: {formatMoney(row.totalOutflows, hideValues)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0] dark:border-[#243044] text-xs">
                  <div>
                    <span className="text-[#475569] dark:text-[#94A3B8]">Lucro: </span>
                    <span
                      className={`font-bold num-value ${
                        row.netProfit >= 0
                          ? 'text-[#047857] dark:text-[#10B981]'
                          : 'text-[#B91C1C] dark:text-[#EF4444]'
                      }`}
                    >
                      {formatMoney(row.netProfit, hideValues)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#475569] dark:text-[#94A3B8]">Evandro 30%: </span>
                    <span className="font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                      {formatMoney(row.evandroProLabore30, hideValues)}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Desktop Table (md+, hidden in compact mode) */}
        <div className={`${isCompactMode ? 'hidden' : 'hidden md:block'} overflow-x-auto`}>
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                <th className="py-2.5 px-4">Mês</th>
                <th className="py-2.5 px-3 text-right">Venda Bruta</th>
                <th className="py-2.5 px-3 text-right">Var. %</th>
                <th className="py-2.5 px-3 text-right">Líquido</th>
                <th className="py-2.5 px-3 text-right">Retenção</th>
                <th className="py-2.5 px-3 text-right">Saídas</th>
                <th className="py-2.5 px-3 text-right">Lucro Líquido</th>
                <th className="py-2.5 px-3 text-right">Evandro 30%</th>
                <th className="py-2.5 px-4 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#243044] text-xs sm:text-sm">
              {[...visibleRows].reverse().map((row) => {
                const isSelected = row.competencia === selectedCompetencia;
                const handleRowClick = () => {
                  if (onSelectCompetencia) onSelectCompetencia(row.competencia);
                  if (onOpenClosingTab) onOpenClosingTab(row.competencia);
                };

                return (
                  <tr
                    key={row.competencia}
                    onClick={handleRowClick}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#0057B8]/6 dark:bg-[#3B82F6]/10'
                        : 'hover:bg-[#F4F6F8] dark:hover:bg-[#0B0F17]/60'
                    }`}
                  >
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] capitalize">
                        {row.label}
                      </div>
                      <div className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        Vendas {formatCompetenciaShort(row.salesCompetencia)}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right num-value font-medium text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                      {formatMoney(row.grossSales, hideValues)}
                    </td>
                    <td className="py-3 px-3 text-right num-value whitespace-nowrap">
                      {row.grossVarPct === null || hideValues ? (
                        <span className="inline-flex items-center justify-end gap-0.5 text-xs text-[#475569] dark:text-[#94A3B8]">
                          <Minus className="w-3 h-3" />
                        </span>
                      ) : row.grossVarPct >= 0 ? (
                        <span className="inline-flex items-center justify-end gap-0.5 text-xs font-semibold text-[#047857] dark:text-[#10B981]">
                          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                          +{formatPctBR(row.grossVarPct, 1)}
                        </span>
                      ) : (
                        <span className="inline-flex items-center justify-end gap-0.5 text-xs font-semibold text-[#B91C1C] dark:text-[#EF4444]">
                          <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
                          {formatPctBR(row.grossVarPct, 1)}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right num-value font-medium text-[#047857] dark:text-[#10B981] whitespace-nowrap">
                      {formatMoney(row.netReceived, hideValues)}
                      {row.otherReceiptsTotal > 0 && (
                        <div className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                          +{formatMoney(row.otherReceiptsTotal, hideValues)} outros
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right num-value text-[#475569] dark:text-[#94A3B8] whitespace-nowrap">
                      {hideValues ? '•••' : formatPctBR(row.franchiseCostPct, 1)}
                    </td>
                    <td className="py-3 px-3 text-right num-value text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                      {formatMoney(row.totalOutflows, hideValues)}
                    </td>
                    <td
                      className={`py-3 px-3 text-right num-value font-semibold whitespace-nowrap ${
                        row.netProfit >= 0
                          ? 'text-[#047857] dark:text-[#10B981]'
                          : 'text-[#B91C1C] dark:text-[#EF4444]'
                      }`}
                    >
                      {formatMoney(row.netProfit, hideValues)}
                    </td>
                    <td className="py-3 px-3 text-right num-value font-semibold text-[#0057B8] dark:text-[#3B82F6] whitespace-nowrap">
                      {formatMoney(row.evandroProLabore30, hideValues)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <StatusCell status={row.status} isOfficial={row.hasOfficialClosing} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
