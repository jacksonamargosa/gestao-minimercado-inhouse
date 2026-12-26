import { useMemo } from 'react';
import { ArrowRight, Compass, Layers, Repeat, ShoppingBag } from 'lucide-react';
import type { LocalFinanceDB, MainTab } from '../types/finance';
import { computeFutureCycleCashRadar } from '../storage/localDb';
import { formatCompetenciaLong, formatMoney } from '../utils/format';

interface FutureCashRadarCardProps {
  db: LocalFinanceDB;
  selectedCompetencia: string;
  hideValues: boolean;
  onNavigateTab?: (tab: MainTab) => void;
  alwaysShowWhenHasProjections?: boolean;
}

export function FutureCashRadarCard({
  db,
  selectedCompetencia,
  hideValues,
  onNavigateTab,
  alwaysShowWhenHasProjections = false,
}: FutureCashRadarCardProps) {
  const radar = useMemo(
    () => computeFutureCycleCashRadar(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  if (
    !radar.isFutureOrOpenProjection &&
    !(alwaysShowWhenHasProjections && radar.totalProjectedCommitments > 0)
  ) {
    return null;
  }

  const barWidth = Math.min(100, Math.max(0, radar.commitmentPct));
  const tone =
    radar.status === 'apertado'
      ? {
          border: 'border-[#B91C1C]/35 dark:border-[#EF4444]/40',
          badgeBg: 'bg-[#FEE2E2] dark:bg-[#EF4444]/20 text-[#B91C1C] dark:text-[#FCA5A5]',
          badgeText: radar.breathingRoom < 0 ? 'Acima da estimativa' : 'Fôlego apertado',
          valueColor: 'text-[#B91C1C] dark:text-[#EF4444]',
          barColor: 'bg-[#B91C1C] dark:bg-[#EF4444]',
        }
      : radar.status === 'atencao'
        ? {
            border: 'border-[#B45309]/35 dark:border-[#F59E0B]/40',
            badgeBg: 'bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#B45309] dark:text-[#FCD34D]',
            badgeText: 'Atenção ao teto',
            valueColor: 'text-[#B45309] dark:text-[#F59E0B]',
            barColor: 'bg-[#B45309] dark:bg-[#F59E0B]',
          }
        : {
            border: 'border-[#047857]/30 dark:border-[#10B981]/35',
            badgeBg: 'bg-[#DCFCE7] dark:bg-[#10B981]/20 text-[#047857] dark:text-[#34D399]',
            badgeText: 'Fôlego saudável',
            valueColor: 'text-[#047857] dark:text-[#10B981]',
            barColor: 'bg-[#047857] dark:bg-[#10B981]',
          };

  return (
    <section
      className={`bg-white dark:bg-[#141B29] border border-dashed ${tone.border} rounded-2xl p-4 space-y-3`}
      aria-label="Radar de Caixa — Sobra e Fôlego do Ciclo"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <Compass className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
              <span>Radar de Caixa · Previsão de {formatCompetenciaLong(selectedCompetencia)}</span>
            </h2>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${tone.badgeBg}`}>
              {tone.badgeText}
            </span>
          </div>
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
            {radar.inflowBasisLabel} · ciclo em modo <strong>Projetado</strong> (editável sem alterar ciclos travados)
          </p>
        </div>

        {onNavigateTab && (
          <button
            type="button"
            onClick={() => onNavigateTab('compras_custos')}
            className="text-xs font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline inline-flex items-center gap-1 shrink-0"
          >
            <span>Editar projeções</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Explicit 4-part Forecast Breakdown: Fixas + Parcelas k/N + Compras Manuais Avulsas + Total Previsto */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
          <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] flex items-center gap-1">
            <Repeat className="w-3.5 h-3.5 text-[#6D28D9] dark:text-[#A78BFA] shrink-0" />
            <span>Contas Fixas Recorrentes</span>
          </p>
          <p className="text-base sm:text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
            {formatMoney(radar.projectedFixedTotal, hideValues)}
          </p>
          <p className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">
            {radar.projectedFixedCount} conta(s) fixa(s)
          </p>
        </div>

        <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
          <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] flex items-center gap-1">
            <Layers className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#60A5FA] shrink-0" />
            <span>Parcelas Projetadas (k/N)</span>
          </p>
          <p className="text-base sm:text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
            {formatMoney(radar.projectedInstallmentsTotal, hideValues)}
          </p>
          <p className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">
            {radar.projectedInstallmentsCount} parcela(s) de cartão
          </p>
        </div>

        <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
          <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] flex items-center gap-1">
            <ShoppingBag className="w-3.5 h-3.5 text-[#B45309] dark:text-[#F59E0B] shrink-0" />
            <span>Compras Manuais Avulsas</span>
          </p>
          <p className="text-base sm:text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
            {formatMoney(radar.otherProjectedTotal, hideValues)}
          </p>
          <p className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">
            {radar.manualAvulsoCount} item(ns) avulso(s)
          </p>
        </div>

        <div className="rounded-xl bg-[#0F172A] dark:bg-[#1E293B] border border-[#0F172A] dark:border-[#334155] p-3 text-white">
          <p className="text-[11px] font-semibold text-slate-300">Total Previsto</p>
          <p className="text-base sm:text-lg font-extrabold num-value mt-0.5">
            {formatMoney(radar.totalProjectedCommitments, hideValues)}
          </p>
          <p className="text-[10px] text-slate-300">
            {radar.estimatedInflow > 0
              ? `${hideValues ? '••%' : `${radar.commitmentPct}%`} da estimativa`
              : 'Fixas + Parcelas + Avulsas'}
          </p>
        </div>
      </div>

      {/* Inflow Reference vs. Breathing Room Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
              Estimativa de Recebimento
            </p>
            <p className="text-[10px] text-[#64748B]">Referência do ciclo anterior</p>
          </div>
          <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
            {formatMoney(radar.estimatedInflow, hideValues)}
          </p>
        </div>

        <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
              Sobra / Fôlego para Reposição
            </p>
            <p className="text-[10px] text-[#64748B]">
              {radar.estimatedInflow > 0
                ? 'Estimativa − Total Previsto'
                : 'Defina entradas do ciclo anterior'}
            </p>
          </div>
          <p className={`text-base font-extrabold num-value ${tone.valueColor}`}>
            {radar.breathingRoom < 0 ? '− ' : ''}
            {formatMoney(Math.abs(radar.breathingRoom), hideValues)}
          </p>
        </div>
      </div>

      {radar.estimatedInflow > 0 && (
        <div className="h-2 rounded-full bg-[#E2E8F0] dark:bg-[#243044] overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${tone.barColor}`}
            style={{ width: `${barWidth}%` }}
          />
        </div>
      )}
    </section>
  );
}
