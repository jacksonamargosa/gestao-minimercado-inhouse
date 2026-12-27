import { useState } from 'react';
import { AlertTriangle, Check, Info, Link2, Lock, ShieldAlert, Trash2, X } from 'lucide-react';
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
   * - 'ignore_duplicate': NOT a duplicate -> keeps existingTx AND ADDS incomingTx
   * - 'save_with_reason': saves incomingTx with antiDupOverride = true and mandatory reason
   * - 'link': links incoming metadata to existingTx (linkedToId) without duplicating cycle total
   * - 'discard': discards incomingTx (only mandatory when pair.hardBlock === true)
   */
  onResolveConflicts?: (decisions: DuplicateResolutionDecision[]) => void | Promise<void>;
  onResolve?: (decisions: DuplicateResolutionDecision[]) => void | Promise<void>;
}

export function DuplicateConflictModal({
  open,
  conflicts,
  hideValues,
  onClose,
  onResolveConflicts,
  onResolve,
}: DuplicateConflictModalProps) {
  const [actions, setActions] = useState<Record<string, DuplicateResolutionAction>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const resolver = onResolveConflicts || onResolve;

  if (!open || conflicts.length === 0) return null;

  const getAction = (pair: DuplicateConflictPair): DuplicateResolutionAction => {
    if (pair.hardBlock) return 'discard';
    if (actions[pair.incomingTx.id]) return actions[pair.incomingTx.id];
    // Soft warnings (different description & category) and similarity conflicts default to ignore_duplicate (add both)
    // Invoice overlaps default to 'link' to avoid double counting
    if (pair.conflictType === 'invoice_overlap') return 'link';
    return 'ignore_duplicate';
  };

  const getReason = (incomingId: string): string => reasons[incomingId] || '';

  const hasInvalidSaveReason = conflicts.some((pair) => {
    const act = getAction(pair);
    return act === 'save_with_reason' && getReason(pair.incomingTx.id).trim().length < 5;
  });

  const handleConfirm = async () => {
    if (hasInvalidSaveReason || submitting || !resolver) return;
    setSubmitting(true);
    try {
      const decisions: DuplicateResolutionDecision[] = conflicts.map((pair) => {
        const action = getAction(pair);
        return {
          incomingId: pair.incomingTx.id,
          existingId: pair.existingTx.id,
          action,
          resolvedAction: action,
          reason:
            action === 'save_with_reason' ? getReason(pair.incomingTx.id).trim() : undefined,
        };
      });
      await resolver(decisions);
      setActions({});
      setReasons({});
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddAnywayAll = async () => {
    if (submitting || !resolver) return;
    setSubmitting(true);
    try {
      const decisions: DuplicateResolutionDecision[] = conflicts.map((pair) => {
        const act: DuplicateResolutionAction = pair.hardBlock ? 'discard' : 'ignore_duplicate';
        return {
          incomingId: pair.incomingTx.id,
          existingId: pair.existingTx.id,
          action: act,
          resolvedAction: act,
        };
      });
      await resolver(decisions);
      setActions({});
      setReasons({});
    } finally {
      setSubmitting(false);
    }
  };

  const hardBlockedCount = conflicts.filter((c) => c.hardBlock).length;
  const nonHardCount = conflicts.length - hardBlockedCount;
  const softWarningCount = conflicts.filter((c) => c.severity === 'soft_warning').length;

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
        <div
          className={`px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-start justify-between gap-3 ${
            softWarningCount === conflicts.length
              ? 'bg-[#EFF6FF] dark:bg-[#1E3A5F]/25'
              : 'bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                softWarningCount === conflicts.length
                  ? 'bg-[#0057B8]/15 dark:bg-[#3B82F6]/20 text-[#0057B8] dark:text-[#60A5FA]'
                  : 'bg-[#B45309]/15 dark:bg-[#F59E0B]/20 text-[#B45309] dark:text-[#F59E0B]'
              }`}
            >
              {softWarningCount === conflicts.length ? (
                <Info className="w-5 h-5" />
              ) : (
                <AlertTriangle className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="duplicate-conflict-title"
                className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
              >
                {softWarningCount === conflicts.length
                  ? `Aviso leve — ${conflicts.length} lançamento(s) com valor/data parecido(s)`
                  : `Conferência Anti-Duplicidade — ${conflicts.length} item(ns)`}
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5 leading-relaxed">
                <strong>Ignorar (não é duplicata)</strong> mantém o item existente{' '}
                <strong>e adiciona o novo lançamento</strong>. Escolha <strong>Vincular</strong> se
                for o mesmo gasto já coberto ou <strong>Salvar com motivo</strong> para registrar
                justificativa na auditoria.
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
            const isSoft = pair.severity === 'soft_warning';
            const overlap = pair.invoiceOverlapSummary;

            return (
              <div
                key={pair.id}
                className={`rounded-2xl border p-4 space-y-3 ${
                  isHardBlock
                    ? 'border-[#B91C1C]/45 dark:border-[#EF4444]/45 bg-[#FEF2F2]/60 dark:bg-[#EF4444]/8'
                    : isSoft
                      ? 'border-[#0057B8]/30 dark:border-[#3B82F6]/30 bg-[#EFF6FF]/50 dark:bg-[#1E3A5F]/15'
                      : 'border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8]/60 dark:bg-[#0B0F17]/60'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span
                    className={`font-bold flex items-center gap-1.5 ${
                      isHardBlock
                        ? 'text-[#B91C1C] dark:text-[#EF4444]'
                        : isSoft
                          ? 'text-[#0057B8] dark:text-[#60A5FA]'
                          : 'text-[#B45309] dark:text-[#F59E0B]'
                    }`}
                  >
                    {isHardBlock ? (
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                    ) : isSoft ? (
                      <Info className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      {conflicts.length > 1 ? `Item ${idx + 1}/${conflicts.length} · ` : ''}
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
                    <p className="text-[11px] font-bold text-[#047857] dark:text-[#10B981]">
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
                    <p className="text-[11px] font-bold text-[#0057B8] dark:text-[#3B82F6]">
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
                      mesmo grupo de parcelamento no mesmo ciclo.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setActions((prev) => ({
                            ...prev,
                            [pair.incomingTx.id]: 'ignore_duplicate',
                          }))
                        }
                        className={`min-h-[42px] px-3 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 transition-colors ${
                          action === 'ignore_duplicate'
                            ? 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] border-transparent'
                            : 'bg-white dark:bg-[#141B29] text-[#047857] dark:text-[#34D399] border-[#047857]/35 dark:border-[#10B981]/35'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>Ignorar (não é duplicata)</span>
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

                      <button
                        type="button"
                        onClick={() =>
                          setActions((prev) => ({ ...prev, [pair.incomingTx.id]: 'link' }))
                        }
                        className={`min-h-[42px] px-3 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 transition-colors ${
                          action === 'link'
                            ? 'bg-[#6D28D9] dark:bg-[#8B5CF6] text-white border-transparent'
                            : 'bg-white dark:bg-[#141B29] text-[#6D28D9] dark:text-[#A78BFA] border-[#6D28D9]/35 dark:border-[#8B5CF6]/35'
                        }`}
                      >
                        <Link2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Vincular</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      {action === 'ignore_duplicate' && (
                        <p className="text-[#047857] dark:text-[#34D399] font-medium">
                          Mantém o lançamento já registrado e <strong>adiciona o novo item</strong>{' '}
                          normalmente no ciclo.
                        </p>
                      )}
                      {action === 'link' && (
                        <p className="text-[#6D28D9] dark:text-[#C4B5FD] font-medium">
                          Vincula o novo item ao lançamento existente (<code>linkedToId</code>) sem
                          duplicar o total do ciclo.
                        </p>
                      )}
                      {action === 'discard' && (
                        <p className="text-[#B91C1C] dark:text-[#FCA5A5] font-medium">
                          Este novo lançamento será descartado (duplicata real).
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setActions((prev) => ({
                            ...prev,
                            [pair.incomingTx.id]:
                              action === 'discard' ? 'ignore_duplicate' : 'discard',
                          }))
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#64748B] hover:text-[#B91C1C] dark:hover:text-[#F87171] ml-auto"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>
                          {action === 'discard' ? 'Desfazer descarte' : 'É duplicata real (descartar)'}
                        </span>
                      </button>
                    </div>

                    {action === 'save_with_reason' && (
                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                          Motivo curto obrigatório (mín. 5 caracteres) — salvo com flag de auditoria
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
                          placeholder="Ex.: Duas contas distintas com mesmo valor neste ciclo..."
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
          {nonHardCount > 0 ? (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleAddAnywayAll()}
              className="min-h-[44px] px-4 rounded-xl border border-[#047857]/45 dark:border-[#10B981]/45 bg-white dark:bg-[#141B29] text-xs font-bold text-[#047857] dark:text-[#34D399] hover:bg-[#ECFDF5] dark:hover:bg-[#10B981]/10 disabled:opacity-50"
            >
              Adicionar mesmo assim ({nonHardCount})
            </button>
          ) : (
            <span className="text-xs text-[#64748B]">
              Todos os itens listados são bloqueios obrigatórios de parcela.
            </span>
          )}

          <button
            type="button"
            disabled={hasInvalidSaveReason || submitting}
            onClick={() => void handleConfirm()}
            className="min-h-[46px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Check className="w-4 h-4" />
            <span>{submitting ? 'Salvando...' : 'Aplicar decisões'}</span>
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
                Compare os dados lado a lado. Escolha <strong>Manter ambos</strong> se forem
                transferências distintas.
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
              <p className="text-[11px] font-bold text-[#047857] dark:text-[#10B981]">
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
              <p className="text-[11px] font-bold text-[#0057B8] dark:text-[#3B82F6]">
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
            <span>Descartar duplicado</span>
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
