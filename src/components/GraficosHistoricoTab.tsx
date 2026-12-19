import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownUp,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ListFilter,
  Plus,
  Search,
  Tag,
  X,
} from 'lucide-react';
import {
  CARD_OPTIONS,
  EXPENSE_CATEGORIES,
  PALETTE,
  type CardName,
  type DisplayMode,
  type ExpenseCategory,
  type FinanceTransaction,
  type LocalFinanceDB,
  type MainTab,
  type UserRole,
} from '../types/finance';
import type { ThemeMode } from '../hooks/useTheme';
import {
  MONTH_SHORT_PT,
  addMonthsToCompetencia,
  formatCompactBRL,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatISOWithWeekday,
  formatMoney,
  getCurrentCompetencia,
  getDaysInCompetencia,
  getFirstWeekdayOfCompetencia,
  getTodayISO,
} from '../utils/format';
import {
  computeCardInvoiceBreakdown,
  computeMonthTotals,
  computeShoppbudProjection,
  findMonthDuplicateMap,
  getEffectiveTransactionsForCompetencia,
  getTransactionCategory,
} from '../storage/localDb';
import { StoreEvolutionPanel } from './StoreEvolutionPanel';

interface GraficosHistoricoTabProps {
  db: LocalFinanceDB;
  effectiveRole: UserRole;
  displayMode?: DisplayMode;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  theme: ThemeMode;
  hideValues: boolean;
  onNavigateTab: (tab: MainTab) => void;
}

type ViewSection = 'extrato' | 'graficos';
type QuickTypeFilter = 'todos' | 'cartoes' | 'fixos' | 'combustivel' | 'creditos';
type SortOrder = 'desc' | 'asc';

const WEEKDAYS_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function isCreditOrPaymentTx(tx: FinanceTransaction): boolean {
  if (tx.amount < 0) return true;
  const norm = (tx.description || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return /pagamento\s+(de\s+)?fatura|pagamento\s+on\s*line|desconto\s+cartao|estorno|credito\s+em\s+fatura|cashback/.test(
    norm
  );
}

export function GraficosHistoricoTab({
  db,
  effectiveRole,
  displayMode = 'auto',
  selectedCompetencia,
  onChangeCompetencia,
  theme,
  hideValues,
  onNavigateTab,
}: GraficosHistoricoTabProps) {
  const isCompactMode = displayMode === 'compact';
  const colors = theme === 'dark' ? PALETTE.dark : PALETTE.light;
  const isSecundario = effectiveRole === 'secundario';
  const todayISO = getTodayISO();
  const currentComp = getCurrentCompetencia();

  // Top view toggle: "Resumo do Mês" (Extrato Diário) vs "Gráficos"
  const [activeView, setActiveView] = useState<ViewSection>('extrato');

  // Statement filters
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [typeFilter, setTypeFilter] = useState<QuickTypeFilter>('todos');
  const [cardFilter, setCardFilter] = useState<'todos' | CardName>('todos');
  const [categoryFilter, setCategoryFilter] = useState<'todas' | ExpenseCategory>('todas');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);

  // Calendar day selection (used inside Gráficos view)
  const [selectedDayISO, setSelectedDayISO] = useState<string>(() =>
    todayISO.startsWith(selectedCompetencia) ? todayISO : `${selectedCompetencia}-01`
  );

  useEffect(() => {
    if (!selectedDayISO.startsWith(selectedCompetencia)) {
      setSelectedDayISO(
        todayISO.startsWith(selectedCompetencia) ? todayISO : `${selectedCompetencia}-01`
      );
    }
  }, [selectedCompetencia, selectedDayISO, todayISO]);

  // Reset duplicate-only toggle when switching months if new month has none
  useEffect(() => {
    setOnlyDuplicates(false);
  }, [selectedCompetencia]);

  // Parse selected year & month
  const [selectedYear, selectedMonthNum] = useMemo(() => {
    const m = /^(\d{4})-(\d{2})$/.exec(selectedCompetencia);
    if (!m) {
      const now = new Date();
      return [now.getFullYear(), now.getMonth() + 1];
    }
    return [Number.parseInt(m[1], 10), Number.parseInt(m[2], 10)];
  }, [selectedCompetencia]);

  // Available years (at least currentYear - 1, currentYear, currentYear + 1 + any year present in DB)
  const availableYears = useMemo(() => {
    const baseYear = Number.parseInt(currentComp.slice(0, 4), 10) || new Date().getFullYear();
    const years = new Set<number>([baseYear - 1, baseYear, baseYear + 1, selectedYear]);
    for (const tx of db.transactions) {
      const yr = Number.parseInt(tx.competencia.slice(0, 4), 10);
      if (Number.isFinite(yr) && yr >= 2020 && yr <= 2035) years.add(yr);
    }
    return Array.from(years).sort((a, b) => a - b);
  }, [db.transactions, currentComp, selectedYear]);

  // Quick indicator of which months in selectedYear have transactions
  const monthsWithDataInYear = useMemo(() => {
    const set = new Set<number>();
    const prefix = `${selectedYear}-`;
    for (const tx of db.transactions) {
      if (tx.competencia.startsWith(prefix)) {
        const m = Number.parseInt(tx.competencia.slice(5, 7), 10);
        if (m >= 1 && m <= 12) set.add(m);
      }
    }
    return set;
  }, [db.transactions, selectedYear]);

  // All effective transactions for selectedCompetencia
  const monthTransactions = useMemo(
    () => getEffectiveTransactionsForCompetencia(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  // Duplicate audit for selectedCompetencia
  const monthDuplicates = useMemo(
    () => findMonthDuplicateMap(monthTransactions),
    [monthTransactions]
  );

  // Filtered + sorted transactions for Extrato Diário
  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return monthTransactions.filter((tx) => {
      if (onlyDuplicates && !monthDuplicates.has(tx.id)) return false;

      if (typeFilter === 'cartoes' && tx.kind !== 'cartao') return false;
      if (typeFilter === 'fixos' && tx.kind !== 'fixo') return false;
      if (typeFilter === 'combustivel' && tx.kind !== 'combustivel') return false;
      if (typeFilter === 'creditos' && !isCreditOrPaymentTx(tx)) return false;

      if (cardFilter !== 'todos') {
        if (tx.cardName !== cardFilter) return false;
      }

      if (categoryFilter !== 'todas') {
        if (getTransactionCategory(tx) !== categoryFilter) return false;
      }

      if (q) {
        const cat = getTransactionCategory(tx).toLowerCase();
        const hay = `${tx.description} ${tx.cardName || ''} ${tx.paymentMethod} ${cat} ${tx.note || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [
    monthTransactions,
    monthDuplicates,
    onlyDuplicates,
    typeFilter,
    cardFilter,
    categoryFilter,
    searchQuery,
  ]);

  // 3 Summary KPIs for the filtered period
  const filteredStats = useMemo(() => {
    let totalPrevisto = 0;
    let totalPago = 0;
    let totalPendente = 0;
    let paidCount = 0;
    let pendingCount = 0;

    for (const tx of filteredTransactions) {
      totalPrevisto += tx.amount;
      const paidVal = tx.checked ? (tx.paidAmount && tx.paidAmount > 0 ? tx.paidAmount : tx.amount) : 0;
      if (tx.checked) {
        totalPago += paidVal;
        paidCount += 1;
      } else {
        totalPendente += tx.amount;
        pendingCount += 1;
      }
    }

    const daysInMonth = getDaysInCompetencia(selectedCompetencia);
    const dailyAvg = daysInMonth > 0 ? totalPrevisto / daysInMonth : 0;

    return {
      totalPrevisto: Number(totalPrevisto.toFixed(2)),
      totalPago: Number(totalPago.toFixed(2)),
      totalPendente: Number(totalPendente.toFixed(2)),
      count: filteredTransactions.length,
      paidCount,
      pendingCount,
      dailyAvg: Number(dailyAvg.toFixed(2)),
    };
  }, [filteredTransactions, selectedCompetencia]);

  // Group filtered transactions by day (purchaseDate)
  const groupedByDay = useMemo(() => {
    const map = new Map<string, FinanceTransaction[]>();
    for (const tx of filteredTransactions) {
      const key = tx.purchaseDate || `${tx.competencia}-01`;
      const list = map.get(key) || [];
      list.push(tx);
      map.set(key, list);
    }

    const groups = Array.from(map.entries()).map(([dateISO, items]) => {
      const sortedItems = [...items].sort((a, b) => {
        if (sortOrder === 'desc') return b.amount - a.amount;
        return a.description.localeCompare(b.description);
      });
      const daySubtotal = Number(
        sortedItems.reduce((acc, tx) => acc + tx.amount, 0).toFixed(2)
      );
      return {
        dateISO,
        label: formatISOWithWeekday(dateISO),
        items: sortedItems,
        subtotal: daySubtotal,
      };
    });

    groups.sort((a, b) =>
      sortOrder === 'desc'
        ? b.dateISO.localeCompare(a.dateISO)
        : a.dateISO.localeCompare(b.dateISO)
    );

    return groups;
  }, [filteredTransactions, sortOrder]);

  const hasActiveFilters =
    typeFilter !== 'todos' ||
    cardFilter !== 'todos' ||
    categoryFilter !== 'todas' ||
    searchQuery.trim().length > 0 ||
    onlyDuplicates;

  function clearAllFilters() {
    setTypeFilter('todos');
    setCardFilter('todos');
    setCategoryFilter('todas');
    setSearchQuery('');
    setOnlyDuplicates(false);
  }

  // ==================== CHARTS DATA ====================

  // Chart 1: Invoice Comparison — Previous Month vs Current Month (Parcelas Antigas vs Gastos Novos)
  const prevCompetencia = useMemo(
    () => addMonthsToCompetencia(selectedCompetencia, -1),
    [selectedCompetencia]
  );

  const invoiceComparison = useMemo(() => {
    const prev2 = addMonthsToCompetencia(selectedCompetencia, -2);
    const months = [prev2, prevCompetencia, selectedCompetencia];
    return months.map((comp) => {
      const b = computeCardInvoiceBreakdown(db, comp);
      return {
        competencia: comp,
        label: formatCompetenciaShort(comp),
        parcelasAntigas: b.oldInstallments,
        gastosNovos: b.newSpending,
        total: b.total,
      };
    });
  }, [db, prevCompetencia, selectedCompetencia]);

  const prevMonthBreakdown = invoiceComparison[1];
  const currMonthBreakdown = invoiceComparison[2];
  const invoiceDelta = Number((currMonthBreakdown.total - prevMonthBreakdown.total).toFixed(2));

  // Chart 2: 6-month stacked bar comparison (Custos × Renda: realizado + projetado Shoppbud)
  const monthlySeries = useMemo(() => {
    return [-3, -2, -1, 0, 1, 2].map((offset) => {
      const comp = addMonthsToCompetencia(selectedCompetencia, offset);
      const t = computeMonthTotals(db, comp);
      const sp = computeShoppbudProjection(db, comp);
      const fixosCombustivel =
        t.fixosOutrosTotal +
        t.combustivelTotal +
        (isSecundario ? 0 : t.zeuMonitoringFixed);
      const totalCustos = Number(
        (t.atacadaoTotal + t.interTotal + t.evandroCardTotal + fixosCombustivel).toFixed(2)
      );
      const realizedIncome = Number(
        (t.faturamento > 0 ? t.faturamento : db.monthlyClosings[comp]?.netReceived || 0).toFixed(2)
      );
      const projectedIncome =
        realizedIncome === 0 && sp.projectedNetReceived > 0 ? sp.projectedNetReceived : null;
      const effectiveIncome = realizedIncome > 0 ? realizedIncome : sp.projectedNetReceived;
      const isFuture = comp > currentComp;

      return {
        competencia: comp,
        label: isFuture ? `${formatCompetenciaShort(comp)}*` : formatCompetenciaShort(comp),
        shortLabel: formatCompetenciaShort(comp),
        isProjected: isFuture || (realizedIncome === 0 && sp.projectedNetReceived > 0),
        atacadao: Number(t.atacadaoTotal.toFixed(2)),
        inter: Number(t.interTotal.toFixed(2)),
        evandro: Number(t.evandroCardTotal.toFixed(2)),
        fixosCombustivel: Number(fixosCombustivel.toFixed(2)),
        totalCustos,
        entradas: realizedIncome > 0 ? realizedIncome : null,
        entradasProjetadas: projectedIncome,
        saldo: effectiveIncome > 0 ? Number((effectiveIncome - totalCustos).toFixed(2)) : null,
      };
    });
  }, [db, selectedCompetencia, isSecundario, currentComp]);

  // Chart 3: Division of selected month
  const currentMonthTotals = useMemo(
    () => computeMonthTotals(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const divisionSeries = useMemo(() => {
    const fixosCombustivelVal =
      currentMonthTotals.fixosOutrosTotal +
      currentMonthTotals.combustivelTotal +
      (isSecundario ? 0 : currentMonthTotals.zeuMonitoringFixed);
    return [
      { name: 'Cartão Atacadão', value: currentMonthTotals.atacadaoTotal, color: colors.atacadao },
      { name: 'Banco Inter', value: currentMonthTotals.interTotal, color: colors.inter },
      { name: 'Cartão Evandro', value: currentMonthTotals.evandroCardTotal, color: colors.evandro },
      {
        name: 'Boletos / Fixos / Combustível',
        value: fixosCombustivelVal,
        color: colors.fixos,
      },
    ].filter((item) => item.value > 0);
  }, [currentMonthTotals, colors, isSecundario]);

  const divisionTotal = useMemo(
    () => divisionSeries.reduce((acc, s) => acc + s.value, 0),
    [divisionSeries]
  );

  // Category Breakdown for selected month
  const categoryBreakdown = useMemo(() => {
    const map = new Map<ExpenseCategory, number>();
    for (const tx of monthTransactions) {
      const cat = getTransactionCategory(tx);
      map.set(cat, Number(((map.get(cat) || 0) + tx.amount).toFixed(2)));
    }
    const list = Array.from(map.entries())
      .map(([category, total]) => ({ category, total }))
      .sort((a, b) => b.total - a.total);
    const grandTotal = list.reduce((acc, item) => acc + item.total, 0);
    return { list, grandTotal };
  }, [monthTransactions]);

  // Calendar Daily Spending Map
  const dailyMap = useMemo(() => {
    const map = new Map<string, FinanceTransaction[]>();

    const seenGroupsOnDay = new Set<string>();
    for (const tx of db.transactions) {
      if (!tx.purchaseDate.startsWith(selectedCompetencia)) continue;
      if (tx.kind === 'cartao') {
        const key = `${tx.purchaseDate}|${tx.groupId}`;
        if (seenGroupsOnDay.has(key)) continue;
        seenGroupsOnDay.add(key);
      }
      const list = map.get(tx.purchaseDate) || [];
      list.push(tx);
      map.set(tx.purchaseDate, list);
    }

    const effectiveMonth = getEffectiveTransactionsForCompetencia(db, selectedCompetencia);
    for (const tx of effectiveMonth) {
      if (!tx.id.startsWith('VIRTUAL-')) continue;
      if (!tx.purchaseDate.startsWith(selectedCompetencia)) continue;
      const list = map.get(tx.purchaseDate) || [];
      list.push(tx);
      map.set(tx.purchaseDate, list);
    }

    return map;
  }, [db, selectedCompetencia]);

  const calendarCells = useMemo(() => {
    const totalDays = getDaysInCompetencia(selectedCompetencia);
    const firstWeekday = getFirstWeekdayOfCompetencia(selectedCompetencia);
    const cells: Array<{ day: number | null; iso: string | null }> = [];
    for (let i = 0; i < firstWeekday; i += 1) {
      cells.push({ day: null, iso: null });
    }
    for (let d = 1; d <= totalDays; d += 1) {
      cells.push({
        day: d,
        iso: `${selectedCompetencia}-${String(d).padStart(2, '0')}`,
      });
    }
    return cells;
  }, [selectedCompetencia]);

  const selectedDayItems = dailyMap.get(selectedDayISO) || [];
  const selectedDayTotal = selectedDayItems.reduce(
    (acc, tx) =>
      acc + (tx.kind === 'cartao' && tx.totalInstallments > 1 ? tx.totalPurchaseAmount : tx.amount),
    0
  );

  const tooltipStyle = {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderRadius: '12px',
    fontSize: '12px',
    color: colors.text,
  };

  function getTxAccentColor(tx: FinanceTransaction): string {
    if (tx.kind === 'cartao') {
      if (tx.cardName === 'Cartão Atacadão') return colors.atacadao;
      if (tx.cardName === 'Banco Inter') return colors.inter;
      if (tx.cardName === 'Cartão Evandro') return colors.evandro;
    }
    return colors.fixos;
  }

  return (
    <div className="space-y-4">
      {/* Top Mode Toggle: Resumo do Mês (Extrato Diário) vs Gráficos */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3">
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] w-full sm:w-auto sm:min-w-[300px]">
          <button
            type="button"
            onClick={() => setActiveView('extrato')}
            className={`min-h-[40px] px-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors ${
              activeView === 'extrato'
                ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white shadow-sm'
                : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
            }`}
          >
            <ListFilter className="w-4 h-4" />
            <span>Resumo do Mês</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveView('graficos')}
            className={`min-h-[40px] px-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors ${
              activeView === 'graficos'
                ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white shadow-sm'
                : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>Gráficos</span>
          </button>
        </div>

        {/* Quick Period Navigation: < Mês Anterior | Hoje | Próximo Mês > */}
        <div className="flex items-center justify-between sm:justify-end gap-1.5">
          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
            className="min-h-[40px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] inline-flex items-center gap-1"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Mês Anterior</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeCompetencia(currentComp)}
            className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
              selectedCompetencia === currentComp
                ? 'bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 border-[#0057B8]/40 dark:border-[#3B82F6]/40 text-[#0057B8] dark:text-[#3B82F6]'
                : 'border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]'
            }`}
          >
            Hoje
          </button>
          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, 1))}
            className="min-h-[40px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] inline-flex items-center gap-1"
          >
            <span>Próximo Mês</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Temporal Navigation: Year Buttons + Horizontal Month Grid (Jan - Dez) */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] capitalize">
              {formatCompetenciaLong(selectedCompetencia)}
            </h2>
          </div>

          {/* Year selector buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            {availableYears.map((yr) => {
              const active = yr === selectedYear;
              return (
                <button
                  key={yr}
                  type="button"
                  onClick={() =>
                    onChangeCompetencia(`${yr}-${String(selectedMonthNum).padStart(2, '0')}`)
                  }
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold num-value transition-colors border ${
                    active
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-[#0057B8] dark:border-[#3B82F6]'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  {yr}
                </button>
              );
            })}
          </div>
        </div>

        {/* Horizontal Month Strip (Jan - Dez): smooth horizontal scroll on mobile / compact, 12-col grid on md+ */}
        <div
          className={
            isCompactMode
              ? 'flex flex-nowrap items-center gap-1.5 overflow-x-auto snap-x scroll-strip pb-0.5'
              : 'flex flex-nowrap items-center gap-1.5 overflow-x-auto snap-x scroll-strip pb-0.5 md:grid md:grid-cols-12 md:overflow-visible'
          }
        >
          {MONTH_SHORT_PT.map((label, idx) => {
            const mNum = idx + 1;
            const active = mNum === selectedMonthNum;
            const hasData = monthsWithDataInYear.has(mNum);
            const targetComp = `${selectedYear}-${String(mNum).padStart(2, '0')}`;
            const isCurrentMonth = targetComp === currentComp;

            return (
              <button
                key={label}
                type="button"
                onClick={() => onChangeCompetencia(targetComp)}
                className={`snap-start shrink-0 min-w-[54px] md:min-w-0 relative min-h-[44px] md:min-h-[38px] rounded-xl text-xs font-semibold flex flex-col items-center justify-center transition-colors border ${
                  active
                    ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-[#0057B8] dark:border-[#3B82F6]'
                    : isCurrentMonth
                      ? 'bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#3B82F6] border-[#0057B8]/30 dark:border-[#3B82F6]/30'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-transparent hover:border-[#CBD5E1] dark:hover:border-[#334155]'
                }`}
              >
                <span>{label}</span>
                {hasData && (
                  <span
                    className={`w-1 h-1 rounded-full mt-0.5 ${
                      active ? 'bg-white' : 'bg-[#0057B8] dark:bg-[#3B82F6]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* ==================== VIEW 1: EXTRATO DIÁRIO (RESUMO DO MÊS) ==================== */}
      {activeView === 'extrato' && (
        <div className="space-y-4">
          {/* Filter & Search Bar */}
          <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
            {/* Search + Sort + Duplicate Alert */}
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#475569] dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar por descrição, cartão ou categoria..."
                  className="w-full min-h-[44px] pl-10 pr-10 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#0057B8] dark:focus:ring-[#3B82F6]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]"
                    aria-label="Limpar busca"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
                className="min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#E2E8F0]/60 dark:hover:bg-[#1D273B] inline-flex items-center justify-center gap-2 shrink-0"
              >
                <ArrowDownUp className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                <span>
                  {sortOrder === 'desc' ? 'Mais recentes primeiro' : 'Mais antigos primeiro'}
                </span>
              </button>
            </div>

            {/* Quick Type Filter Row — Horizontal snap scroll on mobile */}
            <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto snap-x scroll-strip pb-0.5">
              {(
                [
                  { id: 'todos', label: 'Todos' },
                  { id: 'cartoes', label: 'Cartões' },
                  { id: 'fixos', label: 'Fixos/Boletos' },
                  { id: 'combustivel', label: 'Combustível' },
                  { id: 'creditos', label: 'Créditos/Pagamentos' },
                ] as Array<{ id: QuickTypeFilter; label: string }>
              ).map((opt) => {
                const active = typeFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTypeFilter(opt.id)}
                    className={`snap-start shrink-0 min-h-[40px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors border ${
                      active
                        ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-[#0057B8] dark:border-[#3B82F6]'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Card + Category dropdowns + Duplicate alert button */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
              <div className="sm:col-span-4">
                <label className="sr-only" htmlFor="filter-card">
                  Filtrar por cartão
                </label>
                <select
                  id="filter-card"
                  value={cardFilter}
                  onChange={(e) => setCardFilter(e.target.value as 'todos' | CardName)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8] dark:focus:ring-[#3B82F6]"
                >
                  <option value="todos">Todos os cartões</option>
                  {CARD_OPTIONS.map((card) => (
                    <option key={card} value={card}>
                      {card}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label className="sr-only" htmlFor="filter-category">
                  Filtrar por categoria
                </label>
                <select
                  id="filter-category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value as 'todas' | ExpenseCategory)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8] dark:focus:ring-[#3B82F6]"
                >
                  <option value="todas">Todas as categorias</option>
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4 flex items-center justify-end gap-2">
                {monthDuplicates.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setOnlyDuplicates((prev) => !prev)}
                    className={`flex-1 sm:flex-none min-h-[40px] px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 border transition-colors ${
                      onlyDuplicates
                        ? 'bg-[#B45309] text-white border-[#B45309]'
                        : 'bg-[#FEF3C7] dark:bg-[#78350F]/30 text-[#B45309] dark:text-[#F59E0B] border-[#F59E0B]/40 hover:bg-[#FDE68A]/70'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span className="num-value">
                      {monthDuplicates.size} possível(is) duplicidade(s)
                    </span>
                  </button>
                )}

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC] border border-[#E2E8F0] dark:border-[#243044]"
                  >
                    Limpar
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* 3 Summary Cards for Filtered Period */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Total Previsto
              </p>
              <p className="mt-1 text-xl font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(filteredStats.totalPrevisto, hideValues)}
              </p>
              <p className="mt-1 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                {filteredStats.count} lançamento(s) · média/dia{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(filteredStats.dailyAvg, hideValues)}
                </strong>
              </p>
            </div>

            <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#047857] dark:text-[#10B981]">
                Total Pago
              </p>
              <p className="mt-1 text-xl font-semibold num-value text-[#047857] dark:text-[#10B981]">
                {formatMoney(filteredStats.totalPago, hideValues)}
              </p>
              <p className="mt-1 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                {filteredStats.paidCount} lançamento(s) pago(s)
              </p>
            </div>

            <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#B45309] dark:text-[#F59E0B]">
                Pendente / Em Aberto
              </p>
              <p className="mt-1 text-xl font-semibold num-value text-[#B45309] dark:text-[#F59E0B]">
                {formatMoney(filteredStats.totalPendente, hideValues)}
              </p>
              <p className="mt-1 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                {filteredStats.pendingCount} lançamento(s) em aberto
              </p>
            </div>
          </div>

          {/* Day-Grouped Daily Statement ("Extrato Diário") */}
          {groupedByDay.length === 0 ? (
            <section className="bg-white dark:bg-[#141B29] border border-dashed border-[#CBD5E1] dark:border-[#334155] rounded-2xl p-8 text-center">
              <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {hasActiveFilters
                  ? 'Nenhum lançamento encontrado para os filtros aplicados'
                  : `Nenhum lançamento registrado em ${formatCompetenciaLong(selectedCompetencia)}`}
              </p>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-1">
                {hasActiveFilters
                  ? 'Limpe os filtros ou selecione outro mês para consultar o extrato.'
                  : 'Use a aba Lançar para adicionar compras no cartão, combustível, fixos ou importar faturas.'}
              </p>
              <div className="mt-4 flex items-center justify-center gap-2">
                {hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="min-h-[42px] px-4 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-semibold"
                  >
                    Limpar filtros
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('lancar')}
                    className="min-h-[42px] px-4 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Novo lançamento</span>
                  </button>
                )}
              </div>
            </section>
          ) : (
            <div className="space-y-3">
              {groupedByDay.map((group) => (
                <section
                  key={group.dateISO}
                  className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl overflow-hidden"
                >
                  {/* Day Group Header */}
                  <div className="px-4 py-3 bg-[#F4F6F8] dark:bg-[#0B0F17]/80 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-xs sm:text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {group.label} •{' '}
                        <span className="font-semibold text-[#475569] dark:text-[#94A3B8] num-value">
                          {group.items.length}{' '}
                          {group.items.length === 1 ? 'lançamento' : 'lançamentos'}
                        </span>
                      </h3>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-xs sm:text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(group.subtotal, hideValues)}
                      </span>
                    </div>
                  </div>

                  {/* Day Transactions */}
                  <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
                    {group.items.map((tx) => {
                      const accent = getTxAccentColor(tx);
                      const cat = getTransactionCategory(tx);
                      const dupInfo = monthDuplicates.get(tx.id);
                      const sourceLabel =
                        tx.kind === 'cartao'
                          ? tx.cardName || 'Cartão Atacadão'
                          : tx.kind === 'combustivel'
                            ? `Combustível · ${tx.cardName || tx.paymentMethod}`
                            : tx.paymentMethod;

                      return (
                        <li
                          key={tx.id}
                          className={`px-4 py-3 flex items-center justify-between gap-3 ${
                            dupInfo ? 'bg-[#FEF3C7]/40 dark:bg-[#78350F]/15' : ''
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full mt-1.5 shrink-0"
                              style={{ backgroundColor: accent }}
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                                  {tx.description}
                                </p>
                                {tx.totalInstallments > 1 && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-[10px] font-semibold num-value text-[#475569] dark:text-[#94A3B8]">
                                    {tx.installmentNumber}/{tx.totalInstallments}
                                  </span>
                                )}
                                {dupInfo && (
                                  <span
                                    title={dupInfo.summary}
                                    className="px-1.5 py-0.5 rounded-md bg-[#FEF3C7] dark:bg-[#78350F]/40 text-[#B45309] dark:text-[#F59E0B] text-[10px] font-semibold inline-flex items-center gap-1"
                                  >
                                    <AlertTriangle className="w-3 h-3" />
                                    Duplicidade
                                  </span>
                                )}
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#475569] dark:text-[#94A3B8]">
                                <span className="font-semibold" style={{ color: accent }}>
                                  {sourceLabel}
                                </span>
                                <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-md bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8]">
                                  <Tag className="w-3 h-3" />
                                  {cat}
                                </span>
                                {tx.isRecurring && (
                                  <span className="text-[11px] font-medium">Recorrente</span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <p className="text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                              {formatMoney(tx.amount, hideValues)}
                            </p>
                            <p
                              className={`mt-0.5 text-[11px] font-semibold inline-flex items-center gap-1 ${
                                tx.checked
                                  ? 'text-[#047857] dark:text-[#10B981]'
                                  : 'text-[#B45309] dark:text-[#F59E0B]'
                              }`}
                            >
                              {tx.checked ? (
                                <>
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Pago</span>
                                </>
                              ) : (
                                <>
                                  <Clock className="w-3 h-3" />
                                  <span>Pendente</span>
                                </>
                              )}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== VIEW 2: GRÁFICOS & CALENDÁRIO ==================== */}
      {activeView === 'graficos' && (
        <div className="space-y-5">
          {/* Master-ONLY Store Performance Evolution Panel (hidden in Secundário mode) */}
          {!isSecundario && (
            <StoreEvolutionPanel
              db={db}
              theme={theme}
              hideValues={hideValues}
              selectedCompetencia={selectedCompetencia}
              displayMode={displayMode}
              onSelectCompetencia={onChangeCompetencia}
              onOpenClosingTab={(comp) => {
                onChangeCompetencia(comp);
                onNavigateTab('fechamento');
              }}
            />
          )}

          {/* Monthly Invoice Comparison — Parcelas Antigas × Gastos Novos */}
          <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Comparação de Fatura: Mês Anterior × Mês Atual
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                  Separa o que já veio parcelado de meses anteriores (Parcelas Antigas) dos Gastos
                  Novos no mês
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] font-medium text-[#475569] dark:text-[#94A3B8]">
                  Variação vs. {formatCompetenciaShort(prevCompetencia)}
                </p>
                <p
                  className={`text-sm font-semibold num-value ${
                    invoiceDelta > 0
                      ? 'text-[#B91C1C] dark:text-[#EF4444]'
                      : 'text-[#047857] dark:text-[#10B981]'
                  }`}
                >
                  {invoiceDelta > 0 ? '+' : ''}
                  {formatMoney(invoiceDelta, hideValues)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
              <div className="lg:col-span-7 h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={invoiceComparison}
                    margin={{ top: 8, right: 8, left: -8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: colors.muted, fontSize: 12 }}
                      axisLine={{ stroke: colors.border }}
                      tickLine={false}
                    />
                    <YAxis
                      tickFormatter={(v) => (hideValues ? '•••' : formatCompactBRL(Number(v)))}
                      tick={{ fill: colors.muted, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={58}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(value: unknown, name: unknown) => [
                        formatMoney(Number(value), hideValues),
                        String(name),
                      ]}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} />
                    <Bar
                      dataKey="parcelasAntigas"
                      name="Parcelas Antigas"
                      stackId="fatura"
                      fill={colors.warning}
                      maxBarSize={44}
                    />
                    <Bar
                      dataKey="gastosNovos"
                      name="Gastos Novos"
                      stackId="fatura"
                      fill={colors.accent}
                      radius={[6, 6, 0, 0]}
                      maxBarSize={44}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="lg:col-span-5 grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
                  <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                    {formatCompetenciaShort(prevCompetencia)} (Anterior)
                  </p>
                  <p className="mt-1 text-base font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(prevMonthBreakdown.total, hideValues)}
                  </p>
                  <div className="mt-2 pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1 text-[11px] num-value">
                    <p className="flex justify-between gap-2 text-[#475569] dark:text-[#94A3B8]">
                      <span>Antigas</span>
                      <span className="font-semibold text-[#B45309] dark:text-[#F59E0B]">
                        {formatMoney(prevMonthBreakdown.parcelasAntigas, hideValues)}
                      </span>
                    </p>
                    <p className="flex justify-between gap-2 text-[#475569] dark:text-[#94A3B8]">
                      <span>Novos</span>
                      <span className="font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                        {formatMoney(prevMonthBreakdown.gastosNovos, hideValues)}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#0057B8]/40 dark:border-[#3B82F6]/40">
                  <p className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                    {formatCompetenciaShort(selectedCompetencia)} (Atual)
                  </p>
                  <p className="mt-1 text-base font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(currMonthBreakdown.total, hideValues)}
                  </p>
                  <div className="mt-2 pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1 text-[11px] num-value">
                    <p className="flex justify-between gap-2 text-[#475569] dark:text-[#94A3B8]">
                      <span>Antigas</span>
                      <span className="font-semibold text-[#B45309] dark:text-[#F59E0B]">
                        {formatMoney(currMonthBreakdown.parcelasAntigas, hideValues)}
                      </span>
                    </p>
                    <p className="flex justify-between gap-2 text-[#475569] dark:text-[#94A3B8]">
                      <span>Novos</span>
                      <span className="font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                        {formatMoney(currMonthBreakdown.gastosNovos, hideValues)}
                      </span>
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Charts Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Month-by-Month Custos × Renda (Master highlights Realized vs Shoppbud Projected) */}
            <section className="lg:col-span-7 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5">
              <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {isSecundario ? 'Gastos mês a mês' : 'Custos × Renda (Realizado & Projetado)'}
                  </h2>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                    {isSecundario
                      ? 'Cartões e Fixos/Boletos/Combustível (* meses futuros projetados)'
                      : 'Líquido recebido / projetado (Shoppbud) sobre custos empilhados (* projetado)'}
                  </p>
                </div>
                {!isSecundario &&
                  (() => {
                    const currPt = monthlySeries.find((m) => m.competencia === selectedCompetencia);
                    if (!currPt || currPt.saldo === null) return null;
                    const positive = currPt.saldo >= 0;
                    return (
                      <span
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold num-value ${
                          positive
                            ? 'bg-[#047857]/12 dark:bg-[#10B981]/20 text-[#047857] dark:text-[#10B981]'
                            : 'bg-[#B91C1C]/12 dark:bg-[#EF4444]/20 text-[#B91C1C] dark:text-[#EF4444]'
                        }`}
                      >
                        {positive ? 'Superávit ' : 'Déficit '}
                        {positive ? '+' : ''}
                        {formatMoney(currPt.saldo, hideValues)}
                      </span>
                    );
                  })()}
              </div>

              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={monthlySeries}
                    margin={{ top: 12, right: 8, left: -8, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: colors.muted, fontSize: 11 }}
                      axisLine={{ stroke: colors.border }}
                      tickLine={false}
                    />
                    <YAxis
                      tickFormatter={(v) => (hideValues ? '•••' : formatCompactBRL(Number(v)))}
                      tick={{ fill: colors.muted, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={58}
                    />
                    <Tooltip
                      position={{ y: 0 }}
                      wrapperStyle={{ zIndex: 30, pointerEvents: 'none' }}
                      contentStyle={{
                        ...tooltipStyle,
                        padding: '8px 10px',
                        fontSize: '11px',
                        lineHeight: '1.35',
                      }}
                      formatter={(value: unknown, name: unknown) => [
                        formatMoney(Number(value), hideValues),
                        String(name),
                      ]}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
                    <Bar
                      dataKey="atacadao"
                      name="Atacadão"
                      stackId="gastos"
                      fill={colors.atacadao}
                      maxBarSize={34}
                    />
                    <Bar
                      dataKey="inter"
                      name="Inter"
                      stackId="gastos"
                      fill={colors.inter}
                      maxBarSize={34}
                    />
                    <Bar
                      dataKey="evandro"
                      name="Evandro"
                      stackId="gastos"
                      fill={colors.evandro}
                      maxBarSize={34}
                    />
                    <Bar
                      dataKey="fixosCombustivel"
                      name="Fixos/Comb."
                      stackId="gastos"
                      fill={colors.fixos}
                      radius={[6, 6, 0, 0]}
                      maxBarSize={34}
                    />
                    {!isSecundario && (
                      <Line
                        type="monotone"
                        dataKey="entradas"
                        name="Líquido Recebido"
                        stroke={colors.positive}
                        strokeWidth={2.5}
                        dot={{ r: 4, fill: colors.positive }}
                        connectNulls
                      />
                    )}
                    {!isSecundario && (
                      <Line
                        type="monotone"
                        dataKey="entradasProjetadas"
                        name="Projetado (Shoppbud)"
                        stroke={colors.accent}
                        strokeWidth={2}
                        strokeDasharray="5 4"
                        dot={{ r: 4, fill: colors.accent }}
                        connectNulls
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              {/* Badges de meses futuros projetados */}
              {monthlySeries.some((m) => m.isProjected) && (
                <div className="mt-3 pt-2.5 border-t border-[#E2E8F0] dark:border-[#243044] flex flex-wrap items-center gap-1.5 text-[11px]">
                  {monthlySeries
                    .filter((m) => m.isProjected)
                    .map((m) => (
                      <span
                        key={m.competencia}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#3B82F6] font-semibold num-value"
                      >
                        {m.shortLabel} · Projetado
                      </span>
                    ))}
                </div>
              )}
            </section>

            {/* Division of the Month Donut */}
            <section className="lg:col-span-5 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 flex flex-col justify-between">
              <div>
                <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Divisão do mês
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5 mb-4">
                  Proporção entre os 3 cartões e fixos/combustível em{' '}
                  {formatCompetenciaShort(selectedCompetencia)}
                </p>
              </div>

              {divisionSeries.length === 0 ? (
                <div className="h-56 flex flex-col items-center justify-center text-center px-4 rounded-xl border border-dashed border-[#E2E8F0] dark:border-[#243044]">
                  <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    Sem gastos previstos neste mês
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('lancar')}
                    className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-semibold"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Lançar gasto</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-4 items-center">
                  <div className="h-48 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={divisionSeries}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={44}
                          outerRadius={72}
                          paddingAngle={3}
                        >
                          {divisionSeries.map((slice) => (
                            <Cell key={slice.name} fill={slice.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={tooltipStyle}
                          formatter={(value: unknown) => formatMoney(Number(value), hideValues)}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>

                  <ul className="space-y-2.5 text-xs">
                    {divisionSeries.map((slice) => {
                      const pct =
                        divisionTotal > 0 ? Math.round((slice.value / divisionTotal) * 100) : 0;
                      return (
                        <li key={slice.name} className="space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2 text-[#475569] dark:text-[#94A3B8] font-medium">
                              <span
                                className="w-2.5 h-2.5 rounded-sm shrink-0"
                                style={{ backgroundColor: slice.color }}
                              />
                              <span className="truncate">{slice.name}</span>
                            </span>
                            <span className="num-value font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                              {pct}%
                            </span>
                          </div>
                          <p className="pl-4.5 num-value text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                            {formatMoney(slice.value, hideValues)}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </section>
          </div>

          {/* Gastos por Categoria no Mês */}
          {categoryBreakdown.list.length > 0 && (
            <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Gastos por Categoria ({formatCompetenciaShort(selectedCompetencia)})
                  </h2>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                    Toque em uma categoria para abrir o extrato filtrado
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {categoryBreakdown.list.map(({ category, total }) => {
                  const pct =
                    categoryBreakdown.grandTotal > 0
                      ? Math.round((total / categoryBreakdown.grandTotal) * 100)
                      : 0;
                  return (
                    <button
                      key={category}
                      type="button"
                      onClick={() => {
                        setCategoryFilter(category);
                        setActiveView('extrato');
                      }}
                      className="text-left p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] hover:border-[#0057B8] dark:hover:border-[#3B82F6] transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                          {category}
                        </span>
                        <span className="text-[11px] font-semibold num-value text-[#0057B8] dark:text-[#3B82F6]">
                          {pct}%
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(total, hideValues)}
                      </p>
                      <div className="mt-2 h-1.5 rounded-full bg-[#E2E8F0] dark:bg-[#243044] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#0057B8] dark:bg-[#3B82F6]"
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Monthly Daily Spending Calendar + Selected Day Detail */}
          <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Calendário mensal de compras e despesas
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                  Toque em um dia para consultar os itens lançados naquela data
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                <span className="flex items-center gap-1">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: colors.atacadao }}
                  />
                  Atacadão
                </span>
                <span className="flex items-center gap-1">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: colors.inter }}
                  />
                  Inter
                </span>
                <span className="flex items-center gap-1">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: colors.evandro }}
                  />
                  Cartão Evandro
                </span>
                <span className="flex items-center gap-1">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: colors.fixos }}
                  />
                  Fixos / Combustível
                </span>
              </div>
            </div>

            {/* Weekday header */}
            <div className="grid grid-cols-7 gap-1.5 text-center mb-1.5">
              {WEEKDAYS_PT.map((day) => (
                <div
                  key={day}
                  className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] py-1"
                >
                  {day}
                </div>
              ))}
            </div>

            {/* Calendar Grid */}
            <div className="grid grid-cols-7 gap-1.5">
              {calendarCells.map((cell, idx) => {
                if (!cell.day || !cell.iso) {
                  return <div key={`empty-${idx}`} className="min-h-[48px]" />;
                }

                const items = dailyMap.get(cell.iso) || [];
                const hasAtacadao = items.some(
                  (i) => i.kind === 'cartao' && i.cardName === 'Cartão Atacadão'
                );
                const hasInter = items.some(
                  (i) => i.kind === 'cartao' && i.cardName === 'Banco Inter'
                );
                const hasEvandroCard = items.some(
                  (i) => i.kind === 'cartao' && i.cardName === 'Cartão Evandro'
                );
                const hasFixosFuel = items.some(
                  (i) => i.kind === 'fixo' || i.kind === 'combustivel'
                );
                const hasAny = items.length > 0;
                const isSelected = cell.iso === selectedDayISO;
                const isToday = cell.iso === todayISO;

                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onClick={() => setSelectedDayISO(cell.iso!)}
                    className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-1 border transition-colors ${
                      isSelected
                        ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-[#0057B8] dark:border-[#3B82F6]'
                        : hasAny
                          ? 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#0F172A] dark:text-[#F8FAFC] border-[#CBD5E1] dark:border-[#334155]'
                          : 'bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#94A3B8] border-transparent hover:border-[#E2E8F0] dark:hover:border-[#243044]'
                    }`}
                    aria-label={`Dia ${cell.day}${hasAny ? `, ${items.length} lançamento(s)` : ''}`}
                  >
                    <span
                      className={`text-xs num-value ${
                        isSelected || hasAny || isToday ? 'font-semibold' : 'font-medium'
                      }`}
                    >
                      {cell.day}
                    </span>
                    <span className="flex items-center gap-1 h-1.5">
                      {hasAtacadao && (
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: isSelected ? '#FFFFFF' : colors.atacadao }}
                        />
                      )}
                      {hasInter && (
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: isSelected ? '#FFFFFF' : colors.inter }}
                        />
                      )}
                      {hasEvandroCard && (
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: isSelected ? '#FFFFFF' : colors.evandro }}
                        />
                      )}
                      {hasFixosFuel && (
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: isSelected ? '#FFFFFF' : colors.fixos }}
                        />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Selected Day Transactions List */}
            <div className="mt-5 pt-5 border-t border-[#E2E8F0] dark:border-[#243044]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] num-value">
                    Movimentações em {formatISOToBR(selectedDayISO)}
                  </h3>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] num-value">
                    {selectedDayItems.length === 0
                      ? 'Nenhuma compra ou despesa registrada nesta data'
                      : `${selectedDayItems.length} item(ns) · Total ${formatMoney(selectedDayTotal, hideValues)}`}
                  </p>
                </div>
              </div>

              {selectedDayItems.length > 0 && (
                <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
                  {selectedDayItems.map((tx) => {
                    const accentColor = getTxAccentColor(tx);
                    const sourceLabel =
                      tx.kind === 'cartao'
                        ? tx.cardName || 'Cartão Atacadão'
                        : tx.kind === 'combustivel'
                          ? `Combustível · ${tx.cardName || tx.paymentMethod}`
                          : tx.paymentMethod;
                    const displayVal =
                      tx.kind === 'cartao' && tx.totalInstallments > 1
                        ? tx.totalPurchaseAmount
                        : tx.amount;

                    return (
                      <li key={tx.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                            {tx.description}
                          </p>
                          <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                            <span className="font-semibold" style={{ color: accentColor }}>
                              {sourceLabel}
                            </span>
                            <span> · {getTransactionCategory(tx)}</span>
                            {tx.totalInstallments > 1 && (
                              <span className="num-value">
                                {' '}
                                · {tx.totalInstallments}x de {formatMoney(tx.amount, hideValues)}
                              </span>
                            )}
                            {tx.isRecurring && <span> · Recorrente</span>}
                          </p>
                        </div>
                        <div className="text-right shrink-0 num-value">
                          <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                            {formatMoney(displayVal, hideValues)}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
