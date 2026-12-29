import { useCallback, useMemo, useState } from 'react';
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
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  CreditCard,
  Layers,
  ShieldCheck,
  TrendingUp,
  Zap,
} from 'lucide-react';
import type {
  CloudWriteQueueStatus,
  CycleSimulationState,
  LocalFinanceDB,
  MainTab,
  OfficialPaymentFilter,
  SimulationCloudSettings,
  UserRole,
} from '../types/finance';
import type { ThemeMode } from '../hooks/useTheme';
import type { SnapshotOriginInfo } from '../utils/duplicityAudit';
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
import type { SalesThermometerSnapshot } from '../services/grossSalesAdapter';
import { GrossSalesThermometerCard } from './GrossSalesThermometerCard';
import { MasterZeuProjectionCard } from './MasterZeuProjectionCard';

type ProjectionHorizon = '3M' | '6M' | '12M';

interface ProjecaoGraficosTabProps {
  db: LocalFinanceDB;
  effectiveRole: UserRole;
  realRole: UserRole;
  currentUserEmail: string;
  currentUserName: string;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  snapshotOriginInfo?: SnapshotOriginInfo;
  cloudWriteStatus?: CloudWriteQueueStatus;
  onForceRefreshSnapshot?: () => void;
  onUpdateCycleSimulation?: (
    competencia: string,
    updater: (prev: CycleSimulationState) => CycleSimulationState,
    summary: string
  ) => void;
  onUpdateSimulationSettings?: (
    patch: Partial<SimulationCloudSettings>,
    summary: string
  ) => void;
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

interface CompactTooltipProps {
  active?: boolean;
  label?: string;
  payload?: Array<{
    dataKey?: string;
    name?: string;
    value?: number;
    color?: string;
  }>;
  hideValues: boolean;
}

const COMPACT_SERIES_LABELS: Record<string, string> = {
  entradasRealizadas: 'Entr.',
  entradasEsperadas: 'Média',
  cartoesComprometido: 'Cart.',
  recorrentesFixos: 'Fixo',
};

function CompactTimelineTooltip({ active, label, payload, hideValues }: CompactTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const visibleItems = payload.filter((item) => Math.abs(Number(item.value) || 0) > 0.01);
  if (visibleItems.length === 0) return null;

  return (
    <div className="pointer-events-none max-w-[126px] sm:max-w-[186px] rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white/95 dark:bg-[#0F172A]/95 shadow-sm px-2 py-1 text-[9px] sm:text-[11px] leading-tight space-y-0.5">
      <p className="font-extrabold text-[#0F172A] dark:text-[#F8FAFC] border-b border-[#E2E8F0] dark:border-[#1E293B] pb-0.5 truncate">
        {label}
      </p>
      <div className="space-y-0.5">
        {visibleItems.map((entry) => {
          const key = String(entry.dataKey || entry.name || '');
          const shortName = COMPACT_SERIES_LABELS[key] || String(entry.name || '');
          const val = Number(entry.value) || 0;
          return (
            <div key={key} className="flex items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1 text-[#475569] dark:text-[#CBD5E1] truncate">
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: entry.color || '#0057B8' }}
                />
                <span className="truncate">{shortName}</span>
              </span>
              <strong className="num-value font-bold text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
                {hideValues ? '••' : formatCompactBRL(val)}
              </strong>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ProjecaoGraficosTab({
  db,
  effectiveRole,
  realRole,
  currentUserEmail,
  currentUserName,
  selectedCompetencia,
  onChangeCompetencia,
  cloudWriteStatus,
  onUpdateCycleSimulation,
  onUpdateSimulationSettings,
  theme,
  hideValues,
  onNavigateTab,
  onNotify,
}: ProjecaoGraficosTabProps) {
  const [horizon, setHorizon] = useState<ProjectionHorizon>('6M');
  const [nextMonthScenario, setNextMonthScenario] = useState<'real' | '80' | '100' | '120'>('real');
  const [folgaDetailsOpen, setFolgaDetailsOpen] = useState(false);
  const [compositionDetailsOpen, setCompositionDetailsOpen] = useState(false);
  const [dueDetailsOpen, setDueDetailsOpen] = useState(false);
  const [thermometerSnapshot, setThermometerSnapshot] =
    useState<SalesThermometerSnapshot | null>(null);

  const handleThermometerSnapshot = useCallback((snap: SalesThermometerSnapshot) => {
    setThermometerSnapshot(snap);
  }, []);

  const isDark = theme === 'dark';
  const isEffectiveMaster = effectiveRole === 'master';
  const isSocio = !isEffectiveMaster;
  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const nextCompetencia = useMemo(
    () => addMonthsToCompetencia(selectedCompetencia, 1),
    [selectedCompetencia]
  );

  // Reactive 50% Zeu restock boost (Master-only, synced live from cloud simulation state)
  const zeuRestock50ForNextCycleBRL = useMemo(() => {
    if (!isEffectiveMaster) return 0;
    const sim = db.simulationByCycle?.[selectedCompetencia];
    const includeZeu =
      sim && typeof sim.includeZeuInProjection === 'boolean'
        ? sim.includeZeuInProjection
        : db.simulationSettings?.includeZeuInProjection !== false;
    if (!includeZeu) return 0;
    const totalZ = (sim?.zeuReceipts || []).reduce(
      (sum, item) => sum + Math.max(0, Number(item.amount) || 0),
      0
    );
    return totalZ > 0 ? round2(totalZ * 0.5) : 0;
  }, [isEffectiveMaster, db.simulationByCycle, db.simulationSettings, selectedCompetencia]);

  const {
    timelinePoints,
    avgMonthlyInflows,
    currentCycleFixedBRL,
    currentCycleCardsBRL,
    nextMonthFixedBRL,
    nextMonthCardsCommittedBRL,
    nextMonthInstallmentsCount,
    baseEntradas6m,
    base6mLabel,
    composition,
    upcomingDueItems,
    upcomingDueTotalBRL,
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

    const restock = computeRestockCeilingSummary(db, selectedCompetencia);
    const currentInter = computeInterCashSummary(db, selectedCompetencia);
    const currentTotals = computeMonthTotals(db, selectedCompetencia);
    const currentBreakdown = computeCyclePayableBreakdown(db, selectedCompetencia);
    const nextBreakdown = computeCyclePayableBreakdown(db, nextCompetencia);

    const currentCycleInflows =
      currentInter.interGrossDeposited > 0
        ? currentInter.interGrossDeposited
        : db.historicoFechamento?.[selectedCompetencia]?.totalEntradasInter ||
          currentTotals.faturamento ||
          0;

    const activeRecurringBaseline = round2(
      db.recurringRules
        .filter((r) => r.active !== false)
        .reduce((acc, r) => acc + (Number(r.amount) || 0), 0)
    );
    const currentFixedBaseline =
      currentBreakdown.recorrentes.total > 0
        ? currentBreakdown.recorrentes.total
        : activeRecurringBaseline;

    // Next closing commitments (Fixed + Committed Cards/Installments k/N for nextCompetencia)
    const nextFixed =
      nextBreakdown.recorrentes.total > 0
        ? round2(nextBreakdown.recorrentes.total)
        : currentFixedBaseline;
    const nextCardsCommitted = round2(Math.max(0, nextBreakdown.cartoes.total));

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

    const activeCards = getActiveCards(db);
    const currentEffectiveTxs = getEffectiveTransactionsForCompetencia(db, selectedCompetencia);
    const nextCardsCount = nextBreakdown.cartoes.count;

    // Historical 6m baseline for inflows
    const base6m =
      avgInflows > 0
        ? avgInflows
        : currentCycleInflows > 0
          ? currentCycleInflows
          : restock.hasActiveCeiling && restock.tetoAtivo > 0
            ? restock.tetoAtivo
            : 0;
    const label6m =
      avgInflows > 0
        ? `Base histórica (${recentInflows.length}m)`
        : currentCycleInflows > 0
          ? 'Entradas do ciclo atual'
          : restock.hasActiveCeiling
            ? 'Teto de reposição ativo'
            : 'Sem histórico de entradas';

    // d) Composição das Saídas (Reposição/Giro vs. Acertos Sócios)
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

    // Próximos Vencimentos do Ciclo
    const todayISO = getTodayISO();
    const soonLimitDate = new Date();
    soonLimitDate.setDate(soonLimitDate.getDate() + 5);
    const soonLimitISO = `${soonLimitDate.getFullYear()}-${String(
      soonLimitDate.getMonth() + 1
    ).padStart(2, '0')}-${String(soonLimitDate.getDate()).padStart(2, '0')}`;

    const dueItems: UpcomingDueItem[] = [];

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
    const totalDueBRL = round2(dueItems.reduce((sum, i) => sum + i.amount, 0));

    return {
      timelinePoints: points,
      avgMonthlyInflows: avgInflows,
      currentCycleFixedBRL: round2(currentBreakdown.recorrentes.total),
      currentCycleCardsBRL: round2(currentBreakdown.cartoes.total),
      nextMonthFixedBRL: nextFixed,
      nextMonthCardsCommittedBRL: nextCardsCommitted,
      nextMonthInstallmentsCount: nextCardsCount,
      baseEntradas6m: base6m,
      base6mLabel: label6m,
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
      upcomingDueTotalBRL: totalDueBRL,
    };
  }, [db, selectedCompetencia, nextCompetencia, horizon]);

  const reserveTargetBRL = thermometerSnapshot?.reserveTargetBRL || 0;
  const hasSimulatedSales = Boolean(
    thermometerSnapshot && thermometerSnapshot.effectiveGrossSales > 0
  );
  const estimatedNetFromSalesBRL = thermometerSnapshot?.estimatedNetReceiptBRL || 0;

  // Card Principal: Folga Global de Compra (Ciclo Atual → Próximo Fechamento)
  // Folga Global = Recebimento Líquido Estimado (+ 50% Zeu reposição no Master quando ativo) − Despesas Recorrentes/Fixas − Compras Parceladas e Faturas Comprometidas Próximo Mês − Reserva/Meta
  const totalNextCommitmentsBRL = round2(nextMonthFixedBRL + nextMonthCardsCommittedBRL);
  const totalNextCommitmentsWithReserveBRL = round2(totalNextCommitmentsBRL + reserveTargetBRL);
  const folgaGlobalSimuladaBRL = round2(
    estimatedNetFromSalesBRL + zeuRestock50ForNextCycleBRL - totalNextCommitmentsWithReserveBRL
  );
  const folgaGlobalHistorica6mBRL = round2(
    baseEntradas6m - totalNextCommitmentsWithReserveBRL
  );

  // Active primary metric uses Simulated when Venda Bruta is informed; when Venda Bruta === R$ 0,00
  // NEVER show green "Margem livre" / "Folga liberada" as if the simulated scenario were unlocked!
  const primaryInflowBaseBRL = hasSimulatedSales
    ? round2(estimatedNetFromSalesBRL + zeuRestock50ForNextCycleBRL)
    : baseEntradas6m;
  const primaryFolgaGlobalBRL = hasSimulatedSales
    ? folgaGlobalSimuladaBRL
    : folgaGlobalHistorica6mBRL;
  const primaryFolgaPct =
    primaryInflowBaseBRL > 0 ? Math.round((primaryFolgaGlobalBRL / primaryInflowBaseBRL) * 100) : 0;

  // Preventive Alert: future installments (k/N + committed cards in next month) > 70% of average pass-through
  const passThroughReferenceFor70Pct =
    avgMonthlyInflows > 0 ? avgMonthlyInflows : estimatedNetFromSalesBRL;
  const futureInstallmentsRatioPct =
    passThroughReferenceFor70Pct > 0
      ? Math.round((nextMonthCardsCommittedBRL / passThroughReferenceFor70Pct) * 100)
      : 0;
  const showFutureInstallments70Alert =
    passThroughReferenceFor70Pct > 0 && futureInstallmentsRatioPct > 70;

  const folgaTrafficLight: 'aguardando' | 'verde' | 'amarelo' | 'vermelho' = !hasSimulatedSales
    ? 'aguardando'
    : folgaGlobalSimuladaBRL <= 0 || primaryFolgaPct < 10
      ? 'vermelho'
      : primaryFolgaPct < 25 || showFutureInstallments70Alert
        ? 'amarelo'
        : 'verde';

  const trafficConfig =
    folgaTrafficLight === 'aguardando'
      ? {
          badge: 'Aguardando venda · Ref. 6m',
          dot: 'bg-[#D97706] dark:bg-[#F59E0B]',
          border: 'border-[#B45309]/35 dark:border-[#F59E0B]/35',
          bg: 'bg-[#FFFBEB]/75 dark:bg-[#F59E0B]/10',
          text: 'text-[#B45309] dark:text-[#FCD34D]',
          hint: 'Informe a Venda Bruta no termômetro acima para liberar a margem simulada (abaixo, apenas referência histórica 6m).',
        }
      : folgaTrafficLight === 'verde'
        ? {
            badge: 'Margem livre',
            dot: 'bg-[#047857] dark:bg-[#10B981]',
            border: 'border-[#047857]/35 dark:border-[#10B981]/35',
            bg: 'bg-[#ECFDF5]/70 dark:bg-[#10B981]/10',
            text: 'text-[#047857] dark:text-[#34D399]',
            hint: 'Folga liberada: pode programar a reposição.',
          }
        : folgaTrafficLight === 'amarelo'
          ? {
              badge: 'Atenção',
              dot: 'bg-[#D97706] dark:bg-[#F59E0B]',
              border: 'border-[#B45309]/35 dark:border-[#F59E0B]/35',
              bg: 'bg-[#FFFBEB]/75 dark:bg-[#F59E0B]/10',
              text: 'text-[#B45309] dark:text-[#FCD34D]',
              hint: 'Atenção no giro: priorize itens rápidos e segure novos parcelamentos.',
            }
          : {
              badge: 'Limite estourado',
              dot: 'bg-[#B91C1C] dark:bg-[#EF4444]',
              border: 'border-[#DC2626]/40 dark:border-[#EF4444]/40',
              bg: 'bg-[#FEF2F2]/80 dark:bg-[#EF4444]/10',
              text: 'text-[#B91C1C] dark:text-[#FCA5A5]',
              hint: 'Margem baixa: segure novas compras parceladas até reforçar a venda.',
            };

  return (
    <div className="space-y-4">
      {/* Header + Unified Cycle Selector + Audit Parity Seal + Period Filter (3M / 6M / 12M) */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
              <span>Projeção &amp; Gráficos</span>
            </h1>

            {/* Unified Cycle Selector (Desktop & Mobile) */}
            <div
              className="inline-flex items-center rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0B0F17] p-0.5"
              role="group"
              aria-label="Selecionar ciclo ativo"
            >
              <button
                type="button"
                onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
                aria-label="Ciclo anterior"
                className="min-h-[30px] min-w-[30px] rounded-lg flex items-center justify-center text-[#475569] dark:text-[#CBD5E1] hover:bg-white dark:hover:bg-[#141B29] transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 text-xs font-extrabold text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                {formatCompetenciaLong(selectedCompetencia)}
              </span>
              <button
                type="button"
                onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, 1))}
                aria-label="Próximo ciclo"
                className="min-h-[30px] min-w-[30px] rounded-lg flex items-center justify-center text-[#475569] dark:text-[#CBD5E1] hover:bg-white dark:hover:bg-[#141B29] transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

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
          <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
            {isSocio
              ? 'Projeção do próximo mês, folga global de compra, compromissos (fixos + parcelas k/N) e linha do tempo.'
              : 'Projeção dinâmica do próximo mês, venda bruta, folga global, caixa Zeu 20/50/30 + 70/30 e linha do tempo.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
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

      {/* Bloco Topo Dinâmico: Projeção Próximo Mês (cycleId + 1) — Explicitamente "Projeção / Estimativa" */}
      <section
        aria-label="Projeção Próximo Mês"
        className="rounded-2xl border border-[#0057B8]/30 dark:border-[#3B82F6]/35 bg-white dark:bg-[#141B29] p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <CalendarClock className="w-4 h-4 text-[#0057B8] dark:text-[#60A5FA] shrink-0" />
                <span>Projeção Próximo Mês</span>
              </h2>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-extrabold tracking-wide">
                {formatCompetenciaShort(nextCompetencia)}
              </span>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#FEF3C7] dark:bg-[#F59E0B]/15 border border-[#F59E0B]/35 text-[#B45309] dark:text-[#FCD34D] text-[10px] font-extrabold uppercase tracking-wider">
                Projeção / Estimativa
              </span>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
              Estimativa dinâmica para{' '}
              <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                {formatCompetenciaLong(nextCompetencia)}
              </strong>{' '}
              a partir do ciclo ativo ({formatCompetenciaShort(selectedCompetencia)}) — não é
              fechamento concreto; sujeito à conferência de faturas e travamento do ciclo.
            </p>
          </div>
          <span
            className={`self-start sm:self-center text-[11px] font-extrabold px-2.5 py-1 rounded-lg border whitespace-nowrap ${
              !hasSimulatedSales
                ? 'bg-[#FFFBEB] dark:bg-[#F59E0B]/10 border-[#B45309]/35 text-[#B45309] dark:text-[#FCD34D]'
                : folgaGlobalSimuladaBRL <= 0
                  ? 'bg-[#FEF2F2] dark:bg-[#EF4444]/10 border-[#DC2626]/35 text-[#B91C1C] dark:text-[#FCA5A5]'
                  : 'bg-[#ECFDF5] dark:bg-[#10B981]/10 border-[#047857]/30 text-[#047857] dark:text-[#34D399]'
            }`}
          >
            {!hasSimulatedSales
              ? 'Aguardando venda · Ref. 6m'
              : folgaGlobalSimuladaBRL <= 0
                ? 'Atenção: folga negativa'
                : 'Cenário simulado ativo'}
          </span>
        </div>

        {(() => {
          const scenarioPct =
            nextMonthScenario === 'real' ? null : Number(nextMonthScenario) / 100;
          const scenarioReferenceBaseBRL =
            baseEntradas6m > 0 ? baseEntradas6m : estimatedNetFromSalesBRL;
          const scenarioInflowBRL =
            scenarioPct !== null ? round2(scenarioReferenceBaseBRL * scenarioPct) : null;
          const scenarioFolgaBRL =
            scenarioInflowBRL !== null
              ? round2(
                  scenarioInflowBRL +
                    (isEffectiveMaster ? zeuRestock50ForNextCycleBRL : 0) -
                    totalNextCommitmentsWithReserveBRL
                )
              : null;
          const activeCardFolgaBRL =
            scenarioFolgaBRL !== null
              ? scenarioFolgaBRL
              : hasSimulatedSales
                ? folgaGlobalSimuladaBRL
                : folgaGlobalHistorica6mBRL;

          return (
            <>
              {/* Quick Simulator Strip: 80% / 100% / 120% (ephemeral, NEVER overwrites real Venda Bruta) */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="font-bold text-[#334155] dark:text-[#CBD5E1]">
                    Simulador rápido ({formatCompetenciaShort(nextCompetencia)}):
                  </span>
                  <div
                    role="group"
                    aria-label="Cenários rápidos do próximo mês"
                    className="inline-flex items-center p-0.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155]"
                  >
                    {(
                      [
                        { id: 'real', label: hasSimulatedSales ? 'Real' : 'Base 6m' },
                        { id: '80', label: '80%' },
                        { id: '100', label: '100%' },
                        { id: '120', label: '120%' },
                      ] as const
                    ).map((opt) => {
                      const active = nextMonthScenario === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setNextMonthScenario(opt.id)}
                          className={`min-h-[26px] px-2.5 rounded-md text-[11px] font-extrabold transition-colors ${
                            active
                              ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                              : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                  {scenarioPct !== null
                    ? `Cenário ${nextMonthScenario}% da média 6m (${formatMoney(scenarioInflowBRL || 0, hideValues)}) · não sobrescreve a Venda Bruta real`
                    : 'Teste 80% / 100% / 120% sem alterar a Venda Bruta salva do ciclo'}
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 space-y-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
                    Fixos / Recorrentes ({formatCompetenciaShort(nextCompetencia)})
                  </span>
                  <strong className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] block">
                    {formatMoney(nextMonthFixedBRL, hideValues)}
                  </strong>
                </div>

                <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 space-y-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
                    Parcelas k/N &amp; Cartões ({nextMonthInstallmentsCount})
                  </span>
                  <strong className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] block">
                    {formatMoney(nextMonthCardsCommittedBRL, hideValues)}
                  </strong>
                </div>

                <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 space-y-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
                    Compromissos {formatCompetenciaShort(nextCompetencia)}
                  </span>
                  <strong className="text-base font-extrabold num-value text-[#0057B8] dark:text-[#60A5FA] block">
                    {formatMoney(totalNextCommitmentsBRL, hideValues)}
                  </strong>
                </div>

                <div className="rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 space-y-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
                    {scenarioPct !== null
                      ? `Folga Simulada (${nextMonthScenario}%)`
                      : hasSimulatedSales
                        ? 'Folga Projetada'
                        : 'Ref. Histórica 6m'}
                  </span>
                  <strong
                    className={`text-base font-extrabold num-value block ${
                      scenarioPct === null && !hasSimulatedSales
                        ? 'text-[#B45309] dark:text-[#FCD34D]'
                        : activeCardFolgaBRL <= 0
                          ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                          : 'text-[#047857] dark:text-[#34D399]'
                    }`}
                  >
                    {formatMoney(activeCardFolgaBRL, hideValues)}
                  </strong>
                  {isEffectiveMaster &&
                    zeuRestock50ForNextCycleBRL > 0 &&
                    (hasSimulatedSales || scenarioPct !== null) && (
                      <span className="text-[10px] font-semibold text-[#047857] dark:text-[#34D399] block">
                        Inclui +{formatMoney(zeuRestock50ForNextCycleBRL, hideValues)} (50% Zeu)
                      </span>
                    )}
                </div>
              </div>
            </>
          );
        })()}
      </section>

      {/* Termômetro de Vendas → Venda Bruta (Ciclo), Taxa de Repasse e Recebimento Líquido Estimado */}
      <GrossSalesThermometerCard
        db={db}
        competencia={selectedCompetencia}
        effectiveRole={effectiveRole}
        realRole={realRole}
        currentUserEmail={currentUserEmail}
        currentUserName={currentUserName}
        fixedRecurringBRL={nextMonthFixedBRL}
        cardInstallmentsMonthBRL={nextMonthCardsCommittedBRL}
        tightestCardShortName="cartão"
        hideValues={hideValues}
        cloudWriteStatus={cloudWriteStatus}
        onUpdateCycleSimulation={onUpdateCycleSimulation}
        onUpdateSimulationSettings={onUpdateSimulationSettings}
        onSnapshotChange={handleThermometerSnapshot}
        onNotify={onNotify}
      />

      {/* Card Principal: Folga Global de Compra (Ciclo Atual → Próximo Fechamento) */}
      <section className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${trafficConfig.border} ${trafficConfig.bg}`}>
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${trafficConfig.dot}`} />
              <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                Folga Global de Compra ({formatCompetenciaShort(selectedCompetencia)} →{' '}
                {formatCompetenciaShort(nextCompetencia)})
              </h2>
              <span className={`text-[11px] font-extrabold px-2 py-0.5 rounded-md bg-white/85 dark:bg-[#141B29]/85 ${trafficConfig.text}`}>
                {trafficConfig.badge}
                {hasSimulatedSales && primaryInflowBaseBRL > 0
                  ? ` · ${hideValues ? '••%' : `${primaryFolgaPct}%`}`
                  : ''}
              </span>
            </div>
            <p className={`text-xs font-semibold ${trafficConfig.text}`}>{trafficConfig.hint}</p>
            {thermometerSnapshot?.latestRecord && thermometerSnapshot.relativeAge && (
              <p className="text-[11px] text-[#475569] dark:text-[#CBD5E1] inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 shrink-0" />
                  <span>{thermometerSnapshot.relativeAge.label}</span>
                </span>
                <span>
                  · por <strong>{thermometerSnapshot.latestRecord.updatedByName}</strong> em{' '}
                  {thermometerSnapshot.lastUpdatedExactBR}
                </span>
              </p>
            )}
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
            <div className="text-left sm:text-right">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
                {hasSimulatedSales
                  ? 'Simulado pela venda informada'
                  : 'Simulado: aguardando venda'}
              </span>
              <strong className={`text-xl sm:text-2xl font-extrabold num-value block ${trafficConfig.text}`}>
                {hasSimulatedSales
                  ? formatMoney(folgaGlobalSimuladaBRL, hideValues)
                  : 'Aguardando venda'}
              </strong>
              {!hasSimulatedSales && (
                <span className="text-[11px] font-semibold text-[#475569] dark:text-[#CBD5E1] block">
                  Referência 6m:{' '}
                  <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(folgaGlobalHistorica6mBRL, hideValues)}
                  </strong>
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setFolgaDetailsOpen((v) => !v)}
              className="min-h-[34px] px-2.5 rounded-lg bg-white/90 dark:bg-[#141B29]/90 border border-[#CBD5E1] dark:border-[#334155] text-[11px] font-bold text-[#334155] dark:text-[#E2E8F0] inline-flex items-center gap-1"
            >
              <span>{folgaDetailsOpen ? 'Ocultar' : 'Ver detalhes'}</span>
              {folgaDetailsOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Preventive Alert when future installments (k/N) exceed 70% of average pass-through */}
        {showFutureInstallments70Alert && (
          <div className="rounded-xl border border-[#DC2626]/40 dark:border-[#EF4444]/40 bg-[#FEF2F2] dark:bg-[#EF4444]/15 px-3 py-2 flex items-start gap-2 text-xs text-[#991B1B] dark:text-[#FECACA]">
            <AlertTriangle className="w-4 h-4 text-[#B91C1C] dark:text-[#FCA5A5] shrink-0 mt-0.5" />
            <span>
              <strong>Alerta preventivo (&gt; 70%):</strong> as parcelas futuras (k/N) e faturas
              comprometidas em {formatCompetenciaShort(nextCompetencia)} (
              <strong className="num-value">
                {formatMoney(nextMonthCardsCommittedBRL, hideValues)}
              </strong>
              ) já consomem{' '}
              <strong className="num-value">
                {hideValues ? '••%' : `${futureInstallmentsRatioPct}%`}
              </strong>{' '}
              da média de repasse. Evite novos parcelamentos.
            </span>
          </div>
        )}

        {/* Explicit Comparison Strip: "Simulado" vs. "Referência 6m" */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div className="rounded-xl bg-white/95 dark:bg-[#141B29]/95 border border-[#CBD5E1] dark:border-[#334155] px-3 py-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#0057B8] dark:text-[#60A5FA] block">
                {hasSimulatedSales
                  ? 'Simulado pela venda informada'
                  : 'Simulado: aguardando venda'}
              </span>
              <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate block">
                {hasSimulatedSales
                  ? `Repasse est. ${formatMoney(estimatedNetFromSalesBRL, hideValues)}${
                      isEffectiveMaster && zeuRestock50ForNextCycleBRL > 0
                        ? ` + ${formatMoney(zeuRestock50ForNextCycleBRL, hideValues)} (50% Zeu)`
                        : ''
                    }`
                  : 'Informe a Venda Bruta no termômetro acima'}
              </span>
            </div>
            <strong
              className={`text-sm font-extrabold num-value shrink-0 ${
                !hasSimulatedSales
                  ? 'text-[#B45309] dark:text-[#FCD34D]'
                  : folgaGlobalSimuladaBRL <= 0
                    ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                    : 'text-[#047857] dark:text-[#34D399]'
              }`}
            >
              {hasSimulatedSales ? formatMoney(folgaGlobalSimuladaBRL, hideValues) : 'Aguardando'}
            </strong>
          </div>

          <div className="rounded-xl bg-white/95 dark:bg-[#141B29]/95 border border-[#CBD5E1] dark:border-[#334155] px-3 py-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8] block">
                Referência 6m (histórico)
              </span>
              <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate block">
                {base6mLabel}: {formatMoney(baseEntradas6m, hideValues)}
              </span>
            </div>
            <strong
              className={`text-sm font-extrabold num-value shrink-0 ${
                folgaGlobalHistorica6mBRL <= 0
                  ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                  : 'text-[#0F172A] dark:text-[#F8FAFC]'
              }`}
            >
              {formatMoney(folgaGlobalHistorica6mBRL, hideValues)}
            </strong>
          </div>
        </div>

        {/* Comparative Commitment Bar */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#475569] dark:text-[#CBD5E1]">
            <span>
              Comprometido p/ {formatCompetenciaShort(nextCompetencia)}:{' '}
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totalNextCommitmentsWithReserveBRL, hideValues)}
              </strong>
            </span>
            <span className="num-value">
              {primaryInflowBaseBRL > 0
                ? hideValues
                  ? '••% usado'
                  : `${Math.min(
                      999,
                      Math.round((totalNextCommitmentsWithReserveBRL / primaryInflowBaseBRL) * 100)
                    )}% ${hasSimulatedSales ? 'do repasse' : 'da ref. 6m'}`
                : 'Sem base'}
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-white/90 dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#334155] overflow-hidden flex">
            <div
              className="h-full bg-[#F59E0B] transition-all"
              style={{
                width: `${
                  primaryInflowBaseBRL > 0
                    ? Math.min(100, (nextMonthFixedBRL / primaryInflowBaseBRL) * 100)
                    : 0
                }%`,
              }}
              title={`Fixos / Recorrentes: ${formatMoney(nextMonthFixedBRL, hideValues)}`}
            />
            <div
              className="h-full bg-[#0284C7] transition-all"
              style={{
                width: `${
                  primaryInflowBaseBRL > 0
                    ? Math.min(
                        Math.max(0, 100 - (nextMonthFixedBRL / primaryInflowBaseBRL) * 100),
                        (nextMonthCardsCommittedBRL / primaryInflowBaseBRL) * 100
                      )
                    : 0
                }%`,
              }}
              title={`Parcelas/Faturas ${formatCompetenciaShort(nextCompetencia)}: ${formatMoney(nextMonthCardsCommittedBRL, hideValues)}`}
            />
          </div>
        </div>

        {/* Expandable 4-Term Breakdown */}
        {folgaDetailsOpen && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs pt-1">
            <div className="rounded-xl bg-white/90 dark:bg-[#141B29]/90 border border-[#E2E8F0] dark:border-[#243044] p-3">
              <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                (+){' '}
                {hasSimulatedSales
                  ? isEffectiveMaster && zeuRestock50ForNextCycleBRL > 0
                    ? 'Recebimento Est. + 50% Zeu'
                    : 'Recebimento Estimado'
                  : `Ref. 6m (${base6mLabel})`}
              </span>
              <strong className="text-sm font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                {formatMoney(primaryInflowBaseBRL, hideValues)}
              </strong>
            </div>
            <div className="rounded-xl bg-white/90 dark:bg-[#141B29]/90 border border-[#E2E8F0] dark:border-[#243044] p-3">
              <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                (−) Despesas Fixas / Recorrentes
              </span>
              <strong className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(nextMonthFixedBRL, hideValues)}
              </strong>
            </div>
            <div className="rounded-xl bg-white/90 dark:bg-[#141B29]/90 border border-[#E2E8F0] dark:border-[#243044] p-3">
              <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                (−) Parcelas/Faturas ({formatCompetenciaShort(nextCompetencia)})
              </span>
              <strong className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(nextMonthCardsCommittedBRL, hideValues)}
              </strong>
            </div>
            <div className="rounded-xl bg-white/90 dark:bg-[#141B29]/90 border border-[#E2E8F0] dark:border-[#243044] p-3">
              <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                (−) Meta / Reserva de Lucro
              </span>
              <strong className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(reserveTargetBRL, hideValues)}
              </strong>
            </div>
          </div>
        )}
      </section>

      {/* EXCLUSIVO MODO MASTER: Caixa Recebidos de Zeu (20/50/30 + Base Fixa Condicional) & Previsão Gerencial 70/30 */}
      {/* Nunca exibido para usuários "socio" nem durante o Modo Simulação: Visão Sócio */}
      {isEffectiveMaster && (
        <MasterZeuProjectionCard
          db={db}
          competencia={selectedCompetencia}
          currentUserEmail={currentUserEmail}
          currentUserName={currentUserName}
          estimatedNetReceiptFromSalesBRL={estimatedNetFromSalesBRL}
          fixedRecurringBRL={currentCycleFixedBRL}
          cardsInstallmentsCycleBRL={currentCycleCardsBRL}
          hideValues={hideValues}
          cloudWriteStatus={cloudWriteStatus}
          onUpdateCycleSimulation={onUpdateCycleSimulation}
          onUpdateSimulationSettings={onUpdateSimulationSettings}
          onNotify={onNotify}
        />
      )}

      {/* Linha do Tempo Passado vs. Futuro (with Compact Mobile Tooltip) */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
              <span>Linha do Tempo: Passado vs. Futuro ({horizon})</span>
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Entradas realizadas (passado) e média 6m (futuro:{' '}
              <strong className="num-value">{formatMoney(avgMonthlyInflows, hideValues)}/mês</strong>
              ) vs. Cartões (k/N) + Fixos.
            </p>
          </div>
          <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8] shrink-0">
            Toque em um mês para navegar
          </span>
        </div>

        <div className="w-full min-w-0 h-[256px] sm:h-[296px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={timelinePoints}
              margin={{ top: 26, right: 6, left: -6, bottom: 4 }}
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
                tick={{ fill: isDark ? '#94A3B8' : '#475569', fontSize: 10, fontWeight: 600 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(v) => (hideValues ? '••' : formatCompactBRL(Number(v)))}
                tick={{ fill: isDark ? '#94A3B8' : '#475569', fontSize: 9 }}
                axisLine={false}
                tickLine={false}
                width={44}
              />
              <Tooltip
                cursor={{ fill: isDark ? 'rgba(59,130,246,0.08)' : 'rgba(0,87,184,0.06)' }}
                position={{ y: 0 }}
                offset={10}
                allowEscapeViewBox={{ x: false, y: true }}
                wrapperStyle={{ pointerEvents: 'none', zIndex: 20 }}
                content={<CompactTimelineTooltip hideValues={hideValues} />}
              />
              <Legend wrapperStyle={{ fontSize: 10, paddingTop: 4 }} />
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
                maxBarSize={20}
              />
              <Bar
                dataKey="entradasEsperadas"
                name="Entradas (Média 6m)"
                stackId="entradas"
                fill="#6EE7B7"
                radius={[4, 4, 0, 0]}
                maxBarSize={20}
              />
              <Bar
                dataKey="cartoesComprometido"
                name="Cartões (k/N)"
                stackId="saidas"
                fill="#0284C7"
                maxBarSize={20}
              />
              <Bar
                dataKey="recorrentesFixos"
                name="Fixos"
                stackId="saidas"
                fill="#F59E0B"
                radius={[4, 4, 0, 0]}
                maxBarSize={20}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Quick clickable cycle pills — padded & snap-friendly so the last month never clips on mobile */}
        <div className="flex items-center gap-1.5 overflow-x-auto scroll-strip pt-1 pb-2 px-1 pr-6 snap-x snap-mandatory">
          {timelinePoints.map((pt) => (
            <button
              key={pt.competencia}
              type="button"
              onClick={() => onChangeCompetencia(pt.competencia)}
              className={`shrink-0 snap-start px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors whitespace-nowrap ${
                pt.isCurrent
                  ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent shadow-xs'
                  : pt.isFuture
                    ? 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-dashed border-[#CBD5E1] dark:border-[#334155] hover:border-[#0057B8]'
                    : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:border-[#0057B8]'
              }`}
            >
              <span>{pt.label}</span>
              {pt.isFuture && <span className="hidden sm:inline opacity-75"> · proj.</span>}
            </button>
          ))}
          <span className="w-2 shrink-0" aria-hidden="true" />
        </div>
      </section>

      {/* Composição das Saídas & Próximos Vencimentos (Expandable Summary Cards) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
                <span>Composição das Saídas ({formatCompetenciaShort(selectedCompetencia)})</span>
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                Reposição/Giro:{' '}
                <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(composition.custoGiroTotal, hideValues)}
                </strong>{' '}
                · Sócios:{' '}
                <strong className="num-value text-[#7C3AED] dark:text-[#C4B5FD]">
                  {formatMoney(composition.acertosSociosTotal, hideValues)}
                </strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCompositionDetailsOpen((v) => !v)}
              className="min-h-[32px] px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-[11px] font-bold text-[#334155] dark:text-[#E2E8F0] inline-flex items-center gap-1 shrink-0"
            >
              <span>{compositionDetailsOpen ? 'Ocultar' : 'Detalhes'}</span>
              {compositionDetailsOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {compositionDetailsOpen && (
            <div className="space-y-3 pt-1">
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

              <div className="rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#7C3AED] dark:text-[#A78BFA] shrink-0" />
                    <span>Acertos / Transferências de Sócios</span>
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Separado do custo de reposição/giro ({composition.acertosSociosCount} registro(s))
                  </p>
                </div>
                <strong className="text-sm font-extrabold num-value text-[#7C3AED] dark:text-[#C4B5FD] shrink-0">
                  {formatMoney(composition.acertosSociosTotal, hideValues)}
                </strong>
              </div>

              <button
                type="button"
                onClick={() => onNavigateTab('compras_custos')}
                className="text-xs font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline inline-flex items-center gap-1"
              >
                <span>Abrir lista completa em Saídas</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B] shrink-0" />
                <span>Próximos Vencimentos do Ciclo</span>
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                {upcomingDueItems.length === 0 ? (
                  <span className="text-[#047857] dark:text-[#34D399] font-semibold">
                    Tudo quitado neste ciclo
                  </span>
                ) : (
                  <>
                    <strong>{upcomingDueItems.length} em aberto</strong> · total{' '}
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(upcomingDueTotalBRL, hideValues)}
                    </strong>
                  </>
                )}
              </p>
            </div>
            {upcomingDueItems.length > 0 && (
              <button
                type="button"
                onClick={() => setDueDetailsOpen((v) => !v)}
                className="min-h-[32px] px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-[11px] font-bold text-[#334155] dark:text-[#E2E8F0] inline-flex items-center gap-1 shrink-0"
              >
                <span>{dueDetailsOpen ? 'Ocultar' : 'Ver itens'}</span>
                {dueDetailsOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>

          {upcomingDueItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#334155] p-4 text-center flex items-center justify-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-[#047857] dark:text-[#10B981] shrink-0" />
              <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Nenhum vencimento em aberto em {formatCompetenciaLong(selectedCompetencia)}
              </p>
            </div>
          ) : dueDetailsOpen ? (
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
          ) : (
            <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2 flex items-center justify-between gap-2 text-xs">
              <span className="text-[#475569] dark:text-[#CBD5E1] truncate">
                Próximo:{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                  {upcomingDueItems[0].title}
                </strong>{' '}
                ({formatISOToBR(upcomingDueItems[0].dueDate)})
              </span>
              <strong className="num-value font-extrabold text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
                {formatMoney(upcomingDueItems[0].amount, hideValues)}
              </strong>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
