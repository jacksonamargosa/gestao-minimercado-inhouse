import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CloudDownload,
  CloudUpload,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  CycleTxDiffEntry,
  ImportConflictModifiedRow,
  LockedCycleImportConflict,
} from '../types/finance';
import { formatCompetenciaLong, formatISOToBR, formatMoney } from '../utils/format';

export type ConflictRowChoice = 'app' | 'sheet';

export interface CycleRowResolutionPayload {
  competencia: string;
  keepAppIds: string[];
  dropAppIds: string[];
  acceptSheetIds: string[];
  rejectSheetIds: string[];
  modifiedChoices: Record<string, ConflictRowChoice>;
}

interface ImportConflictDiffModalProps {
  conflicts: LockedCycleImportConflict[];
  hideValues: boolean;
  isSyncing: boolean;
  onClose: () => void;
  onApplyRowChoices: (resolutions: CycleRowResolutionPayload[]) => Promise<void> | void;
  onUseSheetAsTruth: () => Promise<void> | void;
  onForceLocalToSheet: () => Promise<void> | void;
}

interface UnifiedDivergentRow {
  rowKey: string;
  competencia: string;
  kind: 'only_in_app' | 'only_in_sheet' | 'modified';
  id: string;
  date: string;
  description: string;
  channel: string;
  installmentLabel: string;
  amountApp?: number;
  amountSheet?: number;
  originLabel: string;
  canonicalKey: string;
  badgeLabel: string;
  badgeTone: 'amber' | 'rose' | 'blue';
  detailNote?: string;
  entryApp?: CycleTxDiffEntry;
  entrySheet?: CycleTxDiffEntry;
  modified?: ImportConflictModifiedRow;
}

export const ImportConflictDiffModal: React.FC<ImportConflictDiffModalProps> = ({
  conflicts,
  hideValues,
  isSyncing,
  onClose,
  onApplyRowChoices,
  onUseSheetAsTruth,
  onForceLocalToSheet,
}) => {
  const rowsByCycle = useMemo(() => {
    const map = new Map<string, UnifiedDivergentRow[]>();
    for (const conflict of conflicts) {
      const list: UnifiedDivergentRow[] = [];
      for (const entry of conflict.diff?.onlyInAppEntries || []) {
        list.push({
          rowKey: `${conflict.competencia}::app::${entry.id}`,
          competencia: conflict.competencia,
          kind: 'only_in_app',
          id: entry.id,
          date: entry.date,
          description: entry.description,
          channel: entry.channel,
          installmentLabel: entry.installmentLabel,
          amountApp: entry.amount,
          originLabel: entry.originLabel,
          canonicalKey: entry.canonicalKey,
          badgeLabel:
            entry.classification === 'duplicata_local'
              ? 'Duplicata local (só no App)'
              : 'Somente no App Local',
          badgeTone: entry.classification === 'duplicata_local' ? 'rose' : 'amber',
          detailNote: entry.duplicateReason,
          entryApp: entry,
        });
      }
      for (const entry of conflict.diff?.onlyInSheetEntries || []) {
        list.push({
          rowKey: `${conflict.competencia}::sheet::${entry.id}`,
          competencia: conflict.competencia,
          kind: 'only_in_sheet',
          id: entry.id,
          date: entry.date,
          description: entry.description,
          channel: entry.channel,
          installmentLabel: entry.installmentLabel,
          amountSheet: entry.amount,
          originLabel: entry.originLabel,
          canonicalKey: entry.canonicalKey,
          badgeLabel: 'Somente na Planilha Google',
          badgeTone: 'blue',
          entrySheet: entry,
        });
      }
      for (const mod of conflict.modifiedRows || []) {
        list.push({
          rowKey: `${conflict.competencia}::mod::${mod.local.id}`,
          competencia: conflict.competencia,
          kind: 'modified',
          id: mod.local.id,
          date: mod.local.purchaseDate || mod.remote.purchaseDate,
          description: mod.local.description,
          channel: mod.local.cardName || mod.local.paymentMethod,
          installmentLabel: `${mod.local.installmentNumber}/${mod.local.totalInstallments}`,
          amountApp: mod.local.amount,
          amountSheet: mod.remote.amount,
          originLabel: mod.local.source,
          canonicalKey: mod.local.fingerprint || mod.local.id,
          badgeLabel: 'Divergência de valor/status',
          badgeTone: 'amber',
          detailNote: mod.reasons.join(' · '),
          modified: mod,
        });
      }
      map.set(conflict.competencia, list);
    }
    return map;
  }, [conflicts]);

  const [choices, setChoices] = useState<Record<string, ConflictRowChoice>>(() => {
    const init: Record<string, ConflictRowChoice> = {};
    for (const conflict of conflicts) {
      for (const entry of conflict.diff?.onlyInAppEntries || []) {
        // Default: keep App for unique items; default to Sheet (drop) for flagged local duplicates
        init[`${conflict.competencia}::app::${entry.id}`] =
          entry.classification === 'duplicata_local' ? 'sheet' : 'app';
      }
      for (const entry of conflict.diff?.onlyInSheetEntries || []) {
        init[`${conflict.competencia}::sheet::${entry.id}`] = 'sheet';
      }
      for (const mod of conflict.modifiedRows || []) {
        init[`${conflict.competencia}::mod::${mod.local.id}`] = mod.local.checked ? 'app' : 'sheet';
      }
    }
    return init;
  });

  if (conflicts.length === 0) return null;

  const totalDivergentRows = Array.from(rowsByCycle.values()).reduce(
    (acc, list) => acc + list.length,
    0
  );

  const getChoice = (row: UnifiedDivergentRow): ConflictRowChoice => {
    if (choices[row.rowKey]) return choices[row.rowKey];
    if (row.kind === 'only_in_sheet') return 'sheet';
    if (row.kind === 'only_in_app' && row.entryApp?.classification === 'duplicata_local') {
      return 'sheet';
    }
    return 'app';
  };

  const setChoice = (rowKey: string, value: ConflictRowChoice) => {
    setChoices((prev) => ({ ...prev, [rowKey]: value }));
  };

  const handleApplyChoicesClick = () => {
    const payloads: CycleRowResolutionPayload[] = conflicts.map((conflict) => {
      const list = rowsByCycle.get(conflict.competencia) || [];
      const keepAppIds: string[] = [];
      const dropAppIds: string[] = [];
      const acceptSheetIds: string[] = [];
      const rejectSheetIds: string[] = [];
      const modifiedChoices: Record<string, ConflictRowChoice> = {};

      for (const row of list) {
        const picked = getChoice(row);
        if (row.kind === 'only_in_app') {
          if (picked === 'app') keepAppIds.push(row.id);
          else dropAppIds.push(row.id);
        } else if (row.kind === 'only_in_sheet') {
          if (picked === 'sheet') acceptSheetIds.push(row.id);
          else rejectSheetIds.push(row.id);
        } else if (row.kind === 'modified') {
          modifiedChoices[row.id] = picked;
        }
      }

      return {
        competencia: conflict.competencia,
        keepAppIds,
        dropAppIds,
        acceptSheetIds,
        rejectSheetIds,
        modifiedChoices,
      };
    });
    void onApplyRowChoices(payloads);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-conflict-diff-title"
    >
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col bg-white dark:bg-[#141B29] border border-[#F59E0B]/50 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-[#E2E8F0] dark:border-[#243044] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#F59E0B] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="import-conflict-diff-title"
                className="text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC]"
              >
                Conflito na Importação — Resolução Orientada a Diff
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-1 leading-relaxed">
                Exibindo <strong>apenas as {totalDivergentRows} linha(s) divergente(s)</strong> entre
                App Local e Planilha Google. Escolha por linha ou aplique uma ação global — um{' '}
                <strong>snapshot automático em Backups</strong> é salvo antes de qualquer alteração.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSyncing}
            aria-label="Fechar"
            className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {conflicts.map((conflict) => {
            const rows = rowsByCycle.get(conflict.competencia) || [];
            return (
              <div
                key={conflict.competencia}
                className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3.5 space-y-3"
              >
                {/* Cycle Summary Header */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatCompetenciaLong(conflict.competencia)} ({conflict.competencia})
                      </p>
                      {conflict.isLockedLocally && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FBBF24] text-[10px] font-bold">
                          <Lock className="w-3 h-3" /> Ciclo Travado
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#E0F2FE] dark:bg-[#0284C7]/15 text-[#0369A1] dark:text-[#38BDF8] text-[10px] font-bold">
                        <ArrowRightLeft className="w-3 h-3" /> {rows.length} divergência(s)
                      </span>
                    </div>
                    <p className="text-[11px] text-[#B45309] dark:text-[#F59E0B] font-semibold mt-0.5">
                      {conflict.reason}
                    </p>
                  </div>
                </div>

                {/* Compact Totals Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#047857]/30 px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wide text-[#047857] dark:text-[#10B981] block">
                        App Local
                      </span>
                      <span className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        {conflict.localTransactionsCount} saída(s) · {conflict.localTransfersCount}{' '}
                        entrada(s)
                      </span>
                    </div>
                    <strong className="num-value text-xs text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(conflict.localSaidasTotal, hideValues)}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wide text-[#475569] dark:text-[#94A3B8] block">
                        Planilha Google{' '}
                        {conflict.sheetHistoricoStatus ? `(${conflict.sheetHistoricoStatus})` : ''}
                      </span>
                      <span className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        {conflict.sheetTransactionsCount} saída(s) · {conflict.sheetTransfersCount}{' '}
                        entrada(s)
                      </span>
                    </div>
                    <strong className="num-value text-xs text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(conflict.sheetSaidasTotal, hideValues)}
                    </strong>
                  </div>
                </div>

                {/* Divergent Rows Only */}
                {rows.length === 0 ? (
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] bg-white dark:bg-[#141B29] rounded-lg border border-[#E2E8F0] dark:border-[#243044] p-3">
                    Divergência apenas nos totais/resumo consolidado deste ciclo (nenhuma linha individual
                    divergente em lançamentos). Use uma das ações globais abaixo para alinhar.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {rows.map((row) => {
                      const picked = getChoice(row);
                      const badgeCls =
                        row.badgeTone === 'rose'
                          ? 'bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5]'
                          : row.badgeTone === 'blue'
                            ? 'bg-[#DBEAFE] dark:bg-[#3B82F6]/15 text-[#1D4ED8] dark:text-[#93C5FD]'
                            : 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D]';

                      return (
                        <div
                          key={row.rowKey}
                          className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0 space-y-1 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${badgeCls}`}
                              >
                                {row.badgeLabel}
                              </span>
                              <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                                {row.description}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                              <span>{formatISOToBR(row.date)}</span>
                              <span>·</span>
                              <span>{row.channel}</span>
                              <span>·</span>
                              <span>Parc. {row.installmentLabel}</span>
                              <span>·</span>
                              <span>Origem: {row.originLabel}</span>
                              {row.amountApp !== undefined && (
                                <strong className="num-value text-[#047857] dark:text-[#34D399]">
                                  App: {formatMoney(row.amountApp, hideValues)}
                                </strong>
                              )}
                              {row.amountSheet !== undefined && (
                                <strong className="num-value text-[#1D4ED8] dark:text-[#60A5FA]">
                                  Planilha: {formatMoney(row.amountSheet, hideValues)}
                                </strong>
                              )}
                            </div>
                            <p className="text-[10px] font-mono text-[#64748B] truncate">
                              ID: {row.id} · Chave: {row.canonicalKey}
                            </p>
                            {row.detailNote && (
                              <p className="text-[10px] text-[#B45309] dark:text-[#FBBF24]">
                                {row.detailNote}
                              </p>
                            )}
                          </div>

                          {/* Direct per-row control: Manter App | Manter Planilha */}
                          <div
                            className="inline-flex rounded-lg border border-[#CBD5E1] dark:border-[#334155] p-0.5 bg-[#F8FAFC] dark:bg-[#0B0F17] shrink-0 self-start sm:self-center"
                            role="group"
                            aria-label={`Resolver ${row.description}`}
                          >
                            <button
                              type="button"
                              disabled={isSyncing}
                              onClick={() => setChoice(row.rowKey, 'app')}
                              className={`min-h-[32px] px-2.5 rounded-md text-[11px] font-bold transition-colors ${
                                picked === 'app'
                                  ? 'bg-[#047857] text-white shadow-xs'
                                  : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
                              }`}
                            >
                              Manter App
                            </button>
                            <button
                              type="button"
                              disabled={isSyncing}
                              onClick={() => setChoice(row.rowKey, 'sheet')}
                              className={`min-h-[32px] px-2.5 rounded-md text-[11px] font-bold transition-colors ${
                                picked === 'sheet'
                                  ? 'bg-[#0057B8] text-white shadow-xs'
                                  : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
                              }`}
                            >
                              Manter Planilha
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer with backup assurance + row apply + 2 mandatory global actions */}
        <div className="p-4 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] space-y-2.5">
          <div className="flex items-center gap-2 text-[11px] text-[#047857] dark:text-[#34D399] font-semibold">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>
              Snapshot automático na pasta Backups garantido antes de aplicar qualquer resolução.
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void onUseSheetAsTruth()}
                className="min-h-[40px] px-3.5 rounded-xl border border-[#0057B8]/40 bg-[#EFF6FF] dark:bg-[#1E3A5F]/40 hover:bg-[#DBEAFE] dark:hover:bg-[#1E3A5F]/70 text-[#0057B8] dark:text-[#60A5FA] text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <CloudDownload className="w-4 h-4" />
                Usar Planilha como Fonte da Verdade
              </button>
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void onForceLocalToSheet()}
                className="min-h-[40px] px-3.5 rounded-xl border border-[#047857]/40 bg-[#ECFDF5] dark:bg-[#064E3B]/40 hover:bg-[#D1FAE5] dark:hover:bg-[#064E3B]/70 text-[#047857] dark:text-[#34D399] text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <CloudUpload className="w-4 h-4" />
                Forçar Estado Local para Planilha
              </button>
            </div>

            <div className="flex items-center gap-2">
              {totalDivergentRows > 0 && (
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={handleApplyChoicesClick}
                  className="min-h-[40px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  Aplicar escolhas ({totalDivergentRows})
                </button>
              )}
              <button
                type="button"
                disabled={isSyncing}
                onClick={onClose}
                className="min-h-[40px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] hover:bg-white dark:hover:bg-[#141B29]"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
