import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Fuel,
  Gauge,
  Plus,
  Receipt,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type {
  ConferenceFilter,
  LocalFinanceDB,
  MainTab,
  MonthlyClosingRecord,
  UserRole,
} from '../types/finance';
import {
  addMonthsToCompetencia,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getTodayISO,
  parseBRL,
} from '../utils/format';
import {
  computeCardHeadroom,
  computeMonthTotals,
  computeShoppbudProjection,
  getCardCycle,
} from '../storage/localDb';

interface ResumoTabProps {
  db: LocalFinanceDB;
  effectiveRole: UserRole;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  hideValues: boolean;
  onAddRevenueEntry: (competencia: string, amount: number, label: string) => void;
  onDeleteRevenueEntry: (competencia: string, entryId: string) => void;
  onSaveClosing: (record: MonthlyClosingRecord) => void;
  onOpenConferenceWithFilter: (filter: ConferenceFilter) => void;
  onNavigateTab: (tab: MainTab) => void;
}

export function ResumoTab({
  db,
  effectiveRole,
  selectedCompetencia,
  onChangeCompetencia,
  hideValues,
  onAddRevenueEntry,
  onDeleteRevenueEntry,
  onSaveClosing,
  onOpenConferenceWithFilter,
  onNavigateTab,
}: ResumoTabProps) {
  const isMasterView = effectiveRole === 'master';
  const isSecundarioView = effectiveRole === 'secundario';

  const [revenueInput, setRevenueInput] = useState('');
  const [revenueLabel, setRevenueLabel] = useState('');
  const [showEntriesList, setShowEntriesList] = useState(false);

  const totals = useMemo(
    () => computeMonthTotals(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const revenueEntries = db.monthlyRevenues[selectedCompetencia] || [];
  const savedClosing = db.monthlyClosings[selectedCompetencia];

  // Secundário view never shows Zeu/Evandro pro-labore or gross sales/net profit
  const visibleTotalContas = isSecundarioView
    ? totals.totalContasPagarSemZeu
    : totals.totalContasPagar;
  const visibleTotalPago = isSecundarioView ? totals.totalPagoSemZeu : totals.totalPago;
  const visibleFaltaPagar = isSecundarioView ? totals.faltaPagarSemZeu : totals.faltaPagar;

  const [projectionMonths, setProjectionMonths] = useState<3 | 6>(3);

  const shoppbudProj = useMemo(
    () => computeShoppbudProjection(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const cardHeadroomList = useMemo(
    () => computeCardHeadroom(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const forwardProjection = useMemo(() => {
    let runningAccumulated = 0;
    return Array.from({ length: projectionMonths }, (_, idx) => {
      const comp = addMonthsToCompetencia(selectedCompetencia, idx + 1);
      const totalsItem = computeMonthTotals(db, comp);
      const monthVal = isSecundarioView
        ? totalsItem.totalContasPagarSemZeu
        : totalsItem.totalContasPagar;
      runningAccumulated = Number((runningAccumulated + monthVal).toFixed(2));
      return {
        ...totalsItem,
        projectedTotal: monthVal,
        accumulatedTotal: runningAccumulated,
      };
    });
  }, [db, selectedCompetencia, projectionMonths, isSecundarioView]);

  const handleAddRevenue = (e: FormEvent) => {
    e.preventDefault();
    const val = parseBRL(revenueInput);
    if (val <= 0) return;
    onAddRevenueEntry(
      selectedCompetencia,
      val,
      revenueLabel.trim() || `Repasse vendas ${formatCompetenciaShort(totals.salesCompetencia)}`
    );
    setRevenueInput('');
    setRevenueLabel('');
  };

  const pctPaid =
    visibleTotalContas > 0
      ? Math.min(100, Math.round((visibleTotalPago / visibleTotalContas) * 100))
      : 0;

  const coverageTone =
    totals.totalContasPagar === 0
      ? 'neutral'
      : totals.cashCoveragePct >= 100
        ? 'covered'
        : totals.cashCoveragePct >= 75
          ? 'partial'
          : 'short';

  return (
    <div className="space-y-5">
      {/* Month/Year Selector with Explicit Cash Cycle Link (Sales M-1 -> Bills M) */}
      <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-2">
        <button
          type="button"
          onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors"
          aria-label="Mês anterior"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <div className="flex flex-col items-center text-center px-1">
          <span className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] capitalize">
            {formatCompetenciaLong(selectedCompetencia)}
          </span>
          <span className="text-[11px] sm:text-xs text-[#475569] dark:text-[#94A3B8]">
            {isSecundarioView
              ? `Contas vencendo em ${formatCompetenciaShort(selectedCompetencia)} · Visão Secundário`
              : `Ciclo: vendas de ${formatCompetenciaShort(totals.salesCompetencia)} → contas de ${formatCompetenciaShort(selectedCompetencia)}`}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, 1))}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors"
          aria-label="Próximo mês"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* HERO ROW: Expectativa do que Falta Pagar + Entradas do Mês (Master only) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <section
          className={`${
            isSecundarioView ? 'lg:col-span-12' : 'lg:col-span-7'
          } bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 sm:p-6 flex flex-col justify-between`}
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Expectativa do que falta pagar no ciclo
              </p>
              <button
                type="button"
                onClick={() => onOpenConferenceWithFilter('Todos')}
                className="text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
              >
                Ver pagamentos
              </button>
            </div>

            <p
              className={`mt-2 text-3xl sm:text-4xl font-semibold num-value tracking-tight ${
                visibleFaltaPagar > 0
                  ? 'text-[#B45309] dark:text-[#F59E0B]'
                  : 'text-[#047857] dark:text-[#10B981]'
              }`}
            >
              {formatMoney(visibleFaltaPagar, hideValues)}
            </p>

            {/* Progress bar of paid vs expected */}
            <div className="mt-4">
              <div className="flex items-center justify-between text-xs text-[#475569] dark:text-[#94A3B8] mb-1.5">
                <span>Contas e faturas quitadas no mês</span>
                <span className="font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {pctPaid}%
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-[#F4F6F8] dark:bg-[#0B0F17] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#047857] dark:bg-[#10B981] transition-all duration-300"
                  style={{ width: `${pctPaid}%` }}
                />
              </div>
            </div>
          </div>

          <div className="mt-6 pt-5 border-t border-[#E2E8F0] dark:border-[#243044] grid grid-cols-3 gap-3">
            <div>
              <p className="text-[11px] sm:text-xs text-[#475569] dark:text-[#94A3B8]">
                Cartões principais
              </p>
              <p className="mt-1 text-base sm:text-lg font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totals.mainCardsTotal, hideValues)}
              </p>
            </div>
            <div className="border-l border-[#E2E8F0] dark:border-[#243044] pl-3">
              <p className="text-[11px] sm:text-xs text-[#0284C7] dark:text-[#38BDF8]">
                Cartão Evandro
              </p>
              <p className="mt-1 text-base sm:text-lg font-semibold num-value text-[#0284C7] dark:text-[#38BDF8]">
                {formatMoney(totals.evandroCardTotal, hideValues)}
              </p>
            </div>
            <div className="border-l border-[#E2E8F0] dark:border-[#243044] pl-3">
              <p className="text-[11px] sm:text-xs text-[#475569] dark:text-[#94A3B8]">
                Total previsto
              </p>
              <p className="mt-1 text-base sm:text-lg font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(visibleTotalContas, hideValues)}
              </p>
            </div>
          </div>
        </section>

        {/* Master-ONLY: Entradas Recebidas no Mês */}
        {isMasterView && (
          <section className="lg:col-span-5 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Repasses recebidos (Extrato)
                  </h2>
                </div>
                {revenueEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowEntriesList((prev) => !prev)}
                    className="text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                  >
                    {showEntriesList ? 'Ocultar lista' : `${revenueEntries.length} entrada(s)`}
                  </button>
                )}
              </div>

              <p className="text-2xl font-semibold num-value text-[#047857] dark:text-[#10B981] mb-1">
                {formatMoney(totals.faturamento, hideValues)}
              </p>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mb-3">
                Referente às vendas de {formatCompetenciaShort(totals.salesCompetencia)}
              </p>

              <form onSubmit={handleAddRevenue} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="Valor (ex: 4.500,00)"
                    value={revenueInput}
                    onChange={(e) => setRevenueInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-sm font-medium num-value text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#475569]/70 dark:placeholder:text-[#94A3B8]/60 focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40"
                  />
                  <input
                    type="text"
                    placeholder="Origem (ex: Repasse InHouse)"
                    value={revenueLabel}
                    onChange={(e) => setRevenueLabel(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#475569]/70 dark:placeholder:text-[#94A3B8]/60 focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Somar entrada</span>
                </button>
              </form>
            </div>

            {showEntriesList && revenueEntries.length > 0 && (
              <ul className="mt-4 pt-3 border-t border-[#E2E8F0] dark:border-[#243044] divide-y divide-[#E2E8F0] dark:divide-[#243044] max-h-36 overflow-y-auto">
                {revenueEntries.map((entry) => (
                  <li key={entry.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {entry.label}
                      </p>
                      <p className="text-[#475569] dark:text-[#94A3B8] num-value">
                        {formatISOToBR(entry.date)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="num-value font-semibold text-[#047857] dark:text-[#10B981]">
                        {formatMoney(entry.amount, hideValues)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteRevenueEntry(selectedCompetencia, entry.id)}
                        className="p-1.5 rounded-lg text-[#475569] hover:text-[#B91C1C] dark:text-[#94A3B8] dark:hover:text-[#EF4444]"
                        aria-label="Remover entrada"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      {/* Master-ONLY: Termômetro de Cobertura de Caixa do Ciclo */}
      {isMasterView && (
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#3B82F6] flex items-center justify-center shrink-0">
                <Gauge className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Termômetro de Cobertura de Caixa
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Líquido recebido + Recuperação Zeu efetiva (80%) × Compromissos totais do ciclo
                </p>
              </div>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg ${
                coverageTone === 'covered'
                  ? 'bg-[#047857]/12 text-[#047857] dark:bg-[#10B981]/15 dark:text-[#10B981]'
                  : coverageTone === 'partial'
                    ? 'bg-[#B45309]/12 text-[#B45309] dark:bg-[#F59E0B]/15 dark:text-[#F59E0B]'
                    : coverageTone === 'short'
                      ? 'bg-[#B91C1C]/12 text-[#B91C1C] dark:bg-[#EF4444]/15 dark:text-[#EF4444]'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8]'
              }`}
            >
              {coverageTone === 'covered' ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5" />
              )}
              <span className="num-value">
                {coverageTone === 'covered'
                  ? `100% coberto`
                  : coverageTone === 'neutral'
                    ? 'Sem compromissos'
                    : `${totals.cashCoveragePct}% coberto`}
              </span>
            </span>
          </div>

          {/* Thermometer bar */}
          <div>
            <div className="h-3 w-full rounded-full bg-[#F4F6F8] dark:bg-[#0B0F17] overflow-hidden border border-[#E2E8F0] dark:border-[#243044]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  coverageTone === 'covered'
                    ? 'bg-[#047857] dark:bg-[#10B981]'
                    : coverageTone === 'partial'
                      ? 'bg-[#B45309] dark:bg-[#F59E0B]'
                      : 'bg-[#B91C1C] dark:bg-[#EF4444]'
                }`}
                style={{ width: `${Math.min(100, totals.cashCoveragePct)}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
              <p className="text-[11px] font-medium text-[#475569] dark:text-[#94A3B8]">
                Caixa disponível no ciclo
              </p>
              <p className="mt-1 text-lg font-semibold num-value text-[#047857] dark:text-[#10B981]">
                {formatMoney(totals.cashAvailableForCycle, hideValues)}
              </p>
              <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                {totals.zeuRecoveredMonthTotal > 0
                  ? `Extrato ${formatMoney(totals.faturamento, hideValues)} + Zeu 80% ${formatMoney(totals.zeuNetCash80, hideValues)}`
                  : `Extrato ${formatMoney(totals.faturamento, hideValues)}`}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
              <p className="text-[11px] font-medium text-[#475569] dark:text-[#94A3B8]">
                Já pago × Compromissos totais
              </p>
              <p className="mt-1 text-lg font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totals.totalPago, hideValues)}
              </p>
              <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                De {formatMoney(totals.totalContasPagar, hideValues)} (Atac.+Inter+Evandro+Contas)
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
              <p className="text-[11px] font-medium text-[#475569] dark:text-[#94A3B8]">
                {totals.faltaCobrirCaixa > 0 ? 'Falta cobrir no caixa' : 'Folga de cobertura'}
              </p>
              <p
                className={`mt-1 text-lg font-semibold num-value ${
                  totals.faltaCobrirCaixa > 0
                    ? 'text-[#B91C1C] dark:text-[#EF4444]'
                    : 'text-[#047857] dark:text-[#10B981]'
                }`}
              >
                {formatMoney(
                  totals.faltaCobrirCaixa > 0
                    ? totals.faltaCobrirCaixa
                    : totals.sobraCoberturaCaixa,
                  hideValues
                )}
              </p>
              <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                {totals.faltaCobrirCaixa > 0
                  ? 'Aguardando novos repasses / recuperação'
                  : 'Compromissos do ciclo cobertos'}
              </p>
            </div>
          </div>

          {totals.zeuPendingPortfolioTotal > 0 && (
            <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569] dark:text-[#94A3B8]">
              <span>
                Carteira Zeu em aberto ({totals.zeuPendingCount} pendência(s) — entra no caixa só após recuperação)
              </span>
              <span className="font-semibold num-value text-[#6D28D9] dark:text-[#A78BFA]">
                {formatMoney(totals.zeuPendingPortfolioTotal, hideValues)}
              </span>
            </div>
          )}
        </section>
      )}

      {/* "QUANTO PODEMOS COMPRAR ESTE MÊS" — Card Operacional Seguro (Visível ao Secundário/Evandro sem vazar receita/lucro, e ao Master) */}
      {(isSecundarioView || shoppbudProj.effectiveCeiling > 0) && (
        <section
          aria-label="Quanto podemos comprar este mês"
          className="bg-white dark:bg-[#141B29] border border-[#0057B8]/35 dark:border-[#3B82F6]/35 rounded-2xl p-4 sm:p-5 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Quanto podemos comprar este mês
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Orçamento de compras em {formatCompetenciaShort(selectedCompetencia)}
                {isMasterView && (
                  <span>
                    {' '}
                    · {shoppbudProj.isManualCeiling ? 'Teto definido pelo Master' : 'Sugestão automática'}
                  </span>
                )}
              </p>
            </div>
            {isMasterView && (
              <button
                type="button"
                onClick={() => onNavigateTab('fechamento')}
                className="text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
              >
                Ajustar teto
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
              <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Teto de compras
              </p>
              <p className="mt-1 text-lg font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {shoppbudProj.effectiveCeiling > 0
                  ? formatMoney(shoppbudProj.effectiveCeiling, hideValues)
                  : 'Não definido'}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
              <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Já usado no mês
              </p>
              <p className="mt-1 text-lg font-bold num-value text-[#B45309] dark:text-[#F59E0B]">
                {formatMoney(shoppbudProj.usedPurchasesThisMonth, hideValues)}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
              <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Saldo disponível
              </p>
              <p
                className={`mt-1 text-lg font-bold num-value ${
                  shoppbudProj.remainingToBuy >= 0
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              >
                {shoppbudProj.effectiveCeiling > 0
                  ? formatMoney(shoppbudProj.remainingToBuy, hideValues)
                  : '—'}
              </p>
            </div>
          </div>

          {shoppbudProj.effectiveCeiling > 0 && (
            <div className="h-2 w-full rounded-full bg-[#F4F6F8] dark:bg-[#0B0F17] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (shoppbudProj.usedPurchasesThisMonth / shoppbudProj.effectiveCeiling) * 100
                    )
                  )}%`,
                  backgroundColor:
                    shoppbudProj.remainingToBuy < 0
                      ? '#B91C1C'
                      : shoppbudProj.usedPurchasesThisMonth / shoppbudProj.effectiveCeiling >= 0.85
                        ? '#B45309'
                        : '#047857',
                }}
              />
            </div>
          )}

          {/* Próximos 3 meses comprometidos (sem vazar receita/lucro) */}
          <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
              Comprometido próximos 3 meses:
            </span>
            <div className="flex flex-wrap items-center gap-2 num-value">
              {shoppbudProj.next3MonthsCommitment.map((m) => (
                <span
                  key={m.competencia}
                  className="px-2 py-0.5 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  {formatCompetenciaShort(m.competencia)}: {formatMoney(m.total, hideValues)}
                </span>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 5 Separated Channel Cards: Atacadão, Inter, Cartão Evandro (Combustível + Esporádicas), Combustível avulso, Fixos/Boletos */}
      <section
        aria-label="Subtotais por cartão e categoria"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5"
      >
        <button
          type="button"
          onClick={() => onOpenConferenceWithFilter('Cartão Atacadão')}
          className="text-left bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 hover:border-[#059669] dark:hover:border-[#34D399] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#059669] dark:text-[#34D399]">
              Cartão Atacadão
            </span>
            <CreditCard className="w-4 h-4 text-[#059669] dark:text-[#34D399]" />
          </div>
          <p className="mt-2 text-xl font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
            {formatMoney(totals.atacadaoTotal, hideValues)}
          </p>
          <p className="mt-1.5 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
            Principal · Fecha {getCardCycle(db, 'Cartão Atacadão').closingDay}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onOpenConferenceWithFilter('Banco Inter')}
          className="text-left bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 hover:border-[#EA580C] dark:hover:border-[#FB923C] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#EA580C] dark:text-[#FB923C]">
              Banco Inter
            </span>
            <CreditCard className="w-4 h-4 text-[#EA580C] dark:text-[#FB923C]" />
          </div>
          <p className="mt-2 text-xl font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
            {formatMoney(totals.interTotal, hideValues)}
          </p>
          <p className="mt-1.5 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
            Principal · Fecha {getCardCycle(db, 'Banco Inter').closingDay}
          </p>
        </button>

        {/* Cartão Evandro: Separate subtotal with explicit Combustível + Esporádicas split */}
        <button
          type="button"
          onClick={() => onOpenConferenceWithFilter('Cartão Evandro')}
          className="text-left bg-white dark:bg-[#141B29] border border-[#0284C7]/45 dark:border-[#38BDF8]/45 rounded-2xl p-4 hover:border-[#0284C7] dark:hover:border-[#38BDF8] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">
              Cartão Evandro
            </span>
            <CreditCard className="w-4 h-4 text-[#0284C7] dark:text-[#38BDF8]" />
          </div>
          <p className="mt-2 text-xl font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
            {formatMoney(totals.evandroCardTotal, hideValues)}
          </p>
          <div className="mt-1.5 space-y-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
            <div className="flex items-center justify-between gap-1">
              <span>Combustível</span>
              <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totals.evandroFuelTotal, hideValues)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-1">
              <span>Esporádicas</span>
              <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totals.evandroSporadicTotal, hideValues)}
              </span>
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenConferenceWithFilter('Combustível')}
          className="text-left bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 hover:border-[#6D28D9] dark:hover:border-[#A78BFA] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#6D28D9] dark:text-[#A78BFA]">
              Combustível
            </span>
            <Fuel className="w-4 h-4 text-[#6D28D9] dark:text-[#A78BFA]" />
          </div>
          <p className="mt-2 text-xl font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
            {formatMoney(totals.combustivelTotal, hideValues)}
          </p>
          <p className="mt-1.5 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
            {totals.evandroFuelTotal > 0
              ? `Avulso · Geral: ${formatMoney(totals.allFuelTotal, hideValues)}`
              : 'Pix / Débito / Dinheiro'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onOpenConferenceWithFilter('Fixos/Boletos/Pix')}
          className="text-left bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 hover:border-[#6D28D9] dark:hover:border-[#A78BFA] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#6D28D9] dark:text-[#A78BFA]">
              Fixos / Boletos
            </span>
            <Receipt className="w-4 h-4 text-[#6D28D9] dark:text-[#A78BFA]" />
          </div>
          <p className="mt-2 text-xl font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
            {formatMoney(totals.fixosOutrosTotal, hideValues)}
          </p>
          <p className="mt-1.5 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
            Pago no mês: {formatMoney(visibleTotalPago, hideValues)}
          </p>
        </button>
      </section>

      {/* Master-ONLY: Fechamento do Mês Action Card (ZERO anticipated pro-labore shown outside closing modal) */}
      {isMasterView && (
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#3B82F6] flex items-center justify-center shrink-0">
              <Calculator className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Fechamento do Mês (Conciliação, Simulador e Apuração)
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5 leading-relaxed">
                {savedClosing
                  ? `Status: ${savedClosing.status} · Vendas de ${formatCompetenciaShort(savedClosing.salesCompetencia || totals.salesCompetencia)} · Retenção ${savedClosing.franchiseCostPct.toFixed(1).replace('.', ',')}% (${formatMoney(savedClosing.franchiseCostBRL, hideValues)}).`
                  : `Vincule as vendas de ${formatCompetenciaShort(totals.salesCompetencia)}, simule ajustes e apure Zeu e Evandro somente ao fechar o mês.`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateTab('fechamento')}
              className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold whitespace-nowrap transition-colors"
            >
              {savedClosing ? 'Receitas & Fechamento' : 'Abrir Receitas & Fechamento'}
            </button>
          </div>
        </section>
      )}

      {/* 3 to 6-Month Forward Commitment Projection + Acumulado + Folga Estimada por Cartão */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Projeção dos próximos {projectionMonths} meses & Dívida Acumulada
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Parcelas futuras dos cartões + despesas fixas com soma acumulada progressiva
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex p-0.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
              {([3, 6] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setProjectionMonths(n)}
                  className={`px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-bold transition-colors ${
                    projectionMonths === n
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                      : 'text-[#475569] dark:text-[#94A3B8]'
                  }`}
                >
                  {n} meses
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('lancar')}
              className="text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline hidden sm:inline"
            >
              + Lançar
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {forwardProjection.map((month) => (
            <button
              key={month.competencia}
              type="button"
              onClick={() => onChangeCompetencia(month.competencia)}
              className="text-left p-4 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] hover:border-[#0057B8] dark:hover:border-[#3B82F6] transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] uppercase">
                  {formatCompetenciaShort(month.competencia)}
                </span>
                <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                  {month.itemCount} lanç.
                </span>
              </div>
              <p className="mt-2 text-xl font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(month.projectedTotal, hideValues)}
              </p>
              <p className="mt-1 text-[11px] font-semibold num-value text-[#0057B8] dark:text-[#3B82F6]">
                Acumulado: {formatMoney(month.accumulatedTotal, hideValues)}
              </p>
              <div className="mt-2.5 pt-2.5 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1 text-xs num-value text-[#475569] dark:text-[#94A3B8]">
                <div className="flex justify-between">
                  <span className="text-[#059669] dark:text-[#34D399]">Atacadão</span>
                  <span>{formatMoney(month.atacadaoTotal, hideValues)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#EA580C] dark:text-[#FB923C]">Inter</span>
                  <span>{formatMoney(month.interTotal, hideValues)}</span>
                </div>
                {month.evandroCardTotal > 0 && (
                  <div className="flex justify-between">
                    <span className="text-[#0284C7] dark:text-[#38BDF8]">Cartão Evandro</span>
                    <span>{formatMoney(month.evandroCardTotal, hideValues)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-[#6D28D9] dark:text-[#A78BFA]">Fixos / Outros</span>
                  <span>
                    {formatMoney(
                      month.fixosOutrosTotal +
                        month.combustivelTotal +
                        (isSecundarioView ? 0 : month.zeuMonitoringFixed),
                      hideValues
                    )}
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>

        {/* Folga estimada por cartão (Limite − Compromissos em aberto) */}
        {cardHeadroomList.length > 0 && (
          <div className="pt-4 border-t border-[#E2E8F0] dark:border-[#243044] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                Folga estimada por cartão (Limite − Compromissos)
              </h3>
              <span className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Parcelas atuais + futuras em aberto
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {cardHeadroomList.map((info) => {
                const isOver = info.headroom < 0;
                const isTight = !isOver && info.usagePct >= 80;
                return (
                  <div
                    key={info.card.id}
                    className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {info.card.name}
                      </span>
                      <span className="text-[10px] font-semibold num-value text-[#475569] dark:text-[#94A3B8]">
                        {info.usagePct}% usado
                      </span>
                    </div>
                    <p
                      className={`text-base font-bold num-value ${
                        isOver
                          ? 'text-[#B91C1C] dark:text-[#EF4444]'
                          : isTight
                            ? 'text-[#B45309] dark:text-[#F59E0B]'
                            : 'text-[#047857] dark:text-[#10B981]'
                      }`}
                    >
                      {formatMoney(info.headroom, hideValues)}
                    </p>
                    <div className="flex items-center justify-between text-[11px] num-value text-[#475569] dark:text-[#94A3B8]">
                      <span>Limite: {formatMoney(info.limit, hideValues)}</span>
                      <span>Compr.: {formatMoney(info.totalCommitted, hideValues)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
