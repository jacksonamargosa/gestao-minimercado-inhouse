import { useState } from 'react';
import { AlertTriangle, Check, Link2, Lock, ShieldAlert, X } from 'lucide-react';
import type {
  DuplicateConflictPair,
  DuplicateResolutionAction,
  DuplicateResolutionDecision,
  InterTransferDuplicatePair,
} from '../types/finance';
import { getPaymentChannelLabel, getTransactionCategory } from '../storage/localDb';
import { formatCompetenciaShort, formatISOToBR, formatMoney } from '../utils/format';

interface DuplicateConflictModalProps {
  open: boolean;
  conflicts: DuplicateConflictPair[];
  hideValues: boolean;
  onClose: () => void;
  /**
   * Called with explicit resolution decisions per conflict:
   * - 'ignore': discard incoming duplicate (only option when pair.hardBlock === true)
   * - 'link': link incoming metadata to existingTx without duplicating amount
   * - 'save_with_reason': save incomingTx with mandatory justification recorded in note & audit
   */
  onResolve: (decisions: DuplicateResolutionDecision[]) => void;
}

export function DuplicateConflictModal({
  open,
  conflicts,
  hideValues,
  onClose,
  onResolve,
}: DuplicateConflictModalProps) {
  const [actions, setActions] = useState<Record<string, DuplicateResolutionAction>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});

  if (!open || conflicts.length === 0) return null;

  const getAction = (pair: DuplicateConflictPair): DuplicateResolutionAction => {
    if (pair.hardBlock) return 'ignore';
    return actions[pair.incomingTx.id] || 'ignore';
  };

  const getReason = (incomingId: string): string => reasons[incomingId] || '';

  const hasInvalidSaveReason = conflicts.some((pair) => {
    const act = getAction(pair);
    return act === 'save_with_reason' && getReason(pair.incomingTx.id).trim().length < 5;
  });

  const handleConfirm = () => {
    if (hasInvalidSaveReason) return;
    const decisions: DuplicateResolutionDecision[] = conflicts.map((pair) => {
      const action = getAction(pair);
      return {
        incomingId: pair.incomingTx.id,
        existingId: pair.existingTx.id,
        action,
        reason:
          action === 'save_with_reason' ? getReason(pair.incomingTx.id).trim() : undefined,
      };
    });
    setActions({});
    setReasons({});
    onResolve(decisions);
  };

  const handleIgnoreAll = () => {
    const decisions: DuplicateResolutionDecision[] = conflicts.map((pair) => ({
      incomingId: pair.incomingTx.id,
      existingId: pair.existingTx.id,
      action: 'ignore',
    }));
    setActions({});
    setReasons({});
    onResolve(decisions);
  };

  const hardBlockedCount = conflicts.filter((c) => c.hardBlock).length;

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
                Motor Anti-Duplicidade — {conflicts.length} conflito(s)
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5 leading-relaxed">
                A gravação foi pausada para proteger o ciclo. Para cada conflito escolha{' '}
                <strong>Vincular</strong>, <strong>Ignorar</strong> ou{' '}
                <strong>Salvar com motivo</strong>.
                {hardBlockedCount > 0
                  ? ` (${hardBlockedCount} bloqueado(s) por parcela k/N idêntica no mesmo grupo.)`
                  : ''}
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
            const action = getAction(pair);
            const reasonVal = getReason(pair.incomingTx.id);
            const isHardBlock = Boolean(pair.hardBlock);
            const overlap = pair.invoiceOverlapSummary;

            return (
              <div
                key={pair.id}
                className={`rounded-2xl border p-4 space-y-3 ${
                  isHardBlock
                    ? 'border-[#B91C1C]/45 dark:border-[#EF4444]/45 bg-[#FEF2F2]/60 dark:bg-[#EF4444]/8'
                    : 'border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8]/60 dark:bg-[#0B0F17]/60'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span
                    className={`font-bold flex items-center gap-1.5 ${
                      isHardBlock
                        ? 'text-[#B91C1C] dark:text-[#EF4444]'
                        : 'text-[#B45309] dark:text-[#F59E0B]'
                    }`}
                  >
                    {isHardBlock ? (
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      {conflicts.length > 1 ? `Conflito ${idx + 1}/${conflicts.length} · ` : ''}
                      {pair.reasons.join(' · ')}
                    </span>
                  </span>
                </div>

                {/* Fatura vs. Itens Avulsos Reconciliation Formula */}
                {overlap && (
                  <div className="rounded-xl bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border border-[#B45309]/35 px-3.5 py-2.5 text-xs space-y-1.5">
                    <p className="font-bold text-[#92400E] dark:text-[#FCD34D]">
                      Sobreposição Fatura vs. Itens Avulsos ({overlap.cardName} ·{' '}
                      {formatCompetenciaShort(overlap.competencia)})
                    </p>
                    <div className="grid grid-cols-3 gap-2 text-[11px] num-value">
                      <div>
                        <span className="text-[#78350F] dark:text-[#FDE68A] block">
                          Valor Fatura
                        </span>
                        <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                          {formatMoney(overlap.invoiceTotal, hideValues)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[#78350F] dark:text-[#FDE68A] block">
                          Soma Itens Vinculados
                        </span>
                        <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                          {formatMoney(overlap.linkedItemsSum, hideValues)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[#78350F] dark:text-[#FDE68A] block">
                          Diferença (Fatura − Itens)
                        </span>
                        <strong
                          className={
                            Math.abs(overlap.difference) <= 0.05
                              ? 'text-[#047857] dark:text-[#10B981]'
                              : 'text-[#B91C1C] dark:text-[#EF4444]'
                          }
                        >
                          {overlap.difference >= 0 ? '+' : '−'}
                          {formatMoney(Math.abs(overlap.difference), hideValues)}
                        </strong>
                      </div>
                    </div>
                  </div>
                )}

                {/* Side-by-side comparison */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#047857] dark:text-[#10B981]">
                      Já registrado no ciclo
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

                {/* Decision controls */}
                {isHardBlock ? (
                  <div className="rounded-xl bg-[#B91C1C]/10 dark:bg-[#EF4444]/15 border border-[#B91C1C]/35 px-3 py-2 text-xs font-bold text-[#B91C1C] dark:text-[#FCA5A5] flex items-center gap-2">
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>
                      Bloqueado automaticamente — não é permitido duplicar a mesma parcela k/N do
                      mesmo grupo de parcelamento no mesmo ciclo. Este item será ignorado.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setActions((prev) => ({ ...prev, [pair.incomingTx.id]: 'link' }))
                        }
                        className={`min-h-[42px] px-3 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 transition-colors ${
                          action === 'link'
                            ? 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] border-transparent'
                            : 'bg-white dark:bg-[#141B29] text-[#047857] dark:text-[#34D399] border-[#047857]/35 dark:border-[#10B981]/35'
                        }`}
                      >
                        <Link2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Vincular</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setActions((prev) => ({ ...prev, [pair.incomingTx.id]: 'ignore' }))
                        }
                        className={`min-h-[42px] px-3 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 transition-colors ${
                          action === 'ignore'
                            ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent'
                            : 'bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                        }`}
                      >
                        <X className="w-3.5 h-3.5 shrink-0" />
                        <span>Ignorar</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setActions((prev) => ({
                            ...prev,
                            [pair.incomingTx.id]: 'save_with_reason',
                          }))
                        }
                        className={`min-h-[42px] px-3 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 transition-colors ${
                          action === 'save_with_reason'
                            ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                            : 'bg-white dark:bg-[#141B29] text-[#0057B8] dark:text-[#60A5FA] border-[#0057B8]/35 dark:border-[#3B82F6]/35'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>Salvar com motivo</span>
                      </button>
                    </div>

                    {action === 'link' && (
                      <p className="text-[11px] text-[#047857] dark:text-[#34D399] bg-[#047857]/8 dark:bg-[#10B981]/10 border border-[#047857]/25 rounded-lg px-2.5 py-1.5">
                        Vincula a referência deste item ao lançamento já registrado sem somar o
                        valor novamente no ciclo.
                      </p>
                    )}

                    {action === 'save_with_reason' && (
                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                          Motivo obrigatório (mín. 5 caracteres) — registrado na Auditoria
                        </span>
                        <input
                          type="text"
                          value={reasonVal}
                          onChange={(e) =>
                            setReasons((prev) => ({
                              ...prev,
                              [pair.incomingTx.id]: e.target.value,
                            }))
                          }
                          placeholder="Ex.: Duas compras distintas no mesmo fornecedor e valor..."
                          className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#0057B8]/40 dark:border-[#3B82F6]/40 text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                        />
                      </label>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-4 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={handleIgnoreAll}
            className="min-h-[44px] px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] text-xs font-bold text-[#475569] dark:text-[#CBD5E1]"
          >
            Ignorar conflitos ({conflicts.length})
          </button>

          <button
            type="button"
            disabled={hasInvalidSaveReason}
            onClick={handleConfirm}
            className="min-h-[46px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Check className="w-4 h-4" />
            <span>Aplicar decisões</span>
          </button>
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
            <Check className="w-4 h-4" />
            <span>Manter ambos</span>
          </button>
        </div>
      </div>
    </div>
  );
}
