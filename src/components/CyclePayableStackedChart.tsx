import { useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import type { LocalFinanceDB } from '../types/finance';
import {
  computeCyclePayableBreakdown,
  type CyclePayableSlice,
} from '../storage/localDb';
import { formatCompetenciaShort, formatMoney } from '../utils/format';

export type PayableSliceKey = 'cartoes' | 'recorrentes' | 'avulsos_pix';

interface CyclePayableStackedChartProps {
  db: LocalFinanceDB;
  selectedCompetencia: string;
  hideValues: boolean;
  activeSlice: PayableSliceKey | null;
  onSelectSlice: (slice: PayableSliceKey | null) => void;
}

const SLICE_STYLE: Record<
  PayableSliceKey,
  {
    bar: string;
    dot: string;
    legendActive: string;
    legendIdle: string;
    subtitle: string;
  }
> = {
  cartoes: {
    bar: 'bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#3B82F6] dark:hover:bg-[#60A5FA]',
    dot: 'bg-[#2563EB] dark:bg-[#60A5FA]',
    legendActive:
      'bg-[#EFF6FF] dark:bg-[#1E293B] border-[#2563EB]/60 dark:border-[#60A5FA]/70 text-[#1E40AF] dark:text-[#DBEAFE]',
    legendIdle:
      'bg-white dark:bg-[#1E293B]/60 border-[#E2E8F0] dark:border-[#2A384C] text-[#334155] dark:text-[#CBD5E1] hover:border-[#2563EB]/45 dark:hover:border-[#60A5FA]/45',
    subtitle: 'Atacadão + Inter + Evandro',
  },
  recorrentes: {
    bar: 'bg-[#6D28D9] hover:bg-[#5B21B6] dark:bg-[#8B5CF6] dark:hover:bg-[#A78BFA]',
    dot: 'bg-[#6D28D9] dark:bg-[#A78BFA]',
    legendActive:
      'bg-[#F5F3FF] dark:bg-[#27203B] border-[#6D28D9]/60 dark:border-[#A78BFA]/70 text-[#5B21B6] dark:text-[#EDE9FE]',
    legendIdle:
      'bg-white dark:bg-[#1E293B]/60 border-[#E2E8F0] dark:border-[#2A384C] text-[#334155] dark:text-[#CBD5E1] hover:border-[#6D28D9]/45 dark:hover:border-[#A78BFA]/45',
    subtitle: 'Séries mensais + Zeu (2 linhas)',
  },
  avulsos_pix: {
    bar: 'bg-[#0F766E] hover:bg-[#115E59] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF]',
    dot: 'bg-[#0F766E] dark:bg-[#2DD4BF]',
    legendActive:
      'bg-[#F0FDFA] dark:bg-[#163034] border-[#0F766E]/60 dark:border-[#2DD4BF]/70 text-[#115E59] dark:text-[#CCFBF1]',
    legendIdle:
      'bg-white dark:bg-[#1E293B]/60 border-[#E2E8F0] dark:border-[#2A384C] text-[#334155] dark:text-[#CBD5E1] hover:border-[#0F766E]/45 dark:hover:border-[#2DD4BF]/45',
    subtitle: 'Manuais / sazonais (ex.: Picolé, Marmita)',
  },
};

export function CyclePayableStackedChart({
  db,
  selectedCompetencia,
  hideValues,
  activeSlice,
  onSelectSlice,
}: CyclePayableStackedChartProps) {
  const [hoveredKey, setHoveredKey] = useState<PayableSliceKey | null>(null);

  const breakdown = useMemo(
    () => computeCyclePayableBreakdown(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const slices: CyclePayableSlice[] = useMemo(
    () => [breakdown.cartoes, breakdown.recorrentes, breakdown.avulsosPix],
    [breakdown]
  );

  const nonZeroSlices = useMemo(
    () => slices.filter((s) => s.total > 0.005),
    [slices]
  );

  const hoveredSlice = hoveredKey
    ? slices.find((s) => s.key === hoveredKey) || null
    : null;

  const curLabel = formatCompetenciaShort(selectedCompetencia);

  const handleToggleSlice = (key: PayableSliceKey) => {
    onSelectSlice(activeSlice === key ? null : key);
  };

  return (
    <section
      aria-label="Total a Pagar no Ciclo"
      className="print:hidden bg-white dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#2A384C] rounded-2xl p-4 space-y-3"
    >
      {/* Top Row: Title + Consolidated Total */}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Total a Pagar no Ciclo · {curLabel}
            </h2>
            {activeSlice && (
              <button
                type="button"
                onClick={() => onSelectSlice(null)}
                className="text-[11px] font-semibold text-[#0057B8] dark:text-[#60A5FA] hover:underline whitespace-nowrap"
              >
                Limpar recorte
              </button>
            )}
          </div>
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
            Cartões + Recorrentes + Avulsos / Boleto / Pix · clique em qualquer fatia para filtrar a lista
          </p>
        </div>

        <div className="text-right shrink-0">
          <p className="text-xl sm:text-2xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] leading-tight">
            {formatMoney(
              breakdown.totalToPay > 0
                ? breakdown.totalToPay
                : breakdown.historicalFallbackTotal ?? 0,
              hideValues
            )}
          </p>
          {breakdown.cartoesDiscounts > 0 && (
            <p className="text-[10px] font-medium text-[#475569] dark:text-[#94A3B8] num-value">
              Líquido após descontos · Bruto:{' '}
              <span>{formatMoney(breakdown.totalToPayGross, hideValues)}</span>{' '}
              <span className="text-[#047857] dark:text-[#34D399] font-semibold">
                (− {formatMoney(breakdown.cartoesDiscounts, hideValues)})
              </span>
            </p>
          )}
          {breakdown.adiantamentoSocioTotal > 0 && (
            <p className="text-[10px] font-medium text-[#92400E] dark:text-[#FCD34D] num-value">
              Adiantamento Sócio à parte: {formatMoney(breakdown.adiantamentoSocioTotal, hideValues)}
            </p>
          )}
        </div>
      </div>

      {/* Single Horizontal Stacked Bar */}
      {breakdown.totalToPay > 0 ? (
        <div
          className="relative"
          onMouseLeave={() => setHoveredKey(null)}
        >
          <div
            className="h-9 w-full rounded-xl overflow-hidden bg-[#F1F5F9] dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-[#2A384C] flex gap-[2px] p-[2px]"
            role="group"
            aria-label="Composição horizontal de saídas do ciclo"
          >
            {nonZeroSlices.map((slice) => {
              const style = SLICE_STYLE[slice.key];
              const isSelected = activeSlice === slice.key;
              const isDimmed = activeSlice !== null && !isSelected;
              const widthPct = Math.max(4, slice.pct);

              return (
                <button
                  key={slice.key}
                  type="button"
                  onClick={() => handleToggleSlice(slice.key)}
                  onMouseEnter={() => setHoveredKey(slice.key)}
                  onFocus={() => setHoveredKey(slice.key)}
                  onBlur={() => setHoveredKey((prev) => (prev === slice.key ? null : prev))}
                  style={{ width: `${widthPct}%` }}
                  aria-pressed={isSelected}
                  title={`${slice.label}: ${formatMoney(slice.total, hideValues)} (${slice.pct}%) — clique para filtrar`}
                  className={`h-full first:rounded-l-lg last:rounded-r-lg transition-opacity duration-150 flex items-center justify-center px-2 text-[11px] font-bold text-white truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[#3B82F6] ${
                    style.bar
                  } ${isDimmed ? 'opacity-40' : 'opacity-100'} ${
                    isSelected ? 'ring-2 ring-inset ring-white/85' : ''
                  }`}
                >
                  {slice.pct >= 13 && (
                    <span className="truncate num-value">
                      {slice.label} · {hideValues ? '••%' : `${slice.pct.toFixed(0)}%`}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Item-by-Item Hover / Focus Breakdown Tooltip */}
          {hoveredSlice && (
            <div
              role="tooltip"
              className="mt-2 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] px-3.5 py-2.5 shadow-sm text-xs space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[#E2E8F0] dark:border-[#2A384C]">
                <span className="inline-flex items-center gap-2 font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${SLICE_STYLE[hoveredSlice.key].dot}`}
                  />
                  <span>
                    {hoveredSlice.label} ({hoveredSlice.count}{' '}
                    {hoveredSlice.count === 1 ? 'item' : 'itens'})
                  </span>
                </span>
                <span className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(hoveredSlice.total, hideValues)}{' '}
                  <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                    ({hideValues ? '••%' : `${hoveredSlice.pct.toFixed(1)}%`})
                  </span>
                </span>
              </div>

              {hoveredSlice.items.length === 0 ? (
                <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Nenhum item lançado neste recorte no ciclo {curLabel}.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 max-h-44 overflow-y-auto pr-1">
                  {hoveredSlice.items.slice(0, 12).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 text-[11px] py-0.5"
                    >
                      <span className="min-w-0 truncate text-[#334155] dark:text-[#CBD5E1]">
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                          {item.label}
                        </strong>{' '}
                        <span className="text-[#64748B] dark:text-[#94A3B8]">
                          · {item.sublabel}
                        </span>
                      </span>
                      <span
                        className={`font-bold num-value shrink-0 ${
                          item.amount < 0
                            ? 'text-[#047857] dark:text-[#34D399]'
                            : 'text-[#0F172A] dark:text-[#F8FAFC]'
                        }`}
                      >
                        {item.amount < 0
                          ? `− ${formatMoney(Math.abs(item.amount), hideValues)}`
                          : formatMoney(item.amount, hideValues)}
                      </span>
                    </div>
                  ))}
                  {hoveredSlice.items.length > 12 && (
                    <p className="col-span-full text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] pt-1">
                      + {hoveredSlice.items.length - 12} item(ns) — clique na fatia para listar todos.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A]/60 px-3.5 py-2.5 text-xs text-[#475569] dark:text-[#94A3B8] flex items-start gap-2">
          <Info className="w-4 h-4 text-[#0057B8] dark:text-[#60A5FA] shrink-0 mt-0.5" />
          <span>
            {breakdown.historicalFallbackTotal !== null
              ? `Ciclo ${curLabel} em Modo Histórico/Consolidado (total de saídas: ${formatMoney(
                  breakdown.historicalFallbackTotal,
                  hideValues
                )}), sem detalhamento itemizado por fatia.`
              : `Nenhum compromisso operacional (Cartões, Recorrentes ou Avulsos / Boleto / Pix) registrado em ${curLabel}.`}
          </span>
        </div>
      )}

      {/* Interactive 3-Slice Legend / Filter Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {slices.map((slice) => {
          const style = SLICE_STYLE[slice.key];
          const isSelected = activeSlice === slice.key;
          return (
            <button
              key={slice.key}
              type="button"
              onClick={() => handleToggleSlice(slice.key)}
              onMouseEnter={() => setHoveredKey(slice.key)}
              onMouseLeave={() => setHoveredKey((prev) => (prev === slice.key ? null : prev))}
              aria-pressed={isSelected}
              className={`text-left rounded-xl border px-3 py-2 transition-colors ${
                isSelected ? style.legendActive : style.legendIdle
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold whitespace-nowrap">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
                  <span>{slice.label}</span>
                </span>
                <span className="text-[11px] font-semibold num-value opacity-80">
                  {hideValues ? '••%' : `${slice.pct.toFixed(0)}%`}
                </span>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(slice.total, hideValues)}
                </span>
                <span className="text-[10px] opacity-75 truncate">
                  {slice.count} {slice.count === 1 ? 'item' : 'itens'}
                </span>
              </div>
              {slice.key === 'cartoes' && breakdown.cartoesDiscounts > 0 ? (
                <p className="text-[10px] opacity-85 truncate mt-0.5 num-value">
                  Líquido · Bruto {formatMoney(breakdown.cartoesGross, hideValues)} ·{' '}
                  <span className="text-[#047857] dark:text-[#34D399] font-semibold">
                    − {formatMoney(breakdown.cartoesDiscounts, hideValues)}
                  </span>
                </p>
              ) : (
                <p className="text-[10px] opacity-75 truncate mt-0.5">{style.subtitle}</p>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
