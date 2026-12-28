import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  ArrowUpDown,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Lock,
  Pencil,
  Repeat,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  BulkTransactionEditPayload,
  FinanceTransaction,
  InterTransferEntry,
  LocalFinanceDB,
  MainTab,
  OfficialPaymentFilter,
  UserRole,
} from '../types/finance';
import {
  classifyTransactionFlow,
  getActiveCards,
  getCategories,
  getConsolidatedHistoricalSeries,
  getCycleHistoricalFallback,
  getEffectiveTransactionsForCompetencia,
  getInterTransfersForCompetencia,
  getTransactionCategory,
  getTransactionOriginBadge,
  getTransactionSubcategory,
  isCycleLocked,
  isPartnerAdvanceTransaction,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getCurrentCompetencia,
  getTodayISO,
} from '../utils/format';
import {
  BulkDeleteTransactionsModal,
  BulkEditTransactionsModal,
} from './BulkMonthActionsModals';

type ExtratoFilter =
  | 'todos'
  | 'entradas'
  | 'saidas'
  | 'nao_saida'
  | 'adiantamento_socio'
  | 'cartoes'
  | 'parcelas'
  | 'recorrentes';

interface UnifiedLedgerRow {
  id: string;
  direction: 'entrada' | 'saida';
  date: string; // YYYY-MM-DD
  description: string;
  category: string;
  subcategory?: string;
  channel: string;
  amount: number;
  countedInMonth: boolean;
  isNaoSaida?: boolean;
  isPartnerAdvance?: boolean;
  naoSaidaReason?: string;
  checked?: boolean;
  isRecurring?: boolean;
  installmentLabel?: string;
  originTag: string;
  note?: string;
  excecaoManual?: boolean;
  excludedFromMonthCost?: boolean;
  linkedInvoiceId?: string;
  rawTransfer?: InterTransferEntry;
  rawTx?: FinanceTransaction;
}

interface ExtratoTabProps {
  db: LocalFinanceDB;
  effectiveRole: UserRole;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  hideValues: boolean;
  onToggleChecked: (tx: FinanceTransaction) => void;
  onToggleExcludedFromMonthCost?: (tx: FinanceTransaction) => void;
  onDeleteTransaction: (tx: FinanceTransaction, scope: 'single' | 'future') => void;
  onDeleteInterTransfer?: (transferId: string) => void;
  onBulkEditTransactions?: (
    txs: FinanceTransaction[],
    payload: BulkTransactionEditPayload,
    competencia: string
  ) => void;
  onBulkDeleteTransactions?: (
    txs: FinanceTransaction[],
    scope: 'single' | 'future',
    options?: {
      transfers?: InterTransferEntry[];
      downloadJson?: boolean;
      downloadCsv?: boolean;
      competencia?: string;
      filterLabel?: string;
    }
  ) => void;
  onNavigateToEdit: (
    targetTab: MainTab,
    paymentFilter?: OfficialPaymentFilter
  ) => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

const MONTH_SHORT_LABELS = [
  { num: '01', label: 'Jan' },
  { num: '02', label: 'Fev' },
  { num: '03', label: 'Mar' },
  { num: '04', label: 'Abr' },
  { num: '05', label: 'Mai' },
  { num: '06', label: 'Jun' },
  { num: '07', label: 'Jul' },
  { num: '08', label: 'Ago' },
  { num: '09', label: 'Set' },
  { num: '10', label: 'Out' },
  { num: '11', label: 'Nov' },
  { num: '12', label: 'Dez' },
];

const WEEKDAYS_PT = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

function getDayMeta(isoDate: string, todayIso: string): {
  weekday: string;
  badge: 'Hoje' | 'Ontem' | 'Fim de semana' | null;
} {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return { weekday: '', badge: null };
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const dow = dt.getDay();
  const weekday = WEEKDAYS_PT[dow] || '';

  if (isoDate === todayIso) {
    return { weekday, badge: 'Hoje' };
  }

  const tm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayIso);
  if (tm) {
    const yesterday = new Date(Number(tm[1]), Number(tm[2]) - 1, Number(tm[3]) - 1);
    const yIso = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(yesterday.getDate()).padStart(2, '0')}`;
    if (isoDate === yIso) {
      return { weekday, badge: 'Ontem' };
    }
  }

  if (dow === 0 || dow === 6) {
    return { weekday, badge: 'Fim de semana' };
  }
  return { weekday, badge: null };
}

export const ExtratoTab: React.FC<ExtratoTabProps> = ({
  db,
  effectiveRole,
  selectedCompetencia,
  onChangeCompetencia,
  hideValues,
  onToggleChecked,
  onToggleExcludedFromMonthCost,
  onDeleteTransaction,
  onDeleteInterTransfer,
  onBulkEditTransactions,
  onBulkDeleteTransactions,
  onNavigateToEdit,
  onNotify,
}) => {
  const isMaster = effectiveRole === 'master';
  const todayIso = getTodayISO();
  const currentComp = getCurrentCompetencia();
  const categories = useMemo(() => getCategories(db), [db]);
  const activeCards = useMemo(() => getActiveCards(db), [db]);

  const [filterType, setFilterType] = useState<ExtratoFilter>('todos');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteRow, setConfirmDeleteRow] = useState<UnifiedLedgerRow | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleteFilterLabel, setBulkDeleteFilterLabel] = useState<string | undefined>(undefined);

  useEffect(() => {
    setSelectedIds(new Set());
    setBulkEditOpen(false);
    setBulkDeleteOpen(false);
  }, [selectedCompetencia]);

  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const [selectedYear, selectedMonth] = selectedCompetencia.split('-');

  const availableYears = useMemo(() => {
    const series = getConsolidatedHistoricalSeries(db);
    const set = new Set<string>([selectedYear, currentComp.slice(0, 4), '2027', '2026']);
    for (const s of series) {
      const y = s.competencia.slice(0, 4);
      if (/^\d{4}$/.test(y)) set.add(y);
    }
    for (const tx of db.transactions) {
      const y = tx.competencia.slice(0, 4);
      if (/^\d{4}$/.test(y)) set.add(y);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [db, selectedYear, currentComp]);

  const historicalFallback = useMemo(
    () => getCycleHistoricalFallback(db, selectedCompetencia).record,
    [db, selectedCompetencia]
  );

  // Build unified monthly ledger (Entradas + Saídas)
  const allMonthRows = useMemo<UnifiedLedgerRow[]>(() => {
    const rows: UnifiedLedgerRow[] = [];

    if (isMaster) {
      const transfers = getInterTransfersForCompetencia(db, selectedCompetencia);
      for (const trf of transfers) {
        const isPending = trf.status === 'pendente';
        rows.push({
          id: `TRF-${trf.id}`,
          direction: 'entrada',
          date: trf.date || `${selectedCompetencia}-01`,
          description: trf.note?.trim() ? `${trf.origin} — ${trf.note}` : trf.origin,
          category: 'Entradas',
          subcategory: trf.origin,
          channel: trf.origin,
          amount: trf.grossAmount,
          countedInMonth: !isPending,
          checked: !isPending,
          originTag: isPending ? 'Pendente' : 'Confirmada',
          note: trf.note,
          rawTransfer: trf,
        });
      }
    }

    const txs = getEffectiveTransactionsForCompetencia(db, selectedCompetencia).filter(
      (tx) => isMaster || tx.kind === 'cartao' || Boolean(tx.cardName)
    );

    for (const tx of txs) {
      const isCard = tx.kind === 'cartao' || Boolean(tx.cardName);
      const effectiveDate = isCard
        ? tx.purchaseDate || `${selectedCompetencia}-01`
        : tx.dueDate || tx.purchaseDate || `${selectedCompetencia}-10`;
      const channel = isCard
        ? tx.cardName || 'Cartão'
        : tx.boletoPixType || tx.paymentMethod || 'Pix';
      const originTag =
        tx.origemLancamento === 'fatura_importada'
          ? 'Fatura importada'
          : tx.origemLancamento === 'recorrente'
            ? 'Recorrente'
            : getTransactionOriginBadge(tx);
      const flowClass = classifyTransactionFlow(tx, selectedCompetencia);
      const isAdvance = isPartnerAdvanceTransaction(tx);

      rows.push({
        id: `TX-${tx.id}`,
        direction: 'saida',
        date: effectiveDate,
        description: tx.description,
        category: getTransactionCategory(tx),
        subcategory: getTransactionSubcategory(tx),
        channel,
        amount: tx.amount,
        countedInMonth: !flowClass.isNaoSaida && !isAdvance,
        isNaoSaida: flowClass.isNaoSaida,
        isPartnerAdvance: isAdvance,
        naoSaidaReason: flowClass.reason,
        checked: tx.checked,
        isRecurring: tx.isRecurring,
        installmentLabel:
          tx.totalInstallments > 1
            ? `${tx.installmentNumber}/${tx.totalInstallments}`
            : undefined,
        originTag,
        note: tx.note,
        excecaoManual: tx.excecaoManual,
        excludedFromMonthCost: tx.excludedFromMonthCost,
        linkedInvoiceId: tx.linkedInvoiceId,
        rawTx: tx,
      });
    }

    return rows;
  }, [db, selectedCompetencia, isMaster]);

  const isConsolidatedOnly = allMonthRows.length === 0 && Boolean(historicalFallback);

  // Most recent entry strip
  const latestEntry = useMemo<UnifiedLedgerRow | null>(() => {
    if (allMonthRows.length === 0) return null;
    return [...allMonthRows].sort((a, b) => b.date.localeCompare(a.date))[0] || null;
  }, [allMonthRows]);

  // Filtered + sorted rows
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allMonthRows.filter((row) => {
      if (filterType === 'entradas' && row.direction !== 'entrada') return false;
      if (
        filterType === 'saidas' &&
        (row.direction !== 'saida' || row.isNaoSaida || row.isPartnerAdvance)
      ) {
        return false;
      }
      if (filterType === 'nao_saida' && !row.isNaoSaida) return false;
      if (filterType === 'adiantamento_socio' && (!row.isPartnerAdvance || row.isNaoSaida)) {
        return false;
      }
      if (
        filterType === 'cartoes' &&
        !(row.rawTx && (row.rawTx.kind === 'cartao' || Boolean(row.rawTx.cardName)))
      ) {
        return false;
      }
      if (filterType === 'parcelas' && !row.installmentLabel) return false;
      if (filterType === 'recorrentes' && !row.isRecurring) return false;

      if (q) {
        const hay = `${row.description} ${row.category} ${row.subcategory || ''} ${row.channel} ${row.originTag} ${row.naoSaidaReason || ''} ${row.note || ''} ${row.amount.toFixed(2).replace('.', ',')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return list.sort((a, b) =>
      sortOrder === 'desc'
        ? b.date.localeCompare(a.date) || b.amount - a.amount
        : a.date.localeCompare(b.date) || a.amount - b.amount
    );
  }, [allMonthRows, filterType, searchQuery, sortOrder]);

  // Group by day
  const groupedDays = useMemo(() => {
    const map = new Map<string, UnifiedLedgerRow[]>();
    for (const row of filteredRows) {
      const arr = map.get(row.date) || [];
      arr.push(row);
      map.set(row.date, arr);
    }
    const keys = Array.from(map.keys()).sort((a, b) =>
      sortOrder === 'desc' ? b.localeCompare(a) : a.localeCompare(b)
    );
    return keys.map((date) => {
      const items = map.get(date) || [];
      const dayIn = items
        .filter((r) => r.direction === 'entrada' && r.countedInMonth)
        .reduce((s, r) => s + r.amount, 0);
      const dayOut = items
        .filter((r) => r.direction === 'saida' && r.countedInMonth)
        .reduce((s, r) => s + r.amount, 0);
      return {
        date,
        items,
        dayIn: Number(dayIn.toFixed(2)),
        dayOut: Number(dayOut.toFixed(2)),
        dayNet: Number((dayIn - dayOut).toFixed(2)),
      };
    });
  }, [filteredRows, sortOrder]);

  // 3 KPIs for the month (or filtered view)
  const kpis = useMemo(() => {
    if (isConsolidatedOnly && historicalFallback) {
      return {
        entradas: historicalFallback.totalEntradasInter,
        saidas: historicalFallback.totalCompromissos,
        saldo: historicalFallback.liquidoTotal,
      };
    }
    const entradas = filteredRows
      .filter((r) => r.direction === 'entrada' && r.countedInMonth)
      .reduce((s, r) => s + r.amount, 0);
    const saidas = filteredRows
      .filter((r) => r.direction === 'saida' && r.countedInMonth)
      .reduce((s, r) => s + r.amount, 0);
    return {
      entradas: Number(entradas.toFixed(2)),
      saidas: Number(saidas.toFixed(2)),
      saldo: Number((entradas - saidas).toFixed(2)),
    };
  }, [filteredRows, isConsolidatedOnly, historicalFallback]);

  const handleEditShortcut = (row: UnifiedLedgerRow) => {
    if (row.direction === 'entrada') {
      onNavigateToEdit('entradas');
    } else if (row.rawTx) {
      const isCard = row.rawTx.kind === 'cartao' || Boolean(row.rawTx.cardName);
      onNavigateToEdit(
        'compras_custos',
        isCard ? ((row.rawTx.cardName as OfficialPaymentFilter) || 'Todos') : 'Boletos e Pix'
      );
    }
  };

  const handleConfirmDelete = () => {
    if (!confirmDeleteRow) return;
    if (cycleLocked) {
      onNotify('Ciclo travado — reabra na aba Fechamento para excluir.', 'warning');
      setConfirmDeleteRow(null);
      return;
    }
    if (confirmDeleteRow.rawTransfer && onDeleteInterTransfer) {
      onDeleteInterTransfer(confirmDeleteRow.rawTransfer.id);
    } else if (confirmDeleteRow.rawTx) {
      onDeleteTransaction(confirmDeleteRow.rawTx, 'single');
    }
    setConfirmDeleteRow(null);
  };

  return (
    <div className="space-y-4">
      {/* Header + Month/Year Navigation */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-[#0F172A] dark:text-[#F8FAFC] flex flex-wrap items-center gap-2 leading-tight">
              <span className="sm:hidden">Extrato · {formatCompetenciaShort(selectedCompetencia)}</span>
              <span className="hidden sm:inline">
                Extrato do Mês — {formatCompetenciaLong(selectedCompetencia)}
              </span>
              {cycleLocked && (
                <span className="inline-flex items-center gap-1 rounded-md bg-[#ECFDF5] dark:bg-[#10B981]/15 px-2 py-0.5 text-[11px] font-bold text-[#047857] dark:text-[#34D399] shrink-0">
                  <Lock className="w-3 h-3" />
                  Travado
                </span>
              )}
            </h1>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              {isConsolidatedOnly
                ? 'Modo Histórico/Consolidado (Historico_Fechamento) — sem lançamentos individuais neste ciclo'
                : `${filteredRows.length} ${
                    filteredRows.length === 1 ? 'lançamento' : 'lançamentos'
                  } em ${groupedDays.length} ${groupedDays.length === 1 ? 'dia' : 'dias'}`}
            </p>
          </div>

          {/* Quick Prev / Today / Next */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
              className="min-h-[38px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A] inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Mês Anterior</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeCompetencia(currentComp)}
              className="min-h-[38px] px-3 rounded-xl border border-[#0057B8]/35 bg-[#0057B8]/8 text-xs font-bold text-[#0057B8] dark:text-[#60A5FA] hover:bg-[#0057B8]/15"
            >
              Hoje
            </button>
            <button
              type="button"
              onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, 1))}
              className="min-h-[38px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A] inline-flex items-center gap-1"
            >
              <span className="hidden sm:inline">Próximo Mês</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Last entry quick strip */}
        {latestEntry && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1 font-bold text-[#475569] dark:text-[#94A3B8]">
                <Clock className="w-3.5 h-3.5" />
                Último lançamento:
              </span>
              <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                {latestEntry.description}
              </span>
              <span className="text-[#64748B] dark:text-[#94A3B8]">
                ({formatISOToBR(latestEntry.date)} · {latestEntry.channel})
              </span>
              <span
                className={`font-extrabold num-value ${
                  latestEntry.direction === 'entrada'
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#B91C1C] dark:text-[#F87171]'
                }`}
              >
                {latestEntry.direction === 'entrada' ? '+' : '-'}
                {formatMoney(latestEntry.amount, hideValues)}
              </span>
            </div>
            {!cycleLocked && (
              <button
                type="button"
                onClick={() => handleEditShortcut(latestEntry)}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#0057B8] dark:text-[#60A5FA] hover:underline shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Editar</span>
              </button>
            )}
          </div>
        )}

        {/* Year buttons */}
        <div className="flex items-center gap-1.5 overflow-x-auto scroll-strip pb-0.5">
          <span className="text-[11px] font-bold text-[#64748B] dark:text-[#94A3B8] mr-1 shrink-0">
            Ano:
          </span>
          {availableYears.map((yr) => {
            const active = yr === selectedYear;
            return (
              <button
                key={yr}
                type="button"
                onClick={() => onChangeCompetencia(`${yr}-${selectedMonth}`)}
                className={`min-h-[32px] px-3 rounded-lg text-xs font-bold tabular-nums border transition-colors shrink-0 ${
                  active
                    ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent'
                    : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:border-[#94A3B8]'
                }`}
              >
                {yr}
              </button>
            );
          })}
        </div>

        {/* Month buttons (Jan - Dez) */}
        <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5">
          {MONTH_SHORT_LABELS.map((m) => {
            const active = m.num === selectedMonth;
            return (
              <button
                key={m.num}
                type="button"
                onClick={() => onChangeCompetencia(`${selectedYear}-${m.num}`)}
                className={`min-h-[32px] rounded-lg text-xs font-semibold border transition-colors ${
                  active
                    ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                    : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:text-[#0F172A]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 3 KPIs: Entradas | Saídas | Saldo do Mês */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
              Entradas
            </span>
            <ArrowUpCircle className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
          </div>
          <p className="text-2xl font-extrabold num-value text-[#047857] dark:text-[#10B981] mt-1">
            {isMaster ? formatMoney(kpis.entradas, hideValues) : 'Restrito'}
          </p>
        </div>

        <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
              Saídas
            </span>
            <ArrowDownCircle className="w-4 h-4 text-[#B91C1C] dark:text-[#F87171]" />
          </div>
          <p className="text-2xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-1">
            {formatMoney(kpis.saidas, hideValues)}
          </p>
        </div>

        <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
              Saldo do Mês
            </span>
            <Calendar className="w-4 h-4 text-[#0057B8] dark:text-[#60A5FA]" />
          </div>
          <p
            className={`text-2xl font-extrabold num-value mt-1 ${
              kpis.saldo < 0
                ? 'text-[#B91C1C] dark:text-[#F87171]'
                : 'text-[#047857] dark:text-[#10B981]'
            }`}
          >
            {isMaster ? formatMoney(kpis.saldo, hideValues) : 'Restrito'}
          </p>
        </div>
      </section>

      {/* Filters, Sort & Local Search */}
      <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto scroll-strip pb-0.5">
            {(
              [
                { id: 'todos', label: 'Todos' },
                ...(isMaster ? [{ id: 'entradas', label: 'Entradas' } as const] : []),
                { id: 'saidas', label: 'Saídas' },
                { id: 'nao_saida', label: 'Não saída' },
                ...(isMaster
                  ? [{ id: 'adiantamento_socio', label: 'Adiantamento Sócio' } as const]
                  : []),
                { id: 'cartoes', label: 'Cartões / Faturas' },
                { id: 'parcelas', label: 'Parcelas k/N' },
                ...(isMaster ? [{ id: 'recorrentes', label: 'Recorrentes' } as const] : []),
              ] as const
            ).map((opt) => {
              const active = filterType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilterType(opt.id)}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
                    active
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                      : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isMaster && !isConsolidatedOnly && (
              <button
                type="button"
                onClick={() => {
                  if (cycleLocked) {
                    onNotify('Ciclo travado — Reabra o ciclo no perfil Master para alterar.', 'warning');
                    return;
                  }
                  if (selectedIds.size > 0) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(filteredRows.map((r) => r.id)));
                  }
                }}
                title={
                  cycleLocked
                    ? 'Reabra o ciclo no perfil Master para alterar'
                    : 'Selecionar todos os visíveis para edição ou exclusão em lote'
                }
                className={`min-h-[38px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap border transition-colors ${
                  cycleLocked
                    ? 'bg-[#FEF3C7]/65 dark:bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#92400E] dark:text-[#FCD34D]'
                    : 'bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 border-[#0057B8]/35 dark:border-[#3B82F6]/40 text-[#0057B8] dark:text-[#60A5FA] hover:bg-[#0057B8]/18'
                }`}
              >
                {cycleLocked ? (
                  <Lock className="w-3.5 h-3.5" />
                ) : (
                  <CheckSquare className="w-3.5 h-3.5" />
                )}
                <span>Ações em Lote do Mês</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
              className="min-h-[38px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              <span>
                {sortOrder === 'desc' ? 'Mais recentes primeiro' : 'Mais antigos primeiro'}
              </span>
            </button>

            <div className="relative flex-1 sm:w-56">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filtrar no mês..."
                className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </div>
          </div>
        </div>

        {/* Master Bulk Selection Strip for Extrato */}
        {isMaster && !isConsolidatedOnly && filteredRows.length > 0 && (() => {
          const selectedVisibleRows = filteredRows.filter((r) => selectedIds.has(r.id));
          const selectedTxs = selectedVisibleRows
            .map((r) => r.rawTx)
            .filter((t): t is FinanceTransaction => Boolean(t));
          const selectedSum = Number(
            selectedVisibleRows.reduce((s, r) => s + r.amount, 0).toFixed(2)
          );
          const allSelected = selectedVisibleRows.length === filteredRows.length;

          return (
            <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#243044] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-2 font-semibold text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={() => {
                      if (allSelected) {
                        setSelectedIds(new Set());
                      } else {
                        setSelectedIds(new Set(filteredRows.map((r) => r.id)));
                      }
                    }}
                    className="w-4 h-4 rounded accent-[#0057B8]"
                  />
                  <span>Selecionar todos os visíveis ({filteredRows.length})</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  {selectedVisibleRows.length > 0 && (
                    <span className="text-[11px] font-bold num-value text-[#0057B8] dark:text-[#60A5FA]">
                      {selectedVisibleRows.length} selecionado(s) ·{' '}
                      {formatMoney(selectedSum, hideValues)}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={cycleLocked}
                    title={
                      cycleLocked
                        ? 'Reabra o ciclo no perfil Master para alterar'
                        : 'Limpar todos os lançamentos visíveis deste filtro/mês'
                    }
                    onClick={() => {
                      setSelectedIds(new Set(filteredRows.map((r) => r.id)));
                      setBulkDeleteFilterLabel(
                        `Extrato · ${filterType}${searchQuery.trim() ? ` · "${searchQuery.trim()}"` : ''}`
                      );
                      setBulkDeleteOpen(true);
                    }}
                    className="min-h-[30px] px-2.5 rounded-lg border border-[#B91C1C]/35 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#B91C1C]/10 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {cycleLocked ? <Lock className="w-3 h-3" /> : <Trash2 className="w-3 h-3" />}
                    <span>Limpar este filtro/mês</span>
                  </button>
                </div>
              </div>

              {selectedVisibleRows.length > 0 && (
                <div className="rounded-xl border-2 border-[#0057B8]/40 dark:border-[#3B82F6]/45 bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 p-3 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      {selectedVisibleRows.length} item(ns) selecionado(s) · Soma:{' '}
                      <strong className="num-value text-[#0057B8] dark:text-[#60A5FA]">
                        {formatMoney(selectedSum, hideValues)}
                      </strong>
                    </span>
                    {cycleLocked && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#B45309] dark:text-[#FCD34D]">
                        <Lock className="w-3.5 h-3.5" />
                        Reabra o ciclo no perfil Master para alterar
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onBulkEditTransactions && (
                      <button
                        type="button"
                        disabled={cycleLocked || selectedTxs.length === 0}
                        onClick={() => setBulkEditOpen(true)}
                        title={
                          selectedTxs.length === 0
                            ? 'Selecione ao menos uma Saída/Cartão/Boleto para editar em lote'
                            : 'Editar lançamentos selecionados em lote'
                        }
                        className="min-h-[36px] px-3 rounded-xl bg-[#0057B8] hover:bg-[#004696] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Editar em lote ({selectedTxs.length})</span>
                      </button>
                    )}
                    {onBulkDeleteTransactions && (
                      <button
                        type="button"
                        disabled={cycleLocked}
                        onClick={() => {
                          setBulkDeleteFilterLabel(undefined);
                          setBulkDeleteOpen(true);
                        }}
                        className="min-h-[36px] px-3 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Excluir em lote ({selectedVisibleRows.length})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedIds(new Set())}
                      className="min-h-[36px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#CBD5E1] text-xs font-semibold ml-auto"
                    >
                      Limpar seleção
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </section>

      {/* Daily Timeline */}
      {isConsolidatedOnly ? (
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-6 text-center space-y-2">
          <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Ciclo em Modo Histórico/Consolidado (Historico_Fechamento)
          </p>
          <p className="text-xs text-[#475569] dark:text-[#94A3B8] max-w-lg mx-auto">
            Este mês possui apenas os totais consolidados no histórico oficial (sem extrato diário
            itemizado). Os valores de Entradas, Saídas e Saldo acima refletem fielmente o registro
            consolidado.
          </p>
        </section>
      ) : groupedDays.length === 0 ? (
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-8 text-center">
          <p className="text-sm font-semibold text-[#475569] dark:text-[#94A3B8]">
            Nenhum lançamento encontrado neste mês para o filtro atual.
          </p>
        </section>
      ) : (
        <div className="space-y-3">
          {groupedDays.map((group) => {
            const meta = getDayMeta(group.date, todayIso);
            return (
              <section
                key={group.date}
                className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl overflow-hidden"
              >
                {/* Day Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0F172A] px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-[#0F172A] dark:text-[#F8FAFC] tabular-nums">
                      {formatISOToBR(group.date)}
                    </span>
                    <span className="text-[#64748B] dark:text-[#94A3B8] font-medium">
                      {meta.weekday}
                    </span>
                    {meta.badge && (
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          meta.badge === 'Hoje'
                            ? 'bg-[#0057B8]/12 text-[#0057B8] dark:text-[#60A5FA]'
                            : meta.badge === 'Ontem'
                              ? 'bg-[#E2E8F0] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1]'
                              : 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D]'
                        }`}
                      >
                        {meta.badge}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 num-value text-[11px] font-bold">
                    {group.dayIn > 0 && (
                      <span className="text-[#047857] dark:text-[#10B981]">
                        +{formatMoney(group.dayIn, hideValues)}
                      </span>
                    )}
                    {group.dayOut > 0 && (
                      <span className="text-[#B91C1C] dark:text-[#F87171]">
                        -{formatMoney(group.dayOut, hideValues)}
                      </span>
                    )}
                    <span className="text-[#475569] dark:text-[#94A3B8]">
                      Dia:{' '}
                      <strong
                        className={
                          group.dayNet < 0
                            ? 'text-[#B91C1C] dark:text-[#F87171]'
                            : 'text-[#047857] dark:text-[#10B981]'
                        }
                      >
                        {group.dayNet >= 0 ? '+' : ''}
                        {formatMoney(group.dayNet, hideValues)}
                      </strong>
                    </span>
                  </div>
                </div>

                {/* Day Entries */}
                <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
                  {group.items.map((row) => {
                    const isRowSelected = selectedIds.has(row.id);
                    return (
                    <div
                      key={row.id}
                      className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors ${
                        isRowSelected
                          ? 'bg-[#0057B8]/5 dark:bg-[#3B82F6]/10'
                          : 'hover:bg-[#F8FAFC]/70 dark:hover:bg-[#0B0F17]/50'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        {isMaster && (
                          <label className="pt-1.5 shrink-0 cursor-pointer flex items-center justify-center min-h-[24px] min-w-[20px]">
                            <input
                              type="checkbox"
                              checked={isRowSelected}
                              onChange={() =>
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(row.id)) next.delete(row.id);
                                  else next.add(row.id);
                                  return next;
                                })
                              }
                              aria-label={`Selecionar ${row.description}`}
                              className="w-4 h-4 rounded accent-[#0057B8]"
                            />
                          </label>
                        )}
                        <div
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                            row.direction === 'entrada'
                              ? 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                              : row.rawTx?.cardName
                                ? 'bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA]'
                                : 'bg-[#FEF2F2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#F87171]'
                          }`}
                        >
                          {row.direction === 'entrada' ? (
                            <ArrowUpCircle className="w-4 h-4" />
                          ) : row.rawTx?.cardName ? (
                            <CreditCard className="w-4 h-4" />
                          ) : (
                            <ArrowDownCircle className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          {/* Line 1: Full Description (readable on mobile, no cramped inline badge clutter) */}
                          <p
                            className={`text-sm font-bold leading-snug break-words ${
                              row.checked
                                ? 'line-through text-[#64748B]'
                                : 'text-[#0F172A] dark:text-[#F8FAFC]'
                            }`}
                          >
                            {row.description}
                          </p>

                          {/* Line 2: Compact Secondary Row — k/N, Card/Channel, Status & Origin */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] text-[10px] font-bold">
                              {row.channel}
                            </span>
                            {row.installmentLabel && (
                              <span className="px-1.5 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA] text-[10px] font-bold tabular-nums">
                                {row.installmentLabel}
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                row.checked
                                  ? 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                                  : 'bg-[#FFFBEB] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]'
                              }`}
                            >
                              {row.checked ? 'Pago' : 'Em aberto'}
                            </span>
                            {row.isRecurring && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#F5F3FF] dark:bg-[#8B5CF6]/15 text-[#6D28D9] dark:text-[#C4B5FD] text-[10px] font-bold">
                                <Repeat className="w-2.5 h-2.5" />
                                Recorrente
                              </span>
                            )}
                            <span className="px-1.5 py-0.5 rounded bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8] text-[10px] font-semibold">
                              {row.originTag}
                            </span>
                            {row.excecaoManual && (
                              <span className="px-1.5 py-0.5 rounded bg-[#E0F2FE] dark:bg-[#0284C7]/20 text-[#0369A1] dark:text-[#7DD3FC] text-[10px] font-bold">
                                Ajustado
                              </span>
                            )}
                            {row.isPartnerAdvance && !row.isNaoSaida && (
                              <span
                                className="px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/15 border border-[#B45309]/30 text-[#92400E] dark:text-[#FCD34D] text-[10px] font-bold"
                                title="Descontado apenas dos 30% do Evandro (fora do custo operacional)"
                              >
                                Adiantamento Sócio
                              </span>
                            )}
                            {row.isNaoSaida && (
                              <span
                                className="px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] border border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#CBD5E1] text-[10px] font-bold"
                                title={row.naoSaidaReason || 'Não entra no total de Saídas do mês'}
                              >
                                Não saída{row.naoSaidaReason ? ` · ${row.naoSaidaReason}` : ''}
                              </span>
                            )}
                          </div>

                          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] break-words">
                            {row.category}
                            {row.subcategory ? ` › ${row.subcategory}` : ''}
                            {row.note ? ` · ${row.note}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-2 pl-11 sm:pl-0 shrink-0">
                        <span
                          className={`text-sm font-extrabold num-value ${
                            !row.countedInMonth
                              ? 'line-through text-[#94A3B8]'
                              : row.direction === 'entrada'
                                ? 'text-[#047857] dark:text-[#10B981]'
                                : 'text-[#B91C1C] dark:text-[#F87171]'
                          }`}
                        >
                          {row.direction === 'entrada' ? '+' : '-'}
                          {formatMoney(row.amount, hideValues)}
                        </span>

                        {!cycleLocked && (
                          <div className="flex items-center gap-1">
                            {row.rawTx &&
                              row.rawTx.kind !== 'cartao' &&
                              onToggleExcludedFromMonthCost && (
                                <button
                                  type="button"
                                  onClick={() => onToggleExcludedFromMonthCost(row.rawTx!)}
                                  className="px-2 py-1 rounded-lg border border-[#E2E8F0] dark:border-[#243044] text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8] hover:bg-[#F1F5F9]"
                                  title="Alternar se entra no custo do mês"
                                >
                                  {row.excludedFromMonthCost ? 'Incluir' : 'No custo'}
                                </button>
                              )}
                            {row.rawTx && (
                              <button
                                type="button"
                                onClick={() => onToggleChecked(row.rawTx!)}
                                className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border ${
                                  row.checked
                                    ? 'border-[#047857]/35 bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                                    : 'border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#CBD5E1] hover:border-[#047857]'
                                }`}
                                title={row.checked ? 'Desmarcar pago' : 'Marcar como pago'}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span className="hidden md:inline">
                                  {row.checked ? 'Pago' : 'Pagar'}
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleEditShortcut(row)}
                              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B]"
                              title="Editar lançamento"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRow(row)}
                              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#EF4444]/15"
                              title="Excluir lançamento"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Delete confirmation modal */}
      {confirmDeleteRow && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setConfirmDeleteRow(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Excluir lançamento do extrato?
            </h3>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              <strong>{confirmDeleteRow.description}</strong> ·{' '}
              {formatISOToBR(confirmDeleteRow.date)} ·{' '}
              <strong className="num-value">
                {formatMoney(confirmDeleteRow.amount, hideValues)}
              </strong>
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteRow(null)}
                className="min-h-[38px] px-3.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="min-h-[38px] px-4 rounded-xl bg-[#B91C1C] text-white text-xs font-bold hover:bg-[#991B1B]"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Bulk Edit & Bulk Delete Modals (Extrato) */}
      <BulkEditTransactionsModal
        open={bulkEditOpen}
        onClose={() => setBulkEditOpen(false)}
        selectedTransactions={filteredRows
          .filter((r) => selectedIds.has(r.id) && r.rawTx)
          .map((r) => r.rawTx!)}
        competencia={selectedCompetencia}
        categories={categories}
        cards={activeCards}
        hideValues={hideValues}
        isCycleLocked={cycleLocked}
        isMaster={isMaster}
        onConfirm={(payload) => {
          const targets = filteredRows
            .filter((r) => selectedIds.has(r.id) && r.rawTx)
            .map((r) => r.rawTx!);
          if (targets.length > 0 && onBulkEditTransactions) {
            onBulkEditTransactions(targets, payload, selectedCompetencia);
            setSelectedIds(new Set());
          }
        }}
      />

      <BulkDeleteTransactionsModal
        open={bulkDeleteOpen}
        onClose={() => {
          setBulkDeleteOpen(false);
          setBulkDeleteFilterLabel(undefined);
        }}
        db={db}
        selectedTransactions={filteredRows
          .filter((r) => selectedIds.has(r.id) && r.rawTx)
          .map((r) => r.rawTx!)}
        selectedTransfers={filteredRows
          .filter((r) => selectedIds.has(r.id) && r.rawTransfer)
          .map((r) => r.rawTransfer!)}
        competencia={selectedCompetencia}
        filterLabel={bulkDeleteFilterLabel}
        hideValues={hideValues}
        isCycleLocked={cycleLocked}
        isMaster={isMaster}
        onConfirm={(scope, options) => {
          const selectedRows = filteredRows.filter((r) => selectedIds.has(r.id));
          const txs = selectedRows
            .map((r) => r.rawTx)
            .filter((t): t is FinanceTransaction => Boolean(t));
          const transfers = selectedRows
            .map((r) => r.rawTransfer)
            .filter((t): t is InterTransferEntry => Boolean(t));
          if ((txs.length > 0 || transfers.length > 0) && onBulkDeleteTransactions) {
            onBulkDeleteTransactions(txs, scope, {
              transfers,
              downloadJson: options.downloadJson,
              downloadCsv: options.downloadCsv,
              competencia: selectedCompetencia,
              filterLabel: bulkDeleteFilterLabel,
            });
            setSelectedIds(new Set());
            setBulkDeleteFilterLabel(undefined);
          }
        }}
      />
    </div>
  );
};
