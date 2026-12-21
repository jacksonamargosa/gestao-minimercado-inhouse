import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CreditCard,
  Layers,
  Repeat,
  Search,
  X,
} from 'lucide-react';
import type {
  LocalFinanceDB,
  MainTab,
  OfficialPaymentFilter,
  TransactionOriginBadge,
} from '../types/finance';
import {
  getEffectiveTransactionsForCompetencia,
  getPaymentChannelLabel,
  getTransactionCategory,
  getTransactionOriginBadge,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getCurrentCompetencia,
} from '../utils/format';

export type GlobalSearchFilter = 'tudo' | 'entradas' | 'saidas' | 'parcelas' | 'recorrentes';

interface GlobalSearchResultItem {
  id: string;
  direction: 'entrada' | 'saida';
  competencia: string;
  date: string;
  description: string;
  channel: string;
  category: string;
  originBadge: TransactionOriginBadge | 'Entrada Inter';
  amount: number;
  isProjected: boolean;
  isLinkedToInvoice?: boolean;
  installmentLabel?: string;
  targetTab: MainTab;
  targetPaymentFilter?: OfficialPaymentFilter;
  searchableText: string;
}

interface GlobalFinanceSearchProps {
  db: LocalFinanceDB;
  hideValues: boolean;
  variant?: 'inline' | 'modal';
  open?: boolean;
  onClose?: () => void;
  onNavigateToResult: (
    competencia: string,
    tab: MainTab,
    paymentFilter?: OfficialPaymentFilter
  ) => void;
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function tryParseSearchAmount(raw: string): number | null {
  const trimmed = raw.trim().replace(/^r\$\s*/i, '');
  if (!/^[\d.,]+$/.test(trimmed)) return null;
  if (!/\d/.test(trimmed)) return null;
  let normalized = trimmed;
  if (normalized.includes(',') && normalized.includes('.')) {
    normalized = normalized.replace(/\./g, '').replace(',', '.');
  } else if (normalized.includes(',')) {
    normalized = normalized.replace(',', '.');
  }
  const num = Number.parseFloat(normalized);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function GlobalFinanceSearch({
  db,
  hideValues,
  variant = 'inline',
  open = true,
  onClose,
  onNavigateToResult,
}: GlobalFinanceSearchProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<GlobalSearchFilter>('tudo');
  const [isFocused, setIsFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (variant === 'modal' && open) {
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [variant, open]);

  // Build unified index of ALL inflows, outflows, closed invoices, k/N installments, and near-term projected recurring items
  const allItems = useMemo<GlobalSearchResultItem[]>(() => {
    const results: GlobalSearchResultItem[] = [];
    const seenTxIds = new Set<string>();

    // 1. All stored transactions across every cycle
    for (const tx of db.transactions) {
      seenTxIds.add(tx.id);
      const badge = getTransactionOriginBadge(tx);
      const channel = getPaymentChannelLabel(tx);
      const category = getTransactionCategory(tx);
      const isCard = tx.kind === 'cartao' || Boolean(tx.cardName);
      const instLabel =
        (tx.totalInstallments || 1) > 1
          ? `${tx.installmentNumber}/${tx.totalInstallments}`
          : undefined;
      const targetFilter: OfficialPaymentFilter = isCard
        ? ((tx.cardName as OfficialPaymentFilter) || 'Todos')
        : 'Boletos e Pix';

      const searchableText = normalizeText(
        [
          tx.description,
          channel,
          category,
          tx.subcategory || '',
          badge,
          tx.competencia,
          formatCompetenciaShort(tx.competencia),
          tx.note || '',
          tx.attachmentNote || '',
          instLabel || '',
          tx.isRecurring ? 'recorrente fixo mensal' : '',
          tx.projectedStatus === 'Previsto' ? 'projetado previsto' : 'realizado',
          tx.amount.toFixed(2).replace('.', ','),
          tx.amount.toFixed(2),
        ].join(' ')
      );

      results.push({
        id: tx.id,
        direction: 'saida',
        competencia: tx.competencia,
        date: tx.dueDate || tx.purchaseDate,
        description: tx.description,
        channel,
        category,
        originBadge: badge,
        amount: Number(tx.amount.toFixed(2)),
        isProjected: tx.projectedStatus === 'Previsto' && !tx.checked,
        isLinkedToInvoice: Boolean(tx.linkedInvoiceId),
        installmentLabel: instLabel,
        targetTab: 'compras_custos',
        targetPaymentFilter: targetFilter,
        searchableText,
      });
    }

    // 2. Virtual projected recurring bills for current month + next 3 months (not yet materialized)
    const baseComp = getCurrentCompetencia();
    const horizonComps = [0, 1, 2, 3].map((offset) => addMonthsToCompetencia(baseComp, offset));
    for (const comp of horizonComps) {
      const effective = getEffectiveTransactionsForCompetencia(db, comp);
      for (const tx of effective) {
        if (!tx.id.startsWith('VIRTUAL-') || seenTxIds.has(tx.id)) continue;
        seenTxIds.add(tx.id);
        const channel = getPaymentChannelLabel(tx);
        const category = getTransactionCategory(tx);
        const searchableText = normalizeText(
          [
            tx.description,
            channel,
            category,
            'Recorrente Herdado fixo mensal projetado previsto',
            tx.competencia,
            formatCompetenciaShort(tx.competencia),
            tx.note || '',
            tx.amount.toFixed(2).replace('.', ','),
            tx.amount.toFixed(2),
          ].join(' ')
        );
        results.push({
          id: tx.id,
          direction: 'saida',
          competencia: tx.competencia,
          date: tx.dueDate || tx.purchaseDate,
          description: tx.description,
          channel,
          category,
          originBadge: 'Recorrente Herdado',
          amount: Number(tx.amount.toFixed(2)),
          isProjected: true,
          targetTab: 'compras_custos',
          targetPaymentFilter: 'Boletos e Pix',
          searchableText,
        });
      }
    }

    // 3. All Inter inflows (Entradas) across every cycle
    for (const trf of db.interTransfers) {
      const val =
        trf.origin === 'Zeu -> Inter'
          ? Number((trf.grossAmount * 0.8).toFixed(2))
          : Number(trf.grossAmount.toFixed(2));
      const desc = trf.note?.trim() || trf.origin;
      const searchableText = normalizeText(
        [
          desc,
          trf.origin,
          'entrada receita inter',
          trf.status === 'pendente' ? 'pendente' : 'confirmado',
          trf.competencia,
          formatCompetenciaShort(trf.competencia),
          val.toFixed(2).replace('.', ','),
          val.toFixed(2),
          trf.grossAmount.toFixed(2).replace('.', ','),
        ].join(' ')
      );
      results.push({
        id: `TRF-${trf.id}`,
        direction: 'entrada',
        competencia: trf.competencia,
        date: trf.date,
        description: desc,
        channel: trf.origin,
        category: trf.status === 'pendente' ? 'Entrada Pendente' : 'Entrada Confirmada',
        originBadge: 'Entrada Inter',
        amount: val,
        isProjected: trf.status === 'pendente',
        targetTab: 'entradas',
        searchableText,
      });
    }

    return results.sort((a, b) => {
      const compCmp = b.competencia.localeCompare(a.competencia);
      if (compCmp !== 0) return compCmp;
      return b.date.localeCompare(a.date);
    });
  }, [db]);

  const { matched, totalEntradas, totalSaidas, totalFiltered } = useMemo(() => {
    const qRaw = query.trim();
    const qNorm = normalizeText(qRaw);
    const parsedNum = tryParseSearchAmount(qRaw);
    const tokens = qNorm.split(/\s+/).filter(Boolean);

    const list = allItems.filter((item) => {
      if (filter === 'entradas' && item.direction !== 'entrada') return false;
      if (filter === 'saidas' && item.direction !== 'saida') return false;
      if (filter === 'parcelas' && item.originBadge !== 'Parcela k/N') return false;
      if (filter === 'recorrentes' && item.originBadge !== 'Recorrente Herdado') return false;

      if (!qNorm) return true;

      // Exact or approximate amount match (±R$ 1.00 tolerance when searching a number)
      if (parsedNum !== null) {
        const isWholeQuery = !qRaw.includes(',') && !qRaw.includes('.');
        const diff = Math.abs(item.amount - parsedNum);
        if (diff <= (isWholeQuery ? 1.0 : 0.15)) return true;
        if (item.amount.toFixed(2).replace('.', ',').includes(qRaw.replace('.', ','))) return true;
      }

      return tokens.every((tk) => item.searchableText.includes(tk));
    });

    let ent = 0;
    let sai = 0;
    for (const item of list) {
      if (item.isLinkedToInvoice) continue;
      if (item.direction === 'entrada') ent += item.amount;
      else sai += item.amount;
    }

    const total =
      filter === 'entradas'
        ? ent
        : filter === 'saidas' || filter === 'parcelas' || filter === 'recorrentes'
          ? sai
          : ent + sai;

    return {
      matched: list,
      totalEntradas: Number(ent.toFixed(2)),
      totalSaidas: Number(sai.toFixed(2)),
      totalFiltered: Number(total.toFixed(2)),
    };
  }, [allItems, query, filter]);

  const showResultsPanel =
    variant === 'modal' || query.trim().length > 0 || filter !== 'tudo' || isFocused;

  const handleSelectItem = (item: GlobalSearchResultItem) => {
    onNavigateToResult(item.competencia, item.targetTab, item.targetPaymentFilter);
    if (variant === 'modal' && onClose) {
      onClose();
    } else {
      setIsFocused(false);
    }
  };

  if (variant === 'modal' && !open) return null;

  const content = (
    <div
      className={
        variant === 'modal'
          ? 'w-full max-w-3xl max-h-[88vh] flex flex-col bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl shadow-2xl overflow-hidden'
          : 'bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 space-y-2.5'
      }
      onClick={(e) => e.stopPropagation()}
    >
      {variant === 'modal' && (
        <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Search className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
            <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC] truncate">
              Buscador Global de Gastos e Entradas
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar buscador"
            className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}

      <div className={variant === 'modal' ? 'p-4 space-y-3 flex-1 overflow-y-auto' : 'space-y-2.5'}>
        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onFocus={() => setIsFocused(true)}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar em todos os ciclos: descrição, cartão (Atacadão, Inter), valor (ex.: 166,66), Parcela ou Recorrente..."
            className="w-full min-h-[44px] pl-10 pr-10 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#0057B8] dark:focus:border-[#3B82F6] focus:outline-none text-xs sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#64748B]"
          />
          {(query || filter !== 'tudo' || (variant === 'inline' && isFocused)) && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setFilter('tudo');
                setIsFocused(false);
              }}
              aria-label="Limpar busca global"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#0F172A] dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Quick Filter Chips + Filtered Total */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'tudo', label: 'Tudo' },
                { id: 'entradas', label: 'Entradas' },
                { id: 'saidas', label: 'Saídas' },
                { id: 'parcelas', label: 'Parcelas k/N' },
                { id: 'recorrentes', label: 'Recorrentes' },
              ] as const
            ).map((opt) => {
              const active = filter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setFilter(opt.id);
                    setIsFocused(true);
                  }}
                  className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold border transition-colors ${
                    active
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {showResultsPanel && (
            <div className="text-[11px] text-[#475569] dark:text-[#94A3B8] flex flex-wrap items-center gap-2 num-value">
              <span>
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">{matched.length}</strong>{' '}
                item(ns)
              </span>
              {filter === 'tudo' && totalEntradas > 0 && totalSaidas > 0 ? (
                <>
                  <span className="text-[#047857] dark:text-[#10B981] font-bold">
                    +{formatMoney(totalEntradas, hideValues)}
                  </span>
                  <span className="text-[#B91C1C] dark:text-[#EF4444] font-bold">
                    −{formatMoney(totalSaidas, hideValues)}
                  </span>
                </>
              ) : (
                <span>
                  Total filtrado:{' '}
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(totalFiltered, hideValues)}
                  </strong>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Results List */}
        {showResultsPanel && (
          <div className="border border-[#E2E8F0] dark:border-[#243044] rounded-xl overflow-hidden">
            {matched.length === 0 ? (
              <p className="py-6 px-4 text-center text-xs text-[#475569] dark:text-[#94A3B8]">
                Nenhum lançamento encontrado para esta busca. Tente outro termo, cartão ou valor.
              </p>
            ) : (
              <div
                className={`divide-y divide-[#E2E8F0] dark:divide-[#243044] overflow-y-auto ${
                  variant === 'modal' ? 'max-h-[55vh]' : 'max-h-72'
                }`}
              >
                {matched.slice(0, 60).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectItem(item)}
                    className="w-full text-left px-3 py-2.5 flex items-center justify-between gap-3 hover:bg-[#F8FAFC] dark:hover:bg-[#1D273B]/70 transition-colors"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`mt-0.5 w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                          item.direction === 'entrada'
                            ? 'bg-[#DCFCE7] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#10B981]'
                            : item.originBadge === 'Parcela k/N'
                              ? 'bg-[#0057B8]/12 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#3B82F6]'
                              : item.originBadge === 'Recorrente Herdado'
                                ? 'bg-[#6D28D9]/12 dark:bg-[#A78BFA]/15 text-[#6D28D9] dark:text-[#A78BFA]'
                                : 'bg-[#F1F5F9] dark:bg-[#1E293B] text-[#475569] dark:text-[#94A3B8]'
                        }`}
                      >
                        {item.direction === 'entrada' ? (
                          <ArrowDownLeft className="w-3.5 h-3.5" />
                        ) : item.originBadge === 'Parcela k/N' ? (
                          <Layers className="w-3.5 h-3.5" />
                        ) : item.originBadge === 'Recorrente Herdado' ? (
                          <Repeat className="w-3.5 h-3.5" />
                        ) : item.originBadge === 'Fatura Fechada' ? (
                          <CreditCard className="w-3.5 h-3.5" />
                        ) : (
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        )}
                      </span>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate max-w-[260px] sm:max-w-[360px]">
                            {item.description}
                          </span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA] shrink-0">
                            {formatCompetenciaShort(item.competencia)}
                          </span>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1] shrink-0">
                            {item.originBadge}
                            {item.installmentLabel ? ` ${item.installmentLabel}` : ''}
                          </span>
                          {item.isProjected && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D] shrink-0">
                              Projetado
                            </span>
                          )}
                          {item.isLinkedToInvoice && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#DCFCE7] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] shrink-0">
                              Conciliado na fatura
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate">
                          {formatISOToBR(item.date)} · {item.channel} · {item.category}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p
                        className={`text-xs sm:text-sm font-extrabold num-value ${
                          item.direction === 'entrada'
                            ? 'text-[#047857] dark:text-[#10B981]'
                            : item.isLinkedToInvoice
                              ? 'text-[#64748B] line-through'
                              : 'text-[#0F172A] dark:text-[#F8FAFC]'
                        }`}
                      >
                        {item.direction === 'entrada' ? '+' : ''}
                        {formatMoney(item.amount, hideValues)}
                      </p>
                      <p className="text-[10px] text-[#0057B8] dark:text-[#3B82F6] font-semibold">
                        Abrir ciclo →
                      </p>
                    </div>
                  </button>
                ))}
                {matched.length > 60 && (
                  <p className="py-2 px-3 text-center text-[11px] text-[#475569] dark:text-[#94A3B8] bg-[#F8FAFC] dark:bg-[#0B0F17]">
                    Mostrando os 60 resultados mais recentes de {matched.length}. Refine a busca para filtrar.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  if (variant === 'modal') {
    return (
      <div
        className="print:hidden fixed inset-0 z-[72] bg-black/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-5"
        role="dialog"
        aria-modal="true"
        aria-label="Buscador Global de Gastos e Entradas"
        onClick={onClose}
      >
        {content}
      </div>
    );
  }

  return content;
}
