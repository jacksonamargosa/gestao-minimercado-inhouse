import { useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarRange,
  Layers,
  LineChart as LineChartIcon,
  ShieldCheck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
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
import { PALETTE, type HistoricalCashViewMode, type LocalFinanceDB } from '../types/finance';
import {
  computeHistoricalBusinessAnalysis,
  PARTNERSHIP_START_COMPETENCIA,
} from '../storage/localDb';
import {
  formatCompactBRL,
  formatCompetenciaShort,
  formatMoney,
} from '../utils/format';
import type { ThemeMode } from '../hooks/useTheme';

type ChartViewMode = 'conjunto' | 'fases' | 'anual';

interface HistoricalAnalyticsSectionProps {
  db: LocalFinanceDB;
  selectedCompetencia: string;
  onSelectCompetencia: (comp: string) => void;
  theme: ThemeMode;
  hideValues: boolean;
  cashViewMode?: HistoricalCashViewMode;
}

export function HistoricalAnalyticsSection({
  db,
  selectedCompetencia,
  onSelectCompetencia,
  theme,
  hideValues,
  cashViewMode = 'caixa_real',
}: HistoricalAnalyticsSectionProps) {
  const [viewMode, setViewMode] = useState<ChartViewMode>('conjunto');
  const colors = theme === 'dark' ? PALETTE.dark : PALETTE.light;

  const analysis = useMemo(
    () => computeHistoricalBusinessAnalysis(db, cashViewMode),
    [db, cashViewMode]
  );

  const series = analysis.series;
  const seriesWithMA3 = useMemo(
    () =>
      series.map((pt, idx) => {
        const start = Math.max(0, idx - 2);
        const windowPts = series.slice(start, idx + 1);
        const avg =
          windowPts.reduce((acc, item) => acc + item.saldoLiquido, 0) /
          Math.max(1, windowPts.length);
        return {
          ...pt,
          mediaMovel3m: Number(avg.toFixed(2)),
        };
      }),
    [series]
  );
  const partnershipSeries = analysis.partnershipSeries;

  // Find the exact label for the 2026-03 partnership vertical marker if within series
  const partnershipMarkerLabel = useMemo(() => {
    const exact = series.find((p) => p.competencia === PARTNERSHIP_START_COMPETENCIA);
    if (exact) return exact.label;
    const firstAfter = series.find((p) => p.competencia >= PARTNERSHIP_START_COMPETENCIA);
    return firstAfter ? firstAfter.label : null;
  }, [series]);

  // Phase comparison bar chart data
  const phaseChartData = useMemo(
    () => [
      {
        fase: 'Legado (22–25)',
        vendaBruta: analysis.phases.legado.avgVendaBruta,
        entradas: analysis.phases.legado.avgEntradas,
        debitos: analysis.phases.legado.avgDebitos,
        saldo: analysis.phases.legado.avgSaldo,
      },
      {
        fase: 'Pré-Parceria (26/01–02)',
        vendaBruta: analysis.phases.pre_parceria.avgVendaBruta,
        entradas: analysis.phases.pre_parceria.avgEntradas,
        debitos: analysis.phases.pre_parceria.avgDebitos,
        saldo: analysis.phases.pre_parceria.avgSaldo,
      },
      {
        fase: 'Parceria 70/30 (26/03+)',
        vendaBruta: analysis.phases.parceria.avgVendaBruta,
        entradas: analysis.phases.parceria.avgEntradas,
        debitos: analysis.phases.parceria.avgDebitos,
        saldo: analysis.phases.parceria.avgSaldo,
      },
    ],
    [analysis.phases]
  );

  // Annual chart data — prioritize 2023..2026+ (include 2022 if present)
  const annualChartData = useMemo(() => {
    const filtered = analysis.years.filter((y) => Number(y.year) >= 2023);
    return filtered.length > 0 ? filtered : analysis.years;
  }, [analysis.years]);

  // 70/30 chart: ONLY cycles >= 2026-03, plotting active saldoLiquido vs. real Repasse 30% (0 on real deficit)
  const partnership7030ChartData = useMemo(
    () =>
      partnershipSeries.map((pt) => ({
        competencia: pt.competencia,
        label: pt.label,
        saldoLiquido: pt.saldoLiquido,
        repasse30: pt.saldoLiquidoReal > 0 ? pt.repasseEvandro30 : 0,
        retido70: pt.saldoLiquidoReal > 0 ? pt.retidoLoja70 : 0,
        isDeficit: pt.saldoLiquido <= 0,
      })),
    [partnershipSeries]
  );

  const rangeSubtitle =
    analysis.earliestCycle && analysis.latestCycle
      ? `${formatCompetenciaShort(analysis.earliestCycle)} a ${formatCompetenciaShort(
          analysis.latestCycle
        )} · ${analysis.totalCycles} ciclo(s)`
      : 'Sincronize com o Google Sheets para carregar Historico_Fechamento';

  return (
    <div className="space-y-4">
      {/* Main Historical Charts Panel with 3-mode Recorte Selector */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <LineChartIcon className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
              <span>Evolução Histórica — Análise Separada e em Conjunto</span>
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              {rangeSubtitle} · Corte da Parceria 70/30 em Mar/26
              {cashViewMode === 'operacional_limpa'
                ? selectedCompetencia < PARTNERSHIP_START_COMPETENCIA
                  ? ' · Modo Operacional Limpa (sem Crystian)'
                  : ' · Visão Operacional'
                : ''}
            </p>
          </div>

          {/* 3-Mode Segmented Selector */}
          <div
            role="tablist"
            aria-label="Recorte dos gráficos históricos"
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]"
          >
            {(
              [
                { id: 'conjunto', label: 'Conjunto (2022–2026+)', icon: LineChartIcon },
                { id: 'fases', label: 'Separado por Fase', icon: Layers },
                { id: 'anual', label: 'Ano a Ano', icon: BarChart3 },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setViewMode(tab.id)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#141B29] text-[#0F172A] dark:text-[#F8FAFC] shadow-xs'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {series.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#334155] p-6 text-center text-xs text-[#475569] dark:text-[#94A3B8]">
            Nenhum ciclo consolidado encontrado ainda. Sincronize com o Google Sheets para carregar{' '}
            <strong>Historico_Fechamento</strong> (2022–2026+).
          </div>
        ) : (
          <>
            {/* MODE 1: CONJUNTO (2022-2026+) */}
            {viewMode === 'conjunto' && (
              <div className="space-y-3">
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={seriesWithMA3}
                      margin={{ top: 16, right: 14, left: 6, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: colors.muted, fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        interval="preserveStartEnd"
                        minTickGap={18}
                      />
                      <YAxis
                        width={62}
                        tickMargin={6}
                        tick={{ fill: colors.muted, fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v: number) => (hideValues ? '•••' : formatCompactBRL(v))}
                      />
                      <Tooltip
                        formatter={(v) => formatMoney(Number(v ?? 0), hideValues)}
                        labelFormatter={(lbl) => `Ciclo ${String(lbl)}`}
                        contentStyle={{
                          backgroundColor: colors.card,
                          borderColor: colors.border,
                          borderRadius: 12,
                          color: colors.text,
                          fontSize: 12,
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <ReferenceLine y={0} stroke={colors.muted} strokeWidth={1.6} />
                      {partnershipMarkerLabel && (
                        <ReferenceLine
                          x={partnershipMarkerLabel}
                          stroke={colors.warning}
                          strokeWidth={2}
                          strokeDasharray="5 4"
                          label={{
                            value: 'Parceria 70/30 (Mar/26)',
                            position: 'insideTopRight',
                            fill: colors.warning,
                            fontSize: 10,
                            fontWeight: 700,
                          }}
                        />
                      )}
                      <Bar
                        dataKey="entradasInter"
                        name="Entradas (Inter)"
                        fill={colors.positive}
                        radius={[4, 4, 0, 0]}
                        maxBarSize={22}
                        fillOpacity={0.82}
                      />
                      <Bar
                        dataKey="debitos"
                        name="Débitos"
                        fill={colors.fixos}
                        radius={[4, 4, 0, 0]}
                        maxBarSize={22}
                        fillOpacity={0.78}
                      />
                      <Line
                        type="linear"
                        dataKey="vendaBruta"
                        name="Venda Bruta"
                        stroke={colors.accent}
                        strokeWidth={2}
                        dot={{ r: series.length <= 24 ? 3 : 2, strokeWidth: 1.5 }}
                        activeDot={{ r: 5 }}
                      />
                      <Line
                        type="linear"
                        dataKey="saldoLiquido"
                        name="Saldo Líquido"
                        stroke={colors.warning}
                        strokeWidth={2.4}
                        dot={{ r: series.length <= 24 ? 3.5 : 2.5, strokeWidth: 1.5 }}
                        activeDot={{ r: 5.5 }}
                      />
                      <Line
                        type="linear"
                        dataKey="mediaMovel3m"
                        name="Média Móvel 3m"
                        stroke="#7C3AED"
                        strokeWidth={2}
                        strokeDasharray="6 4"
                        dot={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  Linha vertical tracejada destaca o início da <strong>Parceria 70/30</strong> em{' '}
                  <strong>2026-03</strong>. Clique em qualquer ciclo na tabela abaixo para abrir o
                  mês.
                </p>
              </div>
            )}

            {/* MODE 2: SEPARADO POR FASE */}
            {viewMode === 'fases' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {(
                    [
                      {
                        phase: analysis.phases.legado,
                        accentClass: 'border-[#64748B]/40 dark:border-[#64748B]/40',
                        badgeColor: 'text-[#475569] dark:text-[#94A3B8]',
                      },
                      {
                        phase: analysis.phases.pre_parceria,
                        accentClass: 'border-[#0057B8]/40 dark:border-[#3B82F6]/40',
                        badgeColor: 'text-[#0057B8] dark:text-[#3B82F6]',
                      },
                      {
                        phase: analysis.phases.parceria,
                        accentClass: 'border-[#047857]/45 dark:border-[#10B981]/45',
                        badgeColor: 'text-[#047857] dark:text-[#10B981]',
                      },
                    ] as const
                  ).map(({ phase, accentClass, badgeColor }) => (
                    <div
                      key={phase.key}
                      className={`rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border ${accentClass} p-3.5 space-y-2.5 text-xs`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className={`font-bold text-sm ${badgeColor}`}>{phase.title}</p>
                          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                            {phase.periodLabel} · {phase.monthsCount} ciclo(s)
                          </p>
                        </div>
                        <span
                          className={`text-xs font-extrabold num-value ${
                            phase.totalSaldoAcumulado >= 0
                              ? 'text-[#047857] dark:text-[#10B981]'
                              : 'text-[#B91C1C] dark:text-[#EF4444]'
                          }`}
                        >
                          {formatMoney(phase.totalSaldoAcumulado, hideValues)}
                        </span>
                      </div>

                      {phase.monthsCount === 0 ? (
                        <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] py-3">
                          Sem ciclos registrados nesta fase.
                        </p>
                      ) : (
                        <div className="space-y-1.5 pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
                          <div className="flex items-center justify-between">
                            <span className="text-[#475569] dark:text-[#94A3B8]">
                              Média Venda Bruta/mês
                            </span>
                            <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                              {formatMoney(phase.avgVendaBruta, hideValues)}
                            </strong>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-[#475569] dark:text-[#94A3B8]">
                              Média Entradas/mês
                            </span>
                            <strong className="num-value text-[#047857] dark:text-[#10B981]">
                              {formatMoney(phase.avgEntradas, hideValues)}
                            </strong>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-[#475569] dark:text-[#94A3B8]">
                              Média Débitos/mês
                            </span>
                            <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                              {formatMoney(phase.avgDebitos, hideValues)}
                            </strong>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-[#475569] dark:text-[#94A3B8]">
                              Média Saldo/mês
                            </span>
                            <strong
                              className={`num-value ${
                                phase.avgSaldo >= 0
                                  ? 'text-[#047857] dark:text-[#10B981]'
                                  : 'text-[#B91C1C] dark:text-[#EF4444]'
                              }`}
                            >
                              {formatMoney(phase.avgSaldo, hideValues)}
                            </strong>
                          </div>
                          <div className="pt-1.5 border-t border-[#E2E8F0]/70 dark:border-[#243044]/70 grid grid-cols-2 gap-2 text-[11px]">
                            <div>
                              <span className="text-[#475569] dark:text-[#94A3B8] block">
                                Mín. ({phase.minSaldoCiclo ? formatCompetenciaShort(phase.minSaldoCiclo) : '—'})
                              </span>
                              <strong
                                className={`num-value ${
                                  phase.minSaldo < 0
                                    ? 'text-[#B91C1C] dark:text-[#EF4444]'
                                    : 'text-[#0F172A] dark:text-[#F8FAFC]'
                                }`}
                              >
                                {formatMoney(phase.minSaldo, hideValues)}
                              </strong>
                            </div>
                            <div className="text-right">
                              <span className="text-[#475569] dark:text-[#94A3B8] block">
                                Máx. ({phase.maxSaldoCiclo ? formatCompetenciaShort(phase.maxSaldoCiclo) : '—'})
                              </span>
                              <strong className="num-value text-[#047857] dark:text-[#10B981]">
                                {formatMoney(phase.maxSaldo, hideValues)}
                              </strong>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Comparative Bar Chart of Monthly Averages by Phase */}
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={phaseChartData}
                      margin={{ top: 10, right: 12, left: 6, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                      <XAxis
                        dataKey="fase"
                        tick={{ fill: colors.muted, fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        width={62}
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
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <ReferenceLine y={0} stroke={colors.border} />
                      <Bar
                        dataKey="vendaBruta"
                        name="Média Venda Bruta"
                        fill={colors.accent}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={32}
                      />
                      <Bar
                        dataKey="entradas"
                        name="Média Entradas"
                        fill={colors.positive}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={32}
                      />
                      <Bar
                        dataKey="debitos"
                        name="Média Débitos"
                        fill={colors.fixos}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={32}
                      />
                      <Bar
                        dataKey="saldo"
                        name="Média Saldo"
                        fill={colors.warning}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={32}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* MODE 3: ANO A ANO (2023, 2024, 2025, 2026+) */}
            {viewMode === 'anual' && (
              <div className="space-y-4">
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={annualChartData}
                      margin={{ top: 10, right: 12, left: 6, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                      <XAxis
                        dataKey="year"
                        tick={{ fill: colors.muted, fontSize: 12, fontWeight: 700 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        width={66}
                        tick={{ fill: colors.muted, fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v: number) => (hideValues ? '•••' : formatCompactBRL(v))}
                      />
                      <Tooltip
                        formatter={(v) => formatMoney(Number(v ?? 0), hideValues)}
                        labelFormatter={(yr) => `Ano ${String(yr)}`}
                        contentStyle={{
                          backgroundColor: colors.card,
                          borderColor: colors.border,
                          borderRadius: 12,
                          color: colors.text,
                          fontSize: 12,
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <ReferenceLine y={0} stroke={colors.border} />
                      <Bar
                        dataKey="faturamentoBruto"
                        name="Faturamento Bruto"
                        fill={colors.accent}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={34}
                      />
                      <Bar
                        dataKey="entradas"
                        name="Entradas"
                        fill={colors.positive}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={34}
                      />
                      <Bar
                        dataKey="debitos"
                        name="Débitos"
                        fill={colors.fixos}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={34}
                      />
                      <Bar
                        dataKey="saldo"
                        name="Saldo"
                        fill={colors.warning}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={34}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                {/* Compact Annual Breakdown Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                  {analysis.years.map((yr) => (
                    <div
                      key={yr.year}
                      className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-sm text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1">
                          <CalendarRange className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#3B82F6]" />
                          {yr.year}
                        </span>
                        <span className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                          {yr.monthsCount} mes(es)
                        </span>
                      </div>
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[#475569] dark:text-[#94A3B8]">Bruto</span>
                        <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                          {formatMoney(yr.faturamentoBruto, hideValues)}
                        </strong>
                      </div>
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[#475569] dark:text-[#94A3B8]">Entradas</span>
                        <strong className="num-value text-[#047857] dark:text-[#10B981]">
                          {formatMoney(yr.entradas, hideValues)}
                        </strong>
                      </div>
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[#475569] dark:text-[#94A3B8]">Débitos</span>
                        <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                          {formatMoney(yr.debitos, hideValues)}
                        </strong>
                      </div>
                      <div className="flex justify-between text-[11px] pt-1 border-t border-[#E2E8F0] dark:border-[#243044]">
                        <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
                          Saldo
                        </span>
                        <strong
                          className={`num-value ${
                            yr.saldo >= 0
                              ? 'text-[#047857] dark:text-[#10B981]'
                              : 'text-[#B91C1C] dark:text-[#EF4444]'
                          }`}
                        >
                          {formatMoney(yr.saldo, hideValues)}
                        </strong>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* Bloco 70/30: Líquido vs. Repasse 30% apenas nos ciclos >= 2026-03 (déficits zerados) */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
              <span>Bloco Parceria 70/30 — Líquido vs. Repasse 30% (2026-03+)</span>
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Plota apenas ciclos a partir de Mar/2026 · Repasse 30% aplicado somente quando Saldo
              &gt; 0 (déficits mantidos em R$ 0,00)
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs num-value shrink-0">
            <span className="text-[#475569] dark:text-[#94A3B8]">
              Repasses 30%:{' '}
              <strong className="text-[#0057B8] dark:text-[#3B82F6]">
                {formatMoney(analysis.parceriaRepasses30Total, hideValues)}
              </strong>
            </span>
          </div>
        </div>

        {partnership7030ChartData.length === 0 ? (
          <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-4 text-center border border-dashed border-[#CBD5E1] dark:border-[#334155] rounded-xl">
            Nenhum ciclo a partir de 2026-03 disponível ainda.
          </p>
        ) : (
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={partnership7030ChartData}
                margin={{ top: 10, right: 12, left: 6, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: colors.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  width={62}
                  tick={{ fill: colors.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => (hideValues ? '•••' : formatCompactBRL(v))}
                />
                <Tooltip
                  formatter={(v, name) => {
                    const num = Number(v ?? 0);
                    if (name === 'Repasse 30% Evandro' && num === 0) {
                      return 'R$ 0,00 (sem distribuição)';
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
                <ReferenceLine y={0} stroke={colors.border} strokeWidth={1.5} />
                <Bar
                  dataKey="saldoLiquido"
                  name="Saldo Líquido"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={32}
                >
                  {partnership7030ChartData.map((entry) => (
                    <Cell
                      key={entry.competencia}
                      fill={entry.isDeficit ? colors.negative : colors.positive}
                    />
                  ))}
                </Bar>
                <Bar
                  dataKey="repasse30"
                  name="Repasse 30% Evandro"
                  fill={colors.evandro}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={28}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Clickable Historical Cycles Table (most recent first) */}
        {series.length > 0 && (
          <div className="overflow-x-auto scroll-strip pt-2 border-t border-[#E2E8F0] dark:border-[#243044] max-h-64 overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-white dark:bg-[#141B29]">
                <tr className="text-[#475569] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#243044]">
                  <th className="py-2 pr-3 font-semibold">Ciclo</th>
                  <th className="py-2 px-2 font-semibold text-right">Venda Bruta</th>
                  <th className="py-2 px-2 font-semibold text-right">Entradas (Inter)</th>
                  <th className="py-2 px-2 font-semibold text-right">Débitos</th>
                  <th className="py-2 px-2 font-semibold text-right">Saldo Líq.</th>
                  <th className="py-2 pl-2 font-semibold text-right">70% / 30%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#243044]/70">
                {[...series].reverse().map((pt) => {
                  const isCurrent = pt.competencia === selectedCompetencia;
                  return (
                    <tr
                      key={pt.competencia}
                      onClick={() => onSelectCompetencia(pt.competencia)}
                      className={`cursor-pointer transition-colors ${
                        isCurrent
                          ? 'bg-[#0057B8]/8 dark:bg-[#3B82F6]/15'
                          : 'hover:bg-[#F4F6F8] dark:hover:bg-[#0B0F17]'
                      }`}
                    >
                      <td className="py-2 pr-3 font-semibold text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                        {pt.label}{' '}
                        <span className="text-[10px] font-normal text-[#475569] dark:text-[#94A3B8]">
                          · {pt.status}
                          {pt.isHistoricalFallback ? ' · Hist.' : ''}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(pt.vendaBruta, hideValues)}
                      </td>
                      <td className="py-2 px-2 text-right num-value text-[#047857] dark:text-[#10B981]">
                        {formatMoney(pt.entradasInter, hideValues)}
                      </td>
                      <td className="py-2 px-2 text-right num-value text-[#475569] dark:text-[#94A3B8]">
                        {formatMoney(pt.debitos, hideValues)}
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-bold num-value ${
                          pt.saldoLiquido >= 0
                            ? 'text-[#047857] dark:text-[#10B981]'
                            : 'text-[#B91C1C] dark:text-[#EF4444]'
                        }`}
                      >
                        {formatMoney(pt.saldoLiquido, hideValues)}
                      </td>
                      <td className="py-2 pl-2 text-right num-value text-[#475569] dark:text-[#94A3B8] whitespace-nowrap">
                        {pt.competencia >= PARTNERSHIP_START_COMPETENCIA
                          ? `${formatMoney(pt.retidoLoja70, hideValues)} / ${formatMoney(
                              pt.repasseEvandro30,
                              hideValues
                            )}`
                          : 'Pré-70/30'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
