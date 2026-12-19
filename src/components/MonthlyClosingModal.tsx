import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Clock,
  FlaskConical,
  Lock,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { ClosingStatus, LocalFinanceDB, MonthlyClosingRecord } from '../types/finance';
import {
  computeMonthTotals,
  computeZeuRecoverySplit,
  getEffectiveZeuRecoveries,
  getPendingZeuRecoveries,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  parseBRL,
} from '../utils/format';

interface MonthlyClosingModalProps {
  open: boolean;
  db: LocalFinanceDB;
  competencia: string;
  hideValues: boolean;
  onClose: () => void;
  onSaveClosing: (record: MonthlyClosingRecord) => void;
}

function parseSignedBRL(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const isNeg = trimmed.startsWith('-');
  const val = parseBRL(trimmed.replace(/^[+-]\s*/, ''));
  return isNeg ? -val : val;
}

export function MonthlyClosingModal({
  open,
  db,
  competencia,
  hideValues,
  onClose,
  onSaveClosing,
}: MonthlyClosingModalProps) {
  const existing = db.monthlyClosings[competencia];
  const totals = useMemo(() => computeMonthTotals(db, competencia), [db, competencia]);

  // Only effectively recovered entries feed 20%/50%/30% split; pending portfolio is tracked separately
  const effectiveRecoveries = useMemo(
    () => getEffectiveZeuRecoveries(db, competencia),
    [db, competencia]
  );
  const pendingRecoveries = useMemo(() => getPendingZeuRecoveries(db), [db]);

  const loggedRecoverySum = useMemo(
    () => Number(effectiveRecoveries.reduce((acc, r) => acc + r.amount, 0).toFixed(2)),
    [effectiveRecoveries]
  );
  const pendingPortfolioSum = useMemo(
    () => Number(pendingRecoveries.reduce((acc, r) => acc + r.amount, 0).toFixed(2)),
    [pendingRecoveries]
  );

  const [salesCompetencia, setSalesCompetencia] = useState(
    () => existing?.salesCompetencia || addMonthsToCompetencia(competencia, -1)
  );

  const [grossSalesInput, setGrossSalesInput] = useState(() => {
    const initial = existing?.grossSales ?? 0;
    return initial > 0 ? initial.toFixed(2).replace('.', ',') : '';
  });

  const [netReceivedInput, setNetReceivedInput] = useState(() => {
    const initial = existing !== undefined ? existing.netReceived : totals.faturamento;
    return initial > 0 ? initial.toFixed(2).replace('.', ',') : '';
  });

  const [expectedRetentionInput, setExpectedRetentionInput] = useState(() => {
    const initial = existing?.expectedRetentionPct ?? 18;
    return String(initial).replace('.', ',');
  });

  const [extraRecoveryInput, setExtraRecoveryInput] = useState(() => {
    const initial = existing?.extraRecoveredByZeu ?? 0;
    return initial > 0 ? initial.toFixed(2).replace('.', ',') : '';
  });

  const [zeuMonitoringInput, setZeuMonitoringInput] = useState(() => {
    const initial = existing?.zeuMonitoringAmount ?? totals.zeuMonitoringFixed;
    return initial.toFixed(2).replace('.', ',');
  });

  // Draft Simulator state (never pollutes official save unless explicitly applied)
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [simRepasseDeltaInput, setSimRepasseDeltaInput] = useState('');
  const [simExtraBillsInput, setSimExtraBillsInput] = useState('');

  const [status, setStatus] = useState<ClosingStatus>(existing?.status ?? 'Aberto');
  const [confirmLockClose, setConfirmLockClose] = useState(false);
  const [notes, setNotes] = useState(existing?.notes ?? '');

  if (!open) return null;

  // 1. Conciliação de Repasse vs. Venda Bruta
  const grossSales = Number(Math.max(0, parseBRL(grossSalesInput)).toFixed(2));
  const netReceived = Number(Math.max(0, parseBRL(netReceivedInput)).toFixed(2));
  const expectedRetentionPct = Math.min(
    60,
    Math.max(0, Number(parseBRL(expectedRetentionInput).toFixed(2)) || 0)
  );

  const rawDiffBRL = grossSales > 0 ? Number((grossSales - netReceived).toFixed(2)) : 0;
  const franchiseCostBRL = grossSales > 0 ? Number(Math.max(0, rawDiffBRL).toFixed(2)) : 0;
  const franchiseCostPct =
    grossSales > 0 ? Number(((franchiseCostBRL / grossSales) * 100).toFixed(2)) : 0;

  let reconciliationAlert: {
    tone: 'ok' | 'warning' | 'danger';
    title: string;
    detail: string;
  } | null = null;

  if (grossSales > 0) {
    if (netReceived > grossSales) {
      reconciliationAlert = {
        tone: 'danger',
        title: 'Líquido recebido acima da venda bruta',
        detail: `Diferença de +${formatMoney(netReceived - grossSales, hideValues)}. Confira se há repasse acumulado de outro ciclo ou erro de digitação.`,
      };
    } else if (netReceived === 0) {
      reconciliationAlert = {
        tone: 'danger',
        title: 'Nenhum repasse líquido lançado para esta venda bruta',
        detail: 'Informe o valor líquido efetivamente creditado no extrato bancário antes de fechar.',
      };
    } else if (franchiseCostPct > expectedRetentionPct + 5) {
      reconciliationAlert = {
        tone: 'danger',
        title: 'Possível repasse parcial ou retenção acima da faixa',
        detail: `Retenção apurada de ${franchiseCostPct.toFixed(2).replace('.', ',')}% (esperado ~${expectedRetentionPct.toFixed(1).replace('.', ',')}% ±5%). Verifique se falta cair parcela do repasse no extrato.`,
      };
    } else if (franchiseCostPct < Math.max(0, expectedRetentionPct - 6)) {
      reconciliationAlert = {
        tone: 'warning',
        title: 'Retenção abaixo da faixa esperada',
        detail: `Retenção de ${franchiseCostPct.toFixed(2).replace('.', ',')}% vs. referência de ${expectedRetentionPct.toFixed(1).replace('.', ',')}%. Confirme se todas as taxas da franquia já foram descontadas.`,
      };
    } else {
      reconciliationAlert = {
        tone: 'ok',
        title: 'Repasse conciliado dentro da faixa esperada',
        detail: `Retenção de ${franchiseCostPct.toFixed(2).replace('.', ',')}% compatível com a referência (${expectedRetentionPct.toFixed(1).replace('.', ',')}% ±5%).`,
      };
    }
  }

  // 2. Recuperação de clientes pela Zeu (apenas efetivamente recuperado entra no rateio 20% / 50% / 30%)
  const extraRecovery = Number(Math.max(0, parseBRL(extraRecoveryInput)).toFixed(2));
  const totalRecoveredByZeu = Number((loggedRecoverySum + extraRecovery).toFixed(2));
  const zeuMonitoringAmount = Number(Math.max(0, parseBRL(zeuMonitoringInput)).toFixed(2));
  const split = computeZeuRecoverySplit(totalRecoveredByZeu);

  const totalZeuToPay = Number((zeuMonitoringAmount + split.zeuCommission20).toFixed(2));

  // 3. Despesas do mês (contas/fixos + faturas dos 3 cartões + combustível avulso)
  // Nota: Cartão Evandro já inclui seu próprio subtotal de Combustível + Esporádicas sem bitributar combustivelTotal
  const totalBillsFixed = totals.fixosOutrosTotal;
  const totalCards = totals.totalCartoes;
  const fuelTotal = totals.combustivelTotal;
  const totalOutflows = Number(
    (
      totalBillsFixed +
      totalCards +
      fuelTotal +
      zeuMonitoringAmount +
      split.zeuCommission20
    ).toFixed(2)
  );

  // 4. Apuração oficial:
  // Lucro Líquido = Líquido Recebido + 50% Reposição + 30% Sobra − (Cartões/Faturas + Boletos + Fixos + Combustível + Fixo Zeu + 20% Comissão Zeu)
  const netProfit = Number(
    (netReceived + split.restock50 + split.surplus30 - totalOutflows).toFixed(2)
  );
  const evandroProLabore30 = netProfit > 0 ? Number((netProfit * 0.3).toFixed(2)) : 0;
  const finalStoreResult = Number((netProfit - evandroProLabore30).toFixed(2));

  // 5. Simulador de Fechamento (Rascunho)
  const simRepasseDelta = Number(parseSignedBRL(simRepasseDeltaInput).toFixed(2));
  const simExtraBills = Number(Math.max(0, parseBRL(simExtraBillsInput)).toFixed(2));
  const hasSimulationActive = simRepasseDelta !== 0 || simExtraBills > 0;

  const simNetProfit = Number((netProfit + simRepasseDelta - simExtraBills).toFixed(2));
  const simEvandroProLabore30 =
    simNetProfit > 0 ? Number((simNetProfit * 0.3).toFixed(2)) : 0;
  const simFinalStoreResult = Number((simNetProfit - simEvandroProLabore30).toFixed(2));

  const requiresLockConfirmation = status === 'Fechado' && !confirmLockClose;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (requiresLockConfirmation) return;

    onSaveClosing({
      competencia,
      salesCompetencia,
      grossSales,
      netReceived,
      franchiseCostBRL,
      franchiseCostPct,
      expectedRetentionPct,
      extraRecoveredByZeu: extraRecovery,
      totalRecoveredByZeu,
      zeuCommission20: split.zeuCommission20,
      restock50: split.restock50,
      surplus30: split.surplus30,
      zeuMonitoringAmount,
      totalBillsFixed,
      totalCards,
      evandroCardFuel: totals.evandroFuelTotal,
      evandroCardSporadic: totals.evandroSporadicTotal,
      fuelTotal,
      netProfit,
      evandroProLabore30,
      status,
      notes: notes.trim() || undefined,
      closedAt: new Date().toISOString(),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="closing-modal-title"
    >
      <div className="w-full sm:max-w-xl max-h-[92vh] flex flex-col bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#3B82F6] flex items-center justify-center shrink-0">
              <Calculator className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="closing-modal-title"
                className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate"
              >
                Fechamento · {formatCompetenciaLong(competencia)}
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] flex items-center gap-1 truncate">
                <Lock className="w-3 h-3 shrink-0" />
                <span>
                  Vendas de {formatCompetenciaShort(salesCompetencia)} → Contas de{' '}
                  {formatCompetenciaShort(competencia)}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Fechar fechamento do mês"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {/* 1. Conciliação de Repasse vs. Venda Bruta */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#0057B8] dark:text-[#3B82F6]">
                1. Conciliação de Repasse × Venda Bruta
              </h3>
              <div className="flex items-center gap-1.5 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                <label htmlFor="sales-comp-input" className="font-semibold">
                  Mês vendas:
                </label>
                <input
                  id="sales-comp-input"
                  type="month"
                  value={salesCompetencia}
                  onChange={(e) => setSalesCompetencia(e.target.value)}
                  className="px-2 py-1 rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-[11px] font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5">
                  Venda Bruta ({formatCompetenciaShort(salesCompetencia)})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Ex: 18.500,00"
                  value={grossSalesInput}
                  onChange={(e) => setGrossSalesInput(e.target.value)}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5">
                  Líquido Recebido (R$)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  placeholder="Ex: 14.850,00"
                  value={netReceivedInput}
                  onChange={(e) => setNetReceivedInput(e.target.value)}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5">
                  Retenção esperada (%)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Ex: 18"
                  value={expectedRetentionInput}
                  onChange={(e) => setExpectedRetentionInput(e.target.value)}
                  className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40"
                />
              </div>
            </div>

            {grossSales > 0 && (
              <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Retenção / Custo real da Franquia
                  </span>
                  <span className="font-semibold num-value text-[#B45309] dark:text-[#F59E0B] text-sm">
                    {formatMoney(franchiseCostBRL, hideValues)} (
                    {franchiseCostPct.toFixed(2).replace('.', ',')}%)
                  </span>
                </div>

                {reconciliationAlert && (
                  <div
                    className={`p-2.5 rounded-lg border flex items-start gap-2 ${
                      reconciliationAlert.tone === 'ok'
                        ? 'bg-[#047857]/10 dark:bg-[#10B981]/12 border-[#047857]/30 dark:border-[#10B981]/30 text-[#047857] dark:text-[#10B981]'
                        : reconciliationAlert.tone === 'warning'
                          ? 'bg-[#B45309]/10 dark:bg-[#F59E0B]/12 border-[#B45309]/30 dark:border-[#F59E0B]/30 text-[#B45309] dark:text-[#F59E0B]'
                          : 'bg-[#B91C1C]/10 dark:bg-[#EF4444]/12 border-[#B91C1C]/30 dark:border-[#EF4444]/30 text-[#B91C1C] dark:text-[#EF4444]'
                    }`}
                  >
                    {reconciliationAlert.tone === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : reconciliationAlert.tone === 'danger' ? (
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-bold">{reconciliationAlert.title}</p>
                      <p className="text-[11px] opacity-90 mt-0.5 leading-relaxed">
                        {reconciliationAlert.detail}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 2. Carteira de Pendências e Recuperação do Zeu */}
          <section className="space-y-3 pt-4 border-t border-[#E2E8F0] dark:border-[#243044]">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#6D28D9] dark:text-[#A78BFA]">
              2. Recuperação Efetiva do Zeu & Carteira Pendente
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5">
                  Pró-labore Zeu Fixo (R$)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={zeuMonitoringInput}
                  onChange={(e) => setZeuMonitoringInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5">
                  {loggedRecoverySum > 0
                    ? 'Recuperação extra no fechamento (R$)'
                    : 'Valor efetivamente recuperado (R$)'}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Ex: 1.024,00"
                  value={extraRecoveryInput}
                  onChange={(e) => setExtraRecoveryInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
                {loggedRecoverySum > 0 && (
                  <p className="text-[11px] text-[#047857] dark:text-[#10B981] mt-1 num-value">
                    + {formatMoney(loggedRecoverySum, hideValues)} efetivado(s) no mês (
                    {effectiveRecoveries.length})
                  </p>
                )}
              </div>
            </div>

            {effectiveRecoveries.length > 0 && (
              <div className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-1.5">
                <p className="text-[11px] font-semibold text-[#047857] dark:text-[#10B981]">
                  Efetivamente recuperado neste ciclo (entra no rateio):
                </p>
                {effectiveRecoveries.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    <span className="truncate">
                      {formatISOToBR(r.date)}
                      {r.customerName ? ` · ${r.customerName}` : ''}
                      {r.note ? ` · ${r.note}` : ''}
                    </span>
                    <span className="font-semibold num-value shrink-0">
                      {formatMoney(r.amount, hideValues)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Pending Zeu Receivables Portfolio (strictly separated from split) */}
            {pendingRecoveries.length > 0 && (
              <div className="p-3 rounded-xl bg-[#B45309]/8 dark:bg-[#F59E0B]/10 border border-[#B45309]/25 dark:border-[#F59E0B]/25 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#B45309] dark:text-[#F59E0B]">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Carteira pendente de cobrança ({pendingRecoveries.length})
                    </span>
                  </span>
                  <span className="font-semibold num-value text-[#B45309] dark:text-[#F59E0B]">
                    {formatMoney(pendingPortfolioSum, hideValues)}
                  </span>
                </div>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  Saldo informativo em cobrança — NÃO alimenta 20% comissão / 50% reposição / 30%
                  sobra até ser marcado como recuperado na aba Lançar → Zeu.
                </p>
              </div>
            )}

            {totalRecoveredByZeu > 0 && (
              <div className="p-4 rounded-xl bg-[#6D28D9]/6 dark:bg-[#A78BFA]/10 border border-[#6D28D9]/25 dark:border-[#A78BFA]/25 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  <span>Rateio do valor efetivamente recuperado</span>
                  <span className="num-value">
                    {formatMoney(split.totalRecovered, hideValues)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">20% Comissão</p>
                    <p className="mt-0.5 text-sm font-semibold num-value text-[#6D28D9] dark:text-[#A78BFA]">
                      {formatMoney(split.zeuCommission20, hideValues)}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">50% Reposição</p>
                    <p className="mt-0.5 text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(split.restock50, hideValues)}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">30% Sobra</p>
                    <p className="mt-0.5 text-sm font-semibold num-value text-[#047857] dark:text-[#10B981]">
                      {formatMoney(split.surplus30, hideValues)}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 3. Simulador de Fechamento (Rascunho) */}
          <section className="pt-4 border-t border-[#E2E8F0] dark:border-[#243044] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#0057B8] dark:text-[#3B82F6]">
                  3. Simulador de Fechamento (Rascunho)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSimulatorOpen((prev) => !prev)}
                className="text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
              >
                {simulatorOpen ? 'Ocultar simulador' : 'Simular cenários'}
              </button>
            </div>

            {simulatorOpen && (
              <div className="p-4 rounded-xl bg-[#0057B8]/5 dark:bg-[#3B82F6]/10 border border-[#0057B8]/25 dark:border-[#3B82F6]/25 space-y-3">
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Teste ajustes hipotéticos no repasse ou contas extras sem gravar em{' '}
                  <strong>Fechamento_Mensal</strong>.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                      Ajuste de repasse (+/- R$)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="Ex: +800,00 ou -350,00"
                      value={simRepasseDeltaInput}
                      onChange={(e) => setSimRepasseDeltaInput(e.target.value)}
                      className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-xs font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                      Contas extras simuladas (R$)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="Ex: 450,00"
                      value={simExtraBillsInput}
                      onChange={(e) => setSimExtraBillsInput(e.target.value)}
                      className="w-full px-3 py-2 min-h-[42px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-xs font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                    />
                  </div>
                </div>

                {hasSimulationActive && (
                  <div className="p-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] space-y-2 text-xs">
                    <div className="grid grid-cols-3 gap-2 font-semibold text-[11px] text-[#475569] dark:text-[#94A3B8] pb-1 border-b border-[#E2E8F0] dark:border-[#243044]">
                      <span>Indicador</span>
                      <span className="text-right">Oficial</span>
                      <span className="text-right text-[#0057B8] dark:text-[#3B82F6]">Simulado</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 num-value">
                      <span className="text-[#475569] dark:text-[#94A3B8]">Lucro Líquido</span>
                      <span className="text-right font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(netProfit, hideValues)}
                      </span>
                      <span
                        className={`text-right font-semibold ${
                          simNetProfit >= 0
                            ? 'text-[#047857] dark:text-[#10B981]'
                            : 'text-[#B91C1C] dark:text-[#EF4444]'
                        }`}
                      >
                        {formatMoney(simNetProfit, hideValues)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 num-value">
                      <span className="text-[#475569] dark:text-[#94A3B8]">Evandro (30%)</span>
                      <span className="text-right font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(evandroProLabore30, hideValues)}
                      </span>
                      <span className="text-right font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                        {formatMoney(simEvandroProLabore30, hideValues)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 num-value">
                      <span className="text-[#475569] dark:text-[#94A3B8]">Resultado final</span>
                      <span className="text-right font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(finalStoreResult, hideValues)}
                      </span>
                      <span className="text-right font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(simFinalStoreResult, hideValues)}
                      </span>
                    </div>

                    <div className="pt-2 flex flex-wrap items-center justify-end gap-2 border-t border-[#E2E8F0] dark:border-[#243044]">
                      <button
                        type="button"
                        onClick={() => {
                          setSimRepasseDeltaInput('');
                          setSimExtraBillsInput('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Limpar</span>
                      </button>
                      {simRepasseDelta !== 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const nextNet = Math.max(0, Number((netReceived + simRepasseDelta).toFixed(2)));
                            setNetReceivedInput(nextNet.toFixed(2).replace('.', ','));
                            setSimRepasseDeltaInput('');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0057B8] dark:bg-[#3B82F6] text-white text-[11px] font-semibold"
                        >
                          Aplicar ajuste no Líquido oficial
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 4. Consolidado Oficial (Fórmula exata de Lucro Líquido & Evandro 30%) */}
          <section className="p-4 sm:p-5 rounded-2xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-2.5 text-sm">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#0F172A] dark:text-[#F8FAFC] mb-1">
              4. Apuração Oficial do Lucro Líquido e Pró-labore
            </h3>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[#475569] dark:text-[#94A3B8]">(+) Líquido recebido no extrato</span>
              <span className="font-semibold num-value text-[#047857] dark:text-[#10B981]">
                {formatMoney(netReceived, hideValues)}
              </span>
            </div>

            {totalRecoveredByZeu > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  (+) 50% Reposição + 30% Sobra (Zeu)
                </span>
                <span className="font-semibold num-value text-[#047857] dark:text-[#10B981]">
                  {formatMoney(split.restock50 + split.surplus30, hideValues)}
                </span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                (-) Cartões (Atacadão + Inter + Evandro)
              </span>
              <span className="font-medium num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totalCards, hideValues)}
              </span>
            </div>

            {totals.evandroCardTotal > 0 && (
              <div className="pl-3 text-xs text-[#475569] dark:text-[#94A3B8] flex flex-wrap items-center justify-between gap-1 num-value">
                <span>
                  ↳ Cartão Evandro: Combustível {formatMoney(totals.evandroFuelTotal, hideValues)} +
                  Esporádicas {formatMoney(totals.evandroSporadicTotal, hideValues)}
                </span>
                <span className="font-medium text-[#0284C7] dark:text-[#38BDF8]">
                  {formatMoney(totals.evandroCardTotal, hideValues)}
                </span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                (-) Boletos, fixos e combustível avulso
              </span>
              <span className="font-medium num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totalBillsFixed + fuelTotal, hideValues)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[#475569] dark:text-[#94A3B8]">
                (-) Zeu (Fixo + 20% comissão)
              </span>
              <span className="font-semibold num-value text-[#6D28D9] dark:text-[#A78BFA]">
                {formatMoney(totalZeuToPay, hideValues)}
              </span>
            </div>

            <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
              <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Lucro Líquido apurado
              </span>
              <span
                className={`text-base font-semibold num-value ${
                  netProfit >= 0
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              >
                {formatMoney(netProfit, hideValues)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                Pró-labore Evandro (30% do lucro líquido)
              </span>
              <span className="text-base font-semibold num-value text-[#0057B8] dark:text-[#3B82F6]">
                {formatMoney(evandroProLabore30, hideValues)}
              </span>
            </div>

            <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
              <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Resultado final após Zeu e Evandro
              </span>
              <span
                className={`text-lg font-semibold num-value ${
                  finalStoreResult >= 0
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#B91C1C] dark:text-[#EF4444]'
                }`}
              >
                {formatMoney(finalStoreResult, hideValues)}
              </span>
            </div>
          </section>

          {/* Status & Notes + Explicit Lock Confirmation when Closing */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5">
                Status do mês
              </label>
              <select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as 'Aberto' | 'Fechado');
                  setConfirmLockClose(false);
                }}
                className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
              >
                <option value="Aberto">Aberto (Rascunho)</option>
                <option value="Fechado">Fechado (Oficial)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5">
                Observação (opcional)
              </label>
              <input
                type="text"
                placeholder="Ex: Conferido com extrato Inter"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </div>
          </div>

          {status === 'Fechado' && (
            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#0057B8]/6 dark:bg-[#3B82F6]/10 border border-[#0057B8]/30 dark:border-[#3B82F6]/30 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmLockClose}
                onChange={(e) => setConfirmLockClose(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded accent-[#0057B8] shrink-0"
              />
              <span className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] leading-relaxed">
                Confirmo os valores oficiais acima para gravar e fechar o mês de{' '}
                <strong className="capitalize">{formatCompetenciaLong(competencia)}</strong> em{' '}
                <strong>Fechamento_Mensal</strong>.
              </span>
            </label>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 min-h-[46px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={requiresLockConfirmation}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[46px] rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{status === 'Fechado' ? 'Confirmar e fechar mês' : 'Salvar rascunho'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
