import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, History } from 'lucide-react';
import type {
  HistoricalCashViewMode,
  HistoricalClosingSummary,
  LocalFinanceDB,
} from '../types/finance';
import { getNavigableCycles } from '../storage/localDb';
import { addMonthsToCompetencia } from '../utils/format';
import { FullHistoryModal } from './FullHistoryModal';

interface CycleNavigationBarProps {
  db: LocalFinanceDB;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  hideValues: boolean;
  isMaster?: boolean;
  cashViewMode?: HistoricalCashViewMode;
  onChangeCashViewMode?: (mode: HistoricalCashViewMode) => void;
  onSaveHistoricalCycle?: (summary: HistoricalClosingSummary) => Promise<void> | void;
  onDeleteHistoricalCycle?: (ciclo: string) => Promise<void> | void;
  onOpenGlobalSearch?: () => void;
}

const MONTHS_OPTIONS = [
  { value: '01', label: '01 · Janeiro', short: '01 (Jan)' },
  { value: '02', label: '02 · Fevereiro', short: '02 (Fev)' },
  { value: '03', label: '03 · Março', short: '03 (Mar)' },
  { value: '04', label: '04 · Abril', short: '04 (Abr)' },
  { value: '05', label: '05 · Maio', short: '05 (Mai)' },
  { value: '06', label: '06 · Junho', short: '06 (Jun)' },
  { value: '07', label: '07 · Julho', short: '07 (Jul)' },
  { value: '08', label: '08 · Agosto', short: '08 (Ago)' },
  { value: '09', label: '09 · Setembro', short: '09 (Set)' },
  { value: '10', label: '10 · Outubro', short: '10 (Out)' },
  { value: '11', label: '11 · Novembro', short: '11 (Nov)' },
  { value: '12', label: '12 · Dezembro', short: '12 (Dez)' },
] as const;

export function CycleNavigationBar({
  db,
  selectedCompetencia,
  onChangeCompetencia,
  hideValues,
  isMaster = false,
  cashViewMode,
  onChangeCashViewMode,
  onSaveHistoricalCycle,
  onDeleteHistoricalCycle,
  onOpenGlobalSearch,
}: CycleNavigationBarProps) {
  const [historyOpen, setHistoryOpen] = useState(false);

  const [selectedYear, selectedMonth] = useMemo(() => {
    const m = /^(\d{4})-(\d{2})$/.exec(selectedCompetencia);
    if (m) return [m[1], m[2]];
    const now = new Date();
    return [String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0')];
  }, [selectedCompetencia]);

  const navigableCycles = useMemo(
    () => getNavigableCycles(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const years = useMemo(() => {
    let minYear = 2022;
    let maxYear = 2027;
    for (const c of navigableCycles) {
      const y = Number.parseInt(c.slice(0, 4), 10);
      if (Number.isFinite(y)) {
        if (y < minYear) minYear = y;
        if (y > maxYear) maxYear = y;
      }
    }
    const selY = Number.parseInt(selectedYear, 10);
    if (Number.isFinite(selY)) {
      if (selY < minYear) minYear = selY;
      if (selY > maxYear) maxYear = selY;
    }
    const list: string[] = [];
    for (let y = maxYear; y >= minYear; y -= 1) {
      list.push(String(y));
    }
    return list;
  }, [navigableCycles, selectedYear]);

  const historicoCount = useMemo(
    () => Object.keys(db.historicoFechamento || {}).length,
    [db.historicoFechamento]
  );

  const cycleHasData = (comp: string): boolean =>
    Boolean(
      db.historicoFechamento?.[comp] ||
        db.monthlyClosings?.[comp] ||
        (db.transactions || []).some((t) => t.competencia === comp) ||
        (db.interTransfers || []).some((t) => t.competencia === comp)
    );

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] hover:border-[#0057B8] hover:text-[#0057B8] dark:hover:text-[#3B82F6] transition-colors"
          aria-label="Mês anterior"
          title="Mês anterior"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <select
          aria-label="Selecionar Ano"
          value={selectedYear}
          onChange={(e) => onChangeCompetencia(`${e.target.value}-${selectedMonth}`)}
          className="min-h-[38px] px-2.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]"
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>

        <select
          aria-label="Selecionar Mês"
          value={selectedMonth}
          onChange={(e) => onChangeCompetencia(`${selectedYear}-${e.target.value}`)}
          className="min-h-[38px] px-2.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]"
        >
          {MONTHS_OPTIONS.map((m) => {
            const comp = `${selectedYear}-${m.value}`;
            const hasHist = Boolean(db.historicoFechamento?.[comp]);
            const hasAny = hasHist || cycleHasData(comp);
            return (
              <option key={m.value} value={m.value}>
                {m.label}
                {hasHist ? ' · Hist.' : hasAny ? ' •' : ''}
              </option>
            );
          })}
        </select>

        <button
          type="button"
          onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, 1))}
          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] hover:border-[#0057B8] hover:text-[#0057B8] dark:hover:text-[#3B82F6] transition-colors"
          aria-label="Próximo mês"
          title="Próximo mês"
        >
          <ChevronRight className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setHistoryOpen(true)}
          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-[#0057B8]/40 dark:border-[#3B82F6]/40 bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#93C5FD] hover:bg-[#DBEAFE] dark:hover:bg-[#3B82F6]/25 text-xs font-bold transition-colors"
        >
          <History className="w-3.5 h-3.5 shrink-0" />
          <span>Ver todo o histórico</span>
          {historicoCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-md bg-white/80 dark:bg-[#0B0F17]/70 text-[10px] font-extrabold num-value">
              {historicoCount}
            </span>
          )}
        </button>
      </div>

      <FullHistoryModal
        open={historyOpen}
        db={db}
        selectedCompetencia={selectedCompetencia}
        hideValues={hideValues}
        isMaster={isMaster}
        cashViewMode={cashViewMode}
        onChangeCashViewMode={onChangeCashViewMode}
        onSelectCompetencia={onChangeCompetencia}
        onSaveHistoricalCycle={onSaveHistoricalCycle}
        onDeleteHistoricalCycle={onDeleteHistoricalCycle}
        onOpenGlobalSearch={onOpenGlobalSearch}
        onClose={() => setHistoryOpen(false)}
      />
    </>
  );
}
