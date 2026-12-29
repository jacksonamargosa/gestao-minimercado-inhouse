import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Layers,
  ShieldCheck,
  TrendingUp,
  Zap,
} from 'lucide-react';
import type { LocalFinanceDB, MainTab, OfficialPaymentFilter, UserRole } from '../types/finance';
import type { ThemeMode } from '../hooks/useTheme';
import {
  classifyTransactionFlow,
  computeCyclePayableBreakdown,
  computeInterCashSummary,
  computeMonthTotals,
  computeRestockCeilingSummary,
  getActiveCards,
  getConsolidatedHistoricalSeries,
  getEffectiveTransactionsForCompetencia,
  isCycleLocked,
  isInternalTransferMirrorTransaction,
  isPartnerAdvanceTransaction,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  clampDateInCompetencia,
  formatCompactBRL,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getTodayISO,
} from '../utils/format';

import { GrossSalesThermometerCard } from './GrossSalesThermometerCard';

type ProjectionHorizon = '3M' | '6M' | '12M';

interface ProjecaoGraficosTabProps {
  db: LocalFinanceDB;
  effectiveRole: UserRole;
  realRole: UserRole;
  currentUserEmail: string;
  currentUserName: string;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  theme: ThemeMode;
  hideValues: boolean;
  onNavigateTab: (tab: MainTab, paymentFilter?: OfficialPaymentFilter) => void;
  onNotify?: (msg: string) => void;
}

interface TimelineMonthPoint {
  competencia: string;
  label: string;
  isPast: boolean;
  isCurrent: boolean;
  isFuture: boolean;
  entradasRealizadas: number;
  entradasEsperadas: number;
  cartoesComprometido: number;
  recorrentesFixos: number;
  totalComprometido: number;
}

interface CardSlackRow {
  id: string;
  name: string;
  color: string;
  closingDay: number;
  dueDay: number;
  limit: number;
  usedCurrentCycle: number;
  projectedFuture: number;
  totalExposure: number;
  slackBRL: number;
  slackPct: number;
  usedPct: number;
  projectedPct: number;
}

interface UpcomingDueItem {
  id: string;
  title: string;
  subtitle: string;
  dueDate: string;
  amount: number;
  kind: 'cartao' | 'conta';
  paymentFilter?: OfficialPaymentFilter;
  isOverdue: boolean;
  isDueSoon: boolean;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const r = Number(n.toFixed(2));
  return Math.abs(r) < 0.005 ? 0 : r;
}

export function ProjecaoGraficosTab({
  db,
  effectiveRole,
  realRole,
  currentUserEmail,
  currentUserName,
  selectedCompetencia,
  onChangeCompetencia,
  theme,
  hideValues,
  onNavigateTab,
  onNotify,
}: ProjecaoGraficosTabProps) {
  const [horizon, setHorizon] = useState<ProjectionHorizon>('6M');
  const isDark = theme === 'dark';
  const isSocio = effectiveRole !== 'master';
  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const {
    timelinePoints,
    avgMonthlyInflows,
    cardSlackRows,
    safeMargin,
    composition,
    upcomingDueItems,
  } = useMemo(() => {
    const monthsSpan = horizon === '3M' ? 3 : horizon === '6M' ? 6 : 12;
    const pastCount = horizon === '3M' ? 2 : horizon === '6M' ? 3 : 6;
    const futureCount = monthsSpan;

    // Average monthly inflows from historical consolidated series (last up to 6 cycles with inflows)
    const histSeries = getConsolidatedHistoricalSeries(db);
    const recentInflows = histSeries
      .filter((p) => p.competencia <= selectedCompetencia && p.entradasInter > 0)
      .slice(-6);
    const avgInflows =
      recentInflows.length > 0
        ? round2(
            recentInflows.reduce((sum, p) => sum + p.entradasInter, 0) / recentInflows.length
          )
        : 0;

    // Also evaluate active restock ceiling & current cycle inflows
    const restock = computeRestockCeilingSummary(db, selectedCompetencia);
    const currentInter = computeInterCashSummary(db, selectedCompetencia);
    const currentTotals = computeMonthTotals(db, selectedCompetencia);
    const currentBreakdown = computeCyclePayableBreakdown(db, selectedCompetencia);

    const currentCycleInflows =
      currentInter.interGrossDeposited > 0
        ? currentInter.interGrossDeposited
        : db.historicoFechamento?.[selectedCompetencia]?.totalEntradasInter ||
          currentTotals.faturamento ||
          0;

    // Reference recurring/fixed baseline for future projection months when rules are active
    const activeRecurringBaseline = round2(
      db.recurringRules
        .filter((r) => r.active !== false)
        .reduce((acc, r) => acc + (Number(r.amount) || 0), 0)
    );
    const currentFixedBaseline =
      currentBreakdown.recorrentes.total > 0
        ? currentBreakdown.recorrentes.total
        : activeRecurringBaseline;

    // a) Timeline: Past vs. Future
    const histByComp = new Map(histSeries.map((p) => [p.competencia, p]));
    const offsets: number[] = [];
    for (let i = -pastCount; i <= futureCount; i += 1) {
      offsets.push(i);
    }

    const points: TimelineMonthPoint[] = offsets.map((offset) => {
      const comp = addMonthsToCompetencia(selectedCompetencia, offset);
      const isPast = offset < 0;
      const isCurrent = offset === 0;
      const isFuture = offset > 0;
      const breakdown = computeCyclePayableBreakdown(db, comp);
      const histPoint = histByComp.get(comp);
      const inter = computeInterCashSummary(db, comp);

      let entradasReal = 0;
      let entradasEsp = 0;
      if (isFuture) {
        entradasEsp = avgInflows > 0 ? avgInflows : currentCycleInflows;
      } else {
        const directInflow =
          inter.interGrossDeposited > 0
            ? inter.interGrossDeposited
            : histPoint?.entradasInter || 0;
        entradasReal = round2(directInflow);
      }

      const cartoesVal = round2(
        breakdown.cartoes.total > 0
          ? breakdown.cartoes.total
          : isPast && histPoint && breakdown.totalToPay === 0
            ? round2(histPoint.debitos * 0.72)
            : breakdown.cartoes.total
      );

      let recorrentesVal = round2(breakdown.recorrentes.total);
      if (isFuture && recorrentesVal === 0 && currentFixedBaseline > 0) {
        recorrentesVal = currentFixedBaseline;
      } else if (isPast && recorrentesVal === 0 && histPoint && breakdown.totalToPay === 0) {
        recorrentesVal = round2(histPoint.debitos * 0.28);
      }

      return {
        competencia: comp,
        label: formatCompetenciaShort(comp),
        isPast,
        isCurrent,
        isFuture,
        entradasRealizadas: entradasReal,
        entradasEsperadas: round2(entradasEsp),
        cartoesComprometido: Math.max(0, cartoesVal),
        recorrentesFixos: Math.max(0, recorrentesVal),
        totalComprometido: round2(Math.max(0, cartoesVal) + Math.max(0, recorrentesVal)),
      };
    });

    // b) Termômetro de Folga dos Cartões (Cartão Atacadão, Banco Inter, Cartão Evandro + outros ativos)
    const activeCards = getActiveCards(db);
    const futureCardComps = Array.from({ length: monthsSpan }, (_, i) =>
      addMonthsToCompetencia(selectedCompetencia, i + 1)
    );
    const futureCompSet = new Set(futureCardComps);

    const currentCardTotals = new Map<string, number>();
    const futureCardTotals = new Map<string, number>();

    const currentEffectiveTxs = getEffectiveTransactionsForCompetencia(db, selectedCompetencia);
    for (const tx of currentEffectiveTxs) {
      if (isInternalTransferMirrorTransaction(tx)) continue;
      if (!(tx.kind === 'cartao' || Boolean(tx.cardName))) continue;
      if (tx.linkedInvoiceId || isPartnerAdvanceTransaction(tx)) continue;
      const flow = classifyTransactionFlow(tx, selectedCompetencia);
      if (flow.isNaoSaida) continue;
      const cn = tx.cardName || 'Cartão Atacadão';
      currentCardTotals.set(cn, round2((currentCardTotals.get(cn) || 0) + (Number(tx.amount) || 0)));
    }

    for (const tx of db.transactions) {
      if (!futureCompSet.has(tx.competencia)) continue;
      if (isInternalTransferMirrorTransaction(tx)) continue;
      if (!(tx.kind === 'cartao' || Boolean(tx.cardName))) continue;
      if (tx.linkedInvoiceId || isPartnerAdvanceTransaction(tx)) continue;
      const flow = classifyTransactionFlow(tx, tx.competencia);
      if (flow.isNaoSaida) continue;
      const cn = tx.cardName || 'Cartão Atacadão';
      futureCardTotals.set(cn, round2((futureCardTotals.get(cn) || 0) + (Number(tx.amount) || 0)));
    }

    const cardRows: CardSlackRow[] = activeCards.map((card) => {
      const used = Math.max(0, round2(currentCardTotals.get(card.name) || 0));
      const projected = Math.max(0, round2(futureCardTotals.get(card.name) || 0));
      const totalExposure = round2(used + projected);
      const limit = Number(card.limit) || 0;
      const slackBRL = limit > 0 ? round2(limit - totalExposure) : 0;
      const slackPct =
        limit > 0 ? Math.max(-100, Math.min(100, Math.round((slackBRL / limit) * 100))) : 0;
      const usedPct =
        limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : used > 0 ? 50 : 0;
      const projectedPct =
        limit > 0
          ? Math.min(Math.max(0, 100 - usedPct), Math.round((projected / limit) * 100))
          : 0;

      return {
        id: card.id,
        name: card.name,
        color: card.color || '#0057B8',
        closingDay: card.closingDay,
        dueDay: card.dueDay,
        limit,
        usedCurrentCycle: used,
        projectedFuture: projected,
        totalExposure,
        slackBRL,
        slackPct,
        usedPct,
        projectedPct,
      };
    });

    // c) Margem Segura para Compra no Mês
    // Formula: Teto/Média de Entradas - (Fixos/Recorrentes + Parcelas já caídas no mês)
    const baseEntradas =
      avgInflows > 0
        ? avgInflows
        : currentCycleInflows > 0
          ? currentCycleInflows
          : restock.hasActiveCeiling && restock.tetoAtivo > 0
            ? restock.tetoAtivo
            : 0;
    const baseLabel =
      avgInflows > 0
        ? `Média de entradas (${recentInflows.length}m)`
        : currentCycleInflows > 0
          ? 'Entradas do ciclo atual'
          : restock.hasActiveCeiling
            ? 'Teto de reposição ativo'
            : 'Sem histórico de entradas';

    const fixosRecorrentesMes = round2(currentBreakdown.recorrentes.total);
    const parcelasCartoesMes = round2(currentBreakdown.cartoes.total);
    const totalJaComprometidoMes = round2(fixosRecorrentesMes + parcelasCartoesMes);
    const margemSeguraBRL = round2(baseEntradas - totalJaComprometidoMes);
    const margemPct =
      baseEntradas > 0 ? Math.round((margemSeguraBRL / baseEntradas) * 100) : 0;

    const trafficLight: 'verde' | 'amarelo' | 'vermelho' =
      baseEntradas <= 0
        ? 'amarelo'
        : margemSeguraBRL <= 0 || margemPct < 10
          ? 'vermelho'
          : margemPct < 25
            ? 'amarelo'
            : 'verde';

    // d) Composição das Saídas (Custo Reposição/Giro vs. Acertos/Transferências de Sócios)
    let acertosSociosTotal = 0;
    let acertosSociosCount = 0;
    for (const tx of currentEffectiveTxs) {
      if (isInternalTransferMirrorTransaction(tx)) continue;
      if (isPartnerAdvanceTransaction(tx)) {
        acertosSociosTotal = round2(acertosSociosTotal + Math.abs(Number(tx.amount) || 0));
        acertosSociosCount += 1;
      }
    }

    const custoGiroTotal = round2(
      currentBreakdown.cartoes.total +
        currentBreakdown.recorrentes.total +
        currentBreakdown.avulsosPix.total
    );

    // Próximos Vencimentos do Ciclo (faturas em aberto + contas fixas/avulsas em aberto)
    const todayISO = getTodayISO();
    const soonLimitDate = new Date();
    soonLimitDate.setDate(soonLimitDate.getDate() + 5);
    const soonLimitISO = `${soonLimitDate.getFullYear()}-${String(
      soonLimitDate.getMonth() + 1
    ).padStart(2, '0')}-${String(soonLimitDate.getDate()).padStart(2, '0')}`;

    const dueItems: UpcomingDueItem[] = [];

    // Open card invoices aggregated by card
    for (const card of activeCards) {
      const openCardTxs = currentEffectiveTxs.filter(
        (tx) =>
          (tx.kind === 'cartao' || Boolean(tx.cardName)) &&
          tx.cardName === card.name &&
          !tx.checked &&
          !tx.linkedInvoiceId &&
          !isPartnerAdvanceTransaction(tx) &&
          !isInternalTransferMirrorTransaction(tx) &&
          !classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida
      );
      if (openCardTxs.length === 0) continue;
      const openSum = round2(openCardTxs.reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0));
      if (openSum <= 0.01) continue;
      const dueDate = clampDateInCompetencia(selectedCompetencia, card.dueDay || 20);
      dueItems.push({
        id: `due-card-${card.id}`,
        title: `Fatura ${card.name}`,
        subtitle: `${openCardTxs.length} item(ns) em aberto · fecha dia ${card.closingDay}`,
        dueDate,
        amount: openSum,
        kind: 'cartao',
        paymentFilter: card.name as OfficialPaymentFilter,
        isOverdue: dueDate < todayISO,
        isDueSoon: dueDate >= todayISO && dueDate <= soonLimitISO,
      });
    }

    // Open fixed / avulso bills
    for (const tx of currentEffectiveTxs) {
      if (tx.checked || tx.kind === 'cartao' || Boolean(tx.cardName)) continue;
      if (isInternalTransferMirrorTransaction(tx) || isPartnerAdvanceTransaction(tx)) continue;
      const flow = classifyTransactionFlow(tx, selectedCompetencia);
      if (flow.isNaoSaida || (Number(tx.amount) || 0) <= 0.01) continue;
      const dueDate = tx.dueDate || tx.purchaseDate || `${selectedCompetencia}-10`;
      dueItems.push({
        id: `due-tx-${tx.id}`,
        title: tx.description,
        subtitle: tx.isRecurring ? 'Fixo / Recorrente' : tx.boletoPixType || 'Boleto / Pix',
        dueDate,
        amount: round2(tx.amount),
        kind: 'conta',
        paymentFilter: 'Boletos e Pix',
        isOverdue: dueDate < todayISO,
        isDueSoon: dueDate >= todayISO && dueDate <= soonLimitISO,
      });
    }

    dueItems.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.amount - a.amount);

    return {
      timelinePoints: points,
      avgMonthlyInflows: avgInflows,
      cardSlackRows: cardRows,
      safeMargin: {
        baseEntradas,
        baseLabel,
        fixosRecorrentesMes,
        parcelasCartoesMes,
        totalJaComprometidoMes,
        margemSeguraBRL,
        margemPct,
        trafficLight,
      },
      composition: {
        custoGiroTotal,
        cartoesTotal: currentBreakdown.cartoes.total,
        cartoesCount: currentBreakdown.cartoes.count,
        recorrentesTotal: currentBreakdown.recorrentes.total,
        recorrentesCount: currentBreakdown.recorrentes.count,
        avulsosPixTotal: currentBreakdown.avulsosPix.total,
        avulsosPixCount: currentBreakdown.avulsosPix.count,
        acertosSociosTotal,
        acertosSociosCount,
      },
      upcomingDueItems: dueItems.slice(0, 7),
    };
  }, [db, selectedCompetencia, horizon]);

  const trafficConfig =
    safeMargin.trafficLight === 'verde'
      ? {
          badge: 'Margem Saudável',
          dot: 'bg-[#047857] dark:bg-[#10B981]',
          border: 'border-[#047857]/35 dark:border-[#10B981]/35',
          bg: 'bg-[#ECFDF5]/70 dark:bg-[#10B981]/10',
          text: 'text-[#047857] dark:text-[#34D399]',
          hint: 'Espaço confortável para novas compras de reposição neste mês.',
        }
      : safeMargin.trafficLight === 'amarelo'
        ? {
            badge: 'Atenção no Giro',
            dot: 'bg-[#D97706] dark:bg-[#F59E0B]',
            border: 'border-[#B45309]/35 dark:border-[#F59E0B]/35',
            bg: 'bg-[#FFFBEB]/75 dark:bg-[#F59E0B]/10',
            text: 'text-[#B45309] dark:text-[#FCD34D]',
            hint: 'Priorize itens de giro rápido e evite parcelamentos longos.',
          }
        : {
            badge: 'Limite Pressionado',
            dot: 'bg-[#B91C1C] dark:bg-[#EF4444]',
            border: 'border-[#DC2626]/40 dark:border-[#EF4444]/40',
            bg: 'bg-[#FEF2F2]/80 dark:bg-[#EF4444]/10',
            text: 'text-[#B91C1C] dark:text-[#FCA5A5]',
            hint: 'Comprometimento alto no ciclo. Alinhe novas compras com o Master antes de fechar.',
          };

  return (
    <div className="space-y-4">
      {/* Header + Period Filter (3M / 6M / 12M) */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
              <span>Projeção &amp; Gráficos — {formatCompetenciaLong(selectedCompetencia)}</span>
            </h1>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                cycleLocked
                  ? 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                  : 'bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#93C5FD]'
              }`}
            >
              {cycleLocked ? 'Ciclo Travado' : 'Ciclo Aberto'}
            </span>
          </div>
          <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
            {isSocio
              ? 'Visão operacional do mês: folga dos cartões, margem segura para compras e próximos vencimentos.'
              : 'Linha do tempo passado × futuro, folga de cartões, margem segura e composição das saídas.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Period Filter Chips: 3M / 6M / 12M */}
          <div
            role="group"
            aria-label="Horizonte da projeção"
            className="inline-flex items-center p-1 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]"
          >
            {(['3M', '6M', '12M'] as ProjectionHorizon[]).map((p) => {
              const active = horizon === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => setHorizon(p)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors ${
                    active
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white shadow-xs'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  {p}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab('lancamento_rapido')}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Zap className="w-3.5 h-3.5 shrink-0" />
            <span>Lançar Compra</span>
          </button>
        </div>
      </section>

      {/* Caixa destacada no topo: Termômetro de Vendas → Repasse & Margem de Compra */}
      <GrossSalesThermometerCard
        db={db}
        competencia={selectedCompetencia}
        effectiveRole={effectiveRole}
        realRole={realRole}
        currentUserEmail={currentUserEmail}
        currentUserName={currentUserName}
        fixedRecurringBRL={safeMargin.fixosRecorrentesMes}
        cardInstallmentsMonthBRL={safeMargin.parcelasCartoesMes}
        hideValues={hideValues}
        onNotify={onNotify}
      />

      {/* Bloco (c) — Margem Segura para Compra no Mês (Base histórica de Entradas vs. Comprometido) */}
      <section className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${trafficConfig.border} ${trafficConfig.bg}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${trafficConfig.dot}`} />
              <h2 className="text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                Margem Segura para Compra no Mês
              </h2>
              <span className={`text-[11px] font-extrabold px-2 py-0.5 rounded-md bg-white/80 dark:bg-[#141B29]/80 ${trafficConfig.text}`}>
                {trafficConfig.badge}
                {safeMargin.baseEntradas > 0 ? ` · ${hideValues ? '••%' : `${safeMargin.margemPct}%`}` : ''}
              </span>
            </div>
            <p className="text-xs text-[#475569] dark:text-[#CBD5E1]">{trafficConfig.hint}</p>
          </div>
          <div className="text-left sm:text-right shrink-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
              Disponível estimado
            </span>
            <strong className={`text-2xl font-extrabold num-value ${trafficConfig.text}`}>
              {formatMoney(safeMargin.margemSeguraBRL, hideValues)}
            </strong>
          </div>
        </div>

        {/* Barra comparativa: Comprometido vs. Base de Entradas */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#475569] dark:text-[#CBD5E1]">
            <span>
              Comprometido no mês:{' '}
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(safeMargin.totalJaComprometidoMes, hideValues)}
              </strong>
            </span>
            <span className="num-value">
              {safeMargin.baseEntradas > 0
                ? hideValues
                  ? '••% usado'
                  : `${Math.min(
                      999,
                      Math.round((safeMargin.totalJaComprometidoMes / safeMargin.baseEntradas) * 100)
                    )}% da base`
                : 'Sem base'}
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-white/90 dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#334155] overflow-hidden flex">
            <div
              className="h-full bg-[#F59E0B] transition-all"
              style={{
                width: `${
                  safeMargin.baseEntradas > 0
                    ? Math.min(100, (safeMargin.fixosRecorrentesMes / safeMargin.baseEntradas) * 100)
                    : 0
                }%`,
              }}
              title={`Fixos / Recorrentes: ${formatMoney(safeMargin.fixosRecorrentesMes, hideValues)}`}
            />
            <div
              className="h-full bg-[#0284C7] transition-all"
              style={{
                width: `${
                  safeMargin.baseEntradas > 0
                    ? Math.min(
                        Math.max(
                          0,
                          100 - (safeMargin.fixosRecorrentesMes / safeMargin.baseEntradas) * 100
                        ),
                        (safeMargin.parcelasCartoesMes / safeMargin.baseEntradas) * 100
                      )
                    : 0
                }%`,
              }}
              title={`Parcelas / Cartões: ${formatMoney(safeMargin.parcelasCartoesMes, hideValues)}`}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl bg-white/90 dark:bg-[#141B29]/90 border border-[#E2E8F0] dark:border-[#243044] p-3">
            <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
              (+) {safeMargin.baseLabel}
            </span>
            <strong className="text-sm font-extrabold num-value text-[#047857] dark:text-[#10B981]">
              {formatMoney(safeMargin.baseEntradas, hideValues)}
            </strong>
          </div>
          <div className="rounded-xl bg-white/90 dark:bg-[#141B29]/90 border border-[#E2E8F0] dark:border-[#243044] p-3">
            <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
              (−) Fixos / Recorrentes do mês
            </span>
            <strong className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
              {formatMoney(safeMargin.fixosRecorrentesMes, hideValues)}
            </strong>
          </div>
          <div className="rounded-xl bg-white/90 dark:bg-[#141B29]/90 border border-[#E2E8F0] dark:border-[#243044] p-3">
            <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
              (−) Parcelas / Cartões já caídos no mês
            </span>
            <strong className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
              {formatMoney(safeMargin.parcelasCartoesMes, hideValues)}
            </strong>
          </div>
        </div>
      </section>

      {/* Bloco (a) — Linha do tempo Passado vs. Futuro */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
              <span>Linha do Tempo: Passado vs. Futuro ({horizon})</span>
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Entradas realizadas (passado) e média esperada (futuro:{' '}
              <strong className="num-value">{formatMoney(avgMonthlyInflows, hideValues)}/mês</strong>
              ) comparadas ao comprometido em Cartões (k/N) + Recorrentes/Fixos.
            </p>
          </div>
          <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8] shrink-0">
            Toque em um mês para navegar
          </span>
        </div>

        <div className="w-full h-[270px] sm:h-[300px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={timelinePoints}
              margin={{ top: 10, right: 12, left: 0, bottom: 4 }}
              onClick={(state) => {
                const payload = (state as { activePayload?: Array<{ payload?: TimelineMonthPoint }> })
                  ?.activePayload?.[0]?.payload;
                if (payload?.competencia) {
                  onChangeCompetencia(payload.competencia);
                }
              }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke={isDark ? '#243044' : '#E2E8F0'}
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fill: isDark ? '#94A3B8' : '#475569', fontSize: 11, fontWeight: 600 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(v) => (hideValues ? '••' : formatCompactBRL(Number(v)))}
                tick={{ fill: isDark ? '#94A3B8' : '#475569', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                width={58}
              />
              <Tooltip
                cursor={{ fill: isDark ? 'rgba(59,130,246,0.08)' : 'rgba(0,87,184,0.06)' }}
                contentStyle={{
                  backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                  borderColor: isDark ? '#334155' : '#CBD5E1',
                  borderRadius: 12,
                  fontSize: 12,
                }}
                formatter={(value: unknown, name: unknown) => [
                  formatMoney(Number(value) || 0, hideValues),
                  String(name),
                ]}
              />
              <Legend wrapperStyle={{ fontSize: 11, paddingTop: 6 }} />
              <ReferenceLine
                x={formatCompetenciaShort(selectedCompetencia)}
                stroke="#0057B8"
                strokeDasharray="4 4"
                strokeWidth={1.5}
              />
              <Bar
                dataKey="entradasRealizadas"
                name="Entradas (Realizado)"
                stackId="entradas"
                fill="#047857"
                radius={[4, 4, 0, 0]}
                maxBarSize={24}
              />
              <Bar
                dataKey="entradasEsperadas"
                name="Entradas (Média Esperada)"
                stackId="entradas"
                fill="#6EE7B7"
                radius={[4, 4, 0, 0]}
                maxBarSize={24}
              />
              <Bar
                dataKey="cartoesComprometido"
                name="Cartões (k/N)"
                stackId="saidas"
                fill="#0284C7"
                maxBarSize={24}
              />
              <Bar
                dataKey="recorrentesFixos"
                name="Recorrentes / Fixos"
                stackId="saidas"
                fill="#F59E0B"
                radius={[4, 4, 0, 0]}
                maxBarSize={24}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Quick clickable cycle pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto scroll-strip pt-1">
          {timelinePoints.map((pt) => (
            <button
              key={pt.competencia}
              type="button"
              onClick={() => onChangeCompetencia(pt.competencia)}
              className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                pt.isCurrent
                  ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                  : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:border-[#0057B8]'
              }`}
            >
              {pt.label}
              {pt.isFuture ? ' · proj.' : ''}
            </button>
          ))}
        </div>
      </section>

      {/* Bloco (b) — Termômetro de Folga dos Cartões */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
              <span>Termômetro de Folga dos Cartões</span>
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Usado no ciclo atual + parcelado projetado ({horizon}) em relação ao teto/limite configurado.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-[#475569] dark:text-[#94A3B8]">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#0057B8] dark:bg-[#3B82F6]" />
              Ciclo atual
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#F59E0B]" />
              Projetado ({horizon})
            </span>
          </div>
        </div>

        <div className="space-y-3">
          {cardSlackRows.map((card) => {
            const hasLimit = card.limit > 0;
            const isTight = hasLimit && card.slackPct < 15;
            const isWarn = hasLimit && card.slackPct >= 15 && card.slackPct < 35;

            return (
              <div
                key={card.id}
                className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: card.color }}
                    />
                    <strong className="text-xs sm:text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                      {card.name}
                    </strong>
                    <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                      Fecha dia {card.closingDay} · Vence dia {card.dueDay}
                    </span>
                  </div>

                  {hasLimit ? (
                    <span
                      className={`text-xs font-extrabold num-value px-2 py-0.5 rounded-md ${
                        isTight
                          ? 'bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5]'
                          : isWarn
                            ? 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]'
                            : 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                      }`}
                    >
                      Folga: {formatMoney(card.slackBRL, hideValues)} (
                      {hideValues ? '••%' : `${card.slackPct}%`})
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                      Sem limite configurado
                    </span>
                  )}
                </div>

                {/* Stacked horizontal bar */}
                <div className="h-3 w-full rounded-full bg-[#E2E8F0] dark:bg-[#1E293B] overflow-hidden flex">
                  <div
                    className="h-full bg-[#0057B8] dark:bg-[#3B82F6] transition-all"
                    style={{ width: `${Math.min(100, card.usedPct)}%` }}
                    title={`Ciclo aberto: ${formatMoney(card.usedCurrentCycle, hideValues)}`}
                  />
                  <div
                    className="h-full bg-[#F59E0B] transition-all"
                    style={{ width: `${Math.min(100 - Math.min(100, card.usedPct), card.projectedPct)}%` }}
                    title={`Projetado ${horizon}: ${formatMoney(card.projectedFuture, hideValues)}`}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>
                      Ciclo aberto:{' '}
                      <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(card.usedCurrentCycle, hideValues)}
                      </strong>
                    </span>
                    <span>
                      Projetado ({horizon}):{' '}
                      <strong className="num-value text-[#B45309] dark:text-[#FCD34D]">
                        {formatMoney(card.projectedFuture, hideValues)}
                      </strong>
                    </span>
                  </div>
                  {hasLimit && (
                    <span>
                      Limite:{' '}
                      <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(card.limit, hideValues)}
                      </strong>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Bloco (d) — Composição das Saídas & Próximos Vencimentos */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Composição das Saídas */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
              <span>Composição das Saídas ({formatCompetenciaShort(selectedCompetencia)})</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('compras_custos')}
              className="text-xs font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline inline-flex items-center gap-1"
            >
              <span>Ver Saídas</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Grupo 1: Custo de Reposição / Giro */}
          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#0F172A] dark:text-[#F8FAFC]">
                Custo de Reposição / Giro
              </span>
              <strong className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(composition.custoGiroTotal, hideValues)}
              </strong>
            </div>

            <div className="space-y-2 text-xs">
              {[
                {
                  label: 'Cartões (Líquido)',
                  total: composition.cartoesTotal,
                  count: composition.cartoesCount,
                  color: 'bg-[#0284C7]',
                },
                {
                  label: 'Recorrentes / Fixos',
                  total: composition.recorrentesTotal,
                  count: composition.recorrentesCount,
                  color: 'bg-[#F59E0B]',
                },
                {
                  label: 'Avulsos / Pix',
                  total: composition.avulsosPixTotal,
                  count: composition.avulsosPixCount,
                  color: 'bg-[#10B981]',
                },
              ].map((row) => {
                const pct =
                  composition.custoGiroTotal > 0
                    ? Math.round((Math.max(0, row.total) / composition.custoGiroTotal) * 100)
                    : 0;
                return (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#475569] dark:text-[#CBD5E1] font-medium">
                        {row.label} ({row.count})
                      </span>
                      <span className="num-value font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(row.total, hideValues)}{' '}
                        <span className="text-[10px] font-semibold text-[#64748B]">
                          ({hideValues ? '••%' : `${pct}%`})
                        </span>
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#E2E8F0] dark:bg-[#1E293B] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${row.color}`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Grupo 2: Acertos / Transferências de Sócios (separado do custo operacional) */}
          <div className="rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#7C3AED] dark:text-[#A78BFA] shrink-0" />
                <span>Acertos / Transferências de Sócios</span>
              </p>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Mantido separado do custo de reposição/giro ({composition.acertosSociosCount}{' '}
                registro(s))
              </p>
            </div>
            <strong className="text-sm font-extrabold num-value text-[#7C3AED] dark:text-[#C4B5FD] shrink-0">
              {formatMoney(composition.acertosSociosTotal, hideValues)}
            </strong>
          </div>
        </section>

        {/* Próximos Vencimentos do Ciclo */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B] shrink-0" />
              <span>Próximos Vencimentos do Ciclo</span>
            </h2>
            <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
              {upcomingDueItems.length} em aberto
            </span>
          </div>

          {upcomingDueItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#334155] p-6 text-center space-y-1.5">
              <CheckCircle2 className="w-6 h-6 text-[#047857] dark:text-[#10B981] mx-auto" />
              <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Nenhum vencimento em aberto neste ciclo
              </p>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Todas as faturas e contas de {formatCompetenciaLong(selectedCompetencia)} estão quitadas.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#E2E8F0] dark:border-[#243044] rounded-xl overflow-hidden">
              {upcomingDueItems.map((item) => (
                <li
                  key={item.id}
                  className="px-3.5 py-2.5 bg-white dark:bg-[#141B29] flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {item.title}
                      </p>
                      {item.isOverdue ? (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FEE2E2] dark:bg-[#EF4444]/20 text-[#B91C1C] dark:text-[#FCA5A5]">
                          Vencido
                        </span>
                      ) : item.isDueSoon ? (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D]">
                          Próximo
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                      Venc. {formatISOToBR(item.dueDate)} · {item.subtitle}
                    </p>
                  </div>
                  <strong className="text-xs sm:text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
                    {formatMoney(item.amount, hideValues)}
                  </strong>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
