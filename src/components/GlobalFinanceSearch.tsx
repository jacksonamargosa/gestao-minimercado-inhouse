import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CreditCard,
  Layers,
  Lock,
  Pencil,
  Repeat,
  RotateCcw,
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
  classifyTransactionFlow,
  getEffectiveTransactionsForCompetencia,
  getPaymentChannelLabel,
  getTransactionCategory,
  getTransactionOriginBadge,
  getTransactionSubcategory,
  isCycleLocked,
  isPartnerAdvanceTransaction,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getCurrentCompetencia,
} from '../utils/format';

export type GlobalSearchFilter =
  | 'tudo'
  | 'entradas'
  | 'saidas'
  | 'nao_saida'
  | 'adiantamento_socio'
  | 'parcelas'
  | 'recorrentes';
type MatchMode = 'contains' | 'exact';

interface GlobalSearchResultItem {
  id: string;
  direction: 'entrada' | 'saida';
  competencia: string;
  date: string;
  description: string;
  channel: string;
  category: string;
  subcategory: string;
  originBadge: TransactionOriginBadge | 'Entrada Inter';
  amount: number;
  isProjected: boolean;
  isLinkedToInvoice?: boolean;
  isNaoSaida?: boolean;
  isPartnerAdvance?: boolean;
  naoSaidaReason?: string;
  isCycleLocked: boolean;
  installmentLabel?: string;
  targetTab: MainTab;
  targetPaymentFilter?: OfficialPaymentFilter;
  searchableText: string;
  exactFields: string[];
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
  const [matchMode, setMatchMode] = useState<MatchMode>('contains');
  const [filter, setFilter] = useState<GlobalSearchFilter>('tudo');
  const [yearFilter, setYearFilter] = useState<string>('todos');
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const [isFocused, setIsFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (variant === 'modal' && open) {
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [variant, open]);

  useEffect(() => {
    if (variant !== 'modal' || !open || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [variant, open, onClose]);

  // Build unified index of ALL inflows, outflows, closed invoices, k/N installments, and near-term projected recurring items
  const allItems = useMemo<GlobalSearchResultItem[]>(() => {
    const results: GlobalSearchResultItem[] = [];
    const seenTxIds = new Set<string>();
    const lockedCache = new Map<string, boolean>();
    const checkLocked = (comp: string): boolean => {
      if (!lockedCache.has(comp)) {
        lockedCache.set(comp, isCycleLocked(db, comp));
      }
      return Boolean(lockedCache.get(comp));
    };

    // 1. All stored transactions across every cycle
    const currentComp = getCurrentCompetencia();
    for (const tx of db.transactions) {
      seenTxIds.add(tx.id);
      const badge = getTransactionOriginBadge(tx);
      const channel = getPaymentChannelLabel(tx);
      const category = getTransactionCategory(tx);
      const subcategory = getTransactionSubcategory(tx);
      const isCard = tx.kind === 'cartao' || Boolean(tx.cardName);
      const instLabel =
        (tx.totalInstallments || 1) > 1
          ? `${tx.installmentNumber}/${tx.totalInstallments}`
          : undefined;
      const targetFilter: OfficialPaymentFilter = isCard
        ? ((tx.cardName as OfficialPaymentFilter) || 'Todos')
        : 'Boletos e Pix';
      const flowClass = classifyTransactionFlow(tx, currentComp);
      const isPartnerAdvance = isPartnerAdvanceTransaction(tx);

      const searchableText = normalizeText(
        [
          tx.description,
          channel,
          category,
          subcategory,
          badge,
          tx.competencia,
          formatCompetenciaShort(tx.competencia),
          tx.note || '',
          tx.attachmentNote || '',
          instLabel || '',
          tx.isRecurring ? 'recorrente fixo mensal' : '',
          tx.projectedStatus === 'Previsto' ? 'projetado previsto' : 'realizado',
          isPartnerAdvance
            ? 'adiantamento socio evandro'
            : flowClass.isNaoSaida
              ? `nao saida ${flowClass.reason || ''}`
              : 'saida',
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
        subcategory,
        originBadge: badge,
        amount: Number(tx.amount.toFixed(2)),
        isProjected: tx.projectedStatus === 'Previsto' && !tx.checked,
        isLinkedToInvoice: Boolean(tx.linkedInvoiceId),
        isNaoSaida: flowClass.isNaoSaida,
        isPartnerAdvance,
        naoSaidaReason: flowClass.reason,
        isCycleLocked: checkLocked(tx.competencia),
        installmentLabel: instLabel,
        targetTab: 'compras_custos',
        targetPaymentFilter: targetFilter,
        searchableText,
        exactFields: [
          normalizeText(tx.description),
          normalizeText(channel),
          normalizeText(category),
          normalizeText(subcategory),
          normalizeText(tx.competencia),
        ].filter(Boolean),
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
        const subcategory = getTransactionSubcategory(tx);
        const searchableText = normalizeText(
          [
            tx.description,
            channel,
            category,
            subcategory,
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
          subcategory,
          originBadge: 'Recorrente Herdado',
          amount: Number(tx.amount.toFixed(2)),
          isProjected: true,
          isCycleLocked: checkLocked(tx.competencia),
          targetTab: 'compras_custos',
          targetPaymentFilter: 'Boletos e Pix',
          searchableText,
          exactFields: [
            normalizeText(tx.description),
            normalizeText(channel),
            normalizeText(category),
            normalizeText(subcategory),
          ].filter(Boolean),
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
        subcategory: trf.origin,
        originBadge: 'Entrada Inter',
        amount: val,
        isProjected: trf.status === 'pendente',
        isCycleLocked: checkLocked(trf.competencia),
        targetTab: 'entradas',
        searchableText,
        exactFields: [
          normalizeText(desc),
          normalizeText(trf.origin),
          normalizeText(trf.competencia),
        ].filter(Boolean),
      });
    }

    return results.sort((a, b) => {
      const compCmp = b.competencia.localeCompare(a.competencia);
      if (compCmp !== 0) return compCmp;
      return b.date.localeCompare(a.date);
    });
  }, [db]);

  const availableYears = useMemo(() => {
    const set = new Set<string>();
    for (const item of allItems) {
      const yr = item.competencia.slice(0, 4);
      if (/^\d{4}$/.test(yr)) set.add(yr);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [allItems]);

  const { matched, visibleMatched, totalFiltered, avgPerRecord, latestRecord, excludedVisibleCount } =
    useMemo(() => {
      const qRaw = query.trim();
      const qNorm = normalizeText(qRaw);
      const parsedNum = tryParseSearchAmount(qRaw);
      const tokens = qNorm.split(/\s+/).filter(Boolean);

      const list = allItems.filter((item) => {
        if (yearFilter !== 'todos' && !item.competencia.startsWith(yearFilter)) {
          return false;
        }
        if (filter === 'entradas' && item.direction !== 'entrada') return false;
        if (
          filter === 'saidas' &&
          (item.direction !== 'saida' || item.isNaoSaida || item.isPartnerAdvance)
        ) {
          return false;
        }
        if (filter === 'nao_saida' && !item.isNaoSaida) return false;
        if (filter === 'adiantamento_socio' && !item.isPartnerAdvance) return false;
        if (filter === 'parcelas' && item.originBadge !== 'Parcela k/N') return false;
        if (filter === 'recorrentes' && item.originBadge !== 'Recorrente Herdado') return false;

        if (!qNorm) return true;

        if (matchMode === 'exact') {
          if (parsedNum !== null && Math.abs(item.amount - parsedNum) <= 0.01) {
            return true;
          }
          return item.exactFields.some((field) => field === qNorm);
        }

        // Contains mode (default)
        if (parsedNum !== null) {
          const isWholeQuery = !qRaw.includes(',') && !qRaw.includes('.');
          const diff = Math.abs(item.amount - parsedNum);
          if (diff <= (isWholeQuery ? 1.0 : 0.15)) return true;
          if (item.amount.toFixed(2).replace('.', ',').includes(qRaw.replace('.', ','))) {
            return true;
          }
        }

        return tokens.every((tk) => item.searchableText.includes(tk));
      });

      const visible = list.filter((item) => !excludedIds.has(item.id));
      const excludedCount = list.length - visible.length;

      let countedSum = 0;
      let countedRecords = 0;
      for (const item of visible) {
        if (
          filter !== 'nao_saida' &&
          filter !== 'adiantamento_socio' &&
          (item.isLinkedToInvoice || item.isNaoSaida || item.isPartnerAdvance)
        ) {
          continue;
        }
        countedSum += item.amount;
        countedRecords += 1;
      }

      const avg = countedRecords > 0 ? countedSum / countedRecords : 0;
      const latest =
        visible.length > 0
          ? [...visible].sort((a, b) => b.date.localeCompare(a.date))[0]
          : null;

      return {
        matched: list,
        visibleMatched: visible,
        totalFiltered: Number(countedSum.toFixed(2)),
        avgPerRecord: Number(avg.toFixed(2)),
        latestRecord: latest,
        excludedVisibleCount: excludedCount,
      };
    }, [allItems, query, matchMode, filter, yearFilter, excludedIds]);

  const showResultsPanel =
    variant === 'modal' ||
    query.trim().length > 0 ||
    filter !== 'tudo' ||
    yearFilter !== 'todos' ||
    isFocused;

  const handleSelectItem = (item: GlobalSearchResultItem) => {
    onNavigateToResult(item.competencia, item.targetTab, item.targetPaymentFilter);
    if (variant === 'modal' && onClose) {
      onClose();
    } else {
      setIsFocused(false);
    }
  };

  const handleClearAll = () => {
    setQuery('');
    setMatchMode('contains');
    setFilter('tudo');
    setYearFilter('todos');
    setExcludedIds(new Set());
    if (variant === 'inline') setIsFocused(false);
  };

  const toggleExcludeFromSum = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  if (variant === 'modal' && !open) return null;

  const content = (
    <div
      className={
        variant === 'modal'
          ? 'w-full max-w-4xl max-h-[90vh] flex flex-col bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl shadow-2xl overflow-hidden'
          : 'bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 space-y-2.5'
      }
      onClick={(e) => e.stopPropagation()}
    >
      {variant === 'modal' && (
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0F172A] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Search className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
            <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC] truncate">
              Busca Global Instantânea
            </h2>
            <span className="hidden sm:inline-flex items-center rounded border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] px-1.5 py-0.5 text-[10px] font-bold text-[#64748B]">
              Ctrl+K · ESC para fechar
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar buscador"
            className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:bg-[#E2E8F0]/60 dark:hover:bg-[#1D273B]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}

      <div className={variant === 'modal' ? 'p-4 sm:p-5 space-y-3 flex-1 overflow-y-auto' : 'space-y-2.5'}>
        {/* Search Input + Contém/Exato Toggle + Limpar */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onFocus={() => setIsFocused(true)}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar em todo o histórico: descrição, categoria, cartão (Atacadão, Inter), parcela ou valor..."
              className="w-full min-h-[44px] pl-10 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#0057B8] dark:focus:border-[#3B82F6] focus:outline-none text-xs sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#64748B]"
            />
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="inline-flex rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] p-0.5">
              {(
                [
                  { id: 'contains', label: 'Contém' },
                  { id: 'exact', label: 'Exato' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMatchMode(m.id)}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-bold transition-colors ${
                    matchMode === m.id
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleClearAll}
              className="min-h-[42px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F4F6F8] dark:hover:bg-[#1E293B]"
            >
              Limpar
            </button>
          </div>
        </div>

        {/* Type Filters + Year Filter Buttons */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'tudo', label: 'Tudo' },
                { id: 'entradas', label: 'Entradas' },
                { id: 'saidas', label: 'Saídas' },
                { id: 'nao_saida', label: 'Não saída' },
                { id: 'adiantamento_socio', label: 'Adiantamento Sócio' },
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

          <div className="flex items-center gap-1.5 overflow-x-auto scroll-strip pb-0.5">
            <span className="text-[11px] font-bold text-[#64748B] dark:text-[#94A3B8] mr-1 shrink-0">
              Ano:
            </span>
            {['todos', ...availableYears].map((yr) => {
              const active = yearFilter === yr;
              return (
                <button
                  key={yr}
                  type="button"
                  onClick={() => {
                    setYearFilter(yr);
                    setIsFocused(true);
                  }}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-bold tabular-nums border transition-colors shrink-0 ${
                    active
                      ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent'
                      : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:border-[#94A3B8]'
                  }`}
                >
                  {yr === 'todos' ? 'Todos' : yr}
                </button>
              );
            })}
          </div>
        </div>

        {/* 4 Dynamic KPIs: Total | Registros | Média por registro | Último registro */}
        {showResultsPanel && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3">
              <p className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Total
              </p>
              <p className="text-base sm:text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(totalFiltered, hideValues)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3">
              <p className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Registros
              </p>
              <p className="text-base sm:text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {visibleMatched.length}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3">
              <p className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Média por registro
              </p>
              <p className="text-base sm:text-lg font-extrabold num-value text-[#0057B8] dark:text-[#60A5FA] mt-0.5">
                {formatMoney(avgPerRecord, hideValues)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3">
              <p className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Último registro
              </p>
              {latestRecord ? (
                <div className="mt-0.5">
                  <p className="text-sm sm:text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(latestRecord.amount, hideValues)}
                  </p>
                  <p className="text-[10px] font-medium text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                    {formatISOToBR(latestRecord.date)}
                  </p>
                </div>
              ) : (
                <p className="text-sm font-bold text-[#94A3B8] mt-1">—</p>
              )}
            </div>
          </div>
        )}

        {/* Restore excluded-from-sum banner */}
        {excludedVisibleCount > 0 && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#0057B8]/30 bg-[#0057B8]/8 px-3.5 py-2 text-xs">
            <span className="text-[#0F172A] dark:text-[#F8FAFC]">
              <strong>{excludedVisibleCount}</strong> registro(s) ocultado(s) apenas desta soma (nada foi apagado do banco).
            </span>
            <button
              type="button"
              onClick={() => setExcludedIds(new Set())}
              className="inline-flex items-center gap-1 font-bold text-[#0057B8] dark:text-[#60A5FA] hover:underline shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restaurar {excludedVisibleCount} oculto(s)</span>
            </button>
          </div>
        )}

        {/* Results List */}
        {showResultsPanel && (
          <div className="border border-[#E2E8F0] dark:border-[#243044] rounded-xl overflow-hidden">
            {visibleMatched.length === 0 ? (
              <p className="py-6 px-4 text-center text-xs text-[#475569] dark:text-[#94A3B8]">
                {matched.length > 0
                  ? 'Todos os itens desta busca foram ocultados da soma. Clique em "Restaurar" acima para reexibi-los.'
                  : 'Nenhum lançamento encontrado para esta busca. Tente outro termo, cartão ou valor.'}
              </p>
            ) : (
              <div
                className={`divide-y divide-[#E2E8F0] dark:divide-[#243044] overflow-y-auto ${
                  variant === 'modal' ? 'max-h-[48vh]' : 'max-h-72'
                }`}
              >
                {visibleMatched.slice(0, 80).map((item) => (
                  <div
                    key={item.id}
                    className="px-3 py-2.5 flex items-center justify-between gap-2.5 hover:bg-[#F8FAFC] dark:hover:bg-[#1D273B]/70 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectItem(item)}
                      className="flex items-start gap-2.5 min-w-0 flex-1 text-left"
                    >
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
                          <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate max-w-[240px] sm:max-w-[360px]">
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
                          {item.isPartnerAdvance && (
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 border border-[#0057B8]/30 dark:border-[#3B82F6]/30 text-[#0057B8] dark:text-[#60A5FA] shrink-0"
                              title="Abate somente o repasse 30% do sócio, fora do Custo Operacional"
                            >
                              Adiantamento Sócio
                            </span>
                          )}
                          {item.isNaoSaida && !item.isPartnerAdvance && (
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] border border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#CBD5E1] shrink-0"
                              title={item.naoSaidaReason || 'Não entra no total de Saídas'}
                            >
                              Não saída{item.naoSaidaReason ? ` · ${item.naoSaidaReason}` : ''}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate">
                          {formatISOToBR(item.date)} · {item.channel} · {item.category}
                          {item.subcategory && item.subcategory !== item.category
                            ? ` › ${item.subcategory}`
                            : ''}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-xs sm:text-sm font-extrabold num-value ${
                          item.direction === 'entrada'
                            ? 'text-[#047857] dark:text-[#10B981]'
                            : item.isNaoSaida
                              ? 'text-[#64748B] line-through'
                              : 'text-[#0F172A] dark:text-[#F8FAFC]'
                        }`}
                      >
                        {item.direction === 'entrada' ? '+' : ''}
                        {formatMoney(item.amount, hideValues)}
                      </span>

                      <button
                        type="button"
                        disabled={item.isCycleLocked}
                        onClick={() => handleSelectItem(item)}
                        title={
                          item.isCycleLocked
                            ? 'Ciclo travado — somente leitura'
                            : 'Ir para o ciclo para editar'
                        }
                        className="min-h-[30px] px-2 rounded-lg border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-semibold text-[#475569] dark:text-[#CBD5E1] hover:border-[#0057B8] hover:text-[#0057B8] inline-flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {item.isCycleLocked ? (
                          <Lock className="w-3 h-3" />
                        ) : (
                          <Pencil className="w-3 h-3" />
                        )}
                        <span className="hidden sm:inline">Editar</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleExcludeFromSum(item.id)}
                        title="Remover apenas desta soma (não apaga do banco)"
                        aria-label={`Ocultar ${item.description} desta soma`}
                        className="min-h-[30px] min-w-[30px] rounded-lg flex items-center justify-center text-[#94A3B8] hover:bg-[#FEE2E2] hover:text-[#B91C1C] dark:hover:bg-[#EF4444]/15 dark:hover:text-[#F87171]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                {visibleMatched.length > 80 && (
                  <p className="py-2 px-3 text-center text-[11px] text-[#475569] dark:text-[#94A3B8] bg-[#F8FAFC] dark:bg-[#0B0F17]">
                    Mostrando os 80 resultados mais recentes de {visibleMatched.length}. Refine a busca para filtrar.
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
        aria-label="Busca Global Instantânea"
        onClick={onClose}
      >
        {content}
      </div>
    );
  }

  return content;
}
