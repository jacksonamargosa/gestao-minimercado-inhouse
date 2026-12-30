import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  CreditCard,
  Database,
  ExternalLink,
  FileText,
  Lock,
  Printer,
  RefreshCw,
  Unlock,
  X,
} from 'lucide-react';
import type { LocalFinanceDB, SheetComparisonReport } from '../types/finance';
import {
  buildPartnerClosingReport,
  type PartnerClosingReportData,
  type PartnerClosingReportOverrides,
} from '../utils/partnerClosingReport';
import { formatBRL, formatMoney } from '../utils/format';

interface PartnerClosingReportModalProps {
  open: boolean;
  db: LocalFinanceDB;
  competencia: string;
  hideValues: boolean;
  overrides?: PartnerClosingReportOverrides;
  onCompareWithSheets?: (
    competencia?: string
  ) => Promise<{ report?: SheetComparisonReport; error?: string }>;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

function PartnerClosingPrintSheet({ report }: { report: PartnerClosingReportData }) {
  const diffSign = report.diffVsSheetBRL > 0 ? '+' : report.diffVsSheetBRL < 0 ? '−' : '';
  const diffFormatted =
    report.sheetReferencePaidBRL === null
      ? 'Não comparado'
      : Math.abs(report.diffVsSheetBRL) <= 0.01
        ? 'R$ 0,00 (OK)'
        : `${diffSign}${formatBRL(Math.abs(report.diffVsSheetBRL))}`;

  return (
    <article
      className="partner-closing-print-sheet bg-white text-[#0F172A]"
      aria-label={`Relatório de Fechamento (Sócio) — ${report.competenciaMMYYYY}`}
    >
      <div className="space-y-5 text-xs leading-relaxed">
        {/* Cabeçalho institucional */}
        <header className="flex items-start justify-between gap-4 pb-3.5 border-b-2 border-[#0F172A]">
          <div className="space-y-0.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-[#475569]">
              {report.appName}
            </p>
            <h1 className="text-xl font-extrabold text-[#0F172A]">
              Relatório de Fechamento (Sócio) — {report.competenciaMMYYYY}
            </h1>
            <p className="text-[11px] text-[#334155]">
              Unidade: <strong>{report.unitName}</strong> · Ciclo:{' '}
              <strong>{report.competenciaLong}</strong> ({report.competencia})
            </p>
            <p className="text-[11px] text-[#475569]">
              Emissão: <strong>{report.emittedAtBR}</strong> · Base vinculada:{' '}
              <strong className="font-mono text-[10px]">{report.spreadsheetName}</strong>
            </p>
          </div>
          <div className="text-right shrink-0 space-y-1">
            <span
              className={`inline-block px-3 py-1 rounded-md text-[11px] font-extrabold uppercase tracking-wider border ${
                report.isLocked
                  ? 'border-[#047857] text-[#047857] bg-[#ECFDF5]'
                  : 'border-[#B45309] text-[#B45309] bg-[#FFFBEB]'
              }`}
            >
              Ciclo {report.statusLabel}
            </span>
            <p className="text-[10px] text-[#64748B] font-mono">{report.suggestedFilename}</p>
          </div>
        </header>

        {/* KPIs em cards */}
        <section className="avoid-break space-y-2">
          <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[#475569]">
            1. Indicadores Principais do Ciclo
          </h2>
          <div className="grid grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#475569]">
                Entradas
              </p>
              <p className="text-base font-extrabold num-value text-[#047857] mt-1">
                {formatBRL(report.entradas)}
              </p>
            </div>
            <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#475569]">
                Saídas
              </p>
              <p className="text-base font-extrabold num-value text-[#B91C1C] mt-1">
                {formatBRL(report.saidas)}
              </p>
            </div>
            <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#475569]">
                Saldo do Mês
              </p>
              <p
                className={`text-base font-extrabold num-value mt-1 ${
                  report.saldo >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'
                }`}
              >
                {formatBRL(report.saldo)}
              </p>
            </div>
            <div
              className={`rounded-xl border p-3 ${
                report.hasSheetDivergence
                  ? 'border-[#B45309] bg-[#FFFBEB]'
                  : 'border-[#CBD5E1] bg-[#F8FAFC]'
              }`}
            >
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#475569]">
                Diferença vs. Planilha
              </p>
              <p
                className={`text-base font-extrabold num-value mt-1 ${
                  report.hasSheetDivergence ? 'text-[#B45309]' : 'text-[#047857]'
                }`}
              >
                {diffFormatted}
              </p>
              {report.sheetReferencePaidBRL !== null && (
                <p className="text-[9px] text-[#475569] mt-0.5 truncate">
                  Planilha: {formatBRL(report.sheetReferencePaidBRL)}
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Tabela de Cartões */}
        <section className="avoid-break space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[#475569]">
              2. Conferência de Cartões ({report.cardsWithActivityCount} com movimento ·{' '}
              {report.cardsTotalItems} itens)
            </h2>
            <span className="text-[10px] text-[#475569]">
              Valores líquidos com abatimentos/descontos de fatura aplicados
            </span>
          </div>
          <table className="w-full border-collapse border border-[#CBD5E1] text-[11px]">
            <thead>
              <tr className="bg-[#F1F5F9] text-[#334155] border-b border-[#CBD5E1]">
                <th className="py-2 px-2.5 text-left font-bold">Cartão</th>
                <th className="py-2 px-2.5 text-right font-bold">Bruto</th>
                <th className="py-2 px-2.5 text-right font-bold">Descontos / Créditos</th>
                <th className="py-2 px-2.5 text-right font-bold">Líquido</th>
                <th className="py-2 px-2.5 text-center font-bold">Itens</th>
                <th className="py-2 px-2.5 text-left font-bold">Conferência</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {report.cards.map((card) => (
                <tr key={card.cardName}>
                  <td className="py-2 px-2.5 font-semibold text-[#0F172A]">{card.cardName}</td>
                  <td className="py-2 px-2.5 text-right num-value text-[#334155]">
                    {formatBRL(card.grossDebits)}
                  </td>
                  <td className="py-2 px-2.5 text-right num-value text-[#047857]">
                    {card.discountsCredits > 0.005
                      ? `− ${formatBRL(card.discountsCredits)}`
                      : 'R$ 0,00'}
                  </td>
                  <td className="py-2 px-2.5 text-right font-bold num-value text-[#0F172A]">
                    {formatBRL(card.netTotal)}
                  </td>
                  <td className="py-2 px-2.5 text-center num-value text-[#334155]">
                    {card.itemCount}
                  </td>
                  <td className="py-2 px-2.5">
                    <span
                      className={`font-semibold ${
                        card.conferenceStatus === 'divergente'
                          ? 'text-[#B91C1C]'
                          : card.conferenceStatus === 'pendente'
                            ? 'text-[#B45309]'
                            : card.conferenceStatus === 'conferido'
                              ? 'text-[#047857]'
                              : 'text-[#64748B]'
                      }`}
                    >
                      {card.conferenceLabel}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-[#F8FAFC] border-t-2 border-[#94A3B8] font-extrabold text-[#0F172A]">
                <td className="py-2 px-2.5">Total Cartões</td>
                <td className="py-2 px-2.5 text-right num-value">
                  {formatBRL(report.cardsTotalGross)}
                </td>
                <td className="py-2 px-2.5 text-right num-value text-[#047857]">
                  {report.cardsTotalDiscounts > 0.005
                    ? `− ${formatBRL(report.cardsTotalDiscounts)}`
                    : 'R$ 0,00'}
                </td>
                <td className="py-2 px-2.5 text-right num-value">
                  {formatBRL(report.cardsTotalNet)}
                </td>
                <td className="py-2 px-2.5 text-center num-value">{report.cardsTotalItems}</td>
                <td className="py-2 px-2.5 text-[10px] font-bold">
                  {report.cardsDivergentCount > 0
                    ? `${report.cardsDivergentCount} cartão(ões) com divergência`
                    : report.cardsTotalUnpaidItems > 0
                      ? `${report.cardsTotalUnpaidItems} item(ns) em aberto`
                      : 'Cartões conferidos'}
                </td>
              </tr>
            </tfoot>
          </table>
        </section>

        {/* Resumo de Recorrentes / Avulsos / Pix */}
        <section className="avoid-break space-y-2">
          <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[#475569]">
            3. Demais Saídas — Recorrentes, Avulsos &amp; Pix
          </h2>
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-[#CBD5E1] p-3 space-y-0.5">
              <p className="text-[10px] font-bold text-[#475569]">{report.recorrentes.label}</p>
              <p className="text-sm font-extrabold num-value text-[#0F172A]">
                {formatBRL(report.recorrentes.total)}
              </p>
              <p className="text-[10px] text-[#475569]">
                {report.recorrentes.count} item(ns) · Pago: {formatBRL(report.recorrentes.paidTotal)}
                {report.recorrentes.pendingCount > 0
                  ? ` · ${report.recorrentes.pendingCount} em aberto`
                  : ''}
              </p>
            </div>
            <div className="rounded-xl border border-[#CBD5E1] p-3 space-y-0.5">
              <p className="text-[10px] font-bold text-[#475569]">{report.avulsosPix.label}</p>
              <p className="text-sm font-extrabold num-value text-[#0F172A]">
                {formatBRL(report.avulsosPix.total)}
              </p>
              <p className="text-[10px] text-[#475569]">
                {report.avulsosPix.count} item(ns) · Pago: {formatBRL(report.avulsosPix.paidTotal)}
                {report.avulsosPix.pendingCount > 0
                  ? ` · ${report.avulsosPix.pendingCount} em aberto`
                  : ''}
              </p>
            </div>
            <div className="rounded-xl border border-[#94A3B8] bg-[#F8FAFC] p-3 space-y-0.5">
              <p className="text-[10px] font-bold text-[#0F172A]">Total Demais Saídas</p>
              <p className="text-sm font-extrabold num-value text-[#0F172A]">
                {formatBRL(report.demaisSaidasTotal)}
              </p>
              <p className="text-[10px] text-[#475569]">
                {report.demaisSaidasCount} item(ns) fora de cartões
              </p>
            </div>
          </div>
        </section>

        {/* Pendências & Observações */}
        <section className="avoid-break space-y-2">
          <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[#475569]">
            4. Pendências de Conferência &amp; Observações
          </h2>
          <div className="rounded-xl border border-[#CBD5E1] p-3.5 space-y-2">
            {report.pendencias.length > 0 || report.hasSheetDivergence ? (
              <ul className="list-disc pl-4 space-y-1 text-[11px] text-[#0F172A]">
                {report.hasSheetDivergence && report.sheetReferencePaidBRL !== null && (
                  <li className="font-semibold text-[#B45309]">
                    Diferença entre Saídas do App ({formatBRL(report.saidas)}) e referência da
                    planilha ({formatBRL(report.sheetReferencePaidBRL)}): {diffFormatted} (
                    {report.sheetReferenceSource}).
                  </li>
                )}
                {report.pendencias.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="text-[11px] font-semibold text-[#047857]">
                Nenhuma pendência operacional ou divergência de conferência identificada neste ciclo.
              </p>
            )}

            {report.observacoes && (
              <div className="pt-2 border-t border-[#E2E8F0] text-[11px] text-[#334155]">
                <strong>Observações do fechamento:</strong> {report.observacoes}
              </div>
            )}
          </div>
        </section>

        {/* Status dos 3 Pilares (Atacadão, Banco Inter, Recebíveis) */}
        <section className="avoid-break space-y-2">
          <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[#475569]">
            5. Status dos 3 Pilares (Atacadão · Banco Inter · Recebíveis)
          </h2>
          <div className="grid grid-cols-3 gap-2.5">
            {report.pillarsStatus.map((pillar) => (
              <div
                key={pillar.key}
                className="rounded-xl border border-[#CBD5E1] p-3 space-y-0.5 bg-[#F8FAFC]"
              >
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#475569]">
                  {pillar.label}
                </p>
                <p
                  className={`text-xs font-extrabold ${
                    pillar.status === 'ok'
                      ? 'text-[#047857]'
                      : pillar.status === 'divergente'
                        ? 'text-[#B91C1C]'
                        : 'text-[#B45309]'
                  }`}
                >
                  {pillar.statusLabel}
                </p>
                <p className="text-sm font-extrabold num-value text-[#0F172A]">
                  {formatBRL(pillar.valueBRL)}
                </p>
                <p className="text-[10px] text-[#475569]">{pillar.detail}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Transição para o Próximo Ciclo (Delta Exato) */}
        <section className="avoid-break space-y-2">
          <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[#475569]">
            6. Transição ({report.competenciaMMYYYY} → {report.transitionDelta.nextCompetenciaMMYYYY})
          </h2>
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-[#CBD5E1] p-3 space-y-0.5">
              <p className="text-[10px] font-bold text-[#475569]">
                Pendências Conferência ({report.competenciaMMYYYY})
              </p>
              <p className="text-sm font-extrabold num-value text-[#B45309]">
                {formatBRL(report.transitionDelta.pendingCurrentBRL)}
              </p>
              <p className="text-[10px] text-[#475569]">
                {report.transitionDelta.pendingCurrentCount} item(ns) em aberto no ciclo
              </p>
            </div>
            <div className="rounded-xl border border-[#CBD5E1] p-3 space-y-0.5">
              <p className="text-[10px] font-bold text-[#475569]">
                Compromissos Lançados ({report.transitionDelta.nextCompetenciaMMYYYY})
              </p>
              <p className="text-sm font-extrabold num-value text-[#0057B8]">
                {formatBRL(report.transitionDelta.nextCycleLoadedTotalBRL)}
              </p>
              <p className="text-[10px] text-[#475569]">
                {report.transitionDelta.nextCycleLoadedCount} item(ns) · Cartões{' '}
                {formatBRL(report.transitionDelta.nextCycleCardsBRL)} + Fixos/Outros{' '}
                {formatBRL(report.transitionDelta.nextCycleOtherBRL)}
              </p>
            </div>
            <div className="rounded-xl border border-[#94A3B8] bg-[#F8FAFC] p-3 space-y-0.5">
              <p className="text-[10px] font-bold text-[#0F172A]">Delta de Transição</p>
              <p className="text-sm font-extrabold num-value text-[#0F172A]">
                {report.transitionDelta.deltaNextMinusPendingBRL > 0.005
                  ? '+'
                  : report.transitionDelta.deltaNextMinusPendingBRL < -0.005
                    ? '−'
                    : ''}
                {formatBRL(Math.abs(report.transitionDelta.deltaNextMinusPendingBRL))}
              </p>
              <p className="text-[10px] text-[#475569]">
                {report.transitionDelta.nextCompetenciaMMYYYY} − pendentes {report.competenciaMMYYYY}
              </p>
            </div>
          </div>
        </section>

        {/* Rodapé institucional */}
        <footer className="pt-3 border-t border-[#CBD5E1] flex items-center justify-between gap-2 text-[10px] text-[#64748B]">
          <span>
            {report.appName} · Base: {report.spreadsheetName}
          </span>
          <span className="font-mono">{report.suggestedFilename}.pdf</span>
        </footer>
      </div>
    </article>
  );
}

export function PartnerClosingReportModal({
  open,
  db,
  competencia,
  hideValues,
  overrides,
  onCompareWithSheets,
  onClose,
  onNotify,
}: PartnerClosingReportModalProps) {
  const [copied, setCopied] = useState(false);
  const [showPreviewText, setShowPreviewText] = useState(false);
  const [localCompareReport, setLocalCompareReport] = useState<SheetComparisonReport | null>(null);
  const [isRefreshingCompare, setIsRefreshingCompare] = useState(false);
  const printRestoreRef = useRef<{ prevTitle: string } | null>(null);

  useEffect(() => {
    if (!open) {
      setCopied(false);
      setShowPreviewText(false);
      setLocalCompareReport(null);
    }
  }, [open, competencia]);

  const effectiveCompareReport = localCompareReport ?? overrides?.compareReport ?? null;

  const report = useMemo(
    () =>
      buildPartnerClosingReport(db, competencia, {
        ...overrides,
        compareReport: effectiveCompareReport,
      }),
    [db, competencia, overrides, effectiveCompareReport]
  );

  // Ensure Ctrl+P while modal is open also uses clean print mode and suggested filename
  useEffect(() => {
    if (!open) return;

    const handleBeforePrint = () => {
      if (!printRestoreRef.current) {
        printRestoreRef.current = { prevTitle: document.title };
      }
      document.body.dataset.printMode = 'partner-closing';
      document.title = report.suggestedFilename;
    };

    const handleAfterPrint = () => {
      delete document.body.dataset.printMode;
      if (printRestoreRef.current) {
        document.title = printRestoreRef.current.prevTitle;
        printRestoreRef.current = null;
      }
    };

    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);

    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
      handleAfterPrint();
    };
  }, [open, report.suggestedFilename]);

  if (!open) return null;

  const handleCopyWhatsApp = async () => {
    try {
      await navigator.clipboard.writeText(report.whatsappText);
      setCopied(true);
      onNotify('Texto do Relatório de Fechamento (Sócio) copiado para o WhatsApp.');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      onNotify(
        'Não foi possível copiar automaticamente. Expanda a prévia abaixo e copie manualmente.',
        'warning'
      );
      setShowPreviewText(true);
    }
  };

  const handleExportPrintPdf = () => {
    if (!printRestoreRef.current) {
      printRestoreRef.current = { prevTitle: document.title };
    }
    document.body.dataset.printMode = 'partner-closing';
    document.title = report.suggestedFilename;
    window.setTimeout(() => {
      window.print();
    }, 60);
  };

  const handleRefreshComparison = async () => {
    if (!onCompareWithSheets) return;
    setIsRefreshingCompare(true);
    try {
      const res = await onCompareWithSheets(competencia);
      if (res.error) {
        onNotify(res.error, 'warning');
      } else if (res.report) {
        setLocalCompareReport(res.report);
        onNotify('Comparativo com a planilha atualizado para a pré-checagem.');
      }
    } catch {
      onNotify('Não foi possível atualizar o comparativo com a planilha.', 'warning');
    } finally {
      setIsRefreshingCompare(false);
    }
  };

  const diffSign = report.diffVsSheetBRL > 0 ? '+' : report.diffVsSheetBRL < 0 ? '−' : '';

  return (
    <>
      <div
        className="print:hidden fixed inset-0 z-[85] flex items-center justify-center p-3 sm:p-5 bg-black/65 backdrop-blur-xs overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-labelledby="partner-closing-report-title"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        <div
          className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="partner-closing-report-title"
                  className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2"
                >
                  <FileText className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
                  <span>Relatório de Fechamento (Sócio)</span>
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                    report.isLocked
                      ? 'border-[#047857]/35 bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                      : 'border-[#B45309]/35 bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]'
                  }`}
                >
                  {report.isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  {report.statusLabel}
                </span>
              </div>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Pré-checagem visual de <strong>{report.competenciaLong}</strong> (
                {report.competenciaMMYYYY}) antes de compartilhar no WhatsApp ou exportar PDF
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
              aria-label="Fechar Relatório de Fechamento (Sócio)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs">
            {/* 1. Pré-checagem de metadados (Ciclo, Status, Base vinculada) */}
            <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                  Pré-checagem do Ciclo
                </span>
                <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                  Emissão: {report.emittedAtBR}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
                  <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                    Ciclo
                  </span>
                  <strong className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {report.competenciaLong} ({report.competenciaMMYYYY})
                  </strong>
                </div>
                <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
                  <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                    Status do Ciclo
                  </span>
                  <strong
                    className={`text-xs font-bold ${
                      report.isLocked
                        ? 'text-[#047857] dark:text-[#34D399]'
                        : 'text-[#B45309] dark:text-[#FCD34D]'
                    }`}
                  >
                    {report.statusLabel}
                  </strong>
                </div>
                <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2 min-w-0">
                  <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] flex items-center gap-1">
                    <Database className="w-3 h-3 shrink-0" />
                    Base vinculada
                  </span>
                  <strong
                    className="text-[11px] font-mono font-bold text-[#0F172A] dark:text-[#F8FAFC] block truncate"
                    title={report.spreadsheetName}
                  >
                    {report.spreadsheetName}
                  </strong>
                </div>
              </div>

              {/* Resumo Entradas / Saídas / Saldo */}
              <div className="grid grid-cols-3 gap-2 pt-1">
                <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
                  <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                    Entradas
                  </span>
                  <strong className="text-sm font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                    {formatMoney(report.entradas, hideValues)}
                  </strong>
                </div>
                <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
                  <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                    Saídas
                  </span>
                  <strong className="text-sm font-extrabold num-value text-[#B91C1C] dark:text-[#EF4444]">
                    {formatMoney(report.saidas, hideValues)}
                  </strong>
                </div>
                <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
                  <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                    Saldo
                  </span>
                  <strong
                    className={`text-sm font-extrabold num-value ${
                      report.saldo >= 0
                        ? 'text-[#047857] dark:text-[#10B981]'
                        : 'text-[#B91C1C] dark:text-[#EF4444]'
                    }`}
                  >
                    {formatMoney(report.saldo, hideValues)}
                  </strong>
                </div>
              </div>
            </div>

            {/* Alerta discreto: Saídas do App vs. Pago na Planilha */}
            <div
              className={`rounded-xl border px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                report.hasSheetDivergence
                  ? 'border-[#B45309]/40 bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/12 text-[#92400E] dark:text-[#FCD34D]'
                  : 'border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#334155] dark:text-[#CBD5E1]'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                {report.hasSheetDivergence ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309] dark:text-[#F59E0B]" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#047857] dark:text-[#10B981]" />
                )}
                <div className="min-w-0 text-[11px] leading-snug">
                  {report.hasSheetDivergence && report.sheetReferencePaidBRL !== null ? (
                    <>
                      <p className="font-bold">
                        Diferença entre Saídas do app e Pago na planilha:{' '}
                        <span className="num-value">
                          {diffSign}
                          {formatMoney(Math.abs(report.diffVsSheetBRL), hideValues)}
                        </span>
                      </p>
                      <p className="opacity-90">
                        App: {formatMoney(report.saidas, hideValues)} × Planilha:{' '}
                        {formatMoney(report.sheetReferencePaidBRL, hideValues)} (
                        {report.sheetReferenceSource})
                      </p>
                    </>
                  ) : report.sheetReferencePaidBRL !== null ? (
                    <p className="font-semibold text-[#047857] dark:text-[#34D399]">
                      Saídas do app conferem com a planilha (Diferença: R$ 0,00 ·{' '}
                      {report.sheetReferenceSource}).
                    </p>
                  ) : (
                    <p>
                      Comparativo com a planilha ainda não carregado para este ciclo.
                    </p>
                  )}
                </div>
              </div>
              {onCompareWithSheets && (
                <button
                  type="button"
                  disabled={isRefreshingCompare}
                  onClick={() => void handleRefreshComparison()}
                  className="min-h-[32px] px-2.5 rounded-lg border border-current/25 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 shrink-0 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${isRefreshingCompare ? 'animate-spin' : ''}`} />
                  <span>{isRefreshingCompare ? 'Comparando...' : 'Atualizar comparativo'}</span>
                </button>
              )}
            </div>

            {/* Conferência de Cartões (Quantidade, Itens e Valor Líquido) */}
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[#F8FAFC] dark:bg-[#0B0F17] border-b border-[#E2E8F0] dark:border-[#243044] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  <CreditCard className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
                  <span>
                    Conferência de Cartões ({report.cardsWithActivityCount} cartão(ões) ·{' '}
                    {report.cardsTotalItems} itens)
                  </span>
                </div>
                <div className="text-right">
                  <strong className="num-value text-xs font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                    Líquido {formatMoney(report.cardsTotalNet, hideValues)}
                  </strong>
                  {report.cardsTotalDiscounts > 0.005 && (
                    <span className="ml-1.5 text-[10px] font-semibold text-[#047857] dark:text-[#34D399] num-value">
                      (Bruto {formatMoney(report.cardsTotalGross, hideValues)} · −
                      {formatMoney(report.cardsTotalDiscounts, hideValues)})
                    </span>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]">
                      <th className="py-2 px-3 text-left font-semibold">Cartão</th>
                      <th className="py-2 px-2 text-right font-semibold">Bruto</th>
                      <th className="py-2 px-2 text-right font-semibold">Desc.</th>
                      <th className="py-2 px-2 text-right font-semibold">Líquido</th>
                      <th className="py-2 px-2 text-center font-semibold">Itens</th>
                      <th className="py-2 px-3 text-left font-semibold">Conferência</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
                    {report.cards.map((card) => (
                      <tr key={card.cardName} className="bg-white dark:bg-[#141B29]">
                        <td className="py-2 px-3 font-semibold text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                          {card.cardName}
                        </td>
                        <td className="py-2 px-2 text-right num-value text-[#475569] dark:text-[#94A3B8] whitespace-nowrap">
                          {formatMoney(card.grossDebits, hideValues)}
                        </td>
                        <td className="py-2 px-2 text-right num-value text-[#047857] dark:text-[#34D399] whitespace-nowrap">
                          {card.discountsCredits > 0.005
                            ? `−${formatMoney(card.discountsCredits, hideValues)}`
                            : '—'}
                        </td>
                        <td className="py-2 px-2 text-right font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                          {formatMoney(card.netTotal, hideValues)}
                        </td>
                        <td className="py-2 px-2 text-center num-value text-[#475569] dark:text-[#94A3B8]">
                          {card.itemCount}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              card.conferenceStatus === 'divergente'
                                ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                                : card.conferenceStatus === 'pendente'
                                  ? 'text-[#B45309] dark:text-[#FCD34D]'
                                  : card.conferenceStatus === 'conferido'
                                    ? 'text-[#047857] dark:text-[#34D399]'
                                    : 'text-[#64748B] dark:text-[#94A3B8]'
                            }`}
                          >
                            {card.conferenceLabel}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="px-3.5 py-2 bg-[#F8FAFC]/80 dark:bg-[#0B0F17]/80 border-t border-[#E2E8F0] dark:border-[#243044] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                <span>
                  Demais saídas (Recorrentes {formatMoney(report.recorrentes.total, hideValues)} +
                  Avulsos/Pix {formatMoney(report.avulsosPix.total, hideValues)})
                </span>
                <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(report.demaisSaidasTotal, hideValues)} ({report.demaisSaidasCount}{' '}
                  itens)
                </strong>
              </div>
            </div>

            {/* Pendências se houver */}
            {report.pendencias.length > 0 && (
              <div className="rounded-xl border border-[#B45309]/30 bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10 p-3 space-y-1 text-[11px] text-[#92400E] dark:text-[#FCD34D]">
                <p className="font-bold">Pendências de conferência incluídas no relatório:</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {report.pendencias.map((p, idx) => (
                    <li key={idx}>{p}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Status dos 3 Pilares (Atacadão, Banco Inter, Recebíveis) */}
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 space-y-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8] block">
                Status dos 3 Pilares (Atacadão · Banco Inter · Recebíveis)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {report.pillarsStatus.map((pillar) => (
                  <div
                    key={pillar.key}
                    className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2 space-y-0.5"
                  >
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
                      {pillar.label}
                    </span>
                    <strong
                      className={`text-xs font-extrabold block ${
                        pillar.status === 'ok'
                          ? 'text-[#047857] dark:text-[#34D399]'
                          : pillar.status === 'divergente'
                            ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                            : 'text-[#B45309] dark:text-[#FCD34D]'
                      }`}
                    >
                      {pillar.statusLabel}
                    </strong>
                    <span className="text-xs font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] block">
                      {formatMoney(pillar.valueBRL, hideValues)}
                    </span>
                    <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8] block">
                      {pillar.detail}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Delta de Transição: Pendências do ciclo vs. Compromissos já lançados no próximo mês */}
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                  Transição ({report.competenciaMMYYYY} →{' '}
                  {report.transitionDelta.nextCompetenciaMMYYYY})
                </span>
                <strong className="text-xs font-extrabold num-value text-[#0057B8] dark:text-[#60A5FA]">
                  Delta:{' '}
                  {report.transitionDelta.deltaNextMinusPendingBRL > 0.005
                    ? '+'
                    : report.transitionDelta.deltaNextMinusPendingBRL < -0.005
                      ? '−'
                      : ''}
                  {formatMoney(Math.abs(report.transitionDelta.deltaNextMinusPendingBRL), hideValues)}
                </strong>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
                  <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                    Pendências conferência ({report.competenciaMMYYYY})
                  </span>
                  <strong className="text-xs font-extrabold num-value text-[#B45309] dark:text-[#FCD34D]">
                    {formatMoney(report.transitionDelta.pendingCurrentBRL, hideValues)} (
                    {report.transitionDelta.pendingCurrentCount} itens)
                  </strong>
                </div>
                <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
                  <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] block">
                    Compromissos já lançados ({report.transitionDelta.nextCompetenciaMMYYYY})
                  </span>
                  <strong className="text-xs font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(report.transitionDelta.nextCycleLoadedTotalBRL, hideValues)} (
                    {report.transitionDelta.nextCycleLoadedCount} itens)
                  </strong>
                </div>
              </div>
            </div>

            {/* Prévia do texto WhatsApp + Sugestão de nome PDF */}
            <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] overflow-hidden">
              <button
                type="button"
                onClick={() => setShowPreviewText((v) => !v)}
                className="w-full px-3.5 py-2.5 bg-[#F8FAFC] dark:bg-[#0B0F17] flex items-center justify-between gap-2 text-left hover:bg-[#F1F5F9] dark:hover:bg-[#1D273B]"
              >
                <span className="text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Prévia da mensagem WhatsApp &amp; nome do PDF
                </span>
                {showPreviewText ? (
                  <ChevronUp className="w-4 h-4 text-[#475569] dark:text-[#94A3B8]" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[#475569] dark:text-[#94A3B8]" />
                )}
              </button>
              {showPreviewText && (
                <div className="p-3.5 border-t border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] space-y-2">
                  <pre className="whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-[#0F172A] dark:text-[#E2E8F0] bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] rounded-lg p-3 max-h-52 overflow-y-auto">
                    {report.whatsappText}
                  </pre>
                </div>
              )}
              <div className="px-3.5 py-2 border-t border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                <span>Nome sugerido do PDF:</span>
                <code className="font-mono text-[11px] font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  {report.suggestedFilename}.pdf
                </code>
              </div>
            </div>
          </div>

          {/* Footer Action Buttons */}
          <div className="px-5 py-3.5 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-between gap-2">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyWhatsApp()}
                className="min-h-[42px] px-4 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                {copied ? <Check className="w-4 h-4 shrink-0" /> : <Copy className="w-4 h-4 shrink-0" />}
                <span>{copied ? 'Copiado!' : 'Copiar WhatsApp (Evandro)'}</span>
              </button>

              <a
                href={report.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[42px] px-3.5 rounded-xl border border-[#047857]/40 dark:border-[#10B981]/40 text-[#047857] dark:text-[#34D399] hover:bg-[#047857]/8 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span>Abrir WhatsApp</span>
              </a>
            </div>

            <button
              type="button"
              onClick={handleExportPrintPdf}
              className="min-h-[42px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Printer className="w-4 h-4 shrink-0" />
              <span>Exportar PDF (Layout de Impressão)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Dedicated Print-Only Component mounted on document.body (hidden on screen, clean A4 on @media print) */}
      {typeof document !== 'undefined' &&
        createPortal(<PartnerClosingPrintSheet report={report} />, document.body)}
    </>
  );
}
