import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CreditCard,
} from 'lucide-react';
import type {
  LocalFinanceDB,
  OfficialPaymentFilter,
} from '../types/finance';
import {
  classifyTransactionFlow,
  getActiveCards,
  getEffectiveTransactionsForCompetencia,
  isPartnerAdvanceTransaction,
  looksLikeConsolidatedInvoiceTx,
} from '../storage/localDb';
import { formatMoney } from '../utils/format';

interface CycleCardsStripProps {
  db: LocalFinanceDB;
  selectedCompetencia: string;
  selectedPaymentFilter: OfficialPaymentFilter;
  onSelectCardFilter: (filter: OfficialPaymentFilter) => void;
  hideValues: boolean;
  isMaster: boolean;
  onOpenInvoiceConference?: (cardName?: string) => void;
}

export function CycleCardsStrip({
  db,
  selectedCompetencia,
  selectedPaymentFilter,
  onSelectCardFilter,
  hideValues,
  isMaster,
  onOpenInvoiceConference,
}: CycleCardsStripProps) {
  const activeCards = useMemo(() => getActiveCards(db), [db]);

  const {
    cardTotals,
    allCardsTotal,
    allCardsCount,
    evandroAdvancesOnCard,
    inCostUnpaidCount,
    inCostUnpaidTotal,
    hasMaskedPaymentReading,
    reconciliationByCard,
    totalResumenDivergenceBRL,
    divergentCardsCount,
  } = useMemo(() => {
    const allMonth = getEffectiveTransactionsForCompetencia(db, selectedCompetencia).filter(
      (tx) => (tx.kind === 'cartao' || Boolean(tx.cardName)) && !tx.linkedInvoiceId
    );
    const map = new Map<
      string,
      {
        total: number;
        paid: number;
        count: number;
        unpaidCount: number;
        inCostUnpaidCount: number;
        inCostUnpaidTotal: number;
        hasConsolidatedInvoice: boolean;
        hasPaidConsolidatedInvoice: boolean;
      }
    >();
    for (const card of activeCards) {
      map.set(card.name, {
        total: 0,
        paid: 0,
        count: 0,
        unpaidCount: 0,
        inCostUnpaidCount: 0,
        inCostUnpaidTotal: 0,
        hasConsolidatedInvoice: false,
        hasPaidConsolidatedInvoice: false,
      });
    }

    let totalSum = 0;
    let totalCount = 0;
    let evandroAdv = 0;
    let globalInCostUnpaidCount = 0;
    let globalInCostUnpaidTotal = 0;

    for (const tx of allMonth) {
      if (isPartnerAdvanceTransaction(tx)) {
        if (tx.cardName === 'Cartão Evandro') {
          evandroAdv = Number((evandroAdv + tx.amount).toFixed(2));
        }
        continue;
      }
      const key = tx.cardName || 'Cartão Atacadão';
      const cur = map.get(key) || {
        total: 0,
        paid: 0,
        count: 0,
        unpaidCount: 0,
        inCostUnpaidCount: 0,
        inCostUnpaidTotal: 0,
        hasConsolidatedInvoice: false,
        hasPaidConsolidatedInvoice: false,
      };
      const isNaoSaida = classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida;
      const isInCost = !tx.excludedFromMonthCost && !isNaoSaida;
      const isConsolidated = looksLikeConsolidatedInvoiceTx(tx);

      cur.total = Number((cur.total + tx.amount).toFixed(2));
      if (tx.checked) {
        cur.paid = Number((cur.paid + (tx.paidAmount || tx.amount)).toFixed(2));
      } else {
        cur.unpaidCount += 1;
        if (isInCost) {
          cur.inCostUnpaidCount += 1;
          cur.inCostUnpaidTotal = Number((cur.inCostUnpaidTotal + tx.amount).toFixed(2));
          globalInCostUnpaidCount += 1;
          globalInCostUnpaidTotal = Number((globalInCostUnpaidTotal + tx.amount).toFixed(2));
        }
      }
      if (isConsolidated) {
        cur.hasConsolidatedInvoice = true;
        if (tx.checked) cur.hasPaidConsolidatedInvoice = true;
      }
      cur.count += 1;
      map.set(key, cur);

      totalSum = Number((totalSum + tx.amount).toFixed(2));
      totalCount += 1;
    }

    // Check if any card mixes a paid consolidated invoice with unpaid "No custo" items or has open "No custo" items
    let masked = false;
    for (const stat of map.values()) {
      if (stat.hasPaidConsolidatedInvoice && stat.inCostUnpaidCount > 0) {
        masked = true;
      }
    }

    // Official Resumo divergence (> R$ 0.01)
    const recs = db.invoiceReconciliationByCycle?.[selectedCompetencia] || [];
    const recMap = new Map<string, { diffBRL: number; resumoTotalBRL: number }>();
    let divTotal = 0;
    let divCards = 0;
    for (const r of recs) {
      recMap.set(r.cardName, { diffBRL: r.diffBRL, resumoTotalBRL: r.resumoTotalBRL });
      if (Math.abs(r.diffBRL) > 0.01) {
        divTotal = Number((divTotal + r.diffBRL).toFixed(2));
        divCards += 1;
      }
    }

    return {
      cardTotals: map,
      allCardsTotal: totalSum,
      allCardsCount: totalCount,
      evandroAdvancesOnCard: evandroAdv,
      inCostUnpaidCount: globalInCostUnpaidCount,
      inCostUnpaidTotal: globalInCostUnpaidTotal,
      hasMaskedPaymentReading: masked,
      reconciliationByCard: recMap,
      totalResumenDivergenceBRL: divTotal,
      divergentCardsCount: divCards,
    };
  }, [db, selectedCompetencia, activeCards]);

  return (
    <section aria-label="Resumo dos cartões no ciclo" className="space-y-2.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {activeCards.slice(0, 3).map((card) => {
          const stat = cardTotals.get(card.name) || {
            total: 0,
            paid: 0,
            count: 0,
            unpaidCount: 0,
            inCostUnpaidCount: 0,
            inCostUnpaidTotal: 0,
            hasConsolidatedInvoice: false,
            hasPaidConsolidatedInvoice: false,
          };
          const active = selectedPaymentFilter === card.name;
          const isEvandro = card.name === 'Cartão Evandro';
          const rec = reconciliationByCard.get(card.name);
          const hasDivergence = Boolean(rec && Math.abs(rec.diffBRL) > 0.01);
          const dotColor =
            card.name === 'Cartão Atacadão'
              ? 'bg-[#059669] dark:bg-[#34D399]'
              : card.name === 'Banco Inter'
                ? 'bg-[#D97706] dark:bg-[#FB923C]'
                : 'bg-[#0284C7] dark:bg-[#38BDF8]';

          return (
            <button
              key={card.id}
              type="button"
              onClick={() =>
                onSelectCardFilter(active ? 'Todos' : (card.name as OfficialPaymentFilter))
              }
              className={`text-left bg-white dark:bg-[#1E293B] border rounded-2xl p-3.5 transition-colors flex flex-col justify-between ${
                active
                  ? 'border-[#2563EB] dark:border-[#60A5FA] bg-[#EFF6FF]/65 dark:bg-[#1E3A5F]/55 ring-1 ring-[#2563EB]/25'
                  : 'border-[#E2E8F0] dark:border-[#2A384C] hover:border-[#94A3B8] dark:hover:border-[#475569]'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                    <span className="truncate">{card.name}</span>
                  </span>
                  <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] shrink-0">
                    Fecha dia {card.closingDay}
                  </span>
                </div>
                <p className="text-xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-1">
                  {formatMoney(stat.total, hideValues)}
                </p>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>
                    {stat.count} lançamento(s) · Vence dia {card.dueDay}
                  </span>
                  {stat.inCostUnpaidCount > 0 && (
                    <span className="text-[10px] font-bold text-[#B45309] dark:text-[#FCD34D]">
                      · {stat.inCostUnpaidCount} em aberto
                    </span>
                  )}
                </p>
              </div>

              {hasDivergence && rec && (
                <p className="mt-2 pt-1.5 border-t border-[#E2E8F0] dark:border-[#2A384C] text-[10px] font-bold text-[#B45309] dark:text-[#FCD34D] flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    Divergência Resumo: {rec.diffBRL > 0 ? '+' : ''}
                    {formatMoney(rec.diffBRL, hideValues)}
                  </span>
                </p>
              )}

              {isEvandro && (
                <p className="mt-2 pt-1.5 border-t border-[#E2E8F0] dark:border-[#2A384C] text-[10px] leading-snug text-[#92400E] dark:text-[#FCD34D]">
                  Adiantamentos/acertos de sócio ficam fora do Custo Operacional antes do 70/30
                  {evandroAdvancesOnCard > 0
                    ? ` (à parte: ${formatMoney(evandroAdvancesOnCard, hideValues)})`
                    : ''}
                  .
                </p>
              )}
            </button>
          );
        })}

        {/* Final Card/Pill: Total Cartões + Official Resumo Divergence (> R$ 0.01) */}
        <div
          className={`bg-[#F1F5F9]/90 dark:bg-[#1E293B] border rounded-2xl p-3.5 transition-colors flex flex-col justify-between ${
            selectedPaymentFilter === 'Todos'
              ? 'border-[#2563EB]/60 dark:border-[#60A5FA]/65 ring-1 ring-[#2563EB]/20'
              : 'border-[#CBD5E1] dark:border-[#2A384C]'
          }`}
        >
          <button
            type="button"
            onClick={() => onSelectCardFilter('Todos')}
            className="text-left w-full"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#1E3A8A] dark:text-[#DBEAFE]">
                <CreditCard className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
                <span>Total Cartões</span>
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-white/85 dark:bg-[#0F172A] text-[#334155] dark:text-[#CBD5E1] border border-[#CBD5E1] dark:border-[#334155]">
                Ciclo
              </span>
            </div>
            <p className="text-xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-1">
              {formatMoney(allCardsTotal, hideValues)}
            </p>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
              {allCardsCount} item(ns) somados nos cartões
            </p>
          </button>

          <div className="mt-2 pt-1.5 border-t border-[#CBD5E1]/70 dark:border-[#2A384C] flex items-center justify-between gap-1.5">
            {divergentCardsCount > 0 ? (
              <button
                type="button"
                onClick={() => onOpenInvoiceConference?.()}
                className="text-[10px] font-bold text-[#B45309] dark:text-[#FCD34D] hover:underline inline-flex items-center gap-1 text-left"
              >
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span>
                  Divergência Resumo ({divergentCardsCount}):{' '}
                  {totalResumenDivergenceBRL > 0 ? '+' : ''}
                  {formatMoney(totalResumenDivergenceBRL, hideValues)}
                </span>
              </button>
            ) : (
              <span className="text-[10px] font-semibold text-[#047857] dark:text-[#34D399] inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span>Resumo oficial conciliado</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Highlighted Alert for "No custo" items that impact or mask payment reading */}
      {isMaster && (inCostUnpaidCount > 0 || divergentCardsCount > 0) && (
        <div className="rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A]/85 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0 text-[#334155] dark:text-[#CBD5E1]">
            <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] dark:text-[#F59E0B] shrink-0" />
            <span className="truncate">
              {inCostUnpaidCount > 0 ? (
                <>
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    {inCostUnpaidCount} item(ns) &ldquo;No custo&rdquo; em aberto (
                    <span className="num-value">
                      {formatMoney(inCostUnpaidTotal, hideValues)}
                    </span>
                    )
                  </strong>
                  {hasMaskedPaymentReading
                    ? ' — atenção: existem itens em aberto junto a fatura marcada como paga; confira para não mascarar a leitura de pagamento.'
                    : ' impactando o custo do ciclo sem marcação de Pago.'}
                </>
              ) : (
                <>
                  Divergência acima de R$ 0,01 detectada entre os lançamentos dos cartões e o Resumo oficial.
                </>
              )}
            </span>
          </div>
          {onOpenInvoiceConference && (
            <button
              type="button"
              onClick={() =>
                onOpenInvoiceConference(
                  selectedPaymentFilter !== 'Todos' && selectedPaymentFilter !== 'Boletos e Pix'
                    ? selectedPaymentFilter
                    : undefined
                )
              }
              className="min-h-[30px] px-2.5 rounded-lg bg-[#EFF6FF] dark:bg-[#1E3A5F] border border-[#2563EB]/30 text-[#1D4ED8] dark:text-[#93C5FD] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:bg-[#DBEAFE] dark:hover:bg-[#1E3A5F]/80 transition-colors"
            >
              <span>Conferir Faturas</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
