import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Info,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  PALETTE,
  type HistoricalCashViewMode,
  type LocalFinanceDB,
} from '../types/finance';
import {
  computeInterCashSummary,
  computeMonthTotals,
  getConsolidatedHistoricalSeries,
  PARTNERSHIP_START_COMPETENCIA,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompactBRL,
  formatCompetenciaShort,
  formatMoney,
} from '../utils/format';
import type { ThemeMode } from '../hooks/useTheme';
import {
  resolverConfigVisaoCiclo,
  sanitizarModoVisao,
} from '../utils/fechamentoGovernanca';

interface OutflowBreakdown {
  fixas: number;
  cartoes: number;
  diversosReposicao: number;
}

type TemporalScope = 'mes' | 'ano' | 'historico' | 'yoy';
type BenchmarkMode = 'mes_anterior' | 'media_3m' | 'yoy_anterior';

interface CycleVisualAnalysisAccordionProps {
  db: LocalFinanceDB;
  selectedCompetencia: string;
  theme: ThemeMode;
  hideValues: boolean;
  cashViewMode: HistoricalCashViewMode;
  onChangeCashViewMode: (mode: HistoricalCashViewMode) => void;
  vendaBruta: number;
  entradasInter: number;
  totalSaidas: number;
  liquidoReal: number;
  retiradaCrystian: number;
  masterShare70: number;
  evandroShare30: number;
  isHistoricalFallback: boolean;
  outflowBreakdown: OutflowBreakdown;
}

function formatPct(val: number | null, hideValues: boolean): string {
  if (val === null || !Number.isFinite(val)) return '—';
  if (hideValues) return '••%';
  return `${val.toFixed(1).replace('.', ',')}%`;
}

function formatDeltaPair(
  current: number,
  baseline: number | null,
  hideValues: boolean
): { text: string; positive: boolean | null } {
  if (baseline === null || !Number.isFinite(baseline)) {
    return { text: 'Sem base no período', positive: null };
  }
  const diff = Number((current - baseline).toFixed(2));
  const pct =
    Math.abs(baseline) > 0.01 ? Number(((diff / Math.abs(baseline)) * 100).toFixed(1)) : null;
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : '';
  const brlPart = `${sign}${formatMoney(Math.abs(diff), hideValues)}`;
  const pctPart =
    pct === null
      ? ''
      : hideValues
        ? ' (••%)'
        : ` (${pct > 0 ? '+' : ''}${pct.toFixed(1).replace('.', ',')}%)`;
  return {
    text: `${brlPart}${pctPart}`,
    positive: diff >= 0,
  };
}

export function CycleVisualAnalysisAccordion({
  db,
  selectedCompetencia,
  theme,
  hideValues,
  cashViewMode,
  onChangeCashViewMode,
  vendaBruta,
  entradasInter,
  totalSaidas,
  liquidoReal,
  retiradaCrystian,
  masterShare70,
  evandroShare30,
  isHistoricalFallback,
  outflowBreakdown,
}: CycleVisualAnalysisAccordionProps) {
  const [expanded, setExpanded] = useState(true);
  const [temporalScope, setTemporalScope] = useState<TemporalScope>('mes');
  const [benchmarkMode, setBenchmarkMode] = useState<BenchmarkMode>('mes_anterior');
  const colors = theme === 'dark' ? PALETTE.dark : PALETTE.light;

  const [selectedYear, selectedMonth] = selectedCompetencia.split('-');
  const visaoConfig = useMemo(
    () => resolverConfigVisaoCiclo(selectedCompetencia),
    [selectedCompetencia]
  );
  const isPreEvandroCycle = visaoConfig.mostrarToggleSemCrystian;
  const effectiveCashViewMode: HistoricalCashViewMode = isPreEvandroCycle
    ? sanitizarModoVisao(selectedCompetencia, cashViewMode)
    : 'caixa_real';
  const liquidoOperacional = Number((liquidoReal + retiradaCrystian).toFixed(2));
  const activeLiquido =
    effectiveCashViewMode === 'operacional_limpa' ? liquidoOperacional : liquidoReal;

  const cycleTotalsForCoverage = useMemo(
    () => computeMonthTotals(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  // Cobertura do Ciclo (100% stacked bar without distorting scale)
  const coverageBar = useMemo(() => {
    const pago = isHistoricalFallback
      ? Math.max(0, totalSaidas)
      : Math.max(0, cycleTotalsForCoverage.totalPago);
    const aberto = isHistoricalFallback
      ? 0
      : Math.max(0, cycleTotalsForCoverage.faltaPagar);
    const folga = Math.max(0, entradasInter - (pago + aberto));
    const deficit = Math.max(0, pago + aberto - entradasInter);
    const baseTotal = Math.max(entradasInter, pago + aberto, 0.01);

    return {
      pago: Number(pago.toFixed(2)),
      aberto: Number(aberto.toFixed(2)),
      folga: Number(folga.toFixed(2)),
      deficit: Number(deficit.toFixed(2)),
      pagoPct: Number(((pago / baseTotal) * 100).toFixed(1)),
      abertoPct: Number(((aberto / baseTotal) * 100).toFixed(1)),
      folgaPct: Number(((folga / baseTotal) * 100).toFixed(1)),
      hasData: entradasInter > 0.005 || pago + aberto > 0.005,
    };
  }, [isHistoricalFallback, totalSaidas, cycleTotalsForCoverage, entradasInter]);

  const fullHistoricalSeries = useMemo(
    () => getConsolidatedHistoricalSeries(db, cashViewMode),
    [db, cashViewMode]
  );

  const seriesMap = useMemo(() => {
    const map = new Map<string, (typeof fullHistoricalSeries)[number]>();
    for (const pt of fullHistoricalSeries) {
      map.set(pt.competencia, pt);
    }
    return map;
  }, [fullHistoricalSeries]);

  // Period-aggregated metrics for Chart 1 & ratios according to selected TemporalScope
  const scopeTotals = useMemo(() => {
    if (temporalScope === 'mes' || temporalScope === 'yoy') {
      return {
        label: formatCompetenciaShort(selectedCompetencia),
        vendaBruta: Number(vendaBruta.toFixed(2)),
        entradas: Number(entradasInter.toFixed(2)),
        saidas: Number(totalSaidas.toFixed(2)),
        liquido: Number(activeLiquido.toFixed(2)),
        monthsCount: 1,
      };
    }

    const subset =
      temporalScope === 'ano'
        ? fullHistoricalSeries.filter((p) => p.competencia.startsWith(`${selectedYear}-`))
        : fullHistoricalSeries;

    let vb = 0;
    let ent = 0;
    let sai = 0;
    let liq = 0;
    for (const p of subset) {
      vb += p.vendaBruta;
      ent += p.entradasInter;
      sai += p.debitos;
      liq += p.saldoLiquido;
    }

    return {
      label: temporalScope === 'ano' ? `Ano ${selectedYear}` : 'Todo o Histórico',
      vendaBruta: Number(vb.toFixed(2)),
      entradas: Number(ent.toFixed(2)),
      saidas: Number(sai.toFixed(2)),
      liquido: Number(liq.toFixed(2)),
      monthsCount: subset.length,
    };
  }, [
    temporalScope,
    selectedCompetencia,
    selectedYear,
    fullHistoricalSeries,
    vendaBruta,
    entradasInter,
    totalSaidas,
    activeLiquido,
  ]);

  // Chart 1 — Fluxo do Período (Vertical Bars with numeric LabelList)
  const flowChartData = useMemo(
    () => [
      { name: 'Venda Bruta', valor: scopeTotals.vendaBruta, fill: colors.evandro },
      { name: 'Entradas Inter', valor: scopeTotals.entradas, fill: colors.accent },
      { name: 'Saídas', valor: scopeTotals.saidas, fill: colors.fixos },
      {
        name: cashViewMode === 'operacional_limpa' ? 'Líq. Oper.' : 'Líquido',
        valor: scopeTotals.liquido,
        fill: scopeTotals.liquido >= 0 ? colors.positive : colors.negative,
      },
    ],
    [scopeTotals, cashViewMode, colors]
  );

  // Chart 2 — Composição das Saídas (Sorted Horizontal Bars by Value & % — replaces generic donut)
  const compositionData = useMemo(() => {
    const slices: Array<{ name: string; value: number; fill: string }> = [];
    if (isHistoricalFallback) {
      const baseConsolidado =
        retiradaCrystian > 0
          ? Number(Math.max(0, totalSaidas - retiradaCrystian).toFixed(2))
          : Number(Math.max(0, totalSaidas).toFixed(2));
      if (baseConsolidado > 0.005) {
        slices.push({
          name: 'Compromissos Consolidados',
          value: baseConsolidado,
          fill: colors.accent,
        });
      }
      if (retiradaCrystian > 0.005) {
        slices.push({
          name: 'Retirada Crystian',
          value: Number(retiradaCrystian.toFixed(2)),
          fill: '#F59E0B',
        });
      }
    } else {
      if (outflowBreakdown.cartoes > 0.005) {
        slices.push({
          name: 'Cartões / Faturas',
          value: Number(outflowBreakdown.cartoes.toFixed(2)),
          fill: colors.accent,
        });
      }
      if (outflowBreakdown.fixas > 0.005) {
        slices.push({
          name: 'Contas Fixas / Boletos / Pix',
          value: Number(outflowBreakdown.fixas.toFixed(2)),
          fill: colors.fixos,
        });
      }
      if (outflowBreakdown.diversosReposicao > 0.005) {
        slices.push({
          name: 'Diversos / Reposição',
          value: Number(outflowBreakdown.diversosReposicao.toFixed(2)),
          fill: colors.positive,
        });
      }
      if (retiradaCrystian > 0.005) {
        slices.push({
          name: 'Retirada Crystian',
          value: Number(retiradaCrystian.toFixed(2)),
          fill: '#F59E0B',
        });
      }
    }
    return slices.sort((a, b) => b.value - a.value);
  }, [isHistoricalFallback, totalSaidas, retiradaCrystian, outflowBreakdown, colors]);

  const compositionTotal = useMemo(
    () => Number(compositionData.reduce((acc, s) => acc + s.value, 0).toFixed(2)),
    [compositionData]
  );

  // Benchmarks: Previous Month, 3-Month Average, Same Month Last Year (YoY)
  const { prevMetrics, avg3Metrics, yoyPrevMetrics } = useMemo(() => {
    const prev3Comps = [
      addMonthsToCompetencia(selectedCompetencia, -3),
      addMonthsToCompetencia(selectedCompetencia, -2),
      addMonthsToCompetencia(selectedCompetencia, -1),
    ];

    const prevPoints = prev3Comps.map((comp) => {
      const pt = seriesMap.get(comp);
      const hasData = Boolean(
        pt &&
          (Math.abs(pt.entradasInter) > 0.005 ||
            Math.abs(pt.debitos) > 0.005 ||
            Math.abs(pt.saldoLiquido) > 0.005)
      );
      return {
        competencia: comp,
        entradas: pt ? pt.entradasInter : 0,
        saidas: pt ? pt.debitos : 0,
        liquido: pt ? pt.saldoLiquido : 0,
        hasData,
      };
    });

    const validPrev = prevPoints.filter((p) => p.hasData);
    const immediatePrev = prevPoints[2];

    const yoyComp = `${Number(selectedYear) - 1}-${selectedMonth}`;
    const yoyPt = seriesMap.get(yoyComp);
    const yoyHasData = Boolean(
      yoyPt &&
        (Math.abs(yoyPt.entradasInter) > 0.005 ||
          Math.abs(yoyPt.debitos) > 0.005 ||
          Math.abs(yoyPt.saldoLiquido) > 0.005)
    );

    return {
      prevMetrics: immediatePrev.hasData
        ? {
            competencia: immediatePrev.competencia,
            entradas: immediatePrev.entradas,
            saidas: immediatePrev.saidas,
            liquido: immediatePrev.liquido,
          }
        : null,
      avg3Metrics:
        validPrev.length > 0
          ? {
              count: validPrev.length,
              entradas: Number(
                (validPrev.reduce((a, p) => a + p.entradas, 0) / validPrev.length).toFixed(2)
              ),
              saidas: Number(
                (validPrev.reduce((a, p) => a + p.saidas, 0) / validPrev.length).toFixed(2)
              ),
              liquido: Number(
                (validPrev.reduce((a, p) => a + p.liquido, 0) / validPrev.length).toFixed(2)
              ),
            }
          : null,
      yoyPrevMetrics:
        yoyHasData && yoyPt
          ? {
              competencia: yoyComp,
              entradas: yoyPt.entradasInter,
              saidas: yoyPt.debitos,
              liquido: yoyPt.saldoLiquido,
            }
          : null,
    };
  }, [selectedCompetencia, selectedYear, selectedMonth, seriesMap]);

  // Chart 3 — Série & Projeção (dynamic per TemporalScope, with dashed projection line for 2027-01+ / next cycles)
  const { seriesChartData, partnershipMarkerLabel, chart3Title } = useMemo(() => {
    const buildProjectedPoint = (comp: string) => {
      const nextHist = seriesMap.get(comp);
      const nextTotals = computeMonthTotals(db, comp);
      const nextInter = computeInterCashSummary(db, comp);
      const projectedSaidas =
        nextTotals.totalContasPagar > 0
          ? Number(nextTotals.totalContasPagar.toFixed(2))
          : nextHist
            ? nextHist.debitos
            : 0;
      const projectedEntradas =
        nextInter.interTotalAvailable > 0
          ? Number(nextInter.interTotalAvailable.toFixed(2))
          : nextHist && nextHist.entradasInter > 0
            ? nextHist.entradasInter
            : entradasInter > 0
              ? Number(entradasInter.toFixed(2))
              : avg3Metrics?.entradas ?? 0;
      const projectedLiquido = Number((projectedEntradas - projectedSaidas).toFixed(2));
      return {
        competencia: comp,
        label: `${formatCompetenciaShort(comp)} (Proj.)`,
        entradas: projectedEntradas,
        saidas: projectedSaidas,
        liquidoRealizado: null as number | null,
        liquidoProjetado: projectedLiquido,
      };
    };

    if (temporalScope === 'yoy') {
      const sameMonthPoints = fullHistoricalSeries
        .filter((p) => p.competencia.endsWith(`-${selectedMonth}`))
        .map((p) => ({
          competencia: p.competencia,
          label: `${formatCompetenciaShort(p.competencia)}`,
          entradas: p.entradasInter,
          saidas: p.debitos,
          liquidoRealizado: p.saldoLiquido,
          liquidoProjetado: null as number | null,
        }));
      return {
        seriesChartData: sameMonthPoints,
        partnershipMarkerLabel:
          sameMonthPoints.find((p) => p.competencia === PARTNERSHIP_START_COMPETENCIA)?.label ??
          null,
        chart3Title: `Gráfico 3 — Comparativo Mesmo Mês Ano a Ano (YoY · Mês ${selectedMonth})`,
      };
    }

    if (temporalScope === 'ano') {
      const yearPoints = fullHistoricalSeries
        .filter((p) => p.competencia.startsWith(`${selectedYear}-`))
        .map((p) => ({
          competencia: p.competencia,
          label: formatCompetenciaShort(p.competencia),
          entradas: p.entradasInter,
          saidas: p.debitos,
          liquidoRealizado: p.saldoLiquido,
          liquidoProjetado: null as number | null,
        }));
      return {
        seriesChartData: yearPoints,
        partnershipMarkerLabel:
          yearPoints.find((p) => p.competencia === PARTNERSHIP_START_COMPETENCIA)?.label ?? null,
        chart3Title: `Gráfico 3 — Série Mensal do Ano ${selectedYear}`,
      };
    }

    if (temporalScope === 'historico') {
      const allPts = fullHistoricalSeries.map((p) => ({
        competencia: p.competencia,
        label: formatCompetenciaShort(p.competencia),
        entradas: p.entradasInter,
        saidas: p.debitos,
        liquidoRealizado: p.saldoLiquido,
        liquidoProjetado: null as number | null,
      }));
      const lastComp = allPts[allPts.length - 1]?.competencia || selectedCompetencia;
      const proj1 = buildProjectedPoint(addMonthsToCompetencia(lastComp, 1));
      if (allPts.length > 0) {
        allPts[allPts.length - 1].liquidoProjetado = allPts[allPts.length - 1].liquidoRealizado;
      }
      const combined = [...allPts, proj1];
      return {
        seriesChartData: combined,
        partnershipMarkerLabel:
          combined.find((p) => p.competencia === PARTNERSHIP_START_COMPETENCIA)?.label ?? null,
        chart3Title:
          'Gráfico 3 — Série Histórica Completa (2022–2026+) + Projeção 1/N tracejada',
      };
    }

    // Default: 'mes' (3 previous + current + next 2 projected with dashed line)
    const prev3 = [
      addMonthsToCompetencia(selectedCompetencia, -3),
      addMonthsToCompetencia(selectedCompetencia, -2),
      addMonthsToCompetencia(selectedCompetencia, -1),
    ].map((comp) => {
      const pt = seriesMap.get(comp);
      return {
        competencia: comp,
        label: formatCompetenciaShort(comp),
        entradas: pt ? pt.entradasInter : 0,
        saidas: pt ? pt.debitos : 0,
        liquidoRealizado: pt ? pt.saldoLiquido : 0,
        liquidoProjetado: null as number | null,
      };
    });

    const currentPt = {
      competencia: selectedCompetencia,
      label: `${formatCompetenciaShort(selectedCompetencia)} (Atual)`,
      entradas: Number(entradasInter.toFixed(2)),
      saidas: Number(totalSaidas.toFixed(2)),
      liquidoRealizado: Number(activeLiquido.toFixed(2)),
      liquidoProjetado: Number(activeLiquido.toFixed(2)), // bridges solid line to dashed projection
    };

    const proj1 = buildProjectedPoint(addMonthsToCompetencia(selectedCompetencia, 1));
    const proj2 = buildProjectedPoint(addMonthsToCompetencia(selectedCompetencia, 2));

    const combined = [...prev3, currentPt, proj1, proj2];
    return {
      seriesChartData: combined,
      partnershipMarkerLabel:
        combined.find((p) => p.competencia === PARTNERSHIP_START_COMPETENCIA)?.label ?? null,
      chart3Title:
        'Gráfico 3 — Contexto e Projeção 1/N (3 anteriores + Atual + 2 próximos tracejados)',
    };
  }, [
    temporalScope,
    fullHistoricalSeries,
    selectedCompetencia,
    selectedYear,
    selectedMonth,
    seriesMap,
    db,
    entradasInter,
    totalSaidas,
    activeLiquido,
    avg3Metrics,
  ]);

  // Enrich seriesChartData with deterministic 3-month moving average on realized saldo líquido
  const seriesChartDataWithMA3 = useMemo(() => {
    const realizedWindow: number[] = [];
    return seriesChartData.map((pt) => {
      if (pt.liquidoRealizado === null || pt.liquidoRealizado === undefined) {
        return { ...pt, mediaMovel3m: null as number | null };
      }
      realizedWindow.push(pt.liquidoRealizado);
      const slice = realizedWindow.slice(-3);
      const avg = slice.reduce((acc, v) => acc + v, 0) / slice.length;
      return { ...pt, mediaMovel3m: Number(avg.toFixed(2)) };
    });
  }, [seriesChartData]);

  // 100% Deterministic Statistical Summary (NO AI)
  const eficienciaCaixaPct =
    scopeTotals.vendaBruta > 0.01
      ? Number(((scopeTotals.entradas / scopeTotals.vendaBruta) * 100).toFixed(1))
      : null;
  const margemLiquidaPct =
    scopeTotals.entradas > 0.01
      ? Number(((scopeTotals.liquido / scopeTotals.entradas) * 100).toFixed(1))
      : null;
  const pesoCompromissosPct =
    scopeTotals.entradas > 0.01
      ? Number(((scopeTotals.saidas / scopeTotals.entradas) * 100).toFixed(1))
      : null;

  const activeBenchmark = useMemo(() => {
    if (benchmarkMode === 'media_3m') {
      return {
        title: `vs. Média últimos ${avg3Metrics?.count || 3} meses`,
        entradas: avg3Metrics?.entradas ?? null,
        saidas: avg3Metrics?.saidas ?? null,
        liquido: avg3Metrics?.liquido ?? null,
      };
    }
    if (benchmarkMode === 'yoy_anterior') {
      return {
        title: yoyPrevMetrics
          ? `vs. Mesmo mês ano passado (${formatCompetenciaShort(yoyPrevMetrics.competencia)})`
          : `vs. Mesmo mês ano passado (${Number(selectedYear) - 1}-${selectedMonth})`,
        entradas: yoyPrevMetrics?.entradas ?? null,
        saidas: yoyPrevMetrics?.saidas ?? null,
        liquido: yoyPrevMetrics?.liquido ?? null,
      };
    }
    return {
      title: prevMetrics
        ? `vs. Mês anterior (${formatCompetenciaShort(prevMetrics.competencia)})`
        : 'vs. Mês anterior',
      entradas: prevMetrics?.entradas ?? null,
      saidas: prevMetrics?.saidas ?? null,
      liquido: prevMetrics?.liquido ?? null,
    };
  }, [benchmarkMode, prevMetrics, avg3Metrics, yoyPrevMetrics, selectedYear, selectedMonth]);

  const varBenchEntradas = formatDeltaPair(entradasInter, activeBenchmark.entradas, hideValues);
  const varBenchSaidas = formatDeltaPair(totalSaidas, activeBenchmark.saidas, hideValues);
  const varBenchLiquido = formatDeltaPair(activeLiquido, activeBenchmark.liquido, hideValues);

  const isPartnershipCycle = selectedCompetencia >= PARTNERSHIP_START_COMPETENCIA;
  const partnershipNote = isPartnershipCycle
    ? liquidoReal > 0
      ? `Parceria 70/30 ativa (desde Mar/2026): distribuição liberada de ${formatMoney(
          masterShare70,
          hideValues
        )} (70% Loja) e ${formatMoney(evandroShare30, hideValues)} (30% Evandro) sobre o caixa real positivo.`
      : 'Parceria 70/30 ativa (desde Mar/2026): distribuição bloqueada automaticamente por déficit ou saldo zerado no caixa real (Retido 70% e Repasse 30% mantidos em R$ 0,00).'
    : 'Ciclo anterior à parceria 70/30 (início oficial em Mar/2026): resultado integral da operação, sem distribuição 70/30.';

  const crystianImpactNote = useMemo(() => {
    if (retiradaCrystian <= 0.005) return null;
    if (liquidoReal < 0 && liquidoOperacional >= 0) {
      return `Retirada p/ Crystian (${formatMoney(
        retiradaCrystian,
        hideValues
      )}): 100% do déficit no caixa real veio da retirada de investimento do ex-sócio — sem ela, o caixa operacional limpo fecharia positivo em ${formatMoney(
        liquidoOperacional,
        hideValues
      )}.`;
    }
    if (liquidoReal < 0 && liquidoOperacional < 0) {
      const sharePct = Math.min(
        100,
        Number(((retiradaCrystian / Math.abs(liquidoReal)) * 100).toFixed(1))
      );
      return `Retirada p/ Crystian (${formatMoney(
        retiradaCrystian,
        hideValues
      )}): respondeu por ${hideValues ? '••%' : `${sharePct.toFixed(1).replace('.', ',')}%`} do déficit total do ciclo (sem ela, o saldo operacional seria de − ${formatMoney(
        Math.abs(liquidoOperacional),
        hideValues
      )}).`;
    }
    const shareOfOp =
      liquidoOperacional > 0.01
        ? Number(((retiradaCrystian / liquidoOperacional) * 100).toFixed(1))
        : 0;
    return `Retirada p/ Crystian (${formatMoney(
      retiradaCrystian,
      hideValues
    )}): absorveu ${hideValues ? '••%' : `${shareOfOp.toFixed(1).replace('.', ',')}%`} do resultado operacional limpo (${formatMoney(
      liquidoOperacional,
      hideValues
    )}), deixando o caixa real em ${formatMoney(liquidoReal, hideValues)}.`;
  }, [retiradaCrystian, liquidoReal, liquidoOperacional, hideValues]);

  const monthlyAnomalies = useMemo(() => {
    const items: string[] = [];
    if (avg3Metrics && avg3Metrics.count >= 2) {
      if (
        avg3Metrics.saidas !== null &&
        avg3Metrics.saidas > 0.01 &&
        totalSaidas > avg3Metrics.saidas * 1.2
      ) {
        const pct = Math.round(((totalSaidas - avg3Metrics.saidas) / avg3Metrics.saidas) * 100);
        items.push(
          `Saídas ${hideValues ? '••%' : `+${pct}%`} acima da média dos últimos ${avg3Metrics.count} meses (${formatMoney(avg3Metrics.saidas, hideValues)})`
        );
      }
      if (
        avg3Metrics.entradas !== null &&
        avg3Metrics.entradas > 0.01 &&
        entradasInter < avg3Metrics.entradas * 0.8
      ) {
        const pct = Math.round(
          ((avg3Metrics.entradas - entradasInter) / avg3Metrics.entradas) * 100
        );
        items.push(
          `Entradas ${hideValues ? '••%' : `−${pct}%`} abaixo da média dos últimos ${avg3Metrics.count} meses (${formatMoney(avg3Metrics.entradas, hideValues)})`
        );
      }
      if (
        avg3Metrics.liquido !== null &&
        avg3Metrics.liquido > 0.01 &&
        activeLiquido < avg3Metrics.liquido * 0.65
      ) {
        const pct = Math.round(
          ((avg3Metrics.liquido - activeLiquido) / avg3Metrics.liquido) * 100
        );
        items.push(
          `Saldo líquido ${hideValues ? '••%' : `−${pct}%`} abaixo da média recente (${formatMoney(avg3Metrics.liquido, hideValues)})`
        );
      }
    }
    if (pesoCompromissosPct !== null && pesoCompromissosPct > 95) {
      items.push(
        `Peso dos compromissos em ${formatPct(pesoCompromissosPct, hideValues)} das entradas no Inter`
      );
    }
    return items;
  }, [avg3Metrics, totalSaidas, entradasInter, activeLiquido, pesoCompromissosPct, hideValues]);

  return (
    <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl overflow-hidden">
      {/* Accordion Header */}
      <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2.5 bg-[#F8FAFC] dark:bg-[#0B0F17]/70 border-b border-[#E2E8F0] dark:border-[#243044]">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex items-center gap-2 text-left min-w-0 flex-1"
        >
          <BarChart3 className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex flex-wrap items-center gap-2">
              <span>Análise Visual e Estatística (sem IA)</span>
              <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                ({scopeTotals.label})
              </span>
              {monthlyAnomalies.length > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D] text-[10px] font-bold">
                  <AlertTriangle className="w-3 h-3" />
                  {monthlyAnomalies.length} anomalia(s)
                </span>
              )}
            </h2>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate">
              Recortes Mês / Ano / Histórico / YoY, barras horizontais ordenadas e projeção 1/N
            </p>
          </div>
          <span className="ml-auto sm:ml-2 p-1 rounded-lg text-[#475569] dark:text-[#94A3B8]">
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </button>

        {/* Toggle Caixa Real vs. Operacional Limpa (sem Crystian — apenas ciclos pré-2026-03) */}
        {isPreEvandroCycle ? (
          <div
            role="tablist"
            aria-label="Modo de leitura na análise visual do fechamento"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveCashViewMode === 'caixa_real'}
              onClick={() => onChangeCashViewMode('caixa_real')}
              className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                effectiveCashViewMode === 'caixa_real'
                  ? 'bg-[#0057B8] text-white'
                  : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              Caixa Real
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveCashViewMode === 'operacional_limpa'}
              onClick={() => onChangeCashViewMode('operacional_limpa')}
              className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                effectiveCashViewMode === 'operacional_limpa'
                  ? 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17]'
                  : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              {visaoConfig.labelAlternativo}
            </button>
          </div>
        ) : (
          <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA] text-[11px] font-bold shrink-0">
            Caixa Real
          </span>
        )}
      </div>

      {expanded && (
        <div className="p-4 space-y-4">
          {/* Temporal Scope + Benchmark Controls */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-[#64748B] dark:text-[#94A3B8] px-1">
                Recorte:
              </span>
              {(
                [
                  { id: 'mes', label: 'Mês' },
                  { id: 'ano', label: `Ano (${selectedYear})` },
                  { id: 'historico', label: 'Todo o histórico' },
                  { id: 'yoy', label: 'Mesmo mês (YoY)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTemporalScope(opt.id)}
                  className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold border transition-colors ${
                    temporalScope === opt.id
                      ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent'
                      : 'bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-[#64748B] dark:text-[#94A3B8] px-1">
                Benchmark:
              </span>
              {(
                [
                  { id: 'mes_anterior', label: 'vs. Mês anterior' },
                  { id: 'media_3m', label: 'vs. Média 3m' },
                  { id: 'yoy_anterior', label: 'vs. Mesmo mês ano passado' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setBenchmarkMode(opt.id)}
                  className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                    benchmarkMode === opt.id
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                      : 'bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Barra 100% — Cobertura do Ciclo (Pago / Em aberto / Folga ou Déficit) */}
          <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Cobertura do Ciclo ({formatCompetenciaShort(selectedCompetencia)} · Barra 100%)
                </h3>
                {coverageBar.deficit > 0.01 && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5] num-value">
                    Déficit {formatMoney(coverageBar.deficit, hideValues)}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] num-value">
                <span className="inline-flex items-center gap-1 text-[#047857] dark:text-[#34D399] font-semibold">
                  <span className="w-2 h-2 rounded-xs bg-[#047857] dark:bg-[#10B981]" />
                  Pago {hideValues ? '••%' : `${coverageBar.pagoPct.toFixed(1).replace('.', ',')}%`}
                </span>
                <span className="inline-flex items-center gap-1 text-[#B45309] dark:text-[#FBBF24] font-semibold">
                  <span className="w-2 h-2 rounded-xs bg-[#D97706] dark:bg-[#F59E0B]" />
                  Em aberto{' '}
                  {hideValues ? '••%' : `${coverageBar.abertoPct.toFixed(1).replace('.', ',')}%`}
                </span>
                {coverageBar.folga > 0.01 && (
                  <span className="inline-flex items-center gap-1 text-[#0057B8] dark:text-[#60A5FA] font-semibold">
                    <span className="w-2 h-2 rounded-xs bg-[#0057B8] dark:bg-[#3B82F6]" />
                    Folga{' '}
                    {hideValues ? '••%' : `${coverageBar.folgaPct.toFixed(1).replace('.', ',')}%`}
                  </span>
                )}
              </div>
            </div>
            {coverageBar.hasData ? (
              <div className="h-3.5 w-full rounded-lg bg-[#E2E8F0] dark:bg-[#1E293B] overflow-hidden flex">
                {coverageBar.pagoPct > 0 && (
                  <div
                    className="h-full bg-[#047857] dark:bg-[#10B981] transition-all duration-300"
                    style={{ width: `${coverageBar.pagoPct}%` }}
                    title={`Pago: ${formatMoney(coverageBar.pago, hideValues)} (${coverageBar.pagoPct}%)`}
                  />
                )}
                {coverageBar.abertoPct > 0 && (
                  <div
                    className="h-full bg-[#D97706] dark:bg-[#F59E0B] transition-all duration-300"
                    style={{ width: `${coverageBar.abertoPct}%` }}
                    title={`Em aberto: ${formatMoney(coverageBar.aberto, hideValues)} (${coverageBar.abertoPct}%)`}
                  />
                )}
                {coverageBar.folgaPct > 0 && (
                  <div
                    className="h-full bg-[#0057B8] dark:bg-[#3B82F6] transition-all duration-300"
                    style={{ width: `${coverageBar.folgaPct}%` }}
                    title={`Folga: ${formatMoney(coverageBar.folga, hideValues)} (${coverageBar.folgaPct}%)`}
                  />
                )}
              </div>
            ) : (
              <p className="text-[11px] text-[#64748B]">
                Sem movimentações registradas neste ciclo para compor a cobertura 100%.
              </p>
            )}
          </div>

          {/* 3-Chart Responsive Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Gráfico 1 — Fluxo do Período (Vertical Bars + Numeric LabelList + Corte 2026-03) */}
            <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Gráfico 1 — Fluxo ({scopeTotals.label})
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                      isPartnershipCycle
                        ? 'bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 border-[#0057B8]/30 text-[#0057B8] dark:text-[#60A5FA]'
                        : 'bg-[#F1F5F9] dark:bg-[#1E293B] border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#94A3B8]'
                    }`}
                  >
                    {isPartnershipCycle
                      ? 'Parceria 70/30 (corte 2026-03)'
                      : 'Pré-Parceria (< 2026-03)'}
                  </span>
                  <span className="text-[10px] font-semibold text-[#64748B]">
                    {cashViewMode === 'operacional_limpa' ? 'Operacional Limpa' : 'Caixa Real'}
                  </span>
                </div>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={flowChartData}
                    margin={{ top: 22, right: 8, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 10, fill: colors.muted }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: colors.muted }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => (hideValues ? '••' : formatCompactBRL(Number(v)))}
                    />
                    <ReferenceLine y={0} stroke={colors.muted} strokeDasharray="2 2" />
                    <Tooltip
                      formatter={(val) => [formatMoney(Number(val ?? 0), hideValues), 'Valor']}
                      contentStyle={{
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                        borderRadius: '10px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="valor" radius={[6, 6, 0, 0]} maxBarSize={46}>
                      {flowChartData.map((entry, idx) => (
                        <Cell key={`flow-${idx}`} fill={entry.fill} />
                      ))}
                      <LabelList
                        dataKey="valor"
                        position="top"
                        formatter={(v: unknown) =>
                          hideValues ? '••' : formatCompactBRL(Number(v ?? 0))
                        }
                        style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          fill: colors.text,
                        }}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Gráfico 2 — Composição das Saídas (Sorted Horizontal Bars by Value & %) */}
            <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2.5 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Gráfico 2 — Composição das Saídas (Barras Ordenadas)
                </h3>
                <span className="text-[10px] font-semibold text-[#64748B]">
                  {isHistoricalFallback ? 'Consolidado' : 'Detalhado'}
                </span>
              </div>

              {(isHistoricalFallback || (totalSaidas > 0.005 && compositionData.length === 0)) && (
                <div className="rounded-lg border border-[#0057B8]/25 bg-[#0057B8]/6 px-2.5 py-1.5 text-[11px] text-[#475569] dark:text-[#94A3B8] flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#60A5FA] shrink-0" />
                  <span>
                    Ciclo consolidado sem abertura itemizada por categoria (total lido direto do
                    Historico_Fechamento).
                  </span>
                </div>
              )}

              {compositionData.length === 0 ? (
                <div className="flex-1 min-h-[180px] flex items-center justify-center text-xs text-[#64748B] text-center px-3">
                  Sem itens discriminados de saída neste ciclo.
                </div>
              ) : (
                <div className="space-y-3 flex-1 flex flex-col justify-center py-1">
                  {compositionData.map((slice) => {
                    const pct =
                      compositionTotal > 0 ? (slice.value / compositionTotal) * 100 : 0;
                    return (
                      <div key={slice.name} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                            {slice.name}
                          </span>
                          <span className="num-value font-bold text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
                            {formatMoney(slice.value, hideValues)}{' '}
                            <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                              ({hideValues ? '••%' : `${pct.toFixed(1).replace('.', ',')}%`})
                            </span>
                          </span>
                        </div>
                        <div className="h-3 w-full rounded-md bg-[#E2E8F0] dark:bg-[#1E293B] overflow-hidden">
                          <div
                            className="h-full rounded-md transition-all duration-300"
                            style={{
                              width: `${Math.max(2, Math.min(100, pct))}%`,
                              backgroundColor: slice.fill,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                  <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between text-[11px] font-bold text-[#475569] dark:text-[#94A3B8]">
                    <span>Total das saídas ({formatCompetenciaShort(selectedCompetencia)})</span>
                    <span className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(compositionTotal, hideValues)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Gráfico 3 — Série, Projeção 1/N tracejada & YoY */}
            <div className="lg:col-span-2 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  {chart3Title}
                </h3>
                <span className="text-[10px] font-semibold text-[#64748B]">
                  Corte Parceria 70/30: Mar/26 · Tracejado = Projeção 1/N
                </span>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={seriesChartDataWithMA3}
                    margin={{ top: 14, right: 12, left: -8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: colors.muted }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: colors.muted }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => (hideValues ? '••' : formatCompactBRL(Number(v)))}
                    />
                    <ReferenceLine y={0} stroke={colors.muted} strokeWidth={1.6} />
                    {partnershipMarkerLabel && (
                      <ReferenceLine
                        x={partnershipMarkerLabel}
                        stroke="#0057B8"
                        strokeDasharray="4 4"
                        label={{
                          value: 'Parceria 70/30 (2026-03)',
                          position: 'top',
                          fill: '#0057B8',
                          fontSize: 10,
                          fontWeight: 700,
                        }}
                      />
                    )}
                    <Tooltip
                      formatter={(val, name) => [
                        formatMoney(Number(val ?? 0), hideValues),
                        String(name ?? ''),
                      ]}
                      contentStyle={{
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                        borderRadius: '10px',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar
                      dataKey="entradas"
                      name="Entradas Inter"
                      fill={colors.accent}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={26}
                    />
                    <Bar
                      dataKey="saidas"
                      name="Saídas / Compromissos"
                      fill={colors.fixos}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={26}
                    />
                    <Line
                      type="linear"
                      dataKey="liquidoRealizado"
                      name={
                        cashViewMode === 'operacional_limpa'
                          ? 'Líquido Operacional'
                          : 'Saldo Líquido'
                      }
                      stroke={colors.positive}
                      strokeWidth={2.5}
                      dot={{ r: 3.5 }}
                      connectNulls={false}
                    />
                    <Line
                      type="linear"
                      dataKey="mediaMovel3m"
                      name="Média Móvel 3m"
                      stroke="#64748B"
                      strokeWidth={2}
                      strokeDasharray="6 4"
                      dot={false}
                      connectNulls={false}
                    />
                    <Line
                      type="linear"
                      dataKey="liquidoProjetado"
                      name="Projeção 1/N (Previsto)"
                      stroke="#7C3AED"
                      strokeWidth={2.5}
                      strokeDasharray="5 5"
                      dot={{ r: 4, strokeDasharray: '' }}
                      connectNulls={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Resumo Estatístico do Período (100% determinístico — sem IA) */}
          <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs sm:text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                <span>Resumo Estatístico — {scopeTotals.label}</span>
              </h3>
              <span className="text-[10px] font-semibold text-[#64748B]">
                Cálculo determinístico ·{' '}
                {effectiveCashViewMode === 'operacional_limpa'
                  ? visaoConfig.labelAlternativo
                  : 'Caixa Real'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-3">
                <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] block">
                  Eficiência de Caixa
                </span>
                <strong className="text-base font-extrabold num-value text-[#0057B8] dark:text-[#3B82F6] mt-0.5 block">
                  {formatPct(eficienciaCaixaPct, hideValues)}
                </strong>
                <span className="text-[10px] text-[#64748B]">
                  Entradas Inter ÷ Venda Bruta Ref.
                </span>
              </div>

              <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-3">
                <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] block">
                  Margem Líquida
                </span>
                <strong
                  className={`text-base font-extrabold num-value mt-0.5 block ${
                    (margemLiquidaPct ?? 0) >= 0
                      ? 'text-[#047857] dark:text-[#10B981]'
                      : 'text-[#B91C1C] dark:text-[#EF4444]'
                  }`}
                >
                  {formatPct(margemLiquidaPct, hideValues)}
                </strong>
                <span className="text-[10px] text-[#64748B]">
                  {cashViewMode === 'operacional_limpa' ? 'Líquido Oper.' : 'Líquido'} ÷ Entradas
                  Inter
                </span>
              </div>

              <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-3">
                <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] block">
                  Peso dos Compromissos
                </span>
                <strong
                  className={`text-base font-extrabold num-value mt-0.5 block ${
                    (pesoCompromissosPct ?? 0) > 100
                      ? 'text-[#B91C1C] dark:text-[#EF4444]'
                      : (pesoCompromissosPct ?? 0) >= 85
                        ? 'text-[#B45309] dark:text-[#F59E0B]'
                        : 'text-[#0F172A] dark:text-[#F8FAFC]'
                  }`}
                >
                  {formatPct(pesoCompromissosPct, hideValues)}
                </strong>
                <span className="text-[10px] text-[#64748B]">Saídas ÷ Entradas Inter</span>
              </div>
            </div>

            {/* Active Benchmark Comparison Card */}
            <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2 text-xs">
              <p className="text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                {varBenchLiquido.positive === false ? (
                  <TrendingDown className="w-3.5 h-3.5 text-[#B91C1C] dark:text-[#EF4444]" />
                ) : (
                  <TrendingUp className="w-3.5 h-3.5 text-[#047857] dark:text-[#10B981]" />
                )}
                <span>
                  Benchmark do Ciclo ({formatCompetenciaShort(selectedCompetencia)}){' '}
                  {activeBenchmark.title}
                </span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] num-value">
                <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] px-3 py-2 flex items-center justify-between">
                  <span className="text-[#475569] dark:text-[#94A3B8]">Entradas</span>
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    {varBenchEntradas.text}
                  </strong>
                </div>
                <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] px-3 py-2 flex items-center justify-between">
                  <span className="text-[#475569] dark:text-[#94A3B8]">Saídas</span>
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    {varBenchSaidas.text}
                  </strong>
                </div>
                <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] px-3 py-2 flex items-center justify-between">
                  <span className="text-[#475569] dark:text-[#94A3B8]">Líquido</span>
                  <strong
                    className={
                      varBenchLiquido.positive === null
                        ? 'text-[#64748B]'
                        : varBenchLiquido.positive
                          ? 'text-[#047857] dark:text-[#10B981]'
                          : 'text-[#B91C1C] dark:text-[#EF4444]'
                    }
                  >
                    {varBenchLiquido.text}
                  </strong>
                </div>
              </div>
            </div>

            {monthlyAnomalies.length > 0 && (
              <div className="rounded-xl bg-[#FEF3C7]/65 dark:bg-[#F59E0B]/12 border border-[#B45309]/35 dark:border-[#F59E0B]/35 px-3 py-2.5 space-y-1 text-xs">
                <p className="font-bold text-[#92400E] dark:text-[#FCD34D] flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Anomalias do Mês (desvio relevante vs. média)</span>
                </p>
                <ul className="space-y-0.5 text-[11px] text-[#78350F] dark:text-[#FDE68A] pl-5 list-disc">
                  {monthlyAnomalies.map((msg, idx) => (
                    <li key={idx}>{msg}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#0057B8]/25 dark:border-[#3B82F6]/30 p-3 space-y-1.5 text-xs leading-relaxed">
              <p className="font-bold text-[#0057B8] dark:text-[#3B82F6]">
                Nota societária automática
              </p>
              <p className="text-[#0F172A] dark:text-[#E2E8F0]">{partnershipNote}</p>
              {crystianImpactNote && (
                <p className="text-[#92400E] dark:text-[#FCD34D] bg-[#FEF3C7]/60 dark:bg-[#F59E0B]/10 border border-[#F59E0B]/30 rounded-lg px-2.5 py-1.5 font-medium">
                  {crystianImpactNote}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
