import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Lock,
  SearchCheck,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { LocalFinanceDB } from '../types/finance';
import { runCycleDuplicityDryRun } from '../utils/duplicityAudit';
import { formatCompetenciaLong, formatISOToBR, formatMoney } from '../utils/format';

interface DuplicityDryRunPanelProps {
  db: LocalFinanceDB;
  competencia: string;
  hideValues: boolean;
  compact?: boolean;
  onExecuteSafeDeduplication?: (params: {
    competencia: string;
    txIds: string[];
    downloadBackup: boolean;
  }) => void;
  onOpenFechamentoToReopen?: () => void;
  onNotify?: (msg: string, tone?: 'success' | 'warning') => void;
}

export function DuplicityDryRunPanel({
  db,
  competencia,
  hideValues,
  compact = false,
  onExecuteSafeDeduplication,
  onOpenFechamentoToReopen,
  onNotify,
}: DuplicityDryRunPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [selectedToRemove, setSelectedToRemove] = useState<Record<string, boolean>>({});
  const [lastConsoleRunAt, setLastConsoleRunAt] = useState<string | null>(null);

  const report = useMemo(
    () => runCycleDuplicityDryRun(db, competencia, { logToConsole: false }),
    [db, competencia]
  );

  // Clean up selections when cycle changes or items no longer exist
  const validCandidateIds = useMemo(() => {
    const ids = new Set<string>();
    for (const g of report.groups) {
      for (const item of g.items) {
        ids.add(item.id);
      }
    }
    return ids;
  }, [report]);

  const confirmedRemoveIds = useMemo(() => {
    const out: string[] = [];
    for (const g of report.groups) {
      const chosenInGroup = g.items
        .map((it) => it.id)
        .filter((id) => validCandidateIds.has(id) && Boolean(selectedToRemove[id]));
      // Safeguard: never allow removing ALL rows in a suspect group (always keep >= 1 canonical item)
      if (chosenInGroup.length > 0 && chosenInGroup.length < g.items.length) {
        out.push(...chosenInGroup);
      }
    }
    return out;
  }, [report, selectedToRemove, validCandidateIds]);

  const handleToggleItem = (groupItemsCount: number, groupIds: string[], txId: string) => {
    if (report.cycleLocked) return;
    setSelectedToRemove((prev) => {
      const currentlySelected = Boolean(prev[txId]);
      if (!currentlySelected) {
        const selectedCountInGroup = groupIds.filter((id) => prev[id]).length;
        if (selectedCountInGroup + 1 >= groupItemsCount) {
          onNotify?.(
            'Mantenha pelo menos 1 lançamento original por grupo — não é permitido remover todas as cópias.',
            'warning'
          );
          return prev;
        }
      }
      return { ...prev, [txId]: !currentlySelected };
    });
  };

  const handleRunDryRunConsole = () => {
    const fresh = runCycleDuplicityDryRun(db, competencia, { logToConsole: true });
    setLastConsoleRunAt(
      new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    );
    setExpanded(true);
    onNotify?.(
      fresh.suspectGroupsCount > 0
        ? `Dry-run concluído (${formatCompetenciaLong(competencia)}): ${fresh.suspectGroupsCount} grupo(s) suspeito(s) · Excesso potencial ${formatMoney(fresh.potentialExcessBRL, false)}. Nenhuma exclusão foi feita.`
        : `Dry-run concluído (${formatCompetenciaLong(competencia)}): nenhuma duplicidade suspeita detectada (Snapshot #${fresh.snapshotHash}).`,
      fresh.suspectGroupsCount > 0 ? 'warning' : 'success'
    );
  };

  const handlePreselectRecommended = () => {
    if (report.cycleLocked) return;
    const next: Record<string, boolean> = {};
    for (const g of report.groups) {
      for (const id of g.removeCandidateIds) {
        next[id] = true;
      }
    }
    setSelectedToRemove(next);
  };

  const handleConfirmExecution = () => {
    if (report.cycleLocked) {
      onNotify?.(
        `Ciclo ${formatCompetenciaLong(competencia)} está Travado. Reabra formalmente no Fechamento com motivo antes de executar limpeza.`,
        'warning'
      );
      return;
    }
    if (confirmedRemoveIds.length === 0) {
      onNotify?.(
        'Marque explicitamente linha a linha as cópias duplicadas que deseja mover para a Lixeira.',
        'warning'
      );
      return;
    }
    onExecuteSafeDeduplication?.({
      competencia,
      txIds: confirmedRemoveIds,
      downloadBackup: true,
    });
    setSelectedToRemove({});
  };

  const hasSuspects = report.suspectGroupsCount > 0;

  return (
    <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl overflow-hidden">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-[#F8FAFC] dark:bg-[#0B0F17]/60">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex items-center gap-2 text-left min-w-0 flex-1"
        >
          {hasSuspects ? (
            <AlertTriangle className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B] shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-[#047857] dark:text-[#10B981] shrink-0" />
          )}
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex flex-wrap items-center gap-1.5">
              <span>Auditoria Dry-Run de Duplicidades ({formatCompetenciaLong(competencia)})</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#E2E8F0]/70 dark:bg-[#1E293B] text-[#475569] dark:text-[#94A3B8] tabular-nums">
                #{report.snapshotHash}
              </span>
              {report.cycleLocked && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]">
                  <Lock className="w-2.5 h-2.5" />
                  Travado
                </span>
              )}
            </h2>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
              {hasSuspects
                ? `${report.scannedCount} saídas (${formatMoney(report.scannedTotalBRL, hideValues)}) · ${report.suspectGroupsCount} grupo(s) · −${report.candidateDuplicateRowsCount} cópia(s) (${formatMoney(report.potentialExcessBRL, hideValues)}) · somente prévia`
                : `${report.scannedCount} saída(s) (${formatMoney(report.scannedTotalBRL, hideValues)}) auditada(s) · Nenhuma duplicidade suspeita (±1d, ±R$ 0,01, loja normalizada, k/N)`}
            </p>
          </div>
          {expanded ? (
            <ChevronUp className="w-4 h-4 text-[#64748B] shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#64748B] shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={handleRunDryRunConsole}
          className="min-h-[34px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#141B29] text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0057B8] inline-flex items-center gap-1.5 shrink-0"
        >
          <SearchCheck className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#60A5FA]" />
          <span>{compact ? 'Dry-Run' : 'Executar Dry-Run (Console + Tela)'}</span>
        </button>
      </div>

      {expanded && (
        <div className="p-4 space-y-3 border-t border-[#E2E8F0] dark:border-[#243044]">
          {/* Impact Projection Strip (Read-Only) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs num-value">
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-2.5">
              <span className="block text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                Recorte atual ({report.scannedCount} saída{report.scannedCount === 1 ? '' : 's'})
              </span>
              <strong className="text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(report.scannedTotalBRL, hideValues)}
              </strong>
            </div>
            <div className="rounded-xl border border-[#B45309]/35 bg-[#FEF3C7]/60 dark:bg-[#F59E0B]/12 p-2.5">
              <span className="block text-[10px] text-[#92400E] dark:text-[#FCD34D]">
                Excesso suspeito (−{report.candidateDuplicateRowsCount} cópia
                {report.candidateDuplicateRowsCount === 1 ? '' : 's'})
              </span>
              <strong className="text-sm font-extrabold text-[#B45309] dark:text-[#FCD34D]">
                {report.potentialExcessBRL > 0 ? '− ' : ''}
                {formatMoney(report.potentialExcessBRL, hideValues)}
              </strong>
            </div>
            <div className="rounded-xl border border-[#047857]/30 bg-[#ECFDF5]/60 dark:bg-[#10B981]/10 p-2.5">
              <span className="block text-[10px] text-[#047857] dark:text-[#34D399]">
                Projetado pós-limpeza ({report.projectedPostCleanCount} saída
                {report.projectedPostCleanCount === 1 ? '' : 's'})
              </span>
              <strong className="text-sm font-extrabold text-[#047857] dark:text-[#34D399]">
                {formatMoney(report.projectedPostCleanTotalBRL, hideValues)}
              </strong>
            </div>
          </div>

          {/* Governance guard for Travado cycles */}
          {report.cycleLocked ? (
            <div className="rounded-xl border border-[#B45309]/40 bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/12 p-3 text-xs text-[#92400E] dark:text-[#FCD34D] space-y-1.5">
              <div className="flex items-start gap-2 font-bold">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>Ciclo Travado — Exclusão totalmente bloqueada</span>
              </div>
              <p className="text-[11px] leading-relaxed">
                Este relatório é estritamente <strong>dry-run (somente leitura)</strong>. Para
                limpar duplicidades em ciclo Travado: 1) reabra formalmente o ciclo na aba{' '}
                <strong>Fechamento</strong> registrando o motivo; 2) salve o snapshot obrigatório na
                pasta <strong>Backups</strong>; 3) selecione e confirme linha a linha quais cópias
                remover.
              </p>
              {onOpenFechamentoToReopen && (
                <button
                  type="button"
                  onClick={onOpenFechamentoToReopen}
                  className="mt-1 min-h-[32px] px-2.5 rounded-lg bg-[#92400E] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <Lock className="w-3 h-3" />
                  <span>Ir para Fechamento (Reabrir formalmente)</span>
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-[#0057B8]/25 bg-[#EFF6FF]/65 dark:bg-[#1E3A5F]/35 p-3 text-[11px] text-[#1E3A8A] dark:text-[#BFDBFE] flex flex-wrap items-center justify-between gap-2">
              <span>
                Ciclo aberto. Nenhuma exclusão é automática — marque <strong>linha a linha</strong>{' '}
                as cópias excedentes; um snapshot de segurança será salvo em{' '}
                <strong>Backups</strong> antes de mover para a Lixeira.
              </span>
              {hasSuspects && (
                <button
                  type="button"
                  onClick={handlePreselectRecommended}
                  className="min-h-[30px] px-2.5 rounded-lg border border-[#0057B8]/40 bg-white dark:bg-[#141B29] text-[#0057B8] dark:text-[#60A5FA] font-bold whitespace-nowrap"
                >
                  Marcar cópias sugeridas ({report.candidateDuplicateRowsCount})
                </button>
              )}
            </div>
          )}

          {lastConsoleRunAt && (
            <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              Último dry-run impresso no console às <strong>{lastConsoleRunAt}</strong> ·{' '}
              {report.scannedCount} lançamentos analisados · {report.picoleGroupsCount} grupo(s)
              Picolé · {report.cardGroupsCount} grupo(s) Cartão (Zeu em 2 linhas protegido).
            </p>
          )}

          {!hasSuspects ? (
            <div className="rounded-xl border border-[#047857]/25 bg-[#ECFDF5]/60 dark:bg-[#10B981]/10 p-3.5 text-xs text-[#047857] dark:text-[#34D399] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Nenhum grupo suspeito encontrado para os critérios: data ±1 dia, valor ±R$ 0,01,
                loja normalizada e mesma parcela k/N.
              </span>
            </div>
          ) : (
            <div className="space-y-3">
              {report.groups.map((group) => {
                const groupIds = group.items.map((it) => it.id);
                return (
                  <div
                    key={group.groupKey}
                    className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17]/60 p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-[#0F172A] dark:text-[#F8FAFC] break-words">
                          {group.displayLabel}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px]">
                          <span className="px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D] font-bold">
                            {group.items.length}x ocorrências · Excesso{' '}
                            {formatMoney(group.potentialExcessBRL, hideValues)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[#E2E8F0]/80 dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1] font-semibold">
                            Loja: {group.normalizedStore}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA] font-bold tabular-nums">
                            Parcela {group.installmentLabel}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] font-bold">
                            Manter: {group.recommendedKeepReason}
                          </span>
                          {group.isPicoleGroup && (
                            <span className="px-1.5 py-0.5 rounded bg-[#F0FDFA] dark:bg-[#163338] text-[#0F766E] dark:text-[#99F6E4] font-bold">
                              Picolé (avulso)
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044] rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29]">
                      {group.items.map((item) => {
                        const isMarkedForRemoval = Boolean(selectedToRemove[item.id]);
                        return (
                          <label
                            key={item.id}
                            className={`flex items-start justify-between gap-2.5 p-2.5 text-xs ${
                              report.cycleLocked ? 'opacity-85 cursor-not-allowed' : 'cursor-pointer'
                            } ${
                              isMarkedForRemoval
                                ? 'bg-[#FEF2F2]/75 dark:bg-[#EF4444]/10'
                                : item.isRecommendedKeep
                                  ? 'bg-[#ECFDF5]/35 dark:bg-[#10B981]/5'
                                  : ''
                            }`}
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                disabled={report.cycleLocked}
                                checked={isMarkedForRemoval}
                                onChange={() =>
                                  handleToggleItem(group.items.length, groupIds, item.id)
                                }
                                className="mt-0.5 w-4 h-4 rounded accent-[#B91C1C] shrink-0"
                                aria-label={`Marcar cópia duplicada ${item.description} (${item.id}) para remoção`}
                              />
                              <div className="min-w-0 space-y-0.5">
                                <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC] break-words">
                                  {item.description}
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#475569] dark:text-[#94A3B8]">
                                  <span>{formatISOToBR(item.date)}</span>
                                  <span>·</span>
                                  <span>{item.channel}</span>
                                  <span>·</span>
                                  <span>Origem: {item.originLabel}</span>
                                  <span>·</span>
                                  <span
                                    className={`font-bold ${
                                      item.checked
                                        ? 'text-[#047857] dark:text-[#34D399]'
                                        : 'text-[#B45309] dark:text-[#FCD34D]'
                                    }`}
                                  >
                                    {item.checked ? 'Pago' : 'Em aberto'}
                                  </span>
                                  {item.isRecommendedKeep ? (
                                    <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] font-bold">
                                      Manter ({item.keepReason || 'recomendado'})
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D] font-bold">
                                      Candidato duplicado
                                    </span>
                                  )}
                                  <span className="font-mono opacity-80">ID: {item.id}</span>
                                </div>
                                <p className="font-mono text-[9px] text-[#64748B] dark:text-[#94A3B8] break-all">
                                  Chave: {item.canonicalKey}
                                </p>
                              </div>
                            </div>
                            <span className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
                              {formatMoney(item.amount, hideValues)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {!report.cycleLocked && onExecuteSafeDeduplication && (
                <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] dark:border-[#243044]">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    {confirmedRemoveIds.length} cópia(s) confirmada(s) linha a linha
                  </span>
                  <button
                    type="button"
                    disabled={confirmedRemoveIds.length === 0}
                    onClick={handleConfirmExecution}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-45 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Salvar Snapshot em Backups & Remover {confirmedRemoveIds.length} Confirmada(s)
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
