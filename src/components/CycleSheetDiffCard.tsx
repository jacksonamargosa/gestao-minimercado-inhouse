import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  CloudUpload,
  Copy,
  Lock,
  ShieldAlert,
} from 'lucide-react';
import type { CycleSideBySideDiff, CycleTxDiffEntry } from '../types/finance';
import { formatCompetenciaLong, formatISOToBR, formatMoney } from '../utils/format';

interface CycleSheetDiffCardProps {
  diff: CycleSideBySideDiff;
  hideValues: boolean;
  onOpenFechamento?: () => void;
}

function renderEntryRow(entry: CycleTxDiffEntry, hideValues: boolean) {
  const isDup = entry.classification === 'duplicata_local';
  const isMissingSheet = entry.classification === 'ausente_na_planilha';

  return (
    <div
      key={`${entry.side}-${entry.id}`}
      className="rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] p-2.5 space-y-1.5 text-[11px]"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC] break-words leading-snug">
            {entry.description}
          </p>
          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            {isDup ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FEE2E2] dark:bg-[#EF4444]/20 text-[#B91C1C] dark:text-[#FCA5A5] font-bold">
                <Copy className="w-2.5 h-2.5" />
                Duplicata local
              </span>
            ) : isMissingSheet ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#DBEAFE] dark:bg-[#3B82F6]/20 text-[#1D4ED8] dark:text-[#93C5FD] font-bold">
                <CloudUpload className="w-2.5 h-2.5" />
                Ausente na planilha
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#10B981]/20 text-[#047857] dark:text-[#34D399] font-bold">
                Ausente no App
              </span>
            )}
            <span className="px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] font-semibold">
              {entry.channel}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#1E3A5F] text-[#0057B8] dark:text-[#93C5FD] font-bold tabular-nums">
              {entry.installmentLabel}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8] font-semibold">
              Origem: {entry.originLabel}
            </span>
            <span
              className={`px-1.5 py-0.5 rounded font-bold ${
                entry.checked
                  ? 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                  : 'bg-[#FFFBEB] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]'
              }`}
            >
              {entry.checked ? 'Pago' : 'Em aberto'}
            </span>
          </div>
        </div>
        <strong className="num-value font-extrabold text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
          {formatMoney(entry.amount, hideValues)}
        </strong>
      </div>

      <div className="grid grid-cols-1 gap-0.5 text-[10px] text-[#475569] dark:text-[#94A3B8] pt-1 border-t border-[#E2E8F0]/70 dark:border-[#243044]/70">
        <p className="font-mono break-all">
          <span className="font-sans font-semibold">ID:</span> {entry.id} ·{' '}
          <span className="font-sans font-semibold">Data:</span> {formatISOToBR(entry.date)}
        </p>
        <p className="font-mono break-all text-[10px] opacity-90">
          <span className="font-sans font-semibold">Chave canônica:</span> {entry.canonicalKey}
        </p>
        {entry.duplicateReason && (
          <p className="text-[#B91C1C] dark:text-[#FCA5A5] font-semibold">
            {entry.duplicateReason}
          </p>
        )}
        <p className="text-[#0F172A] dark:text-[#E2E8F0] font-medium pt-0.5">
          <strong>Próximo passo:</strong> {entry.recommendedNextStep}
        </p>
      </div>
    </div>
  );
}

export function CycleSheetDiffCard({
  diff,
  hideValues,
  onOpenFechamento,
}: CycleSheetDiffCardProps) {
  const hasAnyDiff = diff.onlyInAppEntries.length > 0 || diff.onlyInSheetEntries.length > 0;
  const absAmountDiff = Math.abs(diff.amountDiffBRL);
  const absCountDiff = Math.abs(diff.countDiff);

  return (
    <div className="rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0B0F17]/80 p-3 space-y-2.5 text-xs">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <ArrowRightLeft className="w-4 h-4 text-[#0057B8] dark:text-[#60A5FA] shrink-0" />
          <span className="font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
            Detalhamento Lado a Lado — {formatCompetenciaLong(diff.competencia)} ({diff.competencia})
          </span>
          {diff.cycleLocked && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] text-[10px] font-bold">
              <Lock className="w-2.5 h-2.5" />
              Travado
            </span>
          )}
        </div>
        {hasAnyDiff && diff.explainsDivergence && (
          <span className="px-2 py-0.5 rounded-md bg-[#DBEAFE] dark:bg-[#1E3A5F] text-[#1D4ED8] dark:text-[#93C5FD] text-[10px] font-bold">
            Diferença de {formatMoney(absAmountDiff, hideValues)} isolada abaixo
          </span>
        )}
      </div>

      {/* KPI Strip: App Local vs Planilha Google vs Diferença */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 num-value">
        <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
          <span className="block text-[10px] text-[#64748B] dark:text-[#94A3B8]">
            App Local ({diff.appCount} saída{diff.appCount === 1 ? '' : 's'})
          </span>
          <strong className="text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
            {formatMoney(diff.appTotalBRL, hideValues)}
          </strong>
        </div>
        <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
          <span className="block text-[10px] text-[#64748B] dark:text-[#94A3B8]">
            Planilha Google ({diff.sheetCount} saída{diff.sheetCount === 1 ? '' : 's'})
          </span>
          <strong className="text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
            {formatMoney(diff.sheetTotalBRL, hideValues)}
          </strong>
        </div>
        <div
          className={`rounded-lg border p-2.5 ${
            absAmountDiff <= 0.01 && absCountDiff === 0
              ? 'bg-[#ECFDF5]/60 dark:bg-[#10B981]/10 border-[#047857]/30'
              : 'bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/12 border-[#B45309]/35'
          }`}
        >
          <span className="block text-[10px] text-[#64748B] dark:text-[#94A3B8]">
            Diferença ({diff.countDiff >= 0 ? `+${diff.countDiff}` : diff.countDiff} saída
            {absCountDiff === 1 ? '' : 's'})
          </span>
          <strong
            className={`text-sm font-extrabold ${
              absAmountDiff <= 0.01 && absCountDiff === 0
                ? 'text-[#047857] dark:text-[#34D399]'
                : 'text-[#B45309] dark:text-[#FCD34D]'
            }`}
          >
            {diff.amountDiffBRL > 0 ? '+' : diff.amountDiffBRL < 0 ? '−' : ''}
            {formatMoney(absAmountDiff, hideValues)}
          </strong>
        </div>
      </div>

      {/* Side-by-Side Diff Columns */}
      {!hasAnyDiff ? (
        <div className="rounded-lg border border-[#047857]/30 bg-[#ECFDF5]/60 dark:bg-[#10B981]/10 p-2.5 text-[11px] font-semibold text-[#047857] dark:text-[#34D399] flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Nenhum lançamento divergente isolado neste ciclo (App × Planilha 1:1).</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          {/* Left: Only in App Local */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-bold text-[#B45309] dark:text-[#FCD34D] flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Somente no App Local ({diff.onlyInAppEntries.length})</span>
              </span>
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(diff.onlyInAppSumBRL, hideValues)}
              </strong>
            </div>
            {diff.onlyInAppEntries.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[#CBD5E1] dark:border-[#334155] p-2.5 text-[11px] text-[#64748B]">
                Nenhum lançamento excedente no App Local neste ciclo.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
                {diff.onlyInAppEntries.map((entry) => renderEntryRow(entry, hideValues))}
              </div>
            )}
          </div>

          {/* Right: Only in Google Sheets */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-bold text-[#047857] dark:text-[#34D399]">
                Somente na Planilha Google ({diff.onlyInSheetEntries.length})
              </span>
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(diff.onlyInSheetSumBRL, hideValues)}
              </strong>
            </div>
            {diff.onlyInSheetEntries.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[#CBD5E1] dark:border-[#334155] p-2.5 text-[11px] text-[#64748B]">
                Nenhum lançamento exclusivo na Planilha Google neste ciclo.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
                {diff.onlyInSheetEntries.map((entry) => renderEntryRow(entry, hideValues))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Next Step Governance Guidance */}
      <div
        className={`rounded-lg border p-2.5 text-[11px] leading-relaxed flex flex-wrap items-center justify-between gap-2 ${
          diff.cycleLocked
            ? 'bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/12 border-[#B45309]/40 text-[#92400E] dark:text-[#FCD34D]'
            : 'bg-[#EFF6FF]/75 dark:bg-[#1E3A5F]/40 border-[#0057B8]/30 text-[#1E3A8A] dark:text-[#BFDBFE]'
        }`}
      >
        <div className="flex items-start gap-2 min-w-0 flex-1">
          {diff.cycleLocked ? (
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{diff.nextStepBanner}</span>
        </div>
        {diff.cycleLocked && onOpenFechamento && (
          <button
            type="button"
            onClick={onOpenFechamento}
            className="min-h-[30px] px-2.5 rounded-lg bg-[#92400E] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] text-[10px] font-bold shrink-0"
          >
            Abrir Fechamento
          </button>
        )}
      </div>
    </div>
  );
}
