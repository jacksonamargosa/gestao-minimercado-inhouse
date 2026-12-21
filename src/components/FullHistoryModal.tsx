import { useMemo, useState } from 'react';
import { Database, Lock, Search, X } from 'lucide-react';
import type { LocalFinanceDB } from '../types/finance';
import {
  getConsolidatedHistoricalSeries,
  type HistoricalCyclePoint,
  type HistoricalPhaseKey,
} from '../storage/localDb';
import { formatCompetenciaShort, formatMoney } from '../utils/format';

interface FullHistoryModalProps {
  open: boolean;
  db: LocalFinanceDB;
  selectedCompetencia: string;
  hideValues: boolean;
  onSelectCompetencia: (comp: string) => void;
  onClose: () => void;
}

type PhaseFilter = 'todos' | HistoricalPhaseKey;

const PHASE_META: Record<
  HistoricalPhaseKey,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  legado: {
    label: 'Legado (2022–2025)',
    shortLabel: 'Legado',
    badgeClass: 'bg-[#F1F5F9] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1]',
  },
  pre_parceria: {
    label: 'Pré-Parceria (2026-01..04)',
    shortLabel: 'Pré-Parceria',
    badgeClass: 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]',
  },
  parceria: {
    label: 'Parceria 70/30 (2026-05+)',
    shortLabel: 'Parceria 70/30',
    badgeClass: 'bg-[#DBEAFE] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#93C5FD]',
  },
};

export function FullHistoryModal({
  open,
  db,
  selectedCompetencia,
  hideValues,
  onSelectCompetencia,
  onClose,
}: FullHistoryModalProps) {
  const [phaseFilter, setPhaseFilter] = useState<PhaseFilter>('todos');
  const [searchQuery, setSearchQuery] = useState('');

  const allSeries = useMemo(() => getConsolidatedHistoricalSeries(db), [db]);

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
    for (const pt of filteredRows) {
      entradas += pt.entradasInter;
      debitos += pt.debitos;
      saldo += pt.saldoLiquido;
      repasse30 += pt.partnershipRepasse30 ?? 0;
    }
    return {
      entradas: Number(entradas.toFixed(2)),
      debitos: Number(debitos.toFixed(2)),
      saldo: Number(saldo.toFixed(2)),
      repasse30: Number(repasse30.toFixed(2)),
    };
  }, [filteredRows]);

  if (!open) return null;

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
        className="w-full max-w-5xl max-h-[90vh] flex flex-col bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl shadow-2xl overflow-hidden"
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
              Clique em qualquer ciclo para abrir o mês diretamente · {counts.total} ciclo(s)
              carregado(s)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar histórico completo"
            className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filters + Search */}
        <div className="px-4 sm:px-5 py-3 bg-[#F8FAFC] dark:bg-[#0B0F17] border-b border-[#E2E8F0] dark:border-[#243044] space-y-2.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'todos', label: `Todos (${counts.total})` },
                  { id: 'legado', label: `Legado 2022–2025 (${counts.legado})` },
                  { id: 'pre_parceria', label: `Pré-Parceria 2026-01..04 (${counts.pre})` },
                  { id: 'parceria', label: `Parceria 70/30 2026-05+ (${counts.parceria})` },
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
                placeholder="Buscar ciclo (ex: 2024-08, Ago/25)..."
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
                Saldo Acumulado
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
                  <th className="px-4 py-2.5">Ciclo</th>
                  <th className="px-3 py-2.5">Fase</th>
                  <th className="px-3 py-2.5 text-right">Venda Bruta</th>
                  <th className="px-3 py-2.5 text-right">Entradas Inter</th>
                  <th className="px-3 py-2.5 text-right">Débitos</th>
                  <th className="px-3 py-2.5 text-right">Saldo Líquido</th>
                  <th className="px-3 py-2.5 text-right">Repasse 30%</th>
                  <th className="px-4 py-2.5 text-right">Status / Modo</th>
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
                              Aberto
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
                        {formatMoney(pt.saldoLiquido, hideValues)}
                      </td>
                      <td className="px-3 py-2.5 text-right num-value text-[#475569] dark:text-[#CBD5E1]">
                        {pt.phase === 'parceria'
                          ? formatMoney(pt.partnershipRepasse30 ?? 0, hideValues)
                          : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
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
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
