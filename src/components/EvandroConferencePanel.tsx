import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Lock,
  MessageSquareWarning,
  Send,
  UserCheck,
  Wallet,
} from 'lucide-react';
import type {
  EvandroConferenciaStatus,
  FinanceTransaction,
  LocalFinanceDB,
  UserRole,
} from '../types/finance';
import {
  computeEvandroAccountSummary,
  isCycleLocked,
} from '../storage/localDb';
import { formatCompetenciaShort, formatISOToBR, formatMoney } from '../utils/format';

interface EvandroConferencePanelProps {
  db: LocalFinanceDB;
  competencia: string;
  effectiveRole: UserRole;
  hideValues: boolean;
  compact?: boolean;
  onUpdateEvandroStatus?: (
    tx: FinanceTransaction,
    nextStatus: EvandroConferenciaStatus,
    note?: string
  ) => void;
  onRegisterEvandroPixSettlement?: (params: {
    competencia: string;
    reembolsoCartaoOperacional: number;
    proLaboreAmount: number;
    settledTransactionIds: string[];
  }) => void;
}

export function EvandroConferencePanel({
  db,
  competencia,
  effectiveRole,
  hideValues,
  compact = false,
  onUpdateEvandroStatus,
  onRegisterEvandroPixSettlement,
}: EvandroConferencePanelProps) {
  const isMaster = effectiveRole === 'master';
  const locked = useMemo(() => isCycleLocked(db, competencia), [db, competencia]);
  const summary = useMemo(
    () => computeEvandroAccountSummary(db, competencia),
    [db, competencia]
  );

  const [adjustingTxId, setAdjustingTxId] = useState<string | null>(null);
  const [adjustNote, setAdjustNote] = useState('');

  const hasConferenceItems =
    summary.operacionalItems.length > 0 ||
    summary.proLaboreItems.length > 0 ||
    summary.liquidacaoPixItems.length > 0 ||
    summary.totalPrevistoPix > 0;

  if (!hasConferenceItems && compact) {
    return null;
  }

  const diffIsZero = Math.abs(summary.diferencaConferencia) <= 0.01;

  return (
    <section className="rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-4 sm:p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#0057B8] dark:text-[#60A5FA]" />
              <span>Conferência Colaborativa Evandro & Análise da Conta</span>
            </h3>
            {summary.pendenteConferenciaItems.length > 0 && (
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D] border border-[#B45309]/30">
                {summary.pendenteConferenciaItems.length} pendente(s) conferência
              </span>
            )}
            {locked && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5]">
                <Lock className="w-3 h-3" />
                Ciclo Travado
              </span>
            )}
          </div>
          <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
            Separação explícita entre Custo Operacional (Cartão Evandro), Pró-labore (Distribuição
            fora do custo/Teto) e Liquidação Pix sem duplicidade.
          </p>
        </div>

        {isMaster &&
          !locked &&
          onRegisterEvandroPixSettlement &&
          summary.saldoPixPendente > 0.01 && (
            <button
              type="button"
              onClick={() =>
                onRegisterEvandroPixSettlement({
                  competencia,
                  reembolsoCartaoOperacional: summary.reembolsoCartaoOperacional,
                  proLaboreAmount: summary.proLaboreReferenciaCiclo,
                  settledTransactionIds: [
                    ...summary.conferidoMasterItems.map((t) => t.id),
                    ...summary.proLaboreItems.map((t) => t.id),
                  ],
                })
              }
              className="min-h-[40px] px-3.5 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Registrar Pix ({formatMoney(summary.saldoPixPendente, hideValues)})</span>
            </button>
          )}
      </div>

      {/* Comparative Strip: Informado pelo Evandro vs Conferido (Master) + Diferença */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
          <p className="text-[11px] font-semibold text-[#64748B]">Informado pelo Evandro</p>
          <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
            {formatMoney(summary.informadoEvandroTotal, hideValues)}
          </p>
          <p className="text-[11px] text-[#64748B]">
            {summary.informadoEvandroItems.length} item(ns) · {summary.pendenteConferenciaItems.length}{' '}
            aguardando Master
          </p>
        </div>

        <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
          <p className="text-[11px] font-semibold text-[#64748B]">Conferido (Master)</p>
          <p className="text-base font-extrabold num-value text-[#047857] dark:text-[#34D399] mt-0.5">
            {formatMoney(summary.conferidoMasterTotal, hideValues)}
          </p>
          <p className="text-[11px] text-[#64748B]">
            {summary.conferidoMasterItems.length} item(ns) aprovados p/ Pix
          </p>
        </div>

        <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
          <p className="text-[11px] font-semibold text-[#64748B]">Diferença de Conferência</p>
          <p
            className={`text-base font-extrabold num-value mt-0.5 ${
              diffIsZero
                ? 'text-[#047857] dark:text-[#34D399]'
                : 'text-[#B45309] dark:text-[#FCD34D]'
            }`}
          >
            {formatMoney(summary.diferencaConferencia, hideValues)}
          </p>
          <p className="text-[11px] text-[#64748B]">
            {diffIsZero
              ? 'Conferência conciliada'
              : `Pendente: ${formatMoney(summary.pendenteConferenciaTotal, hideValues)} · Ajuste: ${formatMoney(summary.ajusteSolicitadoTotal, hideValues)}`}
          </p>
        </div>
      </div>

      {/* Análise da Conta — Explicit 3-way Formula */}
      <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8] inline-flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-[#047857] dark:text-[#34D399]" />
            Análise da Conta — Composição do Pix ({formatCompetenciaShort(competencia)})
          </span>
          <span className="text-[11px] text-[#64748B]">
            Sem duplicar compras no custo operacional
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
            <p className="text-[11px] text-[#64748B] inline-flex items-center gap-1">
              <CreditCard className="w-3 h-3" />
              Reembolso Cartão (Operacional)
            </p>
            <p className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
              {formatMoney(summary.reembolsoCartaoOperacional, hideValues)}
            </p>
          </div>

          <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
            <p className="text-[11px] text-[#64748B]">
              (+) Pró-labore Evandro (Distribuição)
            </p>
            <p className="text-sm font-extrabold num-value text-[#7C3AED] dark:text-[#C4B5FD] mt-0.5">
              {formatMoney(summary.proLaboreReferenciaCiclo, hideValues)}
            </p>
          </div>

          <div className="rounded-lg bg-[#ECFDF5]/70 dark:bg-[#10B981]/12 border border-[#047857]/25 p-2.5">
            <p className="text-[11px] font-semibold text-[#065F46] dark:text-[#A7F3D0]">
              (=) Total Transferido via Pix
            </p>
            <p className="text-sm font-extrabold num-value text-[#047857] dark:text-[#34D399] mt-0.5">
              {formatMoney(
                summary.totalTransferidoPix > 0
                  ? summary.totalTransferidoPix
                  : summary.totalPrevistoPix,
                hideValues
              )}
            </p>
            <p className="text-[10px] text-[#065F46] dark:text-[#A7F3D0]">
              {summary.totalTransferidoPix > 0
                ? `Liquidado em ${summary.liquidacaoPixItems.length} Pix (Previsto ${formatMoney(summary.totalPrevistoPix, hideValues)})`
                : 'Previsto p/ liquidação Pix'}
            </p>
          </div>
        </div>
      </div>

      {/* Items List with Master Actions ("Aprovar p/ Pix" & "Solicitar ajuste") */}
      {summary.operacionalItems.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
            Lançamentos Cartão Evandro — Custo Operacional ({summary.operacionalItems.length})
          </p>
          <div className="space-y-2">
            {summary.operacionalItems.map((tx) => {
              const status = tx.evandroConferenciaStatus || 'aprovado_pix';
              const isAdjusting = adjustingTxId === tx.id;
              return (
                <div
                  key={tx.id}
                  className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {tx.description}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#64748B]">
                        <span>{formatISOToBR(tx.purchaseDate)}</span>
                        {tx.totalInstallments > 1 && (
                          <span>
                            · {tx.installmentNumber}/{tx.totalInstallments}
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            status === 'aprovado_pix'
                              ? 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                              : status === 'ajuste_solicitado'
                                ? 'bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5]'
                                : 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]'
                          }`}
                        >
                          {status === 'aprovado_pix'
                            ? 'Aprovado p/ Pix'
                            : status === 'ajuste_solicitado'
                              ? 'Ajuste solicitado'
                              : 'Pendente conferência'}
                        </span>
                      </div>
                      {tx.evandroConferenciaNote && (
                        <p className="text-[11px] text-[#B45309] dark:text-[#FCD34D] flex items-center gap-1 pt-0.5">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>Nota: {tx.evandroConferenciaNote}</span>
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span className="text-xs font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(tx.amount, hideValues)}
                      </span>

                      {isMaster && !locked && onUpdateEvandroStatus && (
                        <div className="flex items-center gap-1.5">
                          {status !== 'aprovado_pix' && (
                            <button
                              type="button"
                              onClick={() => onUpdateEvandroStatus(tx, 'aprovado_pix')}
                              className="min-h-[32px] px-2.5 rounded-lg bg-[#047857] hover:bg-[#065F46] text-white text-[11px] font-bold inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Aprovar p/ Pix</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setAdjustingTxId(isAdjusting ? null : tx.id);
                              setAdjustNote(tx.evandroConferenciaNote || '');
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg border border-[#B45309]/40 text-[#B45309] dark:text-[#FCD34D] hover:bg-[#FEF3C7]/60 dark:hover:bg-[#F59E0B]/15 text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <MessageSquareWarning className="w-3.5 h-3.5" />
                            <span>Solicitar ajuste</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {isAdjusting && isMaster && !locked && onUpdateEvandroStatus && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
                      <input
                        type="text"
                        value={adjustNote}
                        onChange={(e) => setAdjustNote(e.target.value)}
                        placeholder="Informe o motivo do ajuste para o Evandro (opcional)..."
                        className="flex-1 min-h-[36px] px-3 rounded-lg bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#2D3B52] text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateEvandroStatus(tx, 'ajuste_solicitado', adjustNote.trim() || undefined);
                          setAdjustingTxId(null);
                          setAdjustNote('');
                        }}
                        className="min-h-[36px] px-3 rounded-lg bg-[#B45309] text-white text-xs font-bold shrink-0"
                      >
                        Confirmar solicitação
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
