import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Database,
  Loader2,
  Lock,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  HistoricalCashViewMode,
  HistoricalClosingSummary,
  LocalFinanceDB,
} from '../types/finance';
import {
  computePartnership7030Split,
  getConsolidatedHistoricalSeries,
  PARTNERSHIP_START_COMPETENCIA,
  type HistoricalCyclePoint,
  type HistoricalPhaseKey,
} from '../storage/localDb';
import { formatCompetenciaShort, formatMoney, parseBRL } from '../utils/format';
import { resolverConfigVisaoCiclo } from '../utils/fechamentoGovernanca';

interface FullHistoryModalProps {
  open: boolean;
  db: LocalFinanceDB;
  selectedCompetencia: string;
  hideValues: boolean;
  isMaster?: boolean;
  cashViewMode?: HistoricalCashViewMode;
  onChangeCashViewMode?: (mode: HistoricalCashViewMode) => void;
  onSelectCompetencia: (comp: string) => void;
  onSaveHistoricalCycle?: (summary: HistoricalClosingSummary) => Promise<void> | void;
  onDeleteHistoricalCycle?: (ciclo: string) => Promise<void> | void;
  onOpenGlobalSearch?: () => void;
  onClose: () => void;
}

type PhaseFilter = 'todos' | HistoricalPhaseKey;

const PHASE_META: Record<
  HistoricalPhaseKey,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  legado: {
    label: 'Legado (2022-09 a 2025-12)',
    shortLabel: 'Legado',
    badgeClass: 'bg-[#F1F5F9] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1]',
  },
  pre_parceria: {
    label: 'Pré-Parceria (2026-01 a 2026-02)',
    shortLabel: 'Pré-Parceria',
    badgeClass: 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]',
  },
  parceria: {
    label: 'Parceria 70/30 (2026-03+)',
    shortLabel: 'Parceria 70/30',
    badgeClass: 'bg-[#DBEAFE] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#93C5FD]',
  },
};

function formatInputMoney(val: number): string {
  if (!Number.isFinite(val)) return '0,00';
  return val.toFixed(2).replace('.', ',');
}

function parseSignedBRL(raw: string): number {
  const clean = (raw || '').trim().replace(/−/g, '-');
  if (!clean) return 0;
  const isNeg = clean.startsWith('-');
  const absVal = parseBRL(clean.replace(/^-/, ''));
  return Number((isNeg ? -absVal : absVal).toFixed(2));
}

export function FullHistoryModal({
  open,
  db,
  selectedCompetencia,
  hideValues,
  isMaster = false,
  cashViewMode: controlledCashViewMode,
  onChangeCashViewMode,
  onSelectCompetencia,
  onSaveHistoricalCycle,
  onDeleteHistoricalCycle,
  onOpenGlobalSearch,
  onClose,
}: FullHistoryModalProps) {
  const [phaseFilter, setPhaseFilter] = useState<PhaseFilter>('todos');
  const [searchQuery, setSearchQuery] = useState('');
  const [localCashViewMode, setLocalCashViewMode] = useState<HistoricalCashViewMode>('caixa_real');
  const cashViewMode = controlledCashViewMode ?? localCashViewMode;
  const setCashViewMode = (mode: HistoricalCashViewMode) => {
    setLocalCashViewMode(mode);
    onChangeCashViewMode?.(mode);
  };

  // Edit modal state
  const [editingPoint, setEditingPoint] = useState<HistoricalCyclePoint | null>(null);
  const [editStatus, setEditStatus] = useState<'Aberto' | 'Travado'>('Travado');
  const [editVendaBruta, setEditVendaBruta] = useState('');
  const [editEntradas, setEditEntradas] = useState('');
  const [editCompromissos, setEditCompromissos] = useState('');
  const [editLiquido, setEditLiquido] = useState('');
  const [editLiquidoManual, setEditLiquidoManual] = useState(false);
  const [editRetiradaCrystian, setEditRetiradaCrystian] = useState('');
  const [editObservacoes, setEditObservacoes] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Delete confirmation modal state
  const [deletingPoint, setDeletingPoint] = useState<HistoricalCyclePoint | null>(null);
  const [deleteCodeInput, setDeleteCodeInput] = useState('');
  const [deleteLockedConfirmed, setDeleteLockedConfirmed] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const canManageHistory = Boolean(
    isMaster && onSaveHistoricalCycle && onDeleteHistoricalCycle
  );

  const allSeries = useMemo(
    () => getConsolidatedHistoricalSeries(db, cashViewMode),
    [db, cashViewMode]
  );

  const counts = useMemo(() => {
    let legado = 0;
    let pre = 0;
    let parceria = 0;
    for (const pt of allSeries) {
      if (pt.phase === 'legado') legado += 1;
      else if (pt.phase === 'pre_parceria') pre += 1;
      else parceria += 1;
    }
    return { total: allSeries.length, legado, pre, parceria };
  }, [allSeries]);

  const filteredRows = useMemo(() => {
    const q = searchQuery
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    return [...allSeries]
      .reverse()
      .filter((pt) => {
        if (phaseFilter !== 'todos' && pt.phase !== phaseFilter) return false;
        if (!q) return true;
        const haystack = `${pt.competencia} ${pt.label} ${pt.year} ${pt.status} ${PHASE_META[pt.phase].label}`
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        return haystack.includes(q);
      });
  }, [allSeries, phaseFilter, searchQuery]);

  const filteredTotals = useMemo(() => {
    let entradas = 0;
    let debitos = 0;
    let saldo = 0;
    let repasse30 = 0;
    let retiradaCrystianTotal = 0;
    for (const pt of filteredRows) {
      entradas += pt.entradasInter;
      debitos += pt.debitos;
      saldo += pt.saldoLiquido;
      repasse30 += pt.partnershipRepasse30 ?? 0;
      retiradaCrystianTotal += pt.retiradaCrystian;
    }
    return {
      entradas: Number(entradas.toFixed(2)),
      debitos: Number(debitos.toFixed(2)),
      saldo: Number(saldo.toFixed(2)),
      repasse30: Number(repasse30.toFixed(2)),
      retiradaCrystianTotal: Number(retiradaCrystianTotal.toFixed(2)),
    };
  }, [filteredRows]);

  if (!open) return null;

  const openEditModal = (pt: HistoricalCyclePoint) => {
    const existing = db.historicoFechamento?.[pt.competencia];
    const venda = existing ? existing.vendaBrutaRefMesAnt : pt.vendaBruta;
    const entradas = existing ? existing.totalEntradasInter : pt.entradasInter;
    const compromissos = existing ? existing.totalCompromissos : pt.debitos;
    const liquido = existing ? existing.liquidoTotal : pt.saldoLiquidoReal;
    const crystian = existing?.retiradaInvestimentoCrystian ?? pt.retiradaCrystian ?? 0;
    const autoCalc = Number((entradas - compromissos).toFixed(2));
    const statusLower = (existing?.status || pt.status || '').toLowerCase();
    const normalizedStatus: 'Aberto' | 'Travado' =
      statusLower === 'travado' || statusLower === 'fechado' ? 'Travado' : 'Aberto';

    setEditingPoint(pt);
    setEditStatus(normalizedStatus);
    setEditVendaBruta(formatInputMoney(venda));
    setEditEntradas(formatInputMoney(entradas));
    setEditCompromissos(formatInputMoney(compromissos));
    setEditLiquido(formatInputMoney(liquido));
    setEditLiquidoManual(Math.abs(liquido - autoCalc) > 0.01);
    setEditRetiradaCrystian(formatInputMoney(crystian));
    setEditObservacoes(existing?.observacoes || db.monthlyClosings?.[pt.competencia]?.notes || '');
  };

  const handleEntradasChange = (val: string) => {
    setEditEntradas(val);
    if (!editLiquidoManual) {
      const nextLiq = Number((parseSignedBRL(val) - parseSignedBRL(editCompromissos)).toFixed(2));
      setEditLiquido(formatInputMoney(nextLiq));
    }
  };

  const handleCompromissosChange = (val: string) => {
    setEditCompromissos(val);
    if (!editLiquidoManual) {
      const nextLiq = Number((parseSignedBRL(editEntradas) - parseSignedBRL(val)).toFixed(2));
      setEditLiquido(formatInputMoney(nextLiq));
    }
  };

  const handleResetAutoLiquido = () => {
    const nextLiq = Number(
      (parseSignedBRL(editEntradas) - parseSignedBRL(editCompromissos)).toFixed(2)
    );
    setEditLiquido(formatInputMoney(nextLiq));
    setEditLiquidoManual(false);
  };

  const parsedEditVenda = Math.max(0, parseSignedBRL(editVendaBruta));
  const parsedEditEntradas = parseSignedBRL(editEntradas);
  const parsedEditCompromissos = Math.max(0, parseSignedBRL(editCompromissos));
  const parsedEditLiquido = parseSignedBRL(editLiquido);
  const parsedEditCrystian = Math.max(0, Math.abs(parseSignedBRL(editRetiradaCrystian)));
  const parsedEditOperacionalLimpo = Number((parsedEditLiquido + parsedEditCrystian).toFixed(2));
  const editRule7030 = editingPoint
    ? computePartnership7030Split(editingPoint.competencia, parsedEditLiquido)
    : null;

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingPoint || !onSaveHistoricalCycle) return;
    setIsSavingEdit(true);
    try {
      const existing = db.historicoFechamento?.[editingPoint.competencia];
      const split = computePartnership7030Split(editingPoint.competencia, parsedEditLiquido);
      const retencaoPct =
        parsedEditVenda > 0
          ? Number(
              Math.max(0, ((parsedEditVenda - parsedEditEntradas) / parsedEditVenda) * 100).toFixed(
                2
              )
            )
          : existing?.retencaoShoppbudPct ?? 0;

      const updated: HistoricalClosingSummary = {
        ciclo: editingPoint.competencia,
        dataFechamento:
          editStatus === 'Travado'
            ? existing?.dataFechamento || new Date().toISOString().slice(0, 10)
            : existing?.dataFechamento || '',
        status: editStatus,
        vendaBrutaRefMesAnt: Number(parsedEditVenda.toFixed(2)),
        retencaoShoppbudPct: existing?.retencaoShoppbudPct ?? retencaoPct,
        entradaShoppbudInter: existing?.entradaShoppbudInter ?? 0,
        entradaPagBankInter: existing?.entradaPagBankInter ?? 0,
        entradaZeuConfirmada: existing?.entradaZeuConfirmada ?? 0,
        totalEntradasInter: Number(parsedEditEntradas.toFixed(2)),
        totalCompromissos: Number(parsedEditCompromissos.toFixed(2)),
        pagoNoCiclo: existing ? existing.pagoNoCiclo : Number(parsedEditCompromissos.toFixed(2)),
        pendenteNoCiclo: existing ? existing.pendenteNoCiclo : 0,
        liquidoTotal: Number(parsedEditLiquido.toFixed(2)),
        retidoLoja70: split.retidoLoja70,
        repasseEvandro30: split.repasseEvandro30,
        adiantamentosEvandro: existing?.adiantamentosEvandro ?? 0,
        semDistribuicaoDeficit: split.semDistribuicaoDeficit,
        observacoes: editObservacoes.trim() || undefined,
        retiradaInvestimentoCrystian: Number(parsedEditCrystian.toFixed(2)),
        source: 'manual_history_edit',
      };

      await onSaveHistoricalCycle(updated);
      setEditingPoint(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const openDeleteModal = (pt: HistoricalCyclePoint) => {
    setDeletingPoint(pt);
    setDeleteCodeInput('');
    setDeleteLockedConfirmed(false);
  };

  const isDeletingLocked = Boolean(
    deletingPoint &&
      (deletingPoint.status.toLowerCase() === 'travado' ||
        deletingPoint.status.toLowerCase() === 'fechado')
  );
  const canConfirmDelete = Boolean(
    deletingPoint &&
      (!isDeletingLocked ||
        deleteLockedConfirmed ||
        deleteCodeInput.trim() === deletingPoint.competencia)
  );

  const handleConfirmDelete = async () => {
    if (!deletingPoint || !onDeleteHistoricalCycle || !canConfirmDelete) return;
    setIsDeleting(true);
    try {
      await onDeleteHistoricalCycle(deletingPoint.competencia);
      setDeletingPoint(null);
      setDeleteCodeInput('');
      setDeleteLockedConfirmed(false);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleRowClick = (pt: HistoricalCyclePoint) => {
    onSelectCompetencia(pt.competencia);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="full-history-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl max-h-[90vh] flex flex-col bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="full-history-modal-title"
              className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2"
            >
              <Database className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
              <span>Histórico Consolidado Completo (Historico_Fechamento)</span>
            </h2>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Clique em qualquer ciclo para abrir o mês · {counts.total} ciclo(s) · Corte oficial
              Parceria 70/30: <strong>{PARTNERSHIP_START_COMPETENCIA}</strong>
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenGlobalSearch && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenGlobalSearch();
                }}
                className="min-h-[36px] px-3 rounded-xl border border-[#0057B8]/35 dark:border-[#3B82F6]/35 bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#93C5FD] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[#DBEAFE] dark:hover:bg-[#3B82F6]/25 transition-colors"
                title="Buscar gastos e entradas em todos os ciclos"
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Buscar lançamentos</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar histórico completo"
              className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filters + Search */}
        <div className="px-4 sm:px-5 py-3 bg-[#F8FAFC] dark:bg-[#0B0F17] border-b border-[#E2E8F0] dark:border-[#243044] space-y-2.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'todos', label: `Todos (${counts.total})` },
                  { id: 'legado', label: `Legado 2022-09 a 2025-12 (${counts.legado})` },
                  { id: 'pre_parceria', label: `Pré-Parceria 2026-01 a 2026-02 (${counts.pre})` },
                  { id: 'parceria', label: `Parceria 70/30 2026-03+ (${counts.parceria})` },
                ] as const
              ).map((tab) => {
                const active = phaseFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPhaseFilter(tab.id)}
                    className={`min-h-[34px] px-3 rounded-lg text-[11px] font-bold transition-colors ${
                      active
                        ? 'bg-[#0057B8] text-white'
                        : 'bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#CBD5E1] hover:border-[#0057B8]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full lg:w-64">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar ciclo (ex: 2024-08, Mar/26)..."
                className="w-full min-h-[36px] pl-8 pr-8 rounded-lg bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] text-xs text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#0057B8]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpar busca"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] dark:hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Cash View Mode Toggle: Caixa Real vs Operacional Limpa (sem Crystian — apenas ciclos pré-2026-03) */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            {phaseFilter !== 'parceria' &&
            (resolverConfigVisaoCiclo(selectedCompetencia).mostrarToggleSemCrystian ||
              phaseFilter === 'legado' ||
              phaseFilter === 'pre_parceria' ||
              filteredTotals.retiradaCrystianTotal > 0) ? (
              <div
                role="tablist"
                aria-label="Modo de leitura do saldo histórico"
                className="inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={cashViewMode === 'caixa_real'}
                  onClick={() => setCashViewMode('caixa_real')}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                    cashViewMode === 'caixa_real'
                      ? 'bg-[#0057B8] text-white'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  Caixa Real
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={cashViewMode === 'operacional_limpa'}
                  onClick={() => setCashViewMode('operacional_limpa')}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                    cashViewMode === 'operacional_limpa'
                      ? 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17]'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  Operacional Limpa (sem Crystian)
                </button>
              </div>
            ) : (
              <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA] text-[11px] font-bold">
                Caixa Real (Parceria Mar/26+)
              </span>
            )}
            {phaseFilter !== 'parceria' && filteredTotals.retiradaCrystianTotal > 0 && (
              <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] num-value">
                Retirada p/ Crystian no recorte:{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(filteredTotals.retiradaCrystianTotal, hideValues)}
                </strong>
              </span>
            )}
          </div>

          {/* Filtered Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] num-value">
            <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
              <span className="block text-[10px] font-semibold text-[#64748B]">
                Ciclos no recorte
              </span>
              <strong className="text-xs font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                {filteredRows.length} mês(es)
              </strong>
            </div>
            <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
              <span className="block text-[10px] font-semibold text-[#64748B]">
                Entradas (Inter)
              </span>
              <strong className="text-xs font-extrabold text-[#0057B8] dark:text-[#3B82F6]">
                {formatMoney(filteredTotals.entradas, hideValues)}
              </strong>
            </div>
            <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
              <span className="block text-[10px] font-semibold text-[#64748B]">Débitos</span>
              <strong className="text-xs font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(filteredTotals.debitos, hideValues)}
              </strong>
            </div>
            <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
              <span className="block text-[10px] font-semibold text-[#64748B]">
                {cashViewMode === 'operacional_limpa'
                  ? 'Saldo Operacional Limpo'
                  : 'Saldo Acumulado'}
              </span>
              <strong
                className={`text-xs font-extrabold ${
                  filteredTotals.saldo >= 0
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              >
                {formatMoney(filteredTotals.saldo, hideValues)}
              </strong>
            </div>
          </div>
        </div>

        {/* Table Body */}
        <div className="flex-1 overflow-auto">
          {filteredRows.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Nenhum ciclo encontrado para o filtro atual.
              </p>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                {counts.total === 0
                  ? 'Sincronize ou use "Importar da Planilha (Sobrescrever App)" em Configurações para carregar a aba Historico_Fechamento.'
                  : 'Limpe a busca ou altere o filtro de fase acima.'}
              </p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[#F1F5F9] dark:bg-[#0F172A] text-[10px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                <tr>
                  <th className="px-3 py-2.5">Ciclo</th>
                  <th className="px-2.5 py-2.5">Fase</th>
                  <th className="px-2.5 py-2.5 text-right">Venda Bruta</th>
                  <th className="px-2.5 py-2.5 text-right">Entradas Inter</th>
                  <th className="px-2.5 py-2.5 text-right">Débitos</th>
                  <th className="px-2.5 py-2.5 text-right">Saldo Líquido</th>
                  <th className="px-2.5 py-2.5 text-right">Repasse 30%</th>
                  <th className="px-2.5 py-2.5 text-right">Status / Modo</th>
                  {canManageHistory && (
                    <th className="sticky right-0 z-20 px-3 py-2.5 text-right bg-[#F1F5F9] dark:bg-[#0F172A] border-l border-[#E2E8F0] dark:border-[#243044] shadow-[-6px_0_12px_-6px_rgba(15,23,42,0.12)]">
                      Ações
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
                {filteredRows.map((pt) => {
                  const isActive = pt.competencia === selectedCompetencia;
                  const meta = PHASE_META[pt.phase];
                  const isLockedStatus =
                    pt.status.toLowerCase() === 'travado' ||
                    pt.status.toLowerCase() === 'fechado';
                  return (
                    <tr
                      key={pt.competencia}
                      onClick={() => handleRowClick(pt)}
                      className={`cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#DBEAFE]/60 dark:bg-[#3B82F6]/20'
                          : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1D273B]/70'
                      }`}
                    >
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                            {pt.competencia}
                          </span>
                          <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                            ({formatCompetenciaShort(pt.competencia)})
                          </span>
                          {isActive && (
                            <span className="px-1.5 py-0.5 rounded bg-[#0057B8] text-white text-[9px] font-bold">
                              Visualizando
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold ${meta.badgeClass}`}
                        >
                          {meta.shortLabel}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right num-value text-[#475569] dark:text-[#CBD5E1]">
                        {pt.vendaBruta > 0 ? formatMoney(pt.vendaBruta, hideValues) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right num-value font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                        {formatMoney(pt.entradasInter, hideValues)}
                      </td>
                      <td className="px-3 py-2.5 text-right num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(pt.debitos, hideValues)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right num-value font-extrabold ${
                          pt.saldoLiquido >= 0
                            ? 'text-[#047857] dark:text-[#10B981]'
                            : 'text-[#B91C1C] dark:text-[#EF4444]'
                        }`}
                      >
                        <div>{formatMoney(pt.saldoLiquido, hideValues)}</div>
                        {pt.retiradaCrystian > 0 && (
                          <div className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                            {cashViewMode === 'operacional_limpa'
                              ? `Real: ${formatMoney(pt.saldoLiquidoReal, hideValues)}`
                              : `Crystian: ${formatMoney(pt.retiradaCrystian, hideValues)}`}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right num-value text-[#475569] dark:text-[#CBD5E1]">
                        {pt.phase === 'parceria'
                          ? formatMoney(pt.partnershipRepasse30 ?? 0, hideValues)
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {pt.isHistoricalFallback && (
                            <span className="px-1.5 py-0.5 rounded bg-[#E0E7FF] dark:bg-[#4338CA]/30 text-[#3730A3] dark:text-[#A5B4FC] text-[10px] font-bold">
                              Histórico/Consolidado
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center gap-0.5 text-[10px] font-bold ${
                              isLockedStatus
                                ? 'text-[#047857] dark:text-[#10B981]'
                                : 'text-[#B45309] dark:text-[#F59E0B]'
                            }`}
                          >
                            {isLockedStatus && <Lock className="w-3 h-3" />}
                            {pt.status}
                          </span>
                        </div>
                      </td>
                      {canManageHistory && (
                        <td
                          className={`sticky right-0 z-10 px-3 py-2 text-right whitespace-nowrap border-l border-[#E2E8F0] dark:border-[#243044] shadow-[-6px_0_12px_-6px_rgba(15,23,42,0.12)] ${
                            isActive
                              ? 'bg-[#EFF6FF] dark:bg-[#192844]'
                              : 'bg-white dark:bg-[#141B29]'
                          }`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              title={`Editar ciclo ${pt.competencia}`}
                              aria-label={`Editar ciclo ${pt.competencia}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                openEditModal(pt);
                              }}
                              className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8] hover:text-[#0057B8] dark:hover:text-[#3B82F6] hover:bg-[#EFF6FF] dark:hover:bg-[#3B82F6]/15 transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title={`Apagar ciclo ${pt.competencia}`}
                              aria-label={`Apagar ciclo ${pt.competencia}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                openDeleteModal(pt);
                              }}
                              className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8] hover:text-[#B91C1C] dark:hover:text-[#EF4444] hover:bg-[#FEE2E2]/70 dark:hover:bg-[#EF4444]/15 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Sub-modal 1: Editar Ciclo Histórico */}
      {editingPoint && editRule7030 && (
        <div
          className="fixed inset-0 z-[60] bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-historical-cycle-title"
          onClick={(e) => {
            e.stopPropagation();
            if (!isSavingEdit) setEditingPoint(null);
          }}
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="edit-historical-cycle-title"
                  className="text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2"
                >
                  <Pencil className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                  <span>Editar Ciclo Histórico</span>
                </h3>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                  Atualiza o app local, a linha correspondente em{' '}
                  <strong>Historico_Fechamento</strong> no Google Sheets e o Log de Auditoria.
                </p>
              </div>
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={() => setEditingPoint(null)}
                aria-label="Fechar edição"
                className="p-1.5 rounded-lg text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                  Ciclo (somente leitura)
                </label>
                <input
                  type="text"
                  readOnly
                  value={`${editingPoint.competencia} (${formatCompetenciaShort(
                    editingPoint.competencia
                  )})`}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F1F5F9] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-extrabold text-[#475569] dark:text-[#CBD5E1] cursor-not-allowed"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-hist-status"
                  className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1"
                >
                  Status
                </label>
                <select
                  id="edit-hist-status"
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as 'Aberto' | 'Travado')}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]"
                >
                  <option value="Travado">Travado</option>
                  <option value="Aberto">Aberto</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="edit-hist-venda"
                  className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1"
                >
                  Venda_Bruta_Ref_Mes_Ant (R$)
                </label>
                <input
                  id="edit-hist-venda"
                  type="text"
                  inputMode="decimal"
                  value={editVendaBruta}
                  onChange={(e) => setEditVendaBruta(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-hist-entradas"
                  className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1"
                >
                  Total_Entradas_Inter (R$)
                </label>
                <input
                  id="edit-hist-entradas"
                  type="text"
                  inputMode="decimal"
                  value={editEntradas}
                  onChange={(e) => handleEntradasChange(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-hist-compromissos"
                  className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1"
                >
                  Total_Compromissos (R$)
                </label>
                <input
                  id="edit-hist-compromissos"
                  type="text"
                  inputMode="decimal"
                  value={editCompromissos}
                  onChange={(e) => handleCompromissosChange(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="edit-hist-liquido"
                    className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8]"
                  >
                    Liquido_Total (R$)
                  </label>
                  {editLiquidoManual && (
                    <button
                      type="button"
                      onClick={handleResetAutoLiquido}
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      Auto
                    </button>
                  )}
                </div>
                <input
                  id="edit-hist-liquido"
                  type="text"
                  inputMode="decimal"
                  value={editLiquido}
                  onChange={(e) => {
                    setEditLiquido(e.target.value);
                    setEditLiquidoManual(true);
                  }}
                  className={`w-full min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-extrabold num-value focus:outline-none focus:ring-2 focus:ring-[#0057B8] ${
                    parsedEditLiquido >= 0
                      ? 'text-[#047857] dark:text-[#10B981]'
                      : 'text-[#B91C1C] dark:text-[#EF4444]'
                  }`}
                />
                <p className="text-[10px] text-[#64748B] mt-0.5">
                  {editLiquidoManual
                    ? 'Ajuste manual ativo (clique em Auto para Entradas − Compromissos)'
                    : 'Calculado automaticamente: Entradas − Compromissos'}
                </p>
              </div>
            </div>

            {/* Retirada_Investimento_Crystian */}
            <div>
              <label
                htmlFor="edit-hist-crystian"
                className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1"
              >
                Retirada_Investimento_Crystian (R$)
              </label>
              <input
                id="edit-hist-crystian"
                type="text"
                inputMode="decimal"
                value={editRetiradaCrystian}
                onChange={(e) => setEditRetiradaCrystian(e.target.value)}
                placeholder="0,00"
                className="w-full min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]"
              />
              <p className="text-[10px] text-[#64748B] mt-0.5 num-value">
                {parsedEditCrystian > 0
                  ? `Caixa operacional limpo (Liquido_Total + Crystian): ${formatMoney(
                      parsedEditOperacionalLimpo,
                      hideValues
                    )} · não altera 70/30`
                  : 'Opcional · usado apenas na visão Operacional Limpa (sem alterar 70/30)'}
              </p>
            </div>

            {/* Automatic 70/30 Rule Preview */}
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Regra 70/30 automática ao salvar
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                    editRule7030.isPartnership
                      ? 'bg-[#DBEAFE] dark:bg-[#3B82F6]/20 text-[#0057B8] dark:text-[#93C5FD]'
                      : 'bg-[#E2E8F0] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1]'
                  }`}
                >
                  {editRule7030.isPartnership
                    ? `Parceria (${PARTNERSHIP_START_COMPETENCIA}+)`
                    : `Legado (< ${PARTNERSHIP_START_COMPETENCIA})`}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 num-value text-[11px] pt-1">
                <div>
                  <span className="text-[#64748B] block">Retido_Loja_70</span>
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(editRule7030.retidoLoja70, hideValues)}
                  </strong>
                </div>
                <div>
                  <span className="text-[#64748B] block">Repasse_Evandro_30</span>
                  <strong className="text-[#0057B8] dark:text-[#3B82F6]">
                    {formatMoney(editRule7030.repasseEvandro30, hideValues)}
                  </strong>
                </div>
              </div>
              {!editRule7030.isPartnership ? (
                <p className="text-[10px] text-[#64748B]">
                  Ciclo anterior a {PARTNERSHIP_START_COMPETENCIA}: Retido_Loja_70 e
                  Repasse_Evandro_30 mantidos em R$ 0,00.
                </p>
              ) : parsedEditLiquido <= 0 ? (
                <p className="text-[10px] text-[#B45309] dark:text-[#F59E0B]">
                  Saldo zerado ou negativo: trava de saldo positivo mantém 70/30 em R$ 0,00.
                </p>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="edit-hist-obs"
                className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1"
              >
                Observacoes
              </label>
              <textarea
                id="edit-hist-obs"
                rows={2}
                value={editObservacoes}
                onChange={(e) => setEditObservacoes(e.target.value)}
                placeholder="Notas do fechamento ou motivo da correção..."
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={() => setEditingPoint(null)}
                className="min-h-[40px] px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSavingEdit}
                className="min-h-[40px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {isSavingEdit ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>Salvar alterações</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sub-modal 2: Confirmar Exclusão de Ciclo Histórico */}
      {deletingPoint && (
        <div
          className="fixed inset-0 z-[60] bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-historical-cycle-title"
          onClick={(e) => {
            e.stopPropagation();
            if (!isDeleting) setDeletingPoint(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-[#141B29] border border-[#B91C1C]/40 rounded-2xl shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#EF4444] flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="delete-historical-cycle-title"
                  className="text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Apagar ciclo {deletingPoint.competencia}?
                </h3>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-1 leading-relaxed">
                  Remove este registro da memória local do app e exclui apenas a linha{' '}
                  <strong>{deletingPoint.competencia}</strong> na aba{' '}
                  <strong>Historico_Fechamento</strong> do Google Sheets (mantendo todos os outros
                  ciclos intactos).
                </p>
                {!deletingPoint.isHistoricalFallback && (
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] mt-1">
                    Obs.: lançamentos detalhados de cartões/entradas desse mês não são apagados —
                    apenas o consolidado histórico.
                  </p>
                )}
              </div>
            </div>

            <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3 grid grid-cols-3 gap-2 text-[11px] num-value">
              <div>
                <span className="block text-[10px] text-[#64748B]">Entradas</span>
                <strong className="text-[#0057B8] dark:text-[#3B82F6]">
                  {formatMoney(deletingPoint.entradasInter, hideValues)}
                </strong>
              </div>
              <div>
                <span className="block text-[10px] text-[#64748B]">Débitos</span>
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(deletingPoint.debitos, hideValues)}
                </strong>
              </div>
              <div>
                <span className="block text-[10px] text-[#64748B]">Líquido</span>
                <strong
                  className={
                    deletingPoint.saldoLiquido >= 0
                      ? 'text-[#047857] dark:text-[#10B981]'
                      : 'text-[#B91C1C] dark:text-[#EF4444]'
                  }
                >
                  {formatMoney(deletingPoint.saldoLiquido, hideValues)}
                </strong>
              </div>
            </div>

            {isDeletingLocked && (
              <div className="rounded-xl bg-[#FEF3C7] dark:bg-[#F59E0B]/15 border border-[#F59E0B]/50 p-3.5 space-y-2.5">
                <div className="flex items-start gap-2 text-xs font-bold text-[#92400E] dark:text-[#FCD34D]">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Este ciclo está Travado. Digite o código do ciclo {deletingPoint.competencia} ou
                    confirme para remover.
                  </span>
                </div>
                <input
                  type="text"
                  value={deleteCodeInput}
                  onChange={(e) => setDeleteCodeInput(e.target.value)}
                  placeholder={`Digite ${deletingPoint.competencia}`}
                  className="w-full min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#0B0F17] border border-[#F59E0B]/60 text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#F59E0B]"
                />
                <label className="flex items-center gap-2 text-[11px] font-semibold text-[#92400E] dark:text-[#FCD34D] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deleteLockedConfirmed}
                    onChange={(e) => setDeleteLockedConfirmed(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#B91C1C]"
                  />
                  <span>Confirmo a exclusão deste ciclo Travado ({deletingPoint.competencia})</span>
                </label>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingPoint(null)}
                className="min-h-[40px] px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!canConfirmDelete || isDeleting}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[40px] px-4 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45"
              >
                {isDeleting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>Confirmar exclusão</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
