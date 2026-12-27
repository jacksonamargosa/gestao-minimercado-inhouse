import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Download,
  FileSpreadsheet,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  FinanceTransaction,
  LocalFinanceDB,
} from '../types/finance';
import {
  classifyTransactionFlow,
  getActiveCards,
  getEffectiveTransactionsForCompetencia,
  isCycleLocked,
  isPartnerAdvanceTransaction,
  looksLikeConsolidatedInvoiceTx,
} from '../storage/localDb';
import {
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
} from '../utils/format';
import {
  downloadSafetySnapshotCsv,
  downloadSafetySnapshotJson,
} from '../utils/backupWorkbook';

interface InvoiceConferenceDrawerProps {
  open: boolean;
  onClose: () => void;
  db: LocalFinanceDB;
  selectedCompetencia: string;
  hideValues: boolean;
  isMaster: boolean;
  initialCardFilter?: string | null;
  onToggleChecked: (tx: FinanceTransaction) => void;
  onBulkMarkPaid: (txs: FinanceTransaction[]) => void;
  onTriggerImportInvoice: () => void;
  onBeforeBatchSnapshot?: (reason: string) => void;
}

export function InvoiceConferenceDrawer({
  open,
  onClose,
  db,
  selectedCompetencia,
  hideValues,
  isMaster,
  initialCardFilter = null,
  onToggleChecked,
  onBulkMarkPaid,
  onTriggerImportInvoice,
  onBeforeBatchSnapshot,
}: InvoiceConferenceDrawerProps) {
  const [activeCardTab, setActiveCardTab] = useState<string>('Todos');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [downloadJsonOnMark, setDownloadJsonOnMark] = useState(true);
  const [statusLog, setStatusLog] = useState<string | null>(null);

  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const activeCards = useMemo(() => getActiveCards(db), [db]);

  const cardTransactions = useMemo(() => {
    return getEffectiveTransactionsForCompetencia(db, selectedCompetencia)
      .filter((tx) => tx.kind === 'cartao' || Boolean(tx.cardName))
      .sort((a, b) => {
        if (a.checked !== b.checked) return a.checked ? 1 : -1;
        return b.purchaseDate.localeCompare(a.purchaseDate);
      });
  }, [db, selectedCompetencia]);

  const visibleTransactions = useMemo(() => {
    if (activeCardTab === 'Todos') return cardTransactions;
    return cardTransactions.filter((tx) => tx.cardName === activeCardTab);
  }, [cardTransactions, activeCardTab]);

  const reconciliations = useMemo(
    () => db.invoiceReconciliationByCycle?.[selectedCompetencia] || [],
    [db.invoiceReconciliationByCycle, selectedCompetencia]
  );

  useEffect(() => {
    if (!open) return;
    setActiveCardTab(
      initialCardFilter && initialCardFilter !== 'Todos' && initialCardFilter !== 'Boletos e Pix'
        ? initialCardFilter
        : 'Todos'
    );
    setBackupConfirmed(false);
    setDownloadJsonOnMark(true);
    setStatusLog(null);
    const unpaidIds = cardTransactions
      .filter((tx) => !tx.checked && !tx.linkedInvoiceId)
      .map((tx) => tx.id);
    setSelectedIds(new Set(unpaidIds));
  }, [open, selectedCompetencia, initialCardFilter]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const summary = useMemo(() => {
    let unpaidCount = 0;
    let unpaidTotal = 0;
    let inCostUnpaidCount = 0;
    let inCostUnpaidTotal = 0;
    let totalOperational = 0;

    for (const tx of visibleTransactions) {
      if (tx.linkedInvoiceId) continue;
      const isNaoSaida = classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida;
      const isAdvance = isPartnerAdvanceTransaction(tx);
      if (!isNaoSaida && !isAdvance) {
        totalOperational += tx.amount;
      }
      if (!tx.checked) {
        unpaidCount += 1;
        unpaidTotal += tx.amount;
        if (!tx.excludedFromMonthCost && !isNaoSaida && !isAdvance) {
          inCostUnpaidCount += 1;
          inCostUnpaidTotal += tx.amount;
        }
      }
    }

    const divergentReconciliations = reconciliations.filter(
      (r) =>
        (activeCardTab === 'Todos' || r.cardName === activeCardTab) &&
        Math.abs(r.diffBRL) > 0.01
    );

    return {
      unpaidCount,
      unpaidTotal: Number(unpaidTotal.toFixed(2)),
      inCostUnpaidCount,
      inCostUnpaidTotal: Number(inCostUnpaidTotal.toFixed(2)),
      totalOperational: Number(totalOperational.toFixed(2)),
      divergentReconciliations,
    };
  }, [visibleTransactions, reconciliations, activeCardTab, selectedCompetencia]);

  const selectedUnpaidTxs = useMemo(
    () =>
      visibleTransactions.filter(
        (tx) => selectedIds.has(tx.id) && !tx.checked && !tx.linkedInvoiceId
      ),
    [visibleTransactions, selectedIds]
  );

  const selectedUnpaidSum = useMemo(
    () =>
      Number(selectedUnpaidTxs.reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0).toFixed(2)),
    [selectedUnpaidTxs]
  );

  if (!open) return null;

  const handleMarkSelectedPaid = () => {
    if (cycleLocked) {
      setStatusLog(
        `Bloqueado: o ciclo ${formatCompetenciaLong(selectedCompetencia)} está Travado. Reabra no Fechamento para alterar.`
      );
      return;
    }
    if (!isMaster) {
      setStatusLog('Apenas o perfil Master pode dar baixa em lote nas faturas.');
      return;
    }
    if (selectedUnpaidTxs.length === 0) {
      setStatusLog('Nenhum lançamento em aberto selecionado para marcar como Pago.');
      return;
    }
    if (!backupConfirmed) {
      setStatusLog(
        'Confirme o snapshot/backup na pasta Backups antes de marcar os itens como Pagos em lote.'
      );
      return;
    }

    onBeforeBatchSnapshot?.(
      `Snapshot pré-baixa de faturas (${selectedUnpaidTxs.length} item(ns) · ${selectedCompetencia})`
    );
    if (downloadJsonOnMark) {
      downloadSafetySnapshotJson(db, `Backups-conferencia-faturas-${selectedCompetencia}`);
    }
    onBulkMarkPaid(selectedUnpaidTxs);
    setSelectedIds(new Set());
    setBackupConfirmed(false);
    setStatusLog(
      `${selectedUnpaidTxs.length} lançamento(s) marcado(s) como Pago (${formatMoney(selectedUnpaidSum, hideValues)}).`
    );
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex justify-end bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Conferência de Faturas — ${formatCompetenciaLong(selectedCompetencia)}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl h-full bg-white dark:bg-[#1E293B] border-l border-[#E2E8F0] dark:border-[#2A384C] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#2A384C] bg-[#F8FAFC] dark:bg-[#0F172A] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#0057B8] dark:text-[#60A5FA] shrink-0" />
              <span className="truncate">
                Conferência de Faturas · {formatCompetenciaLong(selectedCompetencia)}
              </span>
              {cycleLocked && <Lock className="w-4 h-4 text-[#047857] dark:text-[#10B981] shrink-0" />}
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Valide os lançamentos por cartão, confira divergências com o Resumo oficial e dê baixa nos itens pagos.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar conferência de faturas"
            className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:bg-[#E2E8F0]/70 dark:hover:bg-[#1E293B]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Card Tabs + Summary */}
        <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#2A384C] space-y-2.5 bg-white dark:bg-[#1E293B]">
          <div className="flex items-center gap-1.5 overflow-x-auto scroll-strip pb-0.5">
            {['Todos', ...activeCards.slice(0, 3).map((c) => c.name)].map((tab) => {
              const active = activeCardTab === tab;
              const count =
                tab === 'Todos'
                  ? cardTransactions.length
                  : cardTransactions.filter((t) => t.cardName === tab).length;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveCardTab(tab)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                      : 'bg-[#F1F5F9] dark:bg-[#0F172A] text-[#334155] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#2A384C]'
                  }`}
                >
                  {tab === 'Todos' ? 'Todos os Cartões' : tab.replace('Cartão ', '').replace('Banco ', '')}{' '}
                  ({count})
                </button>
              );
            })}
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-[#2A384C] px-3 py-2">
              <p className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Soma Operacional
              </p>
              <p className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(summary.totalOperational, hideValues)}
              </p>
            </div>
            <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-[#2A384C] px-3 py-2">
              <p className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Sem conferência ({summary.unpaidCount})
              </p>
              <p className="text-sm font-extrabold num-value text-[#B45309] dark:text-[#FCD34D]">
                {formatMoney(summary.unpaidTotal, hideValues)}
              </p>
            </div>
            <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-[#2A384C] px-3 py-2">
              <p className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                &ldquo;No custo&rdquo; em aberto
              </p>
              <p className="text-sm font-extrabold num-value text-[#0057B8] dark:text-[#60A5FA]">
                {summary.inCostUnpaidCount} · {formatMoney(summary.inCostUnpaidTotal, hideValues)}
              </p>
            </div>
          </div>

          {/* Divergence vs Official Summary Alert (> R$ 0.01) */}
          {summary.divergentReconciliations.length > 0 && (
            <div className="rounded-xl border border-[#B45309]/45 bg-[#FEF3C7]/80 dark:bg-[#F59E0B]/15 px-3 py-2 text-xs text-[#92400E] dark:text-[#FCD34D] space-y-1">
              {summary.divergentReconciliations.map((rec) => (
                <p key={`${rec.cardName}-${rec.competencia}`} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    <strong>{rec.cardName}:</strong> divergência de{' '}
                    <strong className="num-value">
                      {rec.diffBRL > 0 ? '+' : ''}
                      {formatMoney(rec.diffBRL, hideValues)}
                    </strong>{' '}
                    frente ao Resumo oficial ({formatMoney(rec.resumoTotalBRL, hideValues)}).
                  </span>
                </p>
              ))}
            </div>
          )}

          {/* Explicit Status / Warning Log */}
          {statusLog && (
            <div
              role="status"
              className="rounded-xl border border-[#0057B8]/35 bg-[#EFF6FF] dark:bg-[#1E3A5F]/50 px-3 py-2 text-xs font-semibold text-[#1E40AF] dark:text-[#DBEAFE] flex items-center justify-between gap-2"
            >
              <span>{statusLog}</span>
              <button
                type="button"
                onClick={() => setStatusLog(null)}
                className="p-0.5 hover:opacity-75"
                aria-label="Limpar mensagem"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Scrollable Invoice Items List */}
        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2.5">
          {cycleLocked && (
            <div className="rounded-xl border border-[#B45309]/40 bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/15 px-3.5 py-2.5 text-xs font-semibold text-[#92400E] dark:text-[#FCD34D] flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                Ciclo {formatCompetenciaShort(selectedCompetencia)} está Travado — somente leitura para preservar o histórico.
              </span>
            </div>
          )}

          {visibleTransactions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A]/70 p-6 text-center space-y-3">
              <AlertTriangle className="w-7 h-7 text-[#B45309] dark:text-[#F59E0B] mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Nenhuma fatura carregada para {activeCardTab === 'Todos' ? 'os cartões' : activeCardTab} em{' '}
                  {formatCompetenciaShort(selectedCompetencia)}
                </p>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Importe o PDF, XLSX ou CSV da fatura ou lance os itens do cartão para iniciar a conferência deste ciclo.
                </p>
              </div>
              {isMaster && !cycleLocked && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onTriggerImportInvoice();
                  }}
                  className="min-h-[40px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>Importar fatura agora</span>
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 text-xs pb-1">
                <label className="inline-flex items-center gap-2 font-semibold text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={
                      summary.unpaidCount > 0 &&
                      selectedUnpaidTxs.length ===
                        visibleTransactions.filter((t) => !t.checked && !t.linkedInvoiceId).length
                    }
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedIds(
                          new Set(
                            visibleTransactions
                              .filter((t) => !t.checked && !t.linkedInvoiceId)
                              .map((t) => t.id)
                          )
                        );
                      } else {
                        setSelectedIds(new Set());
                      }
                    }}
                    className="w-4 h-4 rounded accent-[#0057B8]"
                  />
                  <span>Selecionar em aberto ({summary.unpaidCount})</span>
                </label>
                <span className="text-[11px] font-bold num-value text-[#0057B8] dark:text-[#60A5FA]">
                  {selectedUnpaidTxs.length} selecionado(s) · {formatMoney(selectedUnpaidSum, hideValues)}
                </span>
              </div>

              <div className="divide-y divide-[#E2E8F0] dark:divide-[#2A384C] border border-[#E2E8F0] dark:border-[#2A384C] rounded-xl overflow-hidden bg-white dark:bg-[#0F172A]/60">
                {visibleTransactions.map((tx) => {
                  const isLinked = Boolean(tx.linkedInvoiceId);
                  const isAdvance = isPartnerAdvanceTransaction(tx);
                  const isInCost =
                    !tx.excludedFromMonthCost &&
                    !isLinked &&
                    !isAdvance &&
                    !classifyTransactionFlow(tx, selectedCompetencia).isNaoSaida;
                  const isConsolidated = looksLikeConsolidatedInvoiceTx(tx);
                  const isSelected = selectedIds.has(tx.id);

                  return (
                    <div
                      key={tx.id}
                      className={`px-3 py-2 flex items-center justify-between gap-2.5 text-xs ${
                        isLinked ? 'opacity-65' : ''
                      } ${isSelected ? 'bg-[#EFF6FF]/60 dark:bg-[#1E3A5F]/35' : ''}`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {!tx.checked && !isLinked ? (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={cycleLocked}
                            onChange={() =>
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(tx.id)) next.delete(tx.id);
                                else next.add(tx.id);
                                return next;
                              })
                            }
                            aria-label={`Selecionar ${tx.description}`}
                            className="w-4 h-4 rounded accent-[#0057B8] shrink-0"
                          />
                        ) : (
                          <span className="w-4 shrink-0 text-center text-[#047857] dark:text-[#34D399]">
                            ✓
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <p
                              className={`font-semibold truncate ${
                                tx.checked
                                  ? 'line-through text-[#64748B]'
                                  : 'text-[#0F172A] dark:text-[#F8FAFC]'
                              }`}
                            >
                              {tx.description}
                            </p>
                            {isInCost && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#1E3A5F] text-[#1D4ED8] dark:text-[#93C5FD] shrink-0">
                                No custo
                              </span>
                            )}
                            {isConsolidated && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] shrink-0">
                                Fatura total
                              </span>
                            )}
                            {isAdvance && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D] shrink-0">
                                Sócio
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate">
                            {formatISOToBR(tx.purchaseDate)} · {tx.cardName || 'Cartão'}
                            {(tx.totalInstallments || 1) > 1
                              ? ` · ${tx.installmentNumber}/${tx.totalInstallments}`
                              : ''}
                            {isLinked ? ' · Conciliado (fora da soma)' : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                          {formatMoney(tx.amount, hideValues)}
                        </span>
                        <button
                          type="button"
                          disabled={cycleLocked || isLinked}
                          onClick={() => onToggleChecked(tx)}
                          className={`min-h-[30px] px-2 rounded-lg text-[11px] font-bold border transition-colors disabled:opacity-45 ${
                            tx.checked
                              ? 'bg-[#ECFDF5] dark:bg-[#10B981]/15 border-[#047857]/30 text-[#047857] dark:text-[#34D399]'
                              : 'bg-white dark:bg-[#1E293B] border-[#CBD5E1] dark:border-[#334155] text-[#334155] dark:text-[#CBD5E1] hover:border-[#047857]'
                          }`}
                        >
                          {tx.checked ? 'Pago' : 'Dar baixa'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Footer: Mandatory Backups Snapshot Confirmation + Bulk Mark Paid */}
        {visibleTransactions.length > 0 && isMaster && (
          <div className="px-5 py-3.5 border-t border-[#E2E8F0] dark:border-[#2A384C] bg-[#F8FAFC] dark:bg-[#0F172A] space-y-2.5">
            <div className="rounded-xl border border-[#BFDBFE] dark:border-[#3B82F6]/35 bg-[#EFF6FF]/80 dark:bg-[#1E3A5F]/35 p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-[#1E40AF] dark:text-[#93C5FD]">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Snapshot de segurança na pasta Backups</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      downloadSafetySnapshotJson(db, `Backups-conferencia-${selectedCompetencia}`);
                      setBackupConfirmed(true);
                    }}
                    className="px-2 py-1 rounded-lg bg-white dark:bg-[#1E293B] border border-[#BFDBFE] dark:border-[#3B82F6]/40 text-[11px] font-bold text-[#0057B8] dark:text-[#93C5FD] inline-flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" />
                    <span>JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      downloadSafetySnapshotCsv(db, `Backups-conferencia-${selectedCompetencia}`);
                      setBackupConfirmed(true);
                    }}
                    className="px-2 py-1 rounded-lg bg-white dark:bg-[#1E293B] border border-[#BFDBFE] dark:border-[#3B82F6]/40 text-[11px] font-bold text-[#0057B8] dark:text-[#93C5FD] inline-flex items-center gap-1"
                  >
                    <FileSpreadsheet className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>
              <label className="flex items-start gap-2 text-[11px] font-semibold text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer">
                <input
                  type="checkbox"
                  checked={backupConfirmed}
                  onChange={(e) => setBackupConfirmed(e.target.checked)}
                  className="mt-0.5 rounded accent-[#0057B8]"
                />
                <span>
                  Confirmo o snapshot/backup na pasta <strong>Backups</strong> antes de marcar os itens conferidos como Pagos em lote.
                </span>
              </label>
              <label className="flex items-center gap-2 text-[11px] text-[#475569] dark:text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={downloadJsonOnMark}
                  onChange={(e) => setDownloadJsonOnMark(e.target.checked)}
                  className="rounded accent-[#0057B8]"
                />
                <span>Baixar automaticamente cópia JSON ao confirmar</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#334155] dark:text-[#CBD5E1]"
              >
                Fechar
              </button>
              <button
                type="button"
                disabled={cycleLocked || selectedUnpaidTxs.length === 0 || !backupConfirmed}
                onClick={handleMarkSelectedPaid}
                className="min-h-[40px] px-4 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  Marcar conferidos como Pagos ({selectedUnpaidTxs.length} ·{' '}
                  {formatMoney(selectedUnpaidSum, hideValues)})
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
