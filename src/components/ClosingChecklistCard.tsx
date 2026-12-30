import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { LocalFinanceDB } from '../types/finance';
import {
  CLOSING_CHECKLIST_EVENT,
  CLOSING_CHECKLIST_ITEMS,
  computeClosingChecklistDiagnostics,
  evaluateClosingChecklistGate,
  loadCycleClosingChecklist,
  saveCycleClosingChecklist,
  type ClosingChecklistGateResult,
  type ClosingChecklistItemId,
  type CycleClosingChecklistState,
} from '../utils/closingChecklist';
import { formatCompetenciaShort } from '../utils/format';

interface ClosingChecklistCardProps {
  db: LocalFinanceDB;
  competencia: string;
  pendingSyncCount?: number;
  compact?: boolean;
  onGateChange?: (gate: ClosingChecklistGateResult) => void;
}

export function ClosingChecklistCard({
  db,
  competencia,
  pendingSyncCount = 0,
  compact = false,
  onGateChange,
}: ClosingChecklistCardProps) {
  const [state, setState] = useState<CycleClosingChecklistState>(() =>
    loadCycleClosingChecklist(competencia)
  );

  useEffect(() => {
    setState(loadCycleClosingChecklist(competencia));
  }, [competencia]);

  useEffect(() => {
    const handleSync = (event: Event) => {
      const custom = event as CustomEvent<{ competencia?: string }>;
      if (!custom.detail?.competencia || custom.detail.competencia === competencia) {
        setState(loadCycleClosingChecklist(competencia));
      }
    };
    window.addEventListener(CLOSING_CHECKLIST_EVENT, handleSync);
    return () => window.removeEventListener(CLOSING_CHECKLIST_EVENT, handleSync);
  }, [competencia]);

  const gate = useMemo(() => evaluateClosingChecklistGate(state), [state]);
  const diagnostics = useMemo(
    () => computeClosingChecklistDiagnostics(db, competencia, pendingSyncCount),
    [db, competencia, pendingSyncCount]
  );

  useEffect(() => {
    onGateChange?.(gate);
  }, [gate, onGateChange]);

  const toggleItem = (id: ClosingChecklistItemId) => {
    setState((prev) => {
      const next: CycleClosingChecklistState = {
        ...prev,
        items: {
          ...prev.items,
          [id]: !prev.items[id],
        },
      };
      return saveCycleClosingChecklist(competencia, next);
    });
  };

  const togglePartialConfirm = (checked: boolean) => {
    setState((prev) =>
      saveCycleClosingChecklist(competencia, {
        ...prev,
        partialClosingConfirmed: checked,
      })
    );
  };

  return (
    <section
      className={`rounded-2xl border ${
        gate.allChecked
          ? 'border-[#047857]/35 bg-[#ECFDF5]/50 dark:bg-[#10B981]/8'
          : 'border-[#B45309]/35 bg-[#FEF3C7]/35 dark:bg-[#F59E0B]/8'
      } ${compact ? 'p-3.5 space-y-2.5' : 'p-4 sm:p-5 space-y-3'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-xs sm:text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
            {gate.allChecked ? (
              <CheckCircle2 className="w-4 h-4 text-[#047857] dark:text-[#10B981] shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B] shrink-0" />
            )}
            <span>
              Checklist Obrigatório de Fechamento ({formatCompetenciaShort(competencia)})
            </span>
          </h3>
          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
            O fechamento concreto (Travado) só ocorre após confirmar os 5 itens essenciais ou
            marcar explicitamente o fechamento parcial.
          </p>
        </div>
        <span
          className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold shrink-0 num-value ${
            gate.allChecked
              ? 'bg-[#047857] text-white dark:bg-[#10B981] dark:text-[#0B0F17]'
              : 'bg-[#B45309] text-white dark:bg-[#F59E0B] dark:text-[#0B0F17]'
          }`}
        >
          {gate.checkedCount}/{gate.totalCount}
        </span>
      </div>

      <div className="space-y-1.5">
        {CLOSING_CHECKLIST_ITEMS.map((item) => {
          const checked = Boolean(state.items[item.id]);
          const hint = diagnostics.hints[item.id];
          return (
            <label
              key={item.id}
              className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                checked
                  ? 'bg-white/90 dark:bg-[#141B29] border-[#047857]/35 dark:border-[#10B981]/35'
                  : 'bg-white/75 dark:bg-[#141B29]/80 border-[#E2E8F0] dark:border-[#243044]'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggleItem(item.id)}
                className="mt-0.5 shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <span
                  className={`block text-xs font-semibold leading-snug ${
                    checked
                      ? 'text-[#047857] dark:text-[#34D399]'
                      : 'text-[#0F172A] dark:text-[#F8FAFC]'
                  }`}
                >
                  {item.label}
                </span>
                <span
                  className={`block text-[10px] leading-snug ${
                    hint.tone === 'warn'
                      ? 'text-[#B45309] dark:text-[#FCD34D] font-semibold'
                      : hint.tone === 'ok'
                        ? 'text-[#047857] dark:text-[#34D399]'
                        : 'text-[#64748B] dark:text-[#94A3B8]'
                  }`}
                >
                  {hint.text}
                </span>
              </div>
            </label>
          );
        })}
      </div>

      {!gate.allChecked && (
        <div className="rounded-xl border border-[#B45309]/40 bg-white/85 dark:bg-[#0B0F17]/75 p-2.5 space-y-2 text-[11px]">
          <div className="flex items-start gap-2 text-[#92400E] dark:text-[#FCD34D] font-semibold">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              Faltam {gate.missingLabels.length} item(ns) para fechamento concreto. Trave apenas
              após concluir todos ou confirme o fechamento parcial abaixo.
            </span>
          </div>
          <label className="flex items-start gap-2 text-[#0F172A] dark:text-[#F8FAFC] font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={state.partialClosingConfirmed}
              onChange={(e) => togglePartialConfirm(e.target.checked)}
              className="mt-0.5 shrink-0"
            />
            <span>
              Confirmar fechamento parcial (autorizo travar o ciclo ciente dos itens pendentes)
            </span>
          </label>
        </div>
      )}
    </section>
  );
}
