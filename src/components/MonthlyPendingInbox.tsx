import { useMemo } from 'react';
import {
  ArrowRight,
  CalendarClock,
  CheckCheck,
  CreditCard,
  Inbox,
  Landmark,
  Receipt,
} from 'lucide-react';
import type {
  LocalFinanceDB,
  MainTab,
  OfficialPaymentFilter,
} from '../types/finance';
import {
  classifyTransactionFlow,
  getDueDateAlertTier,
  getEffectiveTransactionsForCompetencia,
  getInterTransfersForCompetencia,
  isCycleLocked,
} from '../storage/localDb';
import {
  formatCompetenciaShort,
  formatMoney,
  getTodayISO,
} from '../utils/format';

interface MonthlyPendingInboxProps {
  db: LocalFinanceDB;
  selectedCompetencia: string;
  hideValues: boolean;
  onConfirmInterTransfer: (transferId: string) => void;
  onNavigate: (tab: MainTab, paymentFilter?: OfficialPaymentFilter) => void;
  onOpenInvoiceConference?: () => void;
  onFilterDueBoletos?: () => void;
}

export function MonthlyPendingInbox({
  db,
  selectedCompetencia,
  hideValues,
  onConfirmInterTransfer,
  onNavigate,
  onOpenInvoiceConference,
  onFilterDueBoletos,
}: MonthlyPendingInboxProps) {
  const locked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const summary = useMemo(() => {
    if (locked) {
      return {
        pendingTransfers: [],
        pendingTransfersTotal: 0,
        openBillsCount: 0,
        overdueOrTodayBillsCount: 0,
        dueSoonBillsCount: 0,
        dueAlertTotal: 0,
        openBillsTotal: 0,
        unverifiedCardsCount: 0,
        unverifiedCardItemsCount: 0,
        unverifiedCardsTotal: 0,
        totalPendingBuckets: 0,
      };
    }

    const today = getTodayISO();
    const pendingTransfers = getInterTransfersForCompetencia(db, selectedCompetencia).filter(
      (t) => t.status === 'pendente'
    );
    const pendingTransfersTotal = Number(
      pendingTransfers
        .reduce(
          (acc, t) =>
            acc + (t.origin === 'Zeu -> Inter' ? t.grossAmount * 0.8 : t.grossAmount),
          0
        )
        .toFixed(2)
    );

    const effectiveTxs = getEffectiveTransactionsForCompetencia(db, selectedCompetencia).filter(
      (tx) => !classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida
    );

    let openBillsCount = 0;
    let overdueOrTodayBillsCount = 0;
    let dueSoonBillsCount = 0;
    let dueAlertTotal = 0;
    let openBillsTotal = 0;

    const unverifiedCards = new Set<string>();
    let unverifiedCardItemsCount = 0;
    let unverifiedCardsTotal = 0;

    for (const tx of effectiveTxs) {
      if (tx.checked) continue;
      const isCard = tx.kind === 'cartao' || Boolean(tx.cardName);
      if (isCard) {
        unverifiedCards.add(tx.cardName || 'Cartão');
        unverifiedCardItemsCount += 1;
        unverifiedCardsTotal += tx.amount;
      } else {
        openBillsCount += 1;
        openBillsTotal += tx.amount;
        const dueTier = getDueDateAlertTier(tx.dueDate || tx.purchaseDate, false, today);
        if (dueTier.tier === 'vencido' || dueTier.tier === 'hoje') {
          overdueOrTodayBillsCount += 1;
          dueAlertTotal += tx.amount;
        } else if (dueTier.tier === 'd2' || dueTier.tier === 'd5') {
          dueSoonBillsCount += 1;
          dueAlertTotal += tx.amount;
        }
      }
    }

    const totalPendingBuckets =
      (pendingTransfers.length > 0 ? 1 : 0) +
      (openBillsCount > 0 ? 1 : 0) +
      (unverifiedCardItemsCount > 0 ? 1 : 0);

    return {
      pendingTransfers,
      pendingTransfersTotal,
      openBillsCount,
      overdueOrTodayBillsCount,
      dueSoonBillsCount,
      dueAlertTotal: Number(dueAlertTotal.toFixed(2)),
      openBillsTotal: Number(openBillsTotal.toFixed(2)),
      unverifiedCardsCount: unverifiedCards.size,
      unverifiedCardItemsCount,
      unverifiedCardsTotal: Number(unverifiedCardsTotal.toFixed(2)),
      totalPendingBuckets,
    };
  }, [db, selectedCompetencia, locked]);

  if (locked || summary.totalPendingBuckets === 0) {
    return null;
  }

  const totalDueAlertCount = summary.overdueOrTodayBillsCount + summary.dueSoonBillsCount;

  const handleConfirmAllPendingTransfers = () => {
    for (const trf of summary.pendingTransfers) {
      onConfirmInterTransfer(trf.id);
    }
  };

  return (
    <section
      aria-label="Inbox de pendências do mês"
      className="print:hidden relative z-20 pointer-events-auto mb-4 rounded-2xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] px-3.5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0 text-xs">
        <span className="inline-flex items-center gap-1.5 font-extrabold text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
          <Inbox className="w-4 h-4 text-[#0057B8] dark:text-[#60A5FA]" />
          <span>Pendências · {formatCompetenciaShort(selectedCompetencia)}:</span>
        </span>

        {summary.pendingTransfers.length > 0 && (
          <span className="inline-flex items-center gap-1 font-semibold text-[#B45309] dark:text-[#FCD34D]">
            <Landmark className="w-3.5 h-3.5 shrink-0" />
            <span>
              {summary.pendingTransfers.length}{' '}
              {summary.pendingTransfers.length === 1 ? 'entrada pendente' : 'entradas pendentes'} (
              <strong className="num-value">
                {formatMoney(summary.pendingTransfersTotal, hideValues)}
              </strong>
              )
            </span>
          </span>
        )}

        {totalDueAlertCount > 0 && (
          <span
            className={`inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded-lg border ${
              summary.overdueOrTodayBillsCount > 0
                ? 'bg-[#FEE2E2]/70 dark:bg-[#EF4444]/15 border-[#B91C1C]/35 text-[#B91C1C] dark:text-[#FCA5A5]'
                : 'bg-[#E0F2FE]/70 dark:bg-[#0284C7]/15 border-[#0284C7]/35 text-[#0369A1] dark:text-[#7DD3FC]'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5 shrink-0" />
            <span>
              {summary.overdueOrTodayBillsCount > 0
                ? `${summary.overdueOrTodayBillsCount} venc./hoje`
                : ''}
              {summary.overdueOrTodayBillsCount > 0 && summary.dueSoonBillsCount > 0 ? ' · ' : ''}
              {summary.dueSoonBillsCount > 0
                ? `${summary.dueSoonBillsCount} a vencer (D-5)`
                : ''}{' '}
              (
              <strong className="num-value">
                {formatMoney(summary.dueAlertTotal, hideValues)}
              </strong>
              )
            </span>
          </span>
        )}

        {summary.openBillsCount > 0 && (
          <span className="inline-flex items-center gap-1 font-semibold text-[#334155] dark:text-[#CBD5E1]">
            <Receipt className="w-3.5 h-3.5 shrink-0" />
            <span>
              {summary.openBillsCount}{' '}
              {summary.openBillsCount === 1 ? 'conta em aberto' : 'contas em aberto'} (
              <strong className="num-value">
                {formatMoney(summary.openBillsTotal, hideValues)}
              </strong>
              )
            </span>
          </span>
        )}

        {summary.unverifiedCardItemsCount > 0 && (
          <span className="inline-flex items-center gap-1 font-semibold text-[#0057B8] dark:text-[#60A5FA]">
            <CreditCard className="w-3.5 h-3.5 shrink-0" />
            <span>
              {summary.unverifiedCardsCount}{' '}
              {summary.unverifiedCardsCount === 1 ? 'cartão' : 'cartões'} sem conferência (
              {summary.unverifiedCardItemsCount}{' '}
              {summary.unverifiedCardItemsCount === 1 ? 'item' : 'itens'} ·{' '}
              <strong className="num-value">
                {formatMoney(summary.unverifiedCardsTotal, hideValues)}
              </strong>
              )
            </span>
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {summary.pendingTransfers.length > 0 && (
          <button
            type="button"
            onClick={handleConfirmAllPendingTransfers}
            className="min-h-[32px] px-2.5 rounded-lg bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
            title="Confirmar entradas pendentes no Inter em 1 clique"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>
              Confirmar {summary.pendingTransfers.length === 1 ? 'entrada' : 'entradas'}
            </span>
          </button>
        )}

        {totalDueAlertCount > 0 && (
          <button
            type="button"
            onClick={() => {
              if (onFilterDueBoletos) {
                onFilterDueBoletos();
              } else {
                onNavigate('compras_custos', 'Boletos e Pix');
              }
            }}
            className={`min-h-[32px] px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
              summary.overdueOrTodayBillsCount > 0
                ? 'border-[#B91C1C]/40 bg-[#FEE2E2]/65 dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5] hover:border-[#B91C1C]'
                : 'border-[#0284C7]/40 bg-[#E0F2FE]/65 dark:bg-[#0284C7]/15 text-[#0369A1] dark:text-[#7DD3FC] hover:border-[#0284C7]'
            }`}
          >
            <span>Filtrar vencimentos</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        )}

        {summary.openBillsCount > 0 && totalDueAlertCount === 0 && (
          <button
            type="button"
            onClick={() => onNavigate('compras_custos', 'Boletos e Pix')}
            className="min-h-[32px] px-2.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0057B8] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
          >
            <span>Resolver Fixas/Pix</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        )}

        {summary.unverifiedCardItemsCount > 0 && (
          <button
            type="button"
            onClick={() => {
              if (onOpenInvoiceConference) {
                onOpenInvoiceConference();
              } else {
                onNavigate('compras_custos', 'Todos');
              }
            }}
            className="min-h-[32px] px-2.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#0057B8] dark:text-[#60A5FA] hover:border-[#0057B8] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <span>Conferir Faturas</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        )}
      </div>
    </section>
  );
}
