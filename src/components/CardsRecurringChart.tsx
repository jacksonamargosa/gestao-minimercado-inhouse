import { useMemo, useState } from 'react';
import { BarChart3, ChevronLeft, ChevronRight, Info } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PALETTE, type LocalFinanceDB } from '../types/finance';
import type { ThemeMode } from '../hooks/useTheme';
import {
  computeCardsAndRecurringComparison,
  getCycleHistoricalFallback,
  type CardsAndRecurringComparisonRow,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompactBRL,
  formatCompetenciaShort,
  formatMoney,
} from '../utils/format';

type CycleViewFilter = 'ambos' | 'atual' | 'proximo';

interface CardsRecurringChartProps {
  db: LocalFinanceDB;
  selectedCompetencia: string;
  onChangeCompetencia?: (comp: string) => void;
  theme: ThemeMode;
  hideValues: boolean;
  compact?: boolean;
}

interface CustomTooltipPayloadItem {
  dataKey?: string;
  name?: string;
  value?: number;
  color?: string;
  payload?: CardsAndRecurringComparisonRow;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  hideValues: boolean;
  colors: (typeof PALETTE)[ThemeMode];
}

function ComparisonTooltip({ active, payload, hideValues, colors }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  return (
    <div
      style={{
        backgroundColor: colors.card,
        borderColor: colors.border,
        color: colors.text,
      }}
      className="rounded-xl border px-3 py-2.5 shadow-lg text-xs space-y-1.5"
    >
      <p className="font-bold">{row.label}</p>
      {payload.map((item) => {
        const isCurrent = item.dataKey === 'currentAmount';
        const count = isCurrent ? row.currentCount : row.nextCount;
        const unit = count === 1 ? row.unitSingular : row.unitPlural;
        return (
          <div key={String(item.dataKey)} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-[11px] opacity-85">
              <span
                className="w-2.5 h-2.5 rounded-sm shrink-0"
                style={{ backgroundColor: item.color }}
              />
              <span>{item.name}</span>
            </span>
            <span className="font-bold num-value">
              {formatMoney(Number(item.value ?? 0), hideValues)}{' '}
              <span className="font-normal opacity-75">
                ({count} {unit})
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function CardsRecurringChart({
  db,
  selectedCompetencia,
  onChangeCompetencia,
  theme,
  hideValues,
  compact = false,
}: CardsRecurringChartProps) {
  const colors = theme === 'dark' ? PALETTE.dark : PALETTE.light;
  const [cycleFilter, setCycleFilter] = useState<CycleViewFilter>('ambos');

  const comparison = useMemo(
    () => computeCardsAndRecurringComparison(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const historicalSummary = useMemo(
    () => getCycleHistoricalFallback(db, selectedCompetencia).record,
    [db, selectedCompetencia]
  );

  const curLabel = formatCompetenciaShort(comparison.currentCompetencia);
  const nextLabel = formatCompetenciaShort(comparison.nextCompetencia);
  const hasCurrentItemized =
    comparison.currentCardsTotal > 0.005 || comparison.currentRecurringTotal > 0.005;
  const hasAnyChartData =
    hasCurrentItemized ||
    comparison.nextCardsTotal > 0.005 ||
    comparison.nextRecurringTotal > 0.005;

  return (
    <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
      {/* Header + Cycle Filter Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
            <BarChart3 className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
            <span>Faturas por Cartão & Recorrentes ({curLabel} vs. {nextLabel})</span>
          </h2>
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
            Exclusivo Master · Comparativo por cartão e recorrentes mensais de Boletos/Pix
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {onChangeCompetencia && (
            <div className="inline-flex items-center rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17]">
              <button
                type="button"
                onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
                className="min-h-[34px] min-w-[32px] flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]"
                aria-label="Ciclo anterior"
                title="Ciclo anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-1.5 text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                {curLabel}
              </span>
              <button
                type="button"
                onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, 1))}
                className="min-h-[34px] min-w-[32px] flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]"
                aria-label="Próximo ciclo"
                title="Próximo ciclo"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          <div
            className="inline-flex items-center rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-0.5"
            role="group"
            aria-label="Filtro de ciclo no gráfico"
          >
            {(
              [
                { id: 'ambos', label: 'Atual × Próx.' },
                { id: 'atual', label: curLabel },
                { id: 'proximo', label: nextLabel },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCycleFilter(opt.id)}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  cycleFilter === opt.id
                    ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                    : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Compact Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">Cartões ({curLabel})</p>
          <p className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
            {formatMoney(comparison.currentCardsTotal, hideValues)}
          </p>
        </div>
        <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">Cartões ({nextLabel})</p>
          <p className="font-extrabold num-value text-[#0284C7] dark:text-[#38BDF8]">
            {formatMoney(comparison.nextCardsTotal, hideValues)}
          </p>
        </div>
        <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">Recorrentes ({curLabel})</p>
          <p className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
            {formatMoney(comparison.currentRecurringTotal, hideValues)}
          </p>
        </div>
        <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">Recorrentes ({nextLabel})</p>
          <p className="font-extrabold num-value text-[#0284C7] dark:text-[#38BDF8]">
            {formatMoney(comparison.nextRecurringTotal, hideValues)}
          </p>
        </div>
      </div>

      {/* Notice when current cycle has no itemized breakdown (e.g. Historico_Fechamento consolidated) */}
      {!hasCurrentItemized && (
        <div className="rounded-xl border border-[#0057B8]/25 bg-[#0057B8]/6 px-3.5 py-2.5 text-xs text-[#475569] dark:text-[#94A3B8] flex items-start gap-2">
          <Info className="w-4 h-4 text-[#0057B8] dark:text-[#60A5FA] shrink-0 mt-0.5" />
          <span>
            {historicalSummary
              ? `O ciclo ${curLabel} está em Modo Histórico/Consolidado (total de compromissos: ${formatMoney(
                  historicalSummary.totalCompromissos,
                  hideValues
                )}), sem detalhamento por cartão/recorrente.`
              : `Ainda não há lançamentos detalhados de cartões ou contas recorrentes registrados em ${curLabel}.`}
          </span>
        </div>
      )}

      {/* Grouped Bar Chart */}
      {hasAnyChartData ? (
        <div className={compact ? 'h-48 w-full' : 'h-56 w-full'}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={comparison.rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
              <XAxis
                dataKey="shortLabel"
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
                content={<ComparisonTooltip hideValues={hideValues} colors={colors} />}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {(cycleFilter === 'ambos' || cycleFilter === 'atual') && (
                <Bar
                  dataKey="currentAmount"
                  name={`Ciclo atual (${curLabel})`}
                  fill={colors.accent}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={36}
                />
              )}
              {(cycleFilter === 'ambos' || cycleFilter === 'proximo') && (
                <Bar
                  dataKey="nextAmount"
                  name={`Próximo ciclo (${nextLabel})`}
                  fill={colors.evandro}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={36}
                />
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#334155] py-8 text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
          Sem dados itemizados em {curLabel} ou {nextLabel} para plotar o comparativo por cartão.
        </div>
      )}
    </section>
  );
}
