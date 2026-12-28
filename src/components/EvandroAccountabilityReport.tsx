import { useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  Check,
  Copy,
  FileText,
  Printer,
  Share2,
  X,
} from 'lucide-react';
import type { EvandroReportSnapshot } from '../types/finance';
import {
  addMonthsToCompetencia,
  formatBRL,
  formatCompetenciaLong,
  formatCompetenciaMMYYYY,
  formatISOToBR,
  formatMoney,
} from '../utils/format';
import { montarNotaConciliacaoZeu } from '../utils/fechamentoGovernanca';

interface EvandroAccountabilityReportProps {
  snapshot: EvandroReportSnapshot;
  savedSnapshot?: EvandroReportSnapshot;
  includeEvolution3Cycles: boolean;
  onToggleEvolution3Cycles: (next: boolean) => void;
  hideValues: boolean;
  onSaveSnapshot: (snapshot: EvandroReportSnapshot) => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

export function EvandroAccountabilityReport({
  snapshot,
  savedSnapshot,
  includeEvolution3Cycles,
  onToggleEvolution3Cycles,
  hideValues,
  onSaveSnapshot,
  onNotify,
}: EvandroAccountabilityReportProps) {
  const [copied, setCopied] = useState(false);
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);

  const reportTitle = `Relatório Fechamento Palm Ville — ${formatCompetenciaMMYYYY(snapshot.competencia)}`;
  const isPreview = snapshot.status !== 'Consolidado';
  const statusBadgeText = isPreview ? 'PRÉVIA' : 'Consolidado';
  const hasProfit = snapshot.netProfit > 0;
  const salesRefComp =
    snapshot.salesCompetencia || addMonthsToCompetencia(snapshot.competencia, -1);
  const pwaInhouseEntry = snapshot.pwaInhouseEntry || 0;
  const totalEntradasCiclo = Number(
    (snapshot.totalEntradasCiclo ?? snapshot.interShoppbudPlusPagbank + snapshot.zeuGross).toFixed(2)
  );
  const notaConciliacaoZeu = montarNotaConciliacaoZeu({
    entradasInter: snapshot.interShoppbudPlusPagbank,
    blocoZeu: snapshot.zeuGross,
    totalEntradasCiclo,
  });
  const hasActiveCeiling = snapshot.restockCeilingActive > 0;
  const restockPctBar = hasActiveCeiling
    ? Math.min(100, Math.max(0, snapshot.restockPctUsed))
    : 0;
  const restockBarColor = !hasActiveCeiling
    ? 'bg-[#94A3B8] dark:bg-[#475569]'
    : snapshot.restockPctUsed >= 100 || snapshot.restockAvailable < 0
      ? 'bg-[#B91C1C] dark:bg-[#EF4444]'
      : snapshot.restockPctUsed >= 80
        ? 'bg-[#B45309] dark:bg-[#F59E0B]'
        : 'bg-[#047857] dark:bg-[#10B981]';

  const handleCopyWhatsApp = async () => {
    try {
      await navigator.clipboard.writeText(snapshot.whatsappText);
      setCopied(true);
      onSaveSnapshot(snapshot);
      onNotify('Relatório copiado para colar no WhatsApp e snapshot salvo no histórico.');
      window.setTimeout(() => setCopied(false), 2600);
    } catch {
      onNotify(
        'Não foi possível copiar automaticamente. Abra a prévia ou tente novamente.',
        'warning'
      );
    }
  };

  const handleOpenPdfPreview = () => {
    onSaveSnapshot(snapshot);
    setPdfPreviewOpen(true);
  };

  const handleTriggerPrint = () => {
    onSaveSnapshot(snapshot);
    window.setTimeout(() => {
      window.print();
    }, 80);
  };

  return (
    <>
      <section className="print:hidden bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5 space-y-4">
        {/* Card Header + Primary Export Actions */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-[#E2E8F0] dark:border-[#243044]">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
                <span>{reportTitle}</span>
              </h2>
              <span
                className={`text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border ${
                  !isPreview
                    ? 'border-[#047857]/35 bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                    : 'border-[#B45309]/40 bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]'
                }`}
              >
                {statusBadgeText}
              </span>
            </div>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Ciclo {formatCompetenciaLong(snapshot.competencia)} · Emissão{' '}
              {formatISOToBR(snapshot.emittedAt.slice(0, 10))}
              {savedSnapshot
                ? ` · Último snapshot salvo em ${formatISOToBR(savedSnapshot.emittedAt.slice(0, 10))}`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyWhatsApp}
              className="flex-1 sm:flex-initial min-h-[44px] px-4 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              {copied ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
              <span>{copied ? 'Copiado!' : 'Copiar WhatsApp'}</span>
            </button>
            <button
              type="button"
              onClick={handleOpenPdfPreview}
              className="flex-1 sm:flex-initial min-h-[44px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Printer className="w-4 h-4" />
              <span>Baixar / Imprimir PDF</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onSaveSnapshot(snapshot);
                onNotify('Snapshot do Relatório Fechamento Palm Ville salvo no histórico e backup.');
              }}
              className="min-h-[44px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] inline-flex items-center gap-1.5"
              title="Salvar snapshot do relatório"
            >
              <BookmarkCheck className="w-4 h-4" />
              <span className="hidden sm:inline">Salvar snapshot</span>
            </button>
          </div>
        </div>

        {/* 4 Structured Blocks */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Bloco (b): Resumo Financeiro + Zeu 50/20/30 */}
          <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-2.5 text-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
              1. Resumo Financeiro do Ciclo
            </p>
            <div className="rounded-lg bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 border border-[#0057B8]/20 px-2.5 py-1.5 text-[11px] text-[#0F172A] dark:text-[#E2E8F0] space-y-1">
              <p>
                <strong>Referência / Defasagem:</strong> Venda Bruta, Retenção e Entradas no Inter
                refletem as vendas de <strong>{formatCompetenciaLong(salesRefComp)}</strong> recebidas
                no caixa de <strong>{formatCompetenciaLong(snapshot.competencia)}</strong>.
              </p>
              <p>
                <strong>Conciliação de Entradas:</strong>{' '}
                {hideValues
                  ? 'Entradas no Inter + Bloco Zeu compõem o Total de Entradas do ciclo.'
                  : notaConciliacaoZeu}
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  Venda Bruta (Ref. {formatCompetenciaLong(salesRefComp)})
                </span>
                <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(snapshot.grossSalesShoppbud, hideValues)}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#475569] dark:text-[#94A3B8]">Retenção Shoppbud</span>
                <strong className="num-value text-[#B45309] dark:text-[#F59E0B]">
                  {hideValues
                    ? '••%'
                    : `${snapshot.shoppbudRetentionPct.toFixed(1).replace('.', ',')}%`}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  Entradas no Inter ({pwaInhouseEntry > 0 ? 'PWA + ' : ''}Shoppbud + PagBank)
                </span>
                <strong className="num-value text-[#047857] dark:text-[#10B981]">
                  {formatMoney(snapshot.interShoppbudPlusPagbank, hideValues)}
                </strong>
              </div>
              {pwaInhouseEntry > 0 && (
                <div className="pl-3 flex items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  <span>PWA InHouse (dia 01) → Inter</span>
                  <span className="num-value font-semibold">
                    {formatMoney(pwaInhouseEntry, hideValues)}
                  </span>
                </div>
              )}
              <div className="pl-3 flex items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                <span>Shoppbud → Inter · PagBank → Inter</span>
                <span className="num-value">
                  {formatMoney(snapshot.shoppbudEntry, hideValues)} ·{' '}
                  {formatMoney(snapshot.pagbankEntry, hideValues)}
                </span>
              </div>

              {/* Bloco Zeu detalhado */}
              <div className="pt-2 mt-1 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    (+) Bloco Zeu (Bruto recebido no ciclo)
                  </span>
                  <strong className="num-value text-[#0057B8] dark:text-[#3B82F6]">
                    + {formatMoney(snapshot.zeuGross, hideValues)}
                  </strong>
                </div>
                <div className="pl-3 space-y-0.5 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  <div className="flex items-center justify-between">
                    <span>Rateio ref. · 50% Reposição (empresa)</span>
                    <span className="num-value font-semibold">
                      {formatMoney(snapshot.zeuRestock50, hideValues)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Rateio ref. · 20% Comissão Zeu (nas Saídas, separada do fixo R$ 100)</span>
                    <span className="num-value font-semibold">
                      {formatMoney(snapshot.zeuCommission20, hideValues)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Rateio ref. · 30% Saldo Zeu</span>
                    <span className="num-value font-semibold text-[#047857] dark:text-[#10B981]">
                      {formatMoney(snapshot.zeuSurplus30, hideValues)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Total de Entradas (Conciliação Inter + Bloco Zeu), Compromissos e Resultado */}
              <div className="pt-2 mt-1 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1.5">
                <div className="flex items-center justify-between gap-2 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-2.5 py-1.5">
                  <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    (=) Total de Entradas do Ciclo (Inter + Bloco Zeu)
                  </span>
                  <strong className="num-value text-[#047857] dark:text-[#10B981]">
                    {formatMoney(totalEntradasCiclo, hideValues)}
                  </strong>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#475569] dark:text-[#94A3B8]">
                    (−) Compromissos / Despesas (Pago {formatMoney(snapshot.totalPaid, hideValues)})
                  </span>
                  <strong className="num-value text-[#B91C1C] dark:text-[#EF4444]">
                    − {formatMoney(snapshot.totalCommitments, hideValues)}
                  </strong>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 text-sm">
                  <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Resultado Líquido do Ciclo
                  </span>
                  <strong
                    className={`num-value font-extrabold ${
                      hasProfit
                        ? 'text-[#047857] dark:text-[#10B981]'
                        : 'text-[#B91C1C] dark:text-[#EF4444]'
                    }`}
                  >
                    {formatMoney(snapshot.netProfit, hideValues)}
                  </strong>
                </div>
              </div>
            </div>
          </div>

          {/* Blocos (c) Divisão 70/30 + trava e (d) Operacional */}
          <div className="space-y-3.5">
            {/* Bloco (c): Divisão 70/30 e Trava de Pró-labore */}
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-2.5 text-xs">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                2. Divisão 70/30 & Pró-labore
              </p>

              {snapshot.balanceAuditBlocked && (
                <div className="p-2.5 rounded-xl bg-[#FEE2E2] dark:bg-[#EF4444]/15 border border-[#DC2626]/35 text-[#B91C1C] dark:text-[#FCA5A5] font-bold flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p>Divisão 70/30 bloqueada por divergência de saldo (&gt; R$ 0,01)</p>
                    {snapshot.balanceAuditReason && (
                      <p className="text-[11px] font-medium mt-0.5">
                        {snapshot.balanceAuditReason}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {!hasProfit && !snapshot.balanceAuditBlocked && (
                <div className="p-2.5 rounded-xl bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D] font-bold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Sem distribuição por déficit — 70% Loja e 30% Evandro zerados (R$ 0,00)</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    70% InHouse Palm Ville
                  </p>
                  <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(snapshot.masterShare70, hideValues)}
                  </p>
                </div>
                <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2.5">
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">30% Evandro</p>
                  <p className="text-base font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                    {formatMoney(snapshot.evandroShare30, hideValues)}
                  </p>
                </div>
              </div>

              <div className="space-y-1 pt-1">
                <div className="flex items-center justify-between text-[#475569] dark:text-[#94A3B8]">
                  <span>(−) Adiantamentos / acertos já pagos ao Evandro</span>
                  <span className="num-value font-semibold">
                    {formatMoney(snapshot.evandroAdvances, hideValues)}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-1.5 border-t border-[#E2E8F0] dark:border-[#243044] text-sm">
                  <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Valor final a receber (Evandro)
                  </span>
                  <strong className="num-value text-base font-extrabold text-[#047857] dark:text-[#10B981]">
                    {formatMoney(snapshot.evandroFinalToReceive, hideValues)}
                  </strong>
                </div>
              </div>
            </div>

            {/* Bloco (d): Operacional — Teto de Reposição (1 barra) + Cartão Evandro */}
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-2.5 text-xs">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                3. Operacional (Reposição & Cartão Evandro)
              </p>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    Teto de Compras de Reposição
                  </span>
                  <span className="num-value font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {hasActiveCeiling
                      ? `${snapshot.restockPctUsed}% usado`
                      : 'Aguardando checkpoint / teto'}
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-[#E2E8F0] dark:bg-[#243044] overflow-hidden">
                  <div
                    className={`h-full rounded-full ${restockBarColor}`}
                    style={{ width: `${restockPctBar}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  <span>Usado: {formatMoney(snapshot.restockUsed, hideValues)}</span>
                  <span>
                    {hasActiveCeiling
                      ? `Disponível: ${formatMoney(snapshot.restockAvailable, hideValues)} (Teto ${formatMoney(snapshot.restockCeilingActive, hideValues)})`
                      : 'Aguardando checkpoint / teto'}
                  </span>
                </div>
              </div>

              <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    Cartão Evandro (total no ciclo)
                  </span>
                  <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {formatMoney(snapshot.evandroCardTotal, hideValues)}
                  </strong>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  <span>Combustível e Deslocamento</span>
                  <strong className="num-value text-[#0284C7] dark:text-[#38BDF8]">
                    {formatMoney(snapshot.evandroCardFuel, hideValues)}
                  </strong>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  <span>Outras compras esporádicas</span>
                  <span className="num-value">
                    {formatMoney(snapshot.evandroCardSporadic, hideValues)}
                  </span>
                </div>
                <div className="pt-1.5 mt-1 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[#047857] dark:text-[#34D399]">
                    Pix Consolidado (Reembolso Cartão + Pró-labore)
                  </span>
                  <strong className="num-value font-extrabold text-[#047857] dark:text-[#34D399]">
                    {formatMoney(
                      Number((snapshot.evandroCardTotal + snapshot.evandroFinalToReceive).toFixed(2)),
                      hideValues
                    )}
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Toggle OFF by default: Include last 3 cycles in PDF ONLY */}
        <label className="flex items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0] dark:border-[#243044] cursor-pointer">
          <div className="text-xs">
            <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Incluir evolução dos últimos 3 ciclos (apenas PDF)
            </span>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
              Desligado por padrão · Nunca incluído na mensagem do WhatsApp
            </p>
          </div>
          <input
            type="checkbox"
            checked={includeEvolution3Cycles}
            onChange={(e) => onToggleEvolution3Cycles(e.target.checked)}
            className="w-5 h-5 rounded accent-[#0057B8]"
          />
        </label>
      </section>

      {/* Executive A4 PDF Preview & Print Modal */}
      {pdfPreviewOpen && (
        <div
          className="evandro-print-overlay fixed inset-0 z-[80] flex items-center justify-center p-0 sm:p-6 bg-black/70 backdrop-blur-xs overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={`Prévia A4 — ${reportTitle}`}
          onClick={() => setPdfPreviewOpen(false)}
        >
          <div
            className="evandro-print-shell w-full sm:max-w-3xl max-h-[95vh] flex flex-col bg-white rounded-none sm:rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Toolbar (hidden when printing) */}
            <div className="print:hidden px-5 py-3.5 bg-[#0F172A] text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold truncate">
                  {reportTitle} ({statusBadgeText})
                </p>
                <p className="text-[11px] text-slate-300">
                  Use "Salvar como PDF" na janela de impressão do navegador
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCopyWhatsApp}
                  className="min-h-[38px] px-3 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copied ? 'Copiado!' : 'WhatsApp'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleTriggerPrint}
                  className="min-h-[38px] px-4 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Imprimir / Salvar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPdfPreviewOpen(false)}
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg hover:bg-white/10"
                  aria-label="Fechar prévia"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Clean White-Paper A4 Executive Sheet */}
            <div className="evandro-a4-sheet flex-1 overflow-y-auto bg-white text-[#0F172A] p-6 sm:p-8 space-y-5">
              {/* (a) Cabeçalho */}
              <div className="flex items-start justify-between gap-4 pb-4 border-b-2 border-[#0F172A]">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-widest text-[#475569]">
                    Minimercado InHouse · Palm Ville
                  </p>
                  <h1 className="text-xl font-extrabold text-[#0F172A] mt-0.5">
                    {reportTitle}
                  </h1>
                  <p className="text-xs text-[#475569] mt-1">
                    Ciclo de referência: <strong>{formatCompetenciaLong(snapshot.competencia)}</strong>{' '}
                    · Emissão: {formatISOToBR(snapshot.emittedAt.slice(0, 10))}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <span
                    className={`inline-block px-3 py-1 rounded-lg text-xs font-bold uppercase tracking-wider border ${
                      !isPreview
                        ? 'border-[#047857] text-[#047857] bg-[#ECFDF5]'
                        : 'border-[#B45309] text-[#B45309] bg-[#FFFBEB]'
                    }`}
                  >
                    {statusBadgeText}
                  </span>
                </div>
              </div>

              {/* (b) Resumo Financeiro */}
              <div className="space-y-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                  Resumo Financeiro do Ciclo
                </h2>
                <div className="text-[11px] text-[#334155] bg-[#F1F5F9] border border-[#CBD5E1] rounded-lg px-3 py-2 space-y-1">
                  <p>
                    <strong>Nota de defasagem:</strong> Venda Bruta, Retenção e Entradas no Inter (
                    {pwaInhouseEntry > 0 ? 'PWA + ' : ''}Shoppbud + PagBank) referem-se às vendas de{' '}
                    <strong>{formatCompetenciaLong(salesRefComp)}</strong> recebidas no caixa de{' '}
                    <strong>{formatCompetenciaLong(snapshot.competencia)}</strong>.
                  </p>
                  <p>
                    <strong>Conciliação Bloco Zeu:</strong> {notaConciliacaoZeu}
                  </p>
                </div>
                <table className="w-full text-xs border-collapse">
                  <tbody className="divide-y divide-[#E2E8F0]">
                    <tr>
                      <td className="py-2 text-[#475569]">
                        Venda Bruta Shoppbud (Ref. {formatCompetenciaLong(salesRefComp)})
                      </td>
                      <td className="py-2 text-right font-bold num-value">
                        {formatBRL(snapshot.grossSalesShoppbud)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 text-[#475569]">
                        Retenção Shoppbud (1 − Shoppbud ÷ Venda Bruta)
                      </td>
                      <td className="py-2 text-right font-bold num-value text-[#B45309]">
                        {snapshot.shoppbudRetentionPct.toFixed(1).replace('.', ',')}%
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 text-[#0F172A] font-semibold">
                        Entradas no Banco Inter ({pwaInhouseEntry > 0 ? 'PWA InHouse + ' : ''}Shoppbud + PagBank)
                      </td>
                      <td className="py-2 text-right font-bold num-value text-[#047857]">
                        {formatBRL(snapshot.interShoppbudPlusPagbank)}
                      </td>
                    </tr>
                    {pwaInhouseEntry > 0 && (
                      <tr>
                        <td className="py-1.5 pl-4 text-[#475569]">
                          PWA InHouse (dia 01) → Inter
                        </td>
                        <td className="py-1.5 text-right text-[#0F172A] font-semibold num-value">
                          {formatBRL(pwaInhouseEntry)}
                        </td>
                      </tr>
                    )}
                    <tr>
                      <td className="py-1.5 pl-4 text-[#475569]">
                        Shoppbud → Inter ({formatBRL(snapshot.shoppbudEntry)}) · PagBank → Inter (
                        {formatBRL(snapshot.pagbankEntry)})
                      </td>
                      <td className="py-1.5 text-right text-[#475569] num-value">—</td>
                    </tr>
                    <tr>
                      <td className="py-2 text-[#0F172A] font-semibold">
                        (+) Bloco Zeu — Valor bruto recebido no ciclo
                      </td>
                      <td className="py-2 text-right font-bold num-value text-[#0057B8]">
                        + {formatBRL(snapshot.zeuGross)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 pl-4 text-[#475569]">
                        Rateio informativo: 50% Reposição (empresa):{' '}
                        <strong>{formatBRL(snapshot.zeuRestock50)}</strong> · 20% Comissão Zeu (nas
                        Saídas): <strong>{formatBRL(snapshot.zeuCommission20)}</strong> · 30% Saldo:{' '}
                        <strong>{formatBRL(snapshot.zeuSurplus30)}</strong>
                      </td>
                      <td className="py-1.5 text-right text-[#475569] num-value">—</td>
                    </tr>
                    <tr className="bg-[#ECFDF5]/60">
                      <td className="py-2 px-2 text-[#0F172A] font-bold">
                        (=) Total de Entradas do Ciclo (Inter + Bloco Zeu)
                      </td>
                      <td className="py-2 px-2 text-right font-extrabold num-value text-[#047857]">
                        {formatBRL(totalEntradasCiclo)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 text-[#475569]">
                        (−) Compromissos / Despesas do Ciclo (Pago: {formatBRL(snapshot.totalPaid)} ·
                        Pendente: {formatBRL(snapshot.totalPending)})
                      </td>
                      <td className="py-2 text-right font-bold num-value text-[#B91C1C]">
                        − {formatBRL(snapshot.totalCommitments)}
                      </td>
                    </tr>
                    <tr className="bg-[#F8FAFC]">
                      <td className="py-2.5 px-2 font-extrabold text-sm text-[#0F172A]">
                        Resultado Líquido do Ciclo
                      </td>
                      <td
                        className={`py-2.5 px-2 text-right font-extrabold text-sm num-value ${
                          hasProfit ? 'text-[#047857]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {formatBRL(snapshot.netProfit)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* (c) Divisão 70/30 e Trava de Pró-labore */}
              <div className="space-y-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                  Divisão 70/30 e Apuração do Pró-labore
                </h2>
                {snapshot.balanceAuditBlocked && (
                  <div className="p-3 rounded-xl border border-[#DC2626] bg-[#FEF2F2] text-[#B91C1C] text-xs font-bold">
                    {snapshot.balanceAuditReason ||
                      'Divisão 70/30 bloqueada por divergência de saldo (> R$ 0,01).'}
                  </div>
                )}
                {!hasProfit && !snapshot.balanceAuditBlocked && (
                  <div className="p-3 rounded-xl border border-[#B45309] bg-[#FFFBEB] text-[#B45309] text-xs font-bold">
                    Sem lucro no mês — pró-labore R$ 0,00
                  </div>
                )}
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div className="rounded-xl border border-[#E2E8F0] p-3">
                    <p className="text-[#475569]">70% InHouse Palm Ville</p>
                    <p className="text-base font-extrabold num-value mt-0.5">
                      {formatBRL(snapshot.masterShare70)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E2E8F0] p-3">
                    <p className="text-[#475569]">30% Evandro (Bruto)</p>
                    <p className="text-base font-extrabold num-value text-[#047857] mt-0.5">
                      {formatBRL(snapshot.evandroShare30)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#047857] bg-[#ECFDF5] p-3">
                    <p className="text-[#047857] font-semibold">
                      Valor Final a Receber{' '}
                      {snapshot.evandroAdvances > 0
                        ? `(− ${formatBRL(snapshot.evandroAdvances)} adiant.)`
                        : ''}
                    </p>
                    <p className="text-base font-extrabold num-value text-[#047857] mt-0.5">
                      {formatBRL(snapshot.evandroFinalToReceive)}
                    </p>
                  </div>
                </div>
              </div>

              {/* (d) Operacional */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div className="rounded-xl border border-[#E2E8F0] p-3.5 space-y-2 text-xs">
                  <p className="font-bold text-[#0F172A]">
                    Teto de Compras de Reposição (Usado vs. Disponível)
                  </p>
                  <div className="w-full h-3 rounded-full bg-[#E2E8F0] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        !hasActiveCeiling
                          ? 'bg-[#94A3B8]'
                          : snapshot.restockPctUsed >= 100
                            ? 'bg-[#B91C1C]'
                            : snapshot.restockPctUsed >= 80
                              ? 'bg-[#B45309]'
                              : 'bg-[#047857]'
                      }`}
                      style={{ width: `${restockPctBar}%` }}
                    />
                  </div>
                  {hasActiveCeiling ? (
                    <>
                      <div className="flex items-center justify-between text-[11px] text-[#475569]">
                        <span>
                          Usado: <strong>{formatBRL(snapshot.restockUsed)}</strong> ({snapshot.restockPctUsed}%)
                        </span>
                        <span>
                          Disp.: <strong>{formatBRL(snapshot.restockAvailable)}</strong>
                        </span>
                      </div>
                      <p className="text-[11px] text-[#475569]">
                        Teto ativo do ciclo: <strong>{formatBRL(snapshot.restockCeilingActive)}</strong>
                      </p>
                    </>
                  ) : (
                    <div className="space-y-0.5 text-[11px] text-[#475569]">
                      <p className="font-semibold text-[#475569]">Aguardando checkpoint / teto</p>
                      <p>
                        Usado em reposição no ciclo: <strong>{formatBRL(snapshot.restockUsed)}</strong>
                      </p>
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-[#E2E8F0] p-3.5 space-y-1.5 text-xs">
                  <p className="font-bold text-[#0F172A]">Cartão Evandro (Detalhamento)</p>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569]">Total no ciclo</span>
                    <strong className="num-value">{formatBRL(snapshot.evandroCardTotal)}</strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569]">Combustível e Deslocamento</span>
                    <strong className="num-value text-[#0284C7]">
                      {formatBRL(snapshot.evandroCardFuel)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569]">Outras compras esporádicas</span>
                    <span className="num-value">{formatBRL(snapshot.evandroCardSporadic)}</span>
                  </div>
                  <div className="flex items-center justify-between pt-1.5 mt-1 border-t border-[#E2E8F0]">
                    <span className="font-semibold text-[#047857]">
                      Reembolso Cartão + Pró-labore (Pix)
                    </span>
                    <strong className="num-value text-[#047857]">
                      {formatBRL(
                        Number((snapshot.evandroCardTotal + snapshot.evandroFinalToReceive).toFixed(2))
                      )}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Optional 3-Cycle Evolution Table (PDF ONLY, OFF by default) */}
              {includeEvolution3Cycles && snapshot.last3Cycles.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-[#E2E8F0]">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                    Evolução dos Últimos 3 Ciclos
                  </h2>
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#CBD5E1] text-[#475569]">
                        <th className="py-1.5 text-left font-semibold">Ciclo</th>
                        <th className="py-1.5 text-right font-semibold">Venda Bruta</th>
                        <th className="py-1.5 text-right font-semibold">Ret. Shoppbud</th>
                        <th className="py-1.5 text-right font-semibold">Resultado Líquido</th>
                        <th className="py-1.5 text-right font-semibold">30% Evandro</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {snapshot.last3Cycles.map((pt) => (
                        <tr key={pt.competencia}>
                          <td className="py-1.5 font-semibold">
                            {pt.label} ({pt.status})
                          </td>
                          <td className="py-1.5 text-right num-value">
                            {formatBRL(pt.grossSales)}
                          </td>
                          <td className="py-1.5 text-right num-value">
                            {pt.shoppbudRetentionPct.toFixed(1).replace('.', ',')}%
                          </td>
                          <td
                            className={`py-1.5 text-right font-bold num-value ${
                              pt.netProfit >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'
                            }`}
                          >
                            {formatBRL(pt.netProfit)}
                          </td>
                          <td className="py-1.5 text-right font-bold num-value">
                            {formatBRL(pt.evandroShare30)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="text-[10px] text-[#64748B] pt-3 border-t border-[#E2E8F0] text-center">
                Documento gerado pelo sistema Gestão Minimercado InHouse · Palm Ville
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
