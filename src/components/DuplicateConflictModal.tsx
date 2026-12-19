import { useState } from 'react';
import { AlertTriangle, Check, Copy, X } from 'lucide-react';
import type { DuplicateConflictPair, InterTransferDuplicatePair } from '../types/finance';
import { getPaymentChannelLabel, getTransactionCategory } from '../storage/localDb';
import { formatCompetenciaShort, formatISOToBR, formatMoney } from '../utils/format';

interface DuplicateConflictModalProps {
  open: boolean;
  conflicts: DuplicateConflictPair[];
  hideValues: boolean;
  onClose: () => void;
  /**
   * Called with the set of incomingTx.id that the user explicitly chose to KEEP ("Manter ambos").
   * Incoming items NOT in keepIncomingIds are ignored ("Ignorar duplicado").
   */
  onResolve: (keepIncomingIds: Set<string>) => void;
}

export function DuplicateConflictModal({
  open,
  conflicts,
  hideValues,
  onClose,
  onResolve,
}: DuplicateConflictModalProps) {
  const [decisions, setDecisions] = useState<Record<string, 'ignore' | 'keep'>>({});

  if (!open || conflicts.length === 0) return null;

  const isSingle = conflicts.length === 1;

  const getDecision = (incomingId: string): 'ignore' | 'keep' =>
    decisions[incomingId] || 'ignore';

  const handleConfirmBatch = () => {
    const keepIds = new Set<string>();
    for (const pair of conflicts) {
      if (getDecision(pair.incomingTx.id) === 'keep') {
        keepIds.add(pair.incomingTx.id);
      }
    }
    setDecisions({});
    onResolve(keepIds);
  };

  const handleSingleChoice = (keep: boolean) => {
    const keepIds = new Set<string>();
    if (keep) keepIds.add(conflicts[0].incomingTx.id);
    setDecisions({});
    onResolve(keepIds);
  };

  const handleKeepAll = () => {
    const keepIds = new Set(conflicts.map((c) => c.incomingTx.id));
    setDecisions({});
    onResolve(keepIds);
  };

  const handleIgnoreAll = () => {
    setDecisions({});
    onResolve(new Set());
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="duplicate-conflict-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[92vh] flex flex-col bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-start justify-between gap-3 bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#B45309]/15 dark:bg-[#F59E0B]/20 text-[#B45309] dark:text-[#F59E0B] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="duplicate-conflict-title"
                className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
              >
                Possível lançamento duplicado detectado
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5 leading-relaxed">
                A gravação foi pausada para evitar duplicidade na planilha. Compare os dados lado a
                lado e escolha o que fazer.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            aria-label="Cancelar gravação"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Comparison Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {conflicts.map((pair, idx) => {
            const decision = getDecision(pair.incomingTx.id);
            return (
              <div
                key={pair.id}
                className="rounded-2xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8]/60 dark:bg-[#0B0F17]/60 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[#B45309] dark:text-[#F59E0B]">
                    {conflicts.length > 1 ? `Conflito ${idx + 1} de ${conflicts.length} · ` : ''}
                    {pair.reasons.join(' · ')}
                  </span>
                </div>

                {/* Side-by-side comparison */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Existing in App / Sheet */}
                  <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#047857] dark:text-[#10B981]">
                      Já na planilha / App
                    </p>
                    <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] break-words">
                      {pair.existingTx.description}
                    </p>
                    <p className="text-lg font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(pair.existingTx.amount, hideValues)}
                    </p>
                    <div className="text-xs text-[#475569] dark:text-[#94A3B8] space-y-0.5 pt-1 border-t border-[#E2E8F0] dark:border-[#243044]">
                      <p>
                        Data:{' '}
                        <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                          {formatISOToBR(pair.existingTx.dueDate || pair.existingTx.purchaseDate)}
                        </strong>{' '}
                        · Ciclo {formatCompetenciaShort(pair.existingTx.competencia)}
                      </p>
                      <p>
                        Meio:{' '}
                        <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                          {getPaymentChannelLabel(pair.existingTx)}
                        </strong>{' '}
                        · Parcela {pair.existingTx.installmentNumber}/
                        {pair.existingTx.totalInstallments}
                      </p>
                      <p>
                        Categoria: {getTransactionCategory(pair.existingTx)}
                        {pair.existingTx.subcategory ? ` / ${pair.existingTx.subcategory}` : ''}
                      </p>
                    </div>
                  </div>

                  {/* New incoming transaction */}
                  <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#0057B8]/40 dark:border-[#3B82F6]/40 p-3.5 space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#0057B8] dark:text-[#3B82F6]">
                      Novo lançamento
                    </p>
                    <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] break-words">
                      {pair.incomingTx.description}
                    </p>
                    <p className="text-lg font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                      {formatMoney(pair.incomingTx.amount, hideValues)}
                    </p>
                    <div className="text-xs text-[#475569] dark:text-[#94A3B8] space-y-0.5 pt-1 border-t border-[#E2E8F0] dark:border-[#243044]">
                      <p>
                        Data:{' '}
                        <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                          {formatISOToBR(pair.incomingTx.dueDate || pair.incomingTx.purchaseDate)}
                        </strong>{' '}
                        · Ciclo {formatCompetenciaShort(pair.incomingTx.competencia)}
                      </p>
                      <p>
                        Meio:{' '}
                        <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                          {getPaymentChannelLabel(pair.incomingTx)}
                        </strong>{' '}
                        · Parcela {pair.incomingTx.installmentNumber}/
                        {pair.incomingTx.totalInstallments}
                      </p>
                      <p>
                        Categoria: {getTransactionCategory(pair.incomingTx)}
                        {pair.incomingTx.subcategory ? ` / ${pair.incomingTx.subcategory}` : ''}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Per-item toggle when multiple conflicts */}
                {!isSingle && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        setDecisions((prev) => ({ ...prev, [pair.incomingTx.id]: 'ignore' }))
                      }
                      className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold border transition-colors ${
                        decision === 'ignore'
                          ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent'
                          : 'bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                      }`}
                    >
                      Ignorar duplicado
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDecisions((prev) => ({ ...prev, [pair.incomingTx.id]: 'keep' }))
                      }
                      className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold border transition-colors ${
                        decision === 'keep'
                          ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                          : 'bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                      }`}
                    >
                      Manter ambos
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-4 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17]">
          {isSingle ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleSingleChoice(false)}
                className="min-h-[48px] px-4 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] dark:bg-[#F8FAFC] dark:hover:bg-[#E2E8F0] text-white dark:text-[#0F172A] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <X className="w-4 h-4" />
                <span>Ignorar duplicado</span>
              </button>
              <button
                type="button"
                onClick={() => handleSingleChoice(true)}
                className="min-h-[48px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Copy className="w-4 h-4" />
                <span>Manter ambos</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleIgnoreAll}
                  className="flex-1 sm:flex-initial min-h-[44px] px-3.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-xs font-semibold text-[#475569] dark:text-[#94A3B8]"
                >
                  Ignorar todos
                </button>
                <button
                  type="button"
                  onClick={handleKeepAll}
                  className="flex-1 sm:flex-initial min-h-[44px] px-3.5 rounded-xl border border-[#0057B8]/40 dark:border-[#3B82F6]/40 text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6]"
                >
                  Manter todos
                </button>
              </div>
              <button
                type="button"
                onClick={handleConfirmBatch}
                className="min-h-[46px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                <Check className="w-4 h-4" />
                <span>Aplicar escolhas</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface TransferDuplicateModalProps {
  open: boolean;
  conflict: InterTransferDuplicatePair | null;
  hideValues: boolean;
  onClose: () => void;
  onResolve: (keepBoth: boolean) => void;
}

export function TransferDuplicateModal({
  open,
  conflict,
  hideValues,
  onClose,
  onResolve,
}: TransferDuplicateModalProps) {
  if (!open || !conflict) return null;

  return (
    <div
      className="fixed inset-0 z-[76] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="transfer-dup-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-xl max-h-[90vh] flex flex-col bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-start justify-between gap-3 bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#B45309]/15 dark:bg-[#F59E0B]/20 text-[#B45309] dark:text-[#F59E0B] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="transfer-dup-title"
                className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
              >
                Possível entrada duplicada no Banco Inter
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5 leading-relaxed">
                A gravação foi pausada para conferência. Compare os dados lado a lado antes de
                salvar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3 overflow-y-auto">
          <p className="text-xs font-bold text-[#B45309] dark:text-[#F59E0B]">
            {conflict.reasons.join(' · ')}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-[#F4F6F8]/60 dark:bg-[#0B0F17]/60 border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#047857] dark:text-[#10B981]">
                Já registrado
              </p>
              <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {conflict.existing.origin}
              </p>
              <p className="text-lg font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(conflict.existing.grossAmount, hideValues)}
              </p>
              <div className="text-xs text-[#475569] dark:text-[#94A3B8] space-y-0.5 pt-1 border-t border-[#E2E8F0] dark:border-[#243044]">
                <p>
                  Data:{' '}
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatISOToBR(conflict.existing.date)}
                  </strong>{' '}
                  · Ciclo {formatCompetenciaShort(conflict.existing.competencia)}
                </p>
                <p>Observação: {conflict.existing.note || 'Sem observação'}</p>
              </div>
            </div>

            <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#0057B8]/40 dark:border-[#3B82F6]/40 p-3.5 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0057B8] dark:text-[#3B82F6]">
                Novo registro
              </p>
              <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {conflict.incoming.origin}
              </p>
              <p className="text-lg font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                {formatMoney(conflict.incoming.grossAmount, hideValues)}
              </p>
              <div className="text-xs text-[#475569] dark:text-[#94A3B8] space-y-0.5 pt-1 border-t border-[#E2E8F0] dark:border-[#243044]">
                <p>
                  Data:{' '}
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatISOToBR(conflict.incoming.date)}
                  </strong>{' '}
                  · Ciclo {formatCompetenciaShort(conflict.incoming.competencia)}
                </p>
                <p>Observação: {conflict.incoming.note || 'Sem observação'}</p>
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 py-4 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => onResolve(false)}
            className="min-h-[48px] px-4 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] dark:bg-[#F8FAFC] dark:hover:bg-[#E2E8F0] text-white dark:text-[#0F172A] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <X className="w-4 h-4" />
            <span>Ignorar duplicado</span>
          </button>
          <button
            type="button"
            onClick={() => onResolve(true)}
            className="min-h-[48px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Copy className="w-4 h-4" />
            <span>Manter ambos</span>
          </button>
        </div>
      </div>
    </div>
  );
}
