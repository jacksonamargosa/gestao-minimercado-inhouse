import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Flame,
  History,
  Link2,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type { LocalFinanceDB, UserRole } from '../types/finance';
import {
  computeHistoricalPassThroughRate,
  computeSalesThermometerSnapshot,
  formatExactDateTimeBR,
  getGrossSalesAdapter,
  loadGrossSalesStore,
  setCycleReserveTargetBRL,
  updateGrossSalesSettings,
  type GrossSalesEntryMode,
  type GrossSalesRecord,
  type GrossSalesThermometerSettings,
} from '../services/grossSalesAdapter';
import {
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getTodayISO,
} from '../utils/format';

interface GrossSalesThermometerCardProps {
  db: LocalFinanceDB;
  competencia: string;
  effectiveRole: UserRole;
  realRole: UserRole;
  currentUserEmail: string;
  currentUserName: string;
  fixedRecurringBRL: number;
  cardInstallmentsMonthBRL: number;
  hideValues: boolean;
  onNotify?: (msg: string) => void;
}

function parseBRLInput(raw: string): number {
  const cleaned = raw
    .replace(/R\$/gi, '')
    .replace(/\s+/g, '')
    .replace(/\.(?=\d{3}(?:[,.]|$))/g, '')
    .replace(',', '.');
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : NaN;
}

function defaultReferenceDateForCycle(competencia: string): string {
  const today = getTodayISO();
  if (today.startsWith(`${competencia}-`)) return today;
  return `${competencia}-01`;
}

export function GrossSalesThermometerCard({
  db,
  competencia,
  effectiveRole,
  realRole,
  currentUserEmail,
  currentUserName,
  fixedRecurringBRL,
  cardInstallmentsMonthBRL,
  hideValues,
  onNotify,
}: GrossSalesThermometerCardProps) {
  const [records, setRecords] = useState<GrossSalesRecord[]>([]);
  const [settings, setSettings] = useState<GrossSalesThermometerSettings>(
    () => loadGrossSalesStore().settings
  );
  const [nowTick, setNowTick] = useState<Date>(() => new Date());

  // Form states
  const [showForm, setShowForm] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const [entryMode, setEntryMode] = useState<GrossSalesEntryMode>('acumulada');
  const [amountInput, setAmountInput] = useState('');
  const [referenceDate, setReferenceDate] = useState(() =>
    defaultReferenceDateForCycle(competencia)
  );
  const [noteInput, setNoteInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Settings local inputs
  const [manualRateInput, setManualRateInput] = useState('');
  const [reserveInput, setReserveInput] = useState('');

  const isEffectiveMaster = effectiveRole === 'master';
  const isRealMaster = realRole === 'master';
  const canEdit = isEffectiveMaster || settings.allowSocioEdit;

  // Load records & settings whenever cycle changes
  useEffect(() => {
    const store = loadGrossSalesStore();
    const adapter = getGrossSalesAdapter(store.settings.activeSource);
    setSettings(store.settings);
    setRecords(adapter.getCycleRecords(competencia));
    setReferenceDate(defaultReferenceDateForCycle(competencia));
    setManualRateInput(
      store.settings.manualPassThroughPctOverride !== null
        ? String(store.settings.manualPassThroughPctOverride).replace('.', ',')
        : ''
    );
    const reserve = store.settings.reserveTargetBRLByCycle[competencia] || 0;
    setReserveInput(reserve > 0 ? String(reserve).replace('.', ',') : '');
    setFormError(null);
  }, [competencia]);

  // Keep relative update age fresh every 60s
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const historicalPassThrough = useMemo(
    () => computeHistoricalPassThroughRate(db, competencia),
    [db, competencia]
  );

  const cycleReserveTargetBRL = settings.reserveTargetBRLByCycle[competencia] || 0;

  const snapshot = useMemo(
    () =>
      computeSalesThermometerSnapshot({
        competencia,
        records,
        historicalPassThrough,
        manualPassThroughPctOverride: settings.manualPassThroughPctOverride,
        fixedRecurringBRL,
        cardInstallmentsMonthBRL,
        reserveTargetBRL: cycleReserveTargetBRL,
        now: nowTick,
      }),
    [
      competencia,
      records,
      historicalPassThrough,
      settings.manualPassThroughPctOverride,
      fixedRecurringBRL,
      cardInstallmentsMonthBRL,
      cycleReserveTargetBRL,
      nowTick,
    ]
  );

  const handleSaveEntry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const parsedAmount = parseBRLInput(amountInput);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError('Informe um valor de Venda Bruta válido maior que zero.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) {
      setFormError('Informe uma data de referência válida.');
      return;
    }

    const adapter = getGrossSalesAdapter(settings.activeSource);
    adapter.saveRecord({
      competencia,
      referenceDate,
      mode: entryMode,
      amount: parsedAmount,
      note: noteInput.trim() || undefined,
      updatedByName: currentUserName || currentUserEmail,
      updatedByEmail: currentUserEmail,
      source: 'manual',
    });

    setRecords(adapter.getCycleRecords(competencia));
    setNowTick(new Date());
    setAmountInput('');
    setNoteInput('');
    setFormError(null);
    setShowForm(false);
    onNotify?.(
      `Termômetro de Venda Bruta atualizado (${formatCompetenciaShort(competencia)}) — sem alterar lançamentos reais.`
    );
  };

  const handleDeleteRecord = (rec: GrossSalesRecord) => {
    if (!canEdit) return;
    if (!isEffectiveMaster && rec.updatedByEmail !== currentUserEmail.trim().toLowerCase()) {
      onNotify?.('No perfil Sócio, você só pode remover registros de venda bruta criados por você.');
      return;
    }
    const adapter = getGrossSalesAdapter(settings.activeSource);
    adapter.deleteRecord(competencia, rec.id);
    setRecords(adapter.getCycleRecords(competencia));
    setNowTick(new Date());
    onNotify?.('Registro removido do histórico do Termômetro de Vendas.');
  };

  const handleSaveParameters = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;

    const trimmedRate = manualRateInput.trim();
    let nextManualRate: number | null = null;
    if (trimmedRate.length > 0) {
      const parsedRate = parseBRLInput(trimmedRate);
      if (!Number.isFinite(parsedRate) || parsedRate < 40 || parsedRate > 100) {
        onNotify?.('A taxa de repasse manual deve ficar entre 40% e 100%.');
        return;
      }
      nextManualRate = Number(parsedRate.toFixed(2));
    }

    const trimmedReserve = reserveInput.trim();
    const parsedReserve = trimmedReserve.length > 0 ? parseBRLInput(trimmedReserve) : 0;
    if (!Number.isFinite(parsedReserve) || parsedReserve < 0) {
      onNotify?.('A reserva/meta de sobra deve ser um valor válido maior ou igual a zero.');
      return;
    }

    let nextStore = updateGrossSalesSettings({
      manualPassThroughPctOverride: nextManualRate,
    });
    nextStore = setCycleReserveTargetBRL(competencia, parsedReserve);
    setSettings(nextStore.settings);
    setShowSettings(false);
    onNotify?.('Parâmetros do Termômetro de Vendas atualizados.');
  };

  const handleResetAutoRate = () => {
    const nextStore = updateGrossSalesSettings({
      manualPassThroughPctOverride: null,
    });
    setSettings(nextStore.settings);
    setManualRateInput('');
    onNotify?.('Taxa de repasse restaurada para o cálculo automático do histórico.');
  };

  const handleToggleAllowSocio = () => {
    if (!isRealMaster) return;
    const nextStore = updateGrossSalesSettings({
      allowSocioEdit: !settings.allowSocioEdit,
    });
    setSettings(nextStore.settings);
    onNotify?.(
      nextStore.settings.allowSocioEdit
        ? 'Perfil Sócio habilitado para atualizar a Venda Bruta no termômetro.'
        : 'Atualização da Venda Bruta restrita ao Master.'
    );
  };

  const lightStyles =
    snapshot.trafficLight === 'verde'
      ? {
          badge: 'Verde · Margem Livre',
          dot: 'bg-[#047857] dark:bg-[#10B981]',
          border: 'border-[#047857]/35 dark:border-[#10B981]/35',
          bg: 'bg-[#ECFDF5]/60 dark:bg-[#10B981]/10',
          text: 'text-[#047857] dark:text-[#34D399]',
          bar: 'bg-[#047857] dark:bg-[#10B981]',
        }
      : snapshot.trafficLight === 'amarelo'
        ? {
            badge:
              snapshot.effectiveGrossSales <= 0
                ? 'Aguardando Venda Bruta'
                : 'Amarelo · Atenção',
            dot: 'bg-[#D97706] dark:bg-[#F59E0B]',
            border: 'border-[#B45309]/35 dark:border-[#F59E0B]/35',
            bg: 'bg-[#FFFBEB]/70 dark:bg-[#F59E0B]/10',
            text: 'text-[#B45309] dark:text-[#FCD34D]',
            bar: 'bg-[#D97706] dark:bg-[#F59E0B]',
          }
        : {
            badge: 'Vermelho · Margem Pressionada',
            dot: 'bg-[#B91C1C] dark:bg-[#EF4444]',
            border: 'border-[#DC2626]/40 dark:border-[#EF4444]/40',
            bg: 'bg-[#FEF2F2]/75 dark:bg-[#EF4444]/10',
            text: 'text-[#B91C1C] dark:text-[#FCA5A5]',
            bar: 'bg-[#B91C1C] dark:bg-[#EF4444]',
          };

  const stalenessBadgeStyle =
    !snapshot.relativeAge
      ? 'bg-[#F1F5F9] dark:bg-[#1E293B] text-[#475569] dark:text-[#94A3B8] border-[#CBD5E1] dark:border-[#334155]'
      : snapshot.relativeAge.staleness === 'stale'
        ? 'bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5] border-[#FCA5A5] dark:border-[#EF4444]/40'
        : snapshot.relativeAge.staleness === 'attention'
          ? 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D] border-[#FCD34D] dark:border-[#F59E0B]/40'
          : 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] border-[#A7F3D0] dark:border-[#10B981]/35';

  const commitmentUsagePct =
    snapshot.estimatedNetReceiptBRL > 0
      ? Math.min(
          100,
          Math.round(
            (snapshot.totalCommitmentsWithReserveBRL / snapshot.estimatedNetReceiptBRL) * 100
          )
        )
      : 0;

  return (
    <section
      aria-label="Termômetro de Vendas, Repasse e Margem de Compra"
      className={`rounded-2xl border p-4 sm:p-5 space-y-3.5 ${lightStyles.border} ${lightStyles.bg}`}
    >
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Flame className={`w-4 h-4 shrink-0 ${lightStyles.text}`} />
            <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
              Termômetro de Vendas → Repasse &amp; Margem de Compra
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-extrabold px-2 py-0.5 rounded-md bg-white/90 dark:bg-[#141B29]/90 border border-[#E2E8F0] dark:border-[#243044] ${lightStyles.text}`}
            >
              <span className={`w-2 h-2 rounded-full ${lightStyles.dot}`} />
              <span>{lightStyles.badge}</span>
            </span>
          </div>

          <p className="text-xs text-[#475569] dark:text-[#CBD5E1]">
            Simulador dinâmico do ciclo{' '}
            <strong>{formatCompetenciaShort(competencia)}</strong> baseado na Venda Bruta. Não
            altera Entradas/Saídas reais nem o fechamento oficial.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setShowForm((prev) => !prev);
                setShowSettings(false);
              }}
              className="min-h-[36px] px-3 rounded-xl bg-[#0057B8] hover:bg-[#004494] dark:bg-[#3B82F6] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>{showForm ? 'Fechar lançamento' : 'Atualizar Venda Bruta'}</span>
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setShowSettings((prev) => !prev);
                setShowForm(false);
              }}
              className="min-h-[36px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#334155] dark:text-[#E2E8F0] hover:border-[#0057B8] inline-flex items-center gap-1.5 transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span>Taxa / Meta</span>
            </button>
          )}

          {records.length > 0 && (
            <button
              type="button"
              onClick={() => setShowHistory((prev) => !prev)}
              className="min-h-[36px] px-2.5 rounded-xl bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#475569] dark:text-[#CBD5E1] hover:border-[#0057B8] inline-flex items-center gap-1.5 transition-colors"
            >
              <History className="w-3.5 h-3.5 shrink-0" />
              <span>Histórico ({records.length})</span>
            </button>
          )}
        </div>
      </div>

      {/* Freshness & Provenance Strip (Who updated, Exact Date/Time, Relative Time Badge, Source Adapter) */}
      <div className="rounded-xl bg-white/90 dark:bg-[#141B29]/90 border border-[#E2E8F0] dark:border-[#243044] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#334155] dark:text-[#CBD5E1]">
          {snapshot.latestRecord ? (
            <>
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <UserCheck className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#60A5FA] shrink-0" />
                <span>
                  Última atualização por{' '}
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    {snapshot.latestRecord.updatedByName}
                  </strong>{' '}
                  <span className="text-[#64748B] dark:text-[#94A3B8]">
                    ({snapshot.latestRecord.updatedByEmail})
                  </span>
                </span>
              </span>
              <span className="text-[#64748B] dark:text-[#94A3B8]">
                em <strong className="num-value">{snapshot.lastUpdatedExactBR}</strong> · ref.{' '}
                <strong className="num-value">
                  {formatISOToBR(snapshot.latestRecord.referenceDate)}
                </strong>
              </span>
            </>
          ) : (
            <span className="text-[#64748B] dark:text-[#94A3B8] inline-flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
              <span>
                Nenhuma venda bruta lançada para {formatCompetenciaShort(competencia)}. Registre o
                acumulado ou o dia para calcular a margem dinâmica.
              </span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {snapshot.relativeAge && (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${stalenessBadgeStyle}`}
            >
              <Clock className="w-3 h-3 shrink-0" />
              <span>{snapshot.relativeAge.label}</span>
            </span>
          )}
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8]"
            title="Adaptador desacoplado (source: manual | shopbuddy_api) pronto para futura integração automática com o ShopBuddy via API/webhook."
          >
            <Link2 className="w-3 h-3 shrink-0" />
            <span>
              Fonte:{' '}
              {snapshot.latestRecord?.source === 'shopbuddy_api'
                ? 'ShopBuddy API'
                : 'Manual · ShopBuddy-ready'}
            </span>
          </span>
        </div>
      </div>

      {/* Inline Entry Form */}
      {showForm && canEdit && (
        <form
          onSubmit={handleSaveEntry}
          className="rounded-xl bg-white dark:bg-[#141B29] border border-[#0057B8]/35 dark:border-[#3B82F6]/40 p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-xs font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
              Registrar Venda Bruta — {formatCompetenciaShort(competencia)}
            </strong>
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F1F5F9] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
              <button
                type="button"
                onClick={() => setEntryMode('acumulada')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                  entryMode === 'acumulada'
                    ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                    : 'text-[#475569] dark:text-[#94A3B8]'
                }`}
              >
                Acumulada (Ciclo/Semana)
              </button>
              <button
                type="button"
                onClick={() => setEntryMode('diaria')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                  entryMode === 'diaria'
                    ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                    : 'text-[#475569] dark:text-[#94A3B8]'
                }`}
              >
                Diária (soma)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-[#334155] dark:text-[#CBD5E1]">
                Venda Bruta (R$) *
              </span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="Ex.: 14.850,00"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                required
                className="w-full min-h-[38px] px-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:border-[#0057B8]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-[#334155] dark:text-[#CBD5E1]">
                Data de referência *
              </span>
              <input
                type="date"
                value={referenceDate}
                onChange={(e) => setReferenceDate(e.target.value)}
                required
                className="w-full min-h-[38px] px-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:border-[#0057B8]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-[#334155] dark:text-[#CBD5E1]">
                Observação (opcional)
              </span>
              <input
                type="text"
                placeholder="Ex.: Acumulado ShopBuddy até sexta"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                className="w-full min-h-[38px] px-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:border-[#0057B8]"
              />
            </label>
          </div>

          {formError && (
            <p className="text-xs font-bold text-[#B91C1C] dark:text-[#FCA5A5]">{formError}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              {entryMode === 'acumulada'
                ? 'Modo Acumulada: atualiza o total do ciclo até esta data (diárias posteriores continuam somando).'
                : 'Modo Diária: soma ao acumulado vigente para datas posteriores ao último snapshot.'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="min-h-[34px] px-3 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#475569] dark:text-[#CBD5E1]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[34px] px-3.5 rounded-lg bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold transition-colors"
              >
                Salvar no Termômetro
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Inline Settings Panel (Manual Rate Override, Reserve Target, Master Toggle for Socio) */}
      {showSettings && canEdit && (
        <form
          onSubmit={handleSaveParameters}
          className="rounded-xl bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-xs font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
              Parâmetros de Repasse &amp; Reserva ({formatCompetenciaShort(competencia)})
            </strong>
            {snapshot.isManualRateOverride && (
              <button
                type="button"
                onClick={handleResetAutoRate}
                className="text-[11px] font-bold text-[#0057B8] dark:text-[#60A5FA] hover:underline inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Voltar para média histórica ({historicalPassThrough.ratePct}%)</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-[#334155] dark:text-[#CBD5E1]">
                Taxa de Repasse Manual (%) — vazio usa automático ({historicalPassThrough.ratePct}%)
              </span>
              <input
                type="text"
                inputMode="decimal"
                placeholder={`Automático: ${historicalPassThrough.ratePct}%`}
                value={manualRateInput}
                onChange={(e) => setManualRateInput(e.target.value)}
                className="w-full min-h-[36px] px-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-[#334155] dark:text-[#CBD5E1]">
                Reserva / Meta de Sobra do Ciclo (R$, opcional)
              </span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="Ex.: 1.500,00"
                value={reserveInput}
                onChange={(e) => setReserveInput(e.target.value)}
                className="w-full min-h-[36px] px-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </label>
          </div>

          {isRealMaster && (
            <label className="flex items-center justify-between gap-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2 cursor-pointer">
              <div className="min-w-0">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] block">
                  Permitir que o Sócio atualize a Venda Bruta
                </span>
                <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Controle do Master: habilita ou bloqueia o botão de edição no perfil Sócio.
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.allowSocioEdit}
                onChange={handleToggleAllowSocio}
                className="w-4 h-4 accent-[#0057B8] shrink-0"
              />
            </label>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowSettings(false)}
              className="min-h-[34px] px-3 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#475569] dark:text-[#CBD5E1]"
            >
              Fechar
            </button>
            <button
              type="submit"
              className="min-h-[34px] px-3.5 rounded-lg bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-bold"
            >
              Aplicar Parâmetros
            </button>
          </div>
        </form>
      )}

      {/* 4 Key Metrics Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="rounded-xl bg-white/95 dark:bg-[#141B29]/95 border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-0.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
            Venda Bruta ({formatCompetenciaShort(competencia)})
          </span>
          <strong className="text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] block">
            {formatMoney(snapshot.effectiveGrossSales, hideValues)}
          </strong>
          <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8] block truncate">
            {snapshot.baseModeLabel}
          </span>
        </div>

        <div className="rounded-xl bg-white/95 dark:bg-[#141B29]/95 border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-0.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
            Taxa de Repasse Líquido
          </span>
          <strong className="text-lg font-extrabold num-value text-[#0057B8] dark:text-[#60A5FA] block">
            {hideValues ? '••%' : `${snapshot.appliedPassThroughPct.toFixed(1).replace('.', ',')}%`}
          </strong>
          <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8] block truncate">
            {snapshot.isManualRateOverride
              ? 'Ajuste manual ativo'
              : snapshot.historicalPassThrough.usedFallback
                ? 'Fallback padrão (histórico insuficiente)'
                : `Média de ${snapshot.historicalPassThrough.sampleCount} ciclo(s) fechado(s)`}
          </span>
        </div>

        <div className="rounded-xl bg-white/95 dark:bg-[#141B29]/95 border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-0.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
            Recebimento Líquido Estimado
          </span>
          <strong className="text-lg font-extrabold num-value text-[#047857] dark:text-[#34D399] block">
            {formatMoney(snapshot.estimatedNetReceiptBRL, hideValues)}
          </strong>
          <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8] block">
            Venda Bruta × Taxa de Repasse
          </span>
        </div>

        <div className="rounded-xl bg-white/95 dark:bg-[#141B29]/95 border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-0.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
            Margem Dinâmica p/ Compra
          </span>
          <strong className={`text-lg font-extrabold num-value block ${lightStyles.text}`}>
            {formatMoney(snapshot.dynamicBuyingMarginBRL, hideValues)}
          </strong>
          <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8] block">
            {snapshot.estimatedNetReceiptBRL > 0
              ? `${hideValues ? '••%' : `${snapshot.dynamicBuyingMarginPct}%`} do repasse estimado`
              : 'Lance a venda bruta para simular'}
          </span>
        </div>
      </div>

      {/* Formula Bar & Commitment Progress */}
      <div className="rounded-xl bg-white/90 dark:bg-[#141B29]/90 border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#CBD5E1]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              (−) Fixos/Recorrentes:{' '}
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(snapshot.fixedRecurringBRL, hideValues)}
              </strong>
            </span>
            <span>
              (−) Parcelas/Cartões no mês:{' '}
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(snapshot.cardInstallmentsMonthBRL, hideValues)}
              </strong>
            </span>
            <span>
              (−) Reserva/Meta:{' '}
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(snapshot.reserveTargetBRL, hideValues)}
              </strong>
            </span>
          </div>
          {snapshot.estimatedNetReceiptBRL > 0 && (
            <span className="font-bold num-value text-[#334155] dark:text-[#E2E8F0]">
              Comprometido: {hideValues ? '••%' : `${commitmentUsagePct}%`}
            </span>
          )}
        </div>
        <div className="h-2 w-full rounded-full bg-[#E2E8F0] dark:bg-[#1E293B] overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${lightStyles.bar}`}
            style={{ width: `${commitmentUsagePct}%` }}
          />
        </div>
      </div>

      {/* Cycle History List (Collapsible) */}
      {showHistory && records.length > 0 && (
        <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] overflow-hidden">
          <div className="px-3.5 py-2 bg-[#F8FAFC] dark:bg-[#0B0F17] border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[#334155] dark:text-[#CBD5E1]">
              Histórico de Venda Bruta — {formatCompetenciaShort(competencia)}
            </span>
            <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">
              {records.length} registro(s)
            </span>
          </div>
          <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044] max-h-56 overflow-y-auto">
            {records.map((rec) => {
              const canDeleteThis =
                canEdit &&
                (isEffectiveMaster ||
                  rec.updatedByEmail === currentUserEmail.trim().toLowerCase());
              return (
                <li
                  key={rec.id}
                  className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] num-value">
                        {formatISOToBR(rec.referenceDate)}
                      </span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#93C5FD]">
                        {rec.mode === 'acumulada' ? 'Acumulada' : 'Diária'}
                      </span>
                      <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                        por {rec.updatedByName} em {formatExactDateTimeBR(rec.updatedAt)}
                      </span>
                    </div>
                    {rec.note && (
                      <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate">
                        {rec.note}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <strong className="num-value font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(rec.amount, hideValues)}
                    </strong>
                    {canDeleteThis && (
                      <button
                        type="button"
                        onClick={() => handleDeleteRecord(rec)}
                        aria-label="Remover registro de venda bruta"
                        className="p-1.5 rounded-lg text-[#64748B] hover:text-[#B91C1C] hover:bg-[#FEE2E2]/60 dark:hover:bg-[#EF4444]/15 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
