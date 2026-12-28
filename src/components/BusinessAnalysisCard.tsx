import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Percent,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { HistoricalCashViewMode, LocalFinanceDB } from '../types/finance';
import { computeHistoricalBusinessAnalysis } from '../storage/localDb';
import { formatCompetenciaShort, formatMoney } from '../utils/format';
import {
  PARCERIA_EVANDRO_CORTE,
  resolverConfigVisaoCiclo,
  sanitizarModoVisao,
} from '../utils/fechamentoGovernanca';

interface BusinessAnalysisCardProps {
  db: LocalFinanceDB;
  hideValues: boolean;
  cashViewMode?: HistoricalCashViewMode;
  selectedCompetencia?: string;
  partnershipOnly?: boolean;
  defaultCollapsed?: boolean;
  onSelectCompetencia?: (comp: string) => void;
}

function formatSignedDelta(
  brl: number,
  pct: number | null,
  hideValues: boolean
): string {
  const sign = brl >= 0 ? '+' : '−';
  const brlStr = `${sign}${formatMoney(Math.abs(brl), hideValues)}`;
  if (pct === null) return brlStr;
  const pctSign = pct >= 0 ? '+' : '';
  return `${brlStr} (${hideValues ? '••%' : `${pctSign}${pct.toFixed(1).replace('.', ',')}%`})`;
}

export function BusinessAnalysisCard({
  db,
  hideValues,
  cashViewMode = 'caixa_real',
  selectedCompetencia,
  partnershipOnly = false,
  defaultCollapsed,
  onSelectCompetencia,
}: BusinessAnalysisCardProps) {
  const visaoConfig = useMemo(
    () => (selectedCompetencia ? resolverConfigVisaoCiclo(selectedCompetencia) : null),
    [selectedCompetencia]
  );
  const initialExpanded =
    defaultCollapsed !== undefined
      ? !defaultCollapsed
      : partnershipOnly
        ? (visaoConfig?.governancaExpandidaPorPadrao ?? false)
        : true;
  const [expanded, setExpanded] = useState(initialExpanded);
  const [govAlertExpanded, setGovAlertExpanded] = useState(false);
  const isPreEvandroCycle =
    !partnershipOnly && (visaoConfig ? visaoConfig.mostrarToggleSemCrystian : true);
  const effectiveCashViewMode: HistoricalCashViewMode = isPreEvandroCycle
    ? selectedCompetencia
      ? sanitizarModoVisao(selectedCompetencia, cashViewMode)
      : cashViewMode
    : 'caixa_real';

  const analysis = useMemo(
    () =>
      computeHistoricalBusinessAnalysis(
        db,
        effectiveCashViewMode,
        partnershipOnly
          ? { minCompetencia: visaoConfig?.corteGovernancaInicio || PARCERIA_EVANDRO_CORTE }
          : undefined
      ),
    [db, effectiveCashViewMode, partnershipOnly, visaoConfig]
  );

  if (analysis.totalCycles === 0) {
    return (
      <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-2">
        <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
          <Briefcase className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
          <span>
            {partnershipOnly
              ? 'Alerta de Governança 70/30 (Parceria Mar/26+)'
              : 'Análise do Negócio (Histórico)'}
          </span>
        </h2>
        <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
          {partnershipOnly
            ? 'Sem ciclos consolidados a partir de Mar/2026 para o diagnóstico da parceria 70/30.'
            : 'Sincronize com o Google Sheets para carregar Historico_Fechamento e gerar automaticamente o diagnóstico de crescimento, eficiência de caixa, consistência e governança 70/30.'}
        </p>
      </section>
    );
  }

  const parcAvgRev =
    analysis.growthBasisLabel === 'Venda Bruta'
      ? analysis.phases.parceria.avgVendaBruta
      : analysis.phases.parceria.avgEntradas;
  const legAvgRev =
    analysis.growthBasisLabel === 'Venda Bruta'
      ? analysis.phases.legado.avgVendaBruta
      : analysis.phases.legado.avgEntradas;
  const preAvgRev =
    analysis.growthBasisLabel === 'Venda Bruta'
      ? analysis.phases.pre_parceria.avgVendaBruta
      : analysis.phases.pre_parceria.avgEntradas;

  const govColors =
    analysis.governanceAlertLevel === 'critico'
      ? 'border-[#B91C1C]/40 dark:border-[#EF4444]/40 bg-[#FEE2E2]/45 dark:bg-[#EF4444]/10'
      : analysis.governanceAlertLevel === 'atencao'
        ? 'border-[#B45309]/40 dark:border-[#F59E0B]/40 bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10'
        : 'border-[#047857]/35 dark:border-[#10B981]/35 bg-[#ECFDF5]/60 dark:bg-[#10B981]/10';

  const govBadgeText =
    analysis.governanceAlertLevel === 'critico'
      ? 'Crítico'
      : analysis.governanceAlertLevel === 'atencao'
        ? 'Atenção'
        : 'Equilibrada';

  const govBadgeColor =
    analysis.governanceAlertLevel === 'critico'
      ? 'bg-[#FEE2E2] dark:bg-[#EF4444]/20 text-[#B91C1C] dark:text-[#FCA5A5]'
      : analysis.governanceAlertLevel === 'atencao'
        ? 'bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#B45309] dark:text-[#FCD34D]'
        : 'bg-[#ECFDF5] dark:bg-[#10B981]/20 text-[#047857] dark:text-[#34D399]';

  if (partnershipOnly) {
    return (
      <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left bg-[#F8FAFC] dark:bg-[#0B0F17]/70 hover:bg-[#F1F5F9] dark:hover:bg-[#141B29] transition-colors"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {analysis.governanceAlertLevel === 'critico' ? (
                <ShieldAlert className="w-4 h-4 text-[#B91C1C] dark:text-[#EF4444] shrink-0" />
              ) : analysis.governanceAlertLevel === 'atencao' ? (
                <AlertTriangle className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B] shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-[#047857] dark:text-[#10B981] shrink-0" />
              )}
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Alerta de Governança 70/30 (Parceria Mar/26+)
              </h2>
              <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${govBadgeColor}`}>
                {govBadgeText}
              </span>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Recorte exclusivo da parceria atual:{' '}
              <strong>
                {analysis.earliestCycle ? formatCompetenciaShort(analysis.earliestCycle) : 'Mar/26'}
              </strong>{' '}
              a{' '}
              <strong>
                {analysis.latestCycle ? formatCompetenciaShort(analysis.latestCycle) : '—'}
              </strong>{' '}
              ({analysis.totalCycles} ciclo(s) · Caixa Real · sem ciclos pré-Evandro)
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0057B8] dark:text-[#60A5FA] shrink-0">
            <span>{expanded ? 'Recolher' : 'Expandir'}</span>
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </button>

        {expanded && (
          <div className="p-4 sm:p-5 border-t border-[#E2E8F0] dark:border-[#243044] grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
            {/* Governança 70/30 (Parceria >= 2026-03) */}
            <div className={`rounded-xl border p-3.5 space-y-2.5 ${govColors}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                  {analysis.governanceAlertLevel === 'critico' ? (
                    <ShieldAlert className="w-4 h-4 text-[#B91C1C] dark:text-[#EF4444]" />
                  ) : analysis.governanceAlertLevel === 'atencao' ? (
                    <AlertTriangle className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B]" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
                  )}
                  <span>Governança 70/30 · Mar/26+</span>
                </span>
                <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  {analysis.phases.parceria.monthsCount} ciclo(s)
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] block">
                    Retido 70% Loja
                  </span>
                  <strong className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(analysis.parceriaRetido70Total, hideValues)}
                  </strong>
                </div>
                <div>
                  <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] block">
                    Repasses 30%
                  </span>
                  <strong className="text-sm font-extrabold num-value text-[#0057B8] dark:text-[#3B82F6]">
                    {formatMoney(analysis.parceriaRepasses30Total, hideValues)}
                  </strong>
                </div>
                <div>
                  <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] block">
                    Déficits ({analysis.parceriaDeficitMonthsCount}m)
                  </span>
                  <strong
                    className={`text-sm font-extrabold num-value ${
                      analysis.parceriaDeficitsTotal > 0
                        ? 'text-[#B91C1C] dark:text-[#EF4444]'
                        : 'text-[#047857] dark:text-[#10B981]'
                    }`}
                  >
                    {analysis.parceriaDeficitsTotal > 0 ? '− ' : ''}
                    {formatMoney(analysis.parceriaDeficitsTotal, hideValues)}
                  </strong>
                </div>
              </div>

              <p className="text-[11px] text-[#0F172A] dark:text-[#E2E8F0] leading-relaxed pt-1 border-t border-black/10 dark:border-white/10">
                <strong>Recomendação:</strong> {analysis.governanceRecommendation}
              </p>
            </div>

            {/* Eficiência & Consistência da Parceria (>= 2026-03) */}
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
                  <span>Desempenho da Parceria (Mar/26+)</span>
                </span>
                <span className="text-[11px] font-bold num-value text-[#047857] dark:text-[#10B981]">
                  {analysis.positiveRatePct.toFixed(0)}% positivos
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2">
                  <span className="text-[10px] text-[#475569] dark:text-[#94A3B8] block">
                    Entradas / Venda Bruta
                  </span>
                  <strong className="text-sm font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                    {analysis.parceriaEntradasSobreBrutaPct !== null
                      ? hideValues
                        ? '•••%'
                        : `${analysis.parceriaEntradasSobreBrutaPct.toFixed(1).replace('.', ',')}%`
                      : '—'}
                  </strong>
                </div>
                <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2">
                  <span className="text-[10px] text-[#475569] dark:text-[#94A3B8] block">
                    Débitos / Entradas
                  </span>
                  <strong
                    className={`text-sm font-extrabold num-value ${
                      (analysis.parceriaDebitosSobreEntradasPct ?? 0) > 95
                        ? 'text-[#B91C1C] dark:text-[#EF4444]'
                        : (analysis.parceriaDebitosSobreEntradasPct ?? 0) > 85
                          ? 'text-[#B45309] dark:text-[#F59E0B]'
                          : 'text-[#0F172A] dark:text-[#F8FAFC]'
                    }`}
                  >
                    {analysis.parceriaDebitosSobreEntradasPct !== null
                      ? hideValues
                        ? '•••%'
                        : `${analysis.parceriaDebitosSobreEntradasPct.toFixed(1).replace('.', ',')}%`
                      : '—'}
                  </strong>
                </div>
              </div>

              <div className="space-y-1 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#475569] dark:text-[#94A3B8]">
                    Ciclos positivos vs. negativos (Mar/26+)
                  </span>
                  <span className="font-bold num-value">
                    <span className="text-[#047857] dark:text-[#10B981]">
                      {analysis.positiveMonthsCount} positivo(s)
                    </span>{' '}
                    ·{' '}
                    <span className="text-[#B91C1C] dark:text-[#EF4444]">
                      {analysis.negativeMonthsCount} negativo(s)
                    </span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#475569] dark:text-[#94A3B8]">
                    Maior déficit na parceria
                  </span>
                  {analysis.worstDeficitCiclo ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSelectCompetencia &&
                        analysis.worstDeficitCiclo &&
                        onSelectCompetencia(analysis.worstDeficitCiclo)
                      }
                      className="font-bold num-value text-[#B91C1C] dark:text-[#EF4444] hover:underline"
                    >
                      {formatMoney(analysis.worstDeficitBRL, hideValues)} (
                      {formatCompetenciaShort(analysis.worstDeficitCiclo)})
                    </button>
                  ) : (
                    <strong className="text-[#047857] dark:text-[#10B981]">Nenhum déficit</strong>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
            <Briefcase className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
            <span>Análise do Negócio (Histórico)</span>
          </h2>
          <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
            Diagnóstico dinâmico de{' '}
            <strong>
              {analysis.earliestCycle ? formatCompetenciaShort(analysis.earliestCycle) : '—'}
            </strong>{' '}
            a{' '}
            <strong>
              {analysis.latestCycle ? formatCompetenciaShort(analysis.latestCycle) : '—'}
            </strong>{' '}
            ({analysis.totalCycles} ciclo(s) consolidados de Historico_Fechamento
            {effectiveCashViewMode === 'operacional_limpa'
              ? ` · ${visaoConfig ? visaoConfig.labelAlternativo : 'Operacional Limpa (sem Crystian)'}`
              : ''}
            )
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {effectiveCashViewMode === 'operacional_limpa' && (
            <span className="px-2 py-0.5 rounded-md bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#10B981] text-[10px] font-bold">
              {visaoConfig ? visaoConfig.labelAlternativo : 'Operacional Limpa (sem Crystian)'}
            </span>
          )}
          <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
            Base receita: {analysis.growthBasisLabel}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
        {/* 1. Crescimento de Receita */}
        <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
              {analysis.growthVsLegadoBRL >= 0 ? (
                <TrendingUp className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
              ) : (
                <TrendingDown className="w-4 h-4 text-[#B91C1C] dark:text-[#EF4444]" />
              )}
              <span>Crescimento de Receita</span>
            </span>
            <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] num-value">
              Parceria: {formatMoney(parcAvgRev, hideValues)}/mês
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                Parceria vs. Legado ({formatMoney(legAvgRev, hideValues)}/mês)
              </span>
              <strong
                className={`num-value ${
                  analysis.phases.legado.monthsCount === 0
                    ? 'text-[#475569] dark:text-[#94A3B8]'
                    : analysis.growthVsLegadoBRL >= 0
                      ? 'text-[#047857] dark:text-[#10B981]'
                      : 'text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              >
                {analysis.phases.legado.monthsCount > 0 && analysis.phases.parceria.monthsCount > 0
                  ? formatSignedDelta(
                      analysis.growthVsLegadoBRL,
                      analysis.growthVsLegadoPct,
                      hideValues
                    )
                  : 'Sem base'}
              </strong>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                Parceria vs. Pré-Parceria ({formatMoney(preAvgRev, hideValues)}/mês)
              </span>
              <strong
                className={`num-value ${
                  analysis.phases.pre_parceria.monthsCount === 0
                    ? 'text-[#475569] dark:text-[#94A3B8]'
                    : analysis.growthVsPreParceriaBRL >= 0
                      ? 'text-[#047857] dark:text-[#10B981]'
                      : 'text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              >
                {analysis.phases.pre_parceria.monthsCount > 0 &&
                analysis.phases.parceria.monthsCount > 0
                  ? formatSignedDelta(
                      analysis.growthVsPreParceriaBRL,
                      analysis.growthVsPreParceriaPct,
                      hideValues
                    )
                  : 'Sem base'}
              </strong>
            </div>
          </div>
        </div>

        {/* 2. Eficiência de Caixa */}
        <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <Percent className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
              <span>Eficiência de Caixa</span>
            </span>
            <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
              Histórico total · (Parceria)
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Entradas / Venda Bruta
              </p>
              <p className="text-base font-extrabold num-value text-[#047857] dark:text-[#10B981] mt-0.5">
                {analysis.entradasSobreBrutaPct !== null
                  ? hideValues
                    ? '•••%'
                    : `${analysis.entradasSobreBrutaPct.toFixed(1).replace('.', ',')}%`
                  : '—'}
              </p>
              {analysis.parceriaEntradasSobreBrutaPct !== null && (
                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8] num-value">
                  Parceria:{' '}
                  {hideValues
                    ? '••%'
                    : `${analysis.parceriaEntradasSobreBrutaPct.toFixed(1).replace('.', ',')}%`}
                </p>
              )}
            </div>

            <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Débitos / Entradas
              </p>
              <p
                className={`text-base font-extrabold num-value mt-0.5 ${
                  (analysis.debitosSobreEntradasPct ?? 0) > 95
                    ? 'text-[#B91C1C] dark:text-[#EF4444]'
                    : (analysis.debitosSobreEntradasPct ?? 0) > 85
                      ? 'text-[#B45309] dark:text-[#F59E0B]'
                      : 'text-[#0F172A] dark:text-[#F8FAFC]'
                }`}
              >
                {analysis.debitosSobreEntradasPct !== null
                  ? hideValues
                    ? '•••%'
                    : `${analysis.debitosSobreEntradasPct.toFixed(1).replace('.', ',')}%`
                  : '—'}
              </p>
              {analysis.parceriaDebitosSobreEntradasPct !== null && (
                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8] num-value">
                  Parceria:{' '}
                  {hideValues
                    ? '••%'
                    : `${analysis.parceriaDebitosSobreEntradasPct.toFixed(1).replace('.', ',')}%`}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* 3. Consistência de Lucro */}
        <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
              <span>Consistência de Lucro</span>
            </span>
            <span className="text-[11px] font-bold num-value text-[#047857] dark:text-[#10B981]">
              {analysis.positiveRatePct.toFixed(0)}% positivos
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#475569] dark:text-[#94A3B8]">Meses positivos vs. negativos</span>
              <span className="font-bold num-value">
                <span className="text-[#047857] dark:text-[#10B981]">
                  {analysis.positiveMonthsCount} positivo(s)
                </span>{' '}
                ·{' '}
                <span className="text-[#B91C1C] dark:text-[#EF4444]">
                  {analysis.negativeMonthsCount} negativo(s)
                </span>
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[#475569] dark:text-[#94A3B8]">Maior déficit registrado</span>
              {analysis.worstDeficitCiclo ? (
                <button
                  type="button"
                  onClick={() =>
                    onSelectCompetencia &&
                    analysis.worstDeficitCiclo &&
                    onSelectCompetencia(analysis.worstDeficitCiclo)
                  }
                  className="font-bold num-value text-[#B91C1C] dark:text-[#EF4444] hover:underline"
                >
                  {formatMoney(analysis.worstDeficitBRL, hideValues)} (
                  {formatCompetenciaShort(analysis.worstDeficitCiclo)})
                </button>
              ) : (
                <strong className="text-[#047857] dark:text-[#10B981]">Nenhum déficit</strong>
              )}
            </div>

            {analysis.bestSurplusCiclo && (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[#475569] dark:text-[#94A3B8]">Melhor resultado mensal</span>
                <button
                  type="button"
                  onClick={() =>
                    onSelectCompetencia &&
                    analysis.bestSurplusCiclo &&
                    onSelectCompetencia(analysis.bestSurplusCiclo)
                  }
                  className="font-semibold num-value text-[#047857] dark:text-[#10B981] hover:underline"
                >
                  {formatMoney(analysis.bestSurplusBRL, hideValues)} (
                  {formatCompetenciaShort(analysis.bestSurplusCiclo)})
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 4. Alerta de Governança 70/30 — recolhido por padrão no Balanço */}
        <div className={`rounded-xl border overflow-hidden ${govColors}`}>
          <button
            type="button"
            onClick={() => setGovAlertExpanded((v) => !v)}
            aria-expanded={govAlertExpanded}
            className="w-full p-3.5 flex items-center justify-between gap-2 text-left"
          >
            <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5 min-w-0">
              {analysis.governanceAlertLevel === 'critico' ? (
                <ShieldAlert className="w-4 h-4 text-[#B91C1C] dark:text-[#EF4444] shrink-0" />
              ) : analysis.governanceAlertLevel === 'atencao' ? (
                <AlertTriangle className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B] shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-[#047857] dark:text-[#10B981] shrink-0" />
              )}
              <span className="leading-snug">Alerta de Governança 70/30 (Mar/26+)</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] shrink-0">
              <span>{analysis.phases.parceria.monthsCount} ciclo(s)</span>
              {govAlertExpanded ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </span>
          </button>

          {govAlertExpanded && (
            <div className="px-3.5 pb-3.5 space-y-2.5 border-t border-black/10 dark:border-white/10 pt-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] block">
                    Soma Repasses 30%
                  </span>
                  <strong className="text-sm font-extrabold num-value text-[#0057B8] dark:text-[#3B82F6]">
                    {formatMoney(analysis.parceriaRepasses30Total, hideValues)}
                  </strong>
                </div>
                <div>
                  <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] block">
                    Déficits na Parceria ({analysis.parceriaDeficitMonthsCount}m)
                  </span>
                  <strong
                    className={`text-sm font-extrabold num-value ${
                      analysis.parceriaDeficitsTotal > 0
                        ? 'text-[#B91C1C] dark:text-[#EF4444]'
                        : 'text-[#047857] dark:text-[#10B981]'
                    }`}
                  >
                    {analysis.parceriaDeficitsTotal > 0 ? '− ' : ''}
                    {formatMoney(analysis.parceriaDeficitsTotal, hideValues)}
                  </strong>
                </div>
              </div>

              <p className="text-[11px] text-[#0F172A] dark:text-[#E2E8F0] leading-relaxed pt-1 border-t border-black/10 dark:border-white/10">
                <strong>Recomendação:</strong> {analysis.governanceRecommendation}
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
