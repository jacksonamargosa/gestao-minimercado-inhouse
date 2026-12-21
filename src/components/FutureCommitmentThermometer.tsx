import { useMemo } from 'react';
import { CalendarClock, Flame } from 'lucide-react';
import type { LocalFinanceDB } from '../types/finance';
import {
  computeRestockCeilingSummary,
  getConsolidatedHistoricalSeries,
} from '../storage/localDb';
import { addMonthsToCompetencia, formatCompetenciaShort, formatMoney } from '../utils/format';

interface FutureCommitmentThermometerProps {
  db: LocalFinanceDB;
  selectedCompetencia: string;
  hideValues: boolean;
  onSelectCompetencia: (comp: string) => void;
}

interface FutureMonthSlot {
  competencia: string;
  label: string;
  totalCommitted: number;
  installmentCount: number;
  pctOfBaseline: number;
  level: 'leve' | 'moderado' | 'alto';
  byCard: Array<{ card: string; amount: number }>;
}

export function FutureCommitmentThermometer({
  db,
  selectedCompetencia,
  hideValues,
  onSelectCompetencia,
}: FutureCommitmentThermometerProps) {
  const { slots, baselineAmount, baselineLabel, total3Months } = useMemo(() => {
    const restock = computeRestockCeilingSummary(db, selectedCompetencia);
    const series = getConsolidatedHistoricalSeries(db);
    const recentWithEntries = series
      .filter((p) => p.competencia <= selectedCompetencia && p.entradasInter > 0)
      .slice(-3);
    const avgEntradas =
      recentWithEntries.length > 0
        ? recentWithEntries.reduce((acc, p) => acc + p.entradasInter, 0) /
          recentWithEntries.length
        : 0;

    // Reference baseline for thermometer %: active restock ceiling, or 55% of recent avg inflows, or current card total
    const currentCardTotal = db.transactions
      .filter(
        (tx) =>
          tx.competencia === selectedCompetencia &&
          (tx.kind === 'cartao' || Boolean(tx.cardName))
      )
      .reduce((acc, tx) => acc + tx.amount, 0);

    let baseline = 0;
    let label = 'base estimada';
    if (restock.hasActiveCeiling && restock.tetoAtivo > 0) {
      baseline = restock.tetoAtivo;
      label = 'teto de reposição';
    } else if (avgEntradas > 0) {
      baseline = Number((avgEntradas * 0.55).toFixed(2));
      label = '55% da média de entradas (3m)';
    } else if (currentCardTotal > 0) {
      baseline = currentCardTotal;
      label = 'faturas do ciclo atual';
    }

    const months = [1, 2, 3].map((offset) =>
      addMonthsToCompetencia(selectedCompetencia, offset)
    );

    const builtSlots: FutureMonthSlot[] = months.map((comp) => {
      const cardTxs = db.transactions.filter(
        (tx) =>
          tx.competencia === comp &&
          (tx.kind === 'cartao' || Boolean(tx.cardName)) &&
          !tx.linkedInvoiceId
      );
      const totalCommitted = Number(
        cardTxs.reduce((acc, tx) => acc + tx.amount, 0).toFixed(2)
      );
      const cardMap = new Map<string, number>();
      for (const tx of cardTxs) {
        const cn = tx.cardName || 'Cartão';
        cardMap.set(cn, Number(((cardMap.get(cn) || 0) + tx.amount).toFixed(2)));
      }
      const byCard = Array.from(cardMap.entries())
        .map(([card, amount]) => ({ card, amount }))
        .sort((a, b) => b.amount - a.amount);

      const pct =
        baseline > 0 ? Math.min(150, Math.round((totalCommitted / baseline) * 100)) : 0;
      const level: FutureMonthSlot['level'] =
        pct >= 80 ? 'alto' : pct >= 50 ? 'moderado' : 'leve';

      return {
        competencia: comp,
        label: formatCompetenciaShort(comp),
        totalCommitted,
        installmentCount: cardTxs.length,
        pctOfBaseline: pct,
        level,
        byCard,
      };
    });

    const total3m = Number(
      builtSlots.reduce((acc, s) => acc + s.totalCommitted, 0).toFixed(2)
    );

    return {
      slots: builtSlots,
      baselineAmount: baseline,
      baselineLabel: label,
      total3Months: total3m,
    };
  }, [db, selectedCompetencia]);

  return (
    <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xs sm:text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
            <Flame className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B] shrink-0" />
            <span>Termômetro de Comprometimento (Próximos 3 Meses)</span>
          </h2>
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
            Parcelas 1/N já assumidas nos ciclos futuros · referência:{' '}
            <strong>
              {baselineAmount > 0
                ? `${formatMoney(baselineAmount, hideValues)} (${baselineLabel})`
                : 'aguardando base'}
            </strong>
          </p>
        </div>
        <div className="text-right">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] block">
            Total comprometido (3m)
          </span>
          <strong className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
            {formatMoney(total3Months, hideValues)}
          </strong>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {slots.map((slot) => {
          const barColor =
            slot.level === 'alto'
              ? 'bg-[#B91C1C] dark:bg-[#EF4444]'
              : slot.level === 'moderado'
                ? 'bg-[#B45309] dark:bg-[#F59E0B]'
                : 'bg-[#047857] dark:bg-[#10B981]';
          const badgeTone =
            slot.level === 'alto'
              ? 'bg-[#FEF2F2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5]'
              : slot.level === 'moderado'
                ? 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D]'
                : 'bg-[#047857]/10 dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]';
          const levelLabel =
            slot.totalCommitted === 0
              ? 'Livre'
              : slot.level === 'alto'
                ? 'Pesado'
                : slot.level === 'moderado'
                  ? 'Atenção'
                  : 'Confortável';

          return (
            <button
              key={slot.competencia}
              type="button"
              onClick={() => onSelectCompetencia(slot.competencia)}
              className="text-left rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] hover:border-[#0057B8]/45 dark:hover:border-[#3B82F6]/45 p-3 space-y-2 transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[#0F172A] dark:text-[#F8FAFC] inline-flex items-center gap-1">
                  <CalendarClock className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#3B82F6]" />
                  <span>{slot.label}</span>
                </span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${badgeTone}`}>
                  {levelLabel}
                  {baselineAmount > 0 && slot.totalCommitted > 0
                    ? ` · ${hideValues ? '••%' : `${slot.pctOfBaseline}%`}`
                    : ''}
                </span>
              </div>

              <div>
                <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(slot.totalCommitted, hideValues)}
                </p>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  {slot.installmentCount === 0
                    ? 'Nenhuma parcela projetada'
                    : `${slot.installmentCount} parcela(s) em previsão`}
                </p>
              </div>

              <div className="h-2 w-full rounded-full bg-[#E2E8F0] dark:bg-[#1E293B] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${barColor}`}
                  style={{
                    width: `${
                      slot.totalCommitted === 0
                        ? 0
                        : Math.max(6, Math.min(100, slot.pctOfBaseline))
                    }%`,
                  }}
                />
              </div>

              {slot.byCard.length > 0 && (
                <p className="text-[10px] text-[#64748B] dark:text-[#94A3B8] truncate">
                  {slot.byCard
                    .slice(0, 2)
                    .map(
                      (c) =>
                        `${c.card.replace('Cartão ', '').replace('Banco ', '')}: ${formatMoney(c.amount, hideValues)}`
                    )
                    .join(' · ')}
                </p>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
