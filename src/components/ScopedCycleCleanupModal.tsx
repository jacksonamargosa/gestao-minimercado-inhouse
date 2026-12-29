import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  CloudUpload,
  CreditCard,
  Download,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { LocalFinanceDB } from '../types/finance';
import {
  CLEANUP_SCOPE_OPTIONS,
  computeScopedCleanupPreview,
  type CleanupScopeId,
} from '../utils/scopedCleanup';
import { formatCompetenciaLong, formatISOToBR, formatMoney } from '../utils/format';

interface ScopedCycleCleanupModalProps {
  open: boolean;
  db: LocalFinanceDB;
  competencia: string;
  hideValues: boolean;
  initialScope?: CleanupScopeId;
  onClose: () => void;
  onConfirmExecute: (params: {
    competencia: string;
    scope: CleanupScopeId;
    confirmCycleCode: string;
    syncDeletionToSheets: boolean;
  }) => void;
}

export function ScopedCycleCleanupModal({
  open,
  db,
  competencia,
  hideValues,
  initialScope = 'cartao_atacadao',
  onClose,
  onConfirmExecute,
}: ScopedCycleCleanupModalProps) {
  const [selectedScope, setSelectedScope] = useState<CleanupScopeId>(initialScope);
  const [confirmCode, setConfirmCode] = useState('');
  const [syncDeletionToSheets, setSyncDeletionToSheets] = useState(true);
  const [showSampleItems, setShowSampleItems] = useState(false);

  useEffect(() => {
    if (open) {
      setSelectedScope(initialScope);
      setConfirmCode('');
      setSyncDeletionToSheets(true);
      setShowSampleItems(false);
    }
  }, [open, initialScope, competencia]);

  const preview = useMemo(
    () => computeScopedCleanupPreview(db, competencia, selectedScope),
    [db, competencia, selectedScope]
  );

  if (!open) return null;

  const featuredCards = CLEANUP_SCOPE_OPTIONS.filter((opt) => opt.featuredCard);
  const otherScopes = CLEANUP_SCOPE_OPTIONS.filter((opt) => !opt.featuredCard);

  const codeMatches = confirmCode.trim() === competencia;
  const canExecute = !preview.cycleLocked && preview.totalItemsCount > 0 && codeMatches;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scoped-cleanup-modal-title"
    >
      <div className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-2xl sm:rounded-2xl shadow-2xl p-4 sm:p-5 space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E2E8F0] dark:border-[#243044]">
          <div className="min-w-0">
            <h2
              id="scoped-cleanup-modal-title"
              className="text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC] flex flex-wrap items-center gap-2"
            >
              <Trash2 className="w-4 h-4 text-[#B91C1C] dark:text-[#EF4444] shrink-0" />
              <span>Limpar lançamentos por escopo</span>
              <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-[#F1F5F9] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] tabular-nums">
                {formatCompetenciaLong(competencia)} ({competencia})
              </span>
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Limpeza seletiva com foco em cartão individual, snapshot automático em Backups e
              controle de sincronização anti-reidratação.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal"
            className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[#64748B] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Hard Lock Guard if Travado */}
        {preview.cycleLocked ? (
          <div className="rounded-xl border border-[#B91C1C]/40 bg-[#FEF2F2] dark:bg-[#EF4444]/12 p-4 space-y-2 text-xs text-[#991B1B] dark:text-[#FCA5A5]">
            <div className="flex items-center gap-2 font-extrabold text-sm">
              <Lock className="w-4 h-4 shrink-0" />
              <span>Ciclo {competencia} está Travado — Limpeza totalmente bloqueada</span>
            </div>
            <p className="leading-relaxed">
              Nenhuma limpeza seletiva pode ser executada enquanto o status do ciclo for{' '}
              <strong>Travado</strong>. Reabra formalmente o ciclo na aba{' '}
              <strong>Fechamento</strong> registrando o motivo antes de retornar a este painel.
            </p>
            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[38px] px-4 rounded-xl bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] text-xs font-bold"
              >
                Fechar
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* 1. Featured Individual Cards */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                <CreditCard className="w-4 h-4 text-[#0057B8] dark:text-[#60A5FA]" />
                <span>Cartão individual (em destaque)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {featuredCards.map((opt) => {
                  const active = selectedScope === opt.id;
                  const cardPreview = computeScopedCleanupPreview(db, competencia, opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSelectedScope(opt.id)}
                      className={`p-3 rounded-xl border text-left transition-all space-y-1 ${
                        active
                          ? 'border-[#0057B8] dark:border-[#3B82F6] bg-[#EFF6FF] dark:bg-[#1E3A5F]/50 ring-2 ring-[#0057B8]/25'
                          : 'border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] hover:border-[#94A3B8]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                          {opt.label}
                        </span>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#CBD5E1] tabular-nums">
                          {cardPreview.totalItemsCount}
                        </span>
                      </div>
                      <p className="text-xs font-extrabold num-value text-[#0057B8] dark:text-[#60A5FA]">
                        {formatMoney(cardPreview.totalAmountBRL, hideValues)}
                      </p>
                      {opt.id === 'cartao_evandro' && (
                        <p className="text-[10px] font-semibold text-[#047857] dark:text-[#34D399]">
                          Pró-labore preservado
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Other Scopes */}
            <div className="space-y-1.5">
              <span className="text-xs font-bold text-[#475569] dark:text-[#94A3B8] block">
                Outros escopos do ciclo
              </span>
              <div className="flex flex-wrap gap-1.5">
                {otherScopes.map((opt) => {
                  const active = selectedScope === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSelectedScope(opt.id)}
                      className={`min-h-[34px] px-3 rounded-xl text-xs font-bold border transition-colors ${
                        active
                          ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent'
                          : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#334155] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#243044] hover:border-[#94A3B8]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Live Impact Summary & Domain Alerts */}
            <div className="rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                    Escopo selecionado: <strong className="text-[#0F172A] dark:text-[#F8FAFC]">{preview.scopeLabel}</strong>
                  </span>
                  <div className="flex flex-wrap items-baseline gap-2 mt-0.5 num-value">
                    <span className="text-lg font-extrabold text-[#B91C1C] dark:text-[#F87171]">
                      {preview.totalItemsCount}{' '}
                      {preview.totalItemsCount === 1 ? 'lançamento' : 'lançamentos'}
                    </span>
                    <span className="text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                      · {formatMoney(preview.totalAmountBRL, hideValues)}
                    </span>
                  </div>
                </div>
                {preview.totalItemsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSampleItems((v) => !v)}
                    className="min-h-[32px] px-2.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] text-[11px] font-bold text-[#334155] dark:text-[#CBD5E1] inline-flex items-center gap-1"
                  >
                    <span>{showSampleItems ? 'Ocultar itens' : 'Ver itens do escopo'}</span>
                    {showSampleItems ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>

              {/* Domain Indicators */}
              <div className="flex flex-wrap gap-1.5 text-[10px]">
                <span
                  className={`px-2 py-0.5 rounded font-bold ${
                    preview.installmentProjectionCount > 0
                      ? 'bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D]'
                      : 'bg-[#E2E8F0]/70 dark:bg-[#1E293B] text-[#475569] dark:text-[#94A3B8]'
                  }`}
                >
                  Projeções k/N: {preview.installmentProjectionCount}
                </span>
                <span
                  className={`px-2 py-0.5 rounded font-bold ${
                    preview.pixSettlementLinkCount > 0
                      ? 'bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D]'
                      : 'bg-[#E2E8F0]/70 dark:bg-[#1E293B] text-[#475569] dark:text-[#94A3B8]'
                  }`}
                >
                  Vínculos Pix/Liquidação/Fatura: {preview.pixSettlementLinkCount}
                </span>
                {preview.zeuLinkedCount > 0 && (
                  <span className="px-2 py-0.5 rounded font-bold bg-[#FEE2E2] dark:bg-[#EF4444]/20 text-[#B91C1C] dark:text-[#FCA5A5]">
                    Linhas Zeu (repasseZeuId): {preview.zeuLinkedCount}
                  </span>
                )}
                {selectedScope === 'cartao_evandro' && (
                  <span className="px-2 py-0.5 rounded font-bold bg-[#ECFDF5] dark:bg-[#10B981]/20 text-[#047857] dark:text-[#34D399]">
                    Pró-labore Evandro preservado ({preview.preservedEvandroProLaboreCount} ·{' '}
                    {formatMoney(preview.preservedEvandroProLaboreBRL, hideValues)})
                  </span>
                )}
              </div>

              {/* Alerts list */}
              {preview.warnings.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {preview.warnings.map((w, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/12 border border-[#B45309]/35 px-2.5 py-2 text-[11px] text-[#92400E] dark:text-[#FCD34D] flex items-start gap-2"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Collapsible matched items preview */}
              {showSampleItems && preview.totalItemsCount > 0 && (
                <div className="max-h-40 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#243044] rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-[11px]">
                  {preview.matchedTransactions.slice(0, 25).map((tx) => (
                    <div key={tx.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                          {tx.description}
                        </p>
                        <p className="text-[10px] text-[#64748B]">
                          {formatISOToBR(tx.purchaseDate)} · {tx.cardName || tx.paymentMethod} ·{' '}
                          {tx.installmentNumber}/{tx.totalInstallments} · ID {tx.id.slice(-8)}
                        </p>
                      </div>
                      <strong className="num-value shrink-0">
                        {formatMoney(tx.amount, hideValues)}
                      </strong>
                    </div>
                  ))}
                  {preview.matchedTransfers.slice(0, 15).map((tr) => (
                    <div key={tr.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#047857] dark:text-[#34D399] truncate">
                          Entrada: {tr.origin}
                        </p>
                        <p className="text-[10px] text-[#64748B]">
                          {formatISOToBR(tr.date)} · {tr.status}
                        </p>
                      </div>
                      <strong className="num-value shrink-0">
                        {formatMoney(tr.grossAmount, hideValues)}
                      </strong>
                    </div>
                  ))}
                  {preview.matchedTransactions.length > 25 && (
                    <p className="px-2.5 py-1.5 text-[10px] text-[#64748B] text-center">
                      … e mais {preview.matchedTransactions.length - 25} saída(s) neste escopo.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* 4. Sync Mode Choice (Anti-rehydration) */}
            <div className="space-y-2">
              <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] block">
                Comportamento na sincronização com Google Sheets
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label
                  className={`p-3 rounded-xl border cursor-pointer flex items-start gap-2.5 text-xs ${
                    syncDeletionToSheets
                      ? 'border-[#0057B8] dark:border-[#3B82F6] bg-[#EFF6FF]/70 dark:bg-[#1E3A5F]/40'
                      : 'border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17]'
                  }`}
                >
                  <input
                    type="radio"
                    name="cleanup-sync-mode"
                    checked={syncDeletionToSheets}
                    onChange={() => setSyncDeletionToSheets(true)}
                    className="mt-0.5 accent-[#0057B8]"
                  />
                  <div className="space-y-0.5">
                    <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1">
                      <CloudUpload className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#60A5FA]" />
                      <span>Registrar deleção p/ sync Sheets</span>
                    </span>
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      Grava marcadores (tombstones) e enfileira sync — evita reidratação no próximo
                      pull.
                    </p>
                  </div>
                </label>

                <label
                  className={`p-3 rounded-xl border cursor-pointer flex items-start gap-2.5 text-xs ${
                    !syncDeletionToSheets
                      ? 'border-[#0F172A] dark:border-[#F8FAFC] bg-[#F1F5F9] dark:bg-[#1E293B]'
                      : 'border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17]'
                  }`}
                >
                  <input
                    type="radio"
                    name="cleanup-sync-mode"
                    checked={!syncDeletionToSheets}
                    onChange={() => setSyncDeletionToSheets(false)}
                    className="mt-0.5 accent-[#0F172A]"
                  />
                  <div className="space-y-0.5">
                    <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1">
                      <CloudOff className="w-3.5 h-3.5 text-[#64748B]" />
                      <span>Apenas local</span>
                    </span>
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      Limpa apenas neste aparelho (move p/ Lixeira local) sem alterar a planilha
                      remota.
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {/* 5. Mandatory Backups Snapshot + Cycle Code Confirmation */}
            <div className="rounded-xl border border-[#047857]/30 bg-[#ECFDF5]/60 dark:bg-[#10B981]/10 p-3 text-[11px] text-[#047857] dark:text-[#34D399] flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                <strong>Snapshot automático obrigatório:</strong> antes de remover qualquer item,
                um backup completo será salvo na pasta <strong>Backups</strong> e no histórico de
                auditoria.
              </span>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="confirm-cycle-code-input"
                className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] block"
              >
                Confirmação obrigatória — digite o código do ciclo{' '}
                <code className="px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] text-[#B91C1C] dark:text-[#FCA5A5] font-mono">
                  {competencia}
                </code>
              </label>
              <input
                id="confirm-cycle-code-input"
                type="text"
                value={confirmCode}
                onChange={(e) => setConfirmCode(e.target.value)}
                placeholder={`Digite ${competencia} para liberar`}
                autoComplete="off"
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B0F17] text-sm font-mono text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/40"
              />
              {confirmCode.length > 0 && !codeMatches && (
                <p className="text-[11px] font-semibold text-[#B45309] dark:text-[#FCD34D] flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>O código digitado precisa ser exatamente {competencia}.</span>
                </p>
              )}
              {codeMatches && (
                <p className="text-[11px] font-semibold text-[#047857] dark:text-[#34D399] flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Código do ciclo confirmado.</span>
                </p>
              )}
            </div>

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-[#243044]">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#475569] dark:text-[#CBD5E1]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!canExecute}
                onClick={() =>
                  onConfirmExecute({
                    competencia,
                    scope: selectedScope,
                    confirmCycleCode: confirmCode.trim(),
                    syncDeletionToSheets,
                  })
                }
                className="min-h-[42px] px-4 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
              >
                <Download className="w-4 h-4 shrink-0" />
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>
                  Salvar Backup & Limpar {preview.scopeLabel} ({preview.totalItemsCount})
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
