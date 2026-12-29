import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  Pencil,
  Plus,
  Shield,
  Trash2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import type {
  CloudWriteQueueStatus,
  CycleSimulationState,
  LocalFinanceDB,
  SimulationCloudSettings,
} from '../types/finance';
import {
  computeMasterProjection7030,
  deleteZeuReceiptItem,
  getZeuReceiptsForCycle,
  loadZeuReceiptsSimStore,
  setIncludeZeuFixedBase,
  setIncludeZeuInProjection,
  upsertZeuReceiptItem,
  ZEU_FIXED_BASE_BRL,
  type ZeuReceiptSimItem,
} from '../services/zeuReceiptsSimulation';
import {
  addMonthsToCompetencia,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getTodayISO,
} from '../utils/format';

interface MasterZeuProjectionCardProps {
  db: LocalFinanceDB;
  competencia: string;
  currentUserEmail: string;
  currentUserName: string;
  estimatedNetReceiptFromSalesBRL: number;
  fixedRecurringBRL: number;
  cardsInstallmentsCycleBRL: number;
  hideValues: boolean;
  cloudWriteStatus?: CloudWriteQueueStatus;
  onUpdateCycleSimulation?: (
    competencia: string,
    updater: (prev: CycleSimulationState) => CycleSimulationState,
    summary: string
  ) => void;
  onUpdateSimulationSettings?: (
    patch: Partial<SimulationCloudSettings>,
    summary: string
  ) => void;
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

function defaultDateForCycle(competencia: string): string {
  const today = getTodayISO();
  if (today.startsWith(`${competencia}-`)) return today;
  return `${competencia}-01`;
}

export function MasterZeuProjectionCard({
  db,
  competencia,
  currentUserEmail,
  currentUserName,
  estimatedNetReceiptFromSalesBRL,
  fixedRecurringBRL,
  cardsInstallmentsCycleBRL,
  hideValues,
  cloudWriteStatus,
  onUpdateCycleSimulation,
  onUpdateSimulationSettings,
  onNotify,
}: MasterZeuProjectionCardProps) {
  const [nowTick, setNowTick] = useState<Date>(() => new Date());
  const [detailsOpen, setDetailsOpen] = useState(false);

  // Add / Edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dateInput, setDateInput] = useState(() => defaultDateForCycle(competencia));
  const [amountInput, setAmountInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Cloud-first state from LocalFinanceDB merged non-destructively with temporary offline cache
  const cloudCycleSim = db.simulationByCycle?.[competencia];
  const items: ZeuReceiptSimItem[] = useMemo(() => {
    const cloudList = cloudCycleSim?.zeuReceipts || [];
    const offlineList = getZeuReceiptsForCycle(competencia);
    const byId = new Map<string, ZeuReceiptSimItem>();
    for (const z of offlineList) byId.set(z.id, z);
    for (const z of cloudList) {
      const prev = byId.get(z.id);
      if (!prev || (Date.parse(z.updatedAt) || 0) >= (Date.parse(prev.updatedAt) || 0)) {
        byId.set(z.id, z);
      }
    }
    return Array.from(byId.values()).sort(
      (a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt)
    );
  }, [cloudCycleSim, competencia]);

  const includeZeu: boolean = useMemo(() => {
    if (cloudCycleSim && typeof cloudCycleSim.includeZeuInProjection === 'boolean') {
      return cloudCycleSim.includeZeuInProjection;
    }
    if (db.simulationSettings && typeof db.simulationSettings.includeZeuInProjection === 'boolean') {
      return db.simulationSettings.includeZeuInProjection;
    }
    return loadZeuReceiptsSimStore().includeZeuInProjection;
  }, [cloudCycleSim, db.simulationSettings]);

  const includeZeuFixedBase: boolean = useMemo(() => {
    if (cloudCycleSim && typeof cloudCycleSim.includeZeuFixedBase === 'boolean') {
      return cloudCycleSim.includeZeuFixedBase;
    }
    if (db.simulationSettings && typeof db.simulationSettings.includeZeuFixedBase === 'boolean') {
      return db.simulationSettings.includeZeuFixedBase;
    }
    return loadZeuReceiptsSimStore().includeZeuFixedBase;
  }, [cloudCycleSim, db.simulationSettings]);

  const nextCompetencia = useMemo(
    () => addMonthsToCompetencia(competencia, 1),
    [competencia]
  );

  useEffect(() => {
    setDateInput(defaultDateForCycle(competencia));
    setEditingId(null);
    setAmountInput('');
    setNoteInput('');
    setFormError(null);
  }, [competencia]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const projection = useMemo(
    () =>
      computeMasterProjection7030({
        competencia,
        estimatedNetReceiptFromSalesBRL,
        zeuItems: items,
        includeZeuInProjection: includeZeu,
        includeZeuFixedBase,
        fixedRecurringBRL,
        cardsInstallmentsCycleBRL,
        now: nowTick,
      }),
    [
      competencia,
      estimatedNetReceiptFromSalesBRL,
      items,
      includeZeu,
      includeZeuFixedBase,
      fixedRecurringBRL,
      cardsInstallmentsCycleBRL,
      nowTick,
    ]
  );

  const handleToggleIncludeZeu = () => {
    const nextVal = !includeZeu;
    setIncludeZeuInProjection(nextVal);
    onUpdateCycleSimulation?.(
      competencia,
      (prev) => ({
        ...prev,
        includeZeuInProjection: nextVal,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUserEmail,
      }),
      nextVal
        ? `Simulação 70/30 (${formatCompetenciaShort(competencia)}): COM Zeu`
        : `Simulação 70/30 (${formatCompetenciaShort(competencia)}): SEM Zeu`
    );
    onUpdateSimulationSettings?.(
      { includeZeuInProjection: nextVal },
      nextVal ? 'Preferência 70/30: COM Zeu' : 'Preferência 70/30: SEM Zeu'
    );
    onNotify?.(
      nextVal
        ? 'Simulação 70/30 atualizada e sincronizada: COM Recebidos de Zeu.'
        : 'Simulação 70/30 atualizada e sincronizada: SEM Recebidos de Zeu.'
    );
  };

  const handleToggleZeuFixedBase = () => {
    const nextVal = !includeZeuFixedBase;
    setIncludeZeuFixedBase(nextVal);
    onUpdateCycleSimulation?.(
      competencia,
      (prev) => ({
        ...prev,
        includeZeuFixedBase: nextVal,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUserEmail,
      }),
      nextVal
        ? `Base fixa Zeu R$ ${ZEU_FIXED_BASE_BRL} ativa (${formatCompetenciaShort(competencia)})`
        : `Base fixa Zeu isenta — mês atípico (${formatCompetenciaShort(competencia)})`
    );
    onUpdateSimulationSettings?.(
      { includeZeuFixedBase: nextVal },
      nextVal ? 'Base fixa Zeu: Ativa (R$ 100)' : 'Base fixa Zeu: Desativada (mês atípico)'
    );
    onNotify?.(
      nextVal
        ? 'Base fixa mensal de Zeu (R$ 100,00) ativada na simulação.'
        : 'Base fixa mensal de Zeu desativada (mês atípico).'
    );
  };

  const openNewForm = () => {
    setEditingId(null);
    setDateInput(defaultDateForCycle(competencia));
    setAmountInput('');
    setNoteInput('');
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (item: ZeuReceiptSimItem) => {
    setEditingId(item.id);
    setDateInput(item.date);
    setAmountInput(String(item.amount).replace('.', ','));
    setNoteInput(item.note || '');
    setFormError(null);
    setFormOpen(true);
    setDetailsOpen(true);
  };

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = parseBRLInput(amountInput);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError('Informe um valor válido maior que zero.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
      setFormError('Informe uma data válida.');
      return;
    }

    const saved = upsertZeuReceiptItem({
      id: editingId || undefined,
      competencia,
      date: dateInput,
      amount: parsedAmount,
      note: noteInput.trim() || undefined,
      updatedByName: currentUserName || currentUserEmail,
      updatedByEmail: currentUserEmail,
    });

    onUpdateCycleSimulation?.(
      competencia,
      (prev) => {
        const list = prev.zeuReceipts || [];
        const nextList = editingId
          ? list.some((x) => x.id === editingId)
            ? list.map((x) => (x.id === editingId ? saved : x))
            : [saved, ...list]
          : [saved, ...list];
        return {
          ...prev,
          zeuReceipts: nextList,
          updatedAt: saved.updatedAt,
          updatedBy: currentUserEmail,
        };
      },
      editingId
        ? `Recebidos de Zeu editado (${formatCompetenciaShort(competencia)})`
        : `Recebidos de Zeu +${formatMoney(parsedAmount, false)} (${formatCompetenciaShort(competencia)})`
    );

    setNowTick(new Date());
    setFormOpen(false);
    setEditingId(null);
    setAmountInput('');
    setNoteInput('');
    setFormError(null);
    onNotify?.(
      editingId
        ? 'Depósito de Zeu atualizado e sincronizado (sem alterar lançamentos reais).'
        : 'Depósito de Zeu adicionado e sincronizado no acumulador do ciclo.'
    );
  };

  const handleDeleteItem = (item: ZeuReceiptSimItem) => {
    deleteZeuReceiptItem(competencia, item.id);
    onUpdateCycleSimulation?.(
      competencia,
      (prev) => ({
        ...prev,
        zeuReceipts: (prev.zeuReceipts || []).filter((x) => x.id !== item.id),
        updatedAt: new Date().toISOString(),
        updatedBy: currentUserEmail,
      }),
      `Depósito de Zeu removido (${formatCompetenciaShort(competencia)})`
    );
    setNowTick(new Date());
    if (editingId === item.id) {
      setEditingId(null);
      setFormOpen(false);
    }
    onNotify?.('Depósito removido do acumulador Recebidos de Zeu.');
  };

  const statusStyles =
    projection.status === 'sobra'
      ? {
          dot: 'bg-[#047857] dark:bg-[#10B981]',
          badge: 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] border-[#A7F3D0] dark:border-[#10B981]/35',
          valueText: 'text-[#047857] dark:text-[#34D399]',
          border: 'border-[#047857]/30 dark:border-[#10B981]/30',
        }
      : projection.status === 'atencao'
        ? {
            dot: 'bg-[#D97706] dark:bg-[#F59E0B]',
            badge: 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D] border-[#FCD34D] dark:border-[#F59E0B]/35',
            valueText: 'text-[#B45309] dark:text-[#FCD34D]',
            border: 'border-[#B45309]/30 dark:border-[#F59E0B]/30',
          }
        : {
            dot: 'bg-[#B91C1C] dark:bg-[#EF4444]',
            badge: 'bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5] border-[#FCA5A5] dark:border-[#EF4444]/35',
            valueText: 'text-[#B91C1C] dark:text-[#FCA5A5]',
            border: 'border-[#DC2626]/35 dark:border-[#EF4444]/35',
          };

  return (
    <section
      aria-label="Exclusivo Master: Recebidos de Zeu e Previsão Gerencial 70/30"
      className={`rounded-2xl border bg-white dark:bg-[#141B29] p-4 sm:p-5 space-y-3.5 ${statusStyles.border}`}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA] text-[10px] font-extrabold uppercase tracking-wider">
              <Shield className="w-3 h-3 shrink-0" />
              <span>Exclusivo Master</span>
            </span>
            <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
              Recebidos de Zeu &amp; Previsão 70/30 ({formatCompetenciaShort(competencia)})
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-extrabold px-2 py-0.5 rounded-md border ${statusStyles.badge}`}
            >
              <span className={`w-2 h-2 rounded-full ${statusStyles.dot}`} />
              <span>{projection.statusLabel}</span>
            </span>
          </div>
          <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
            Simulação gerencial separada da Venda Bruta (sem dupla contagem e sem alterar
            lançamentos reais de Entradas/Saídas).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openNewForm}
            className="min-h-[34px] px-3 rounded-lg bg-[#0057B8] hover:bg-[#004494] dark:bg-[#3B82F6] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Adicionar Zeu</span>
          </button>
          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            className="min-h-[34px] px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#334155] dark:text-[#E2E8F0] inline-flex items-center gap-1"
          >
            <span>{detailsOpen ? 'Ocultar detalhes' : 'Ver conta & depósitos'}</span>
            {detailsOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Toggles: COM/SEM Zeu + Base Fixa Mensal R$ 100 (mês atípico) + Freshness Strip */}
      <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2.5 space-y-2">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeZeu}
                onChange={handleToggleIncludeZeu}
                className="w-4 h-4 accent-[#0057B8] shrink-0"
              />
              <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Incluir Recebidos de Zeu na projeção
              </span>
              <span
                className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md ${
                  includeZeu
                    ? 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                    : 'bg-[#F1F5F9] dark:bg-[#1E293B] text-[#475569] dark:text-[#94A3B8]'
                }`}
              >
                {includeZeu ? 'COM Zeu' : 'SEM Zeu'}
              </span>
            </label>

            <label
              className={`inline-flex items-center gap-2 select-none ${
                includeZeu ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
              }`}
              title={
                includeZeu
                  ? 'Ative ou desative a base fixa mensal de R$ 100,00 (mês atípico)'
                  : 'No modo SEM Zeu, tanto a destinação 20/50/30 quanto a base fixa de R$ 100,00 ficam zeradas na simulação.'
              }
            >
              <input
                type="checkbox"
                checked={includeZeu && includeZeuFixedBase}
                disabled={!includeZeu}
                onChange={handleToggleZeuFixedBase}
                className="w-4 h-4 accent-[#0057B8] shrink-0"
              />
              <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Base fixa mensal Zeu ({formatMoney(ZEU_FIXED_BASE_BRL, hideValues)})
              </span>
              <span
                className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md ${
                  !includeZeu
                    ? 'bg-[#F1F5F9] dark:bg-[#1E293B] text-[#64748B] dark:text-[#94A3B8]'
                    : includeZeuFixedBase
                      ? 'bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#93C5FD]'
                      : 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]'
                }`}
              >
                {!includeZeu
                  ? 'Zerada (SEM Zeu)'
                  : includeZeuFixedBase
                    ? 'Ativa'
                    : 'Mês atípico (R$ 0)'}
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#475569] dark:text-[#94A3B8]">
            {projection.latestItem ? (
              <>
                <span className="inline-flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#60A5FA] shrink-0" />
                  <span>
                    <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                      {projection.latestItem.updatedByName}
                    </strong>{' '}
                    em {projection.lastUpdatedExactBR}
                  </span>
                </span>
                {projection.relativeAge && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] text-[10px] font-bold text-[#334155] dark:text-[#CBD5E1]">
                    <Clock className="w-3 h-3 shrink-0" />
                    <span>{projection.relativeAge.label}</span>
                  </span>
                )}
              </>
            ) : (
              <span>Nenhum depósito de Zeu lançado em {formatCompetenciaShort(competencia)}.</span>
            )}
            {cloudWriteStatus && cloudWriteStatus.status !== 'idle' && (
              <span
                title={cloudWriteStatus.errorMessage || cloudWriteStatus.context || cloudWriteStatus.label}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                  cloudWriteStatus.status === 'synced'
                    ? 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] border-[#A7F3D0] dark:border-[#10B981]/35'
                    : cloudWriteStatus.status === 'error'
                      ? 'bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5] border-[#FCA5A5] dark:border-[#EF4444]/40'
                      : cloudWriteStatus.status === 'syncing'
                        ? 'bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#93C5FD] border-[#BFDBFE] dark:border-[#3B82F6]/35'
                        : 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D] border-[#FCD34D] dark:border-[#F59E0B]/40'
                }`}
              >
                <span>{cloudWriteStatus.label}</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Caixa Recebidos de Zeu (Z) + Destinação 20/50/30 + Acerto Condicional */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
        {/* Total Z */}
        <div className="lg:col-span-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 flex flex-col justify-between space-y-1.5">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] flex items-center gap-1">
              <Wallet className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#60A5FA]" />
              <span>Total Recebidos de Zeu (Z · {items.length})</span>
            </span>
            <strong className="text-xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] block mt-0.5">
              {formatMoney(projection.totalZeuReceivedBRL, hideValues)}
            </strong>
          </div>
          <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8] block">
            {includeZeu
              ? 'Ativo na simulação: destinação 50% / 20% / 30% aplicada em tempo real.'
              : 'Excluído da projeção atual (SEM Zeu).'}
          </span>
        </div>

        {/* Destinação 20/50/30 + Acerto Zeu Condicional */}
        <div className="lg:col-span-8 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#334155] dark:text-[#CBD5E1]">
              Destinação de Z (50 / 20 / 30) &amp; Acerto Zeu Condicional
            </span>
            <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
              {!includeZeu
                ? 'Modo SEM Zeu → 20/50/30 e Base Fixa R$ 100,00 zeradas na simulação'
                : projection.totalZeuReceivedBRL > 0
                  ? 'Variável 20% ativa sobre Z'
                  : 'Z = R$ 0,00 → 0% variável'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div className="rounded-lg border border-[#047857]/25 dark:border-[#10B981]/30 bg-white dark:bg-[#141B29] p-2.5 space-y-0.5">
              <span className="text-[10px] font-bold uppercase text-[#047857] dark:text-[#34D399] block">
                50% Reposição ({formatCompetenciaShort(nextCompetencia)})
              </span>
              <strong className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] block">
                {formatMoney(projection.zeuRestock50BRL, hideValues)}
              </strong>
              <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8] block">
                Reforço p/ folga de compra
              </span>
            </div>

            <div className="rounded-lg border border-[#B45309]/35 dark:border-[#F59E0B]/35 bg-[#FFFBEB]/80 dark:bg-[#F59E0B]/10 p-2.5 space-y-0.5">
              <span className="text-[10px] font-bold uppercase text-[#B45309] dark:text-[#FCD34D] block">
                Acerto Zeu (Saída dedicada)
              </span>
              <strong className="text-sm font-extrabold num-value text-[#B45309] dark:text-[#FCD34D] block">
                {formatMoney(projection.zeuConditionalSettlementBRL, hideValues)}
              </strong>
              <span className="text-[10px] text-[#78350F] dark:text-[#FDE68A] block">
                Base {formatMoney(projection.zeuFixedBaseBRL, hideValues)} + 20% ({formatMoney(projection.zeuCommission20BRL, hideValues)})
              </span>
            </div>

            <div className="rounded-lg border border-[#0057B8]/25 dark:border-[#3B82F6]/30 bg-white dark:bg-[#141B29] p-2.5 space-y-0.5">
              <span className="text-[10px] font-bold uppercase text-[#0057B8] dark:text-[#60A5FA] block">
                30% Saldo p/ Divisão
              </span>
              <strong className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] block">
                {formatMoney(projection.zeuSurplus30BRL, hideValues)}
              </strong>
              <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8] block">
                Parcela somada ao resultado
              </span>
            </div>
          </div>

          <p className="text-[11px] text-[#78350F] dark:text-[#FDE68A] bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/10 border border-[#F59E0B]/30 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] dark:text-[#F59E0B] shrink-0 mt-0.5" />
            <span>
              <strong>Aviso de não-duplicação:</strong> o Acerto Zeu Condicional já é descontado
              como saída dedicada nesta simulação. Após pagar Zeu de fato, evite lançar em dobro nas
              Saídas reais do ciclo.
            </span>
          </p>
        </div>
      </div>

      {/* Resultado Projetado (Sobra / Prejuízo) & Divisão Gerencial 70/30 (or Déficit Projetado) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 space-y-0.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] block">
            Resultado Projetado (Sobra / Prejuízo)
          </span>
          <strong className={`text-xl font-extrabold num-value block ${statusStyles.valueText}`}>
            {formatMoney(projection.projectedResultBRL, hideValues)}
          </strong>
          <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8] block">
            Base {formatMoney(projection.estimatedCycleBaseBRL, hideValues)} − Saídas + Acerto Zeu{' '}
            {formatMoney(projection.totalOutflowsInFormulaBRL, hideValues)}
          </span>
        </div>

        {projection.isDeficit ? (
          <div className="rounded-xl border border-[#DC2626]/35 dark:border-[#EF4444]/35 bg-[#FEF2F2]/80 dark:bg-[#EF4444]/10 p-3 flex flex-col justify-center space-y-1">
            <span className="text-xs font-extrabold text-[#B91C1C] dark:text-[#FCA5A5] inline-flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Déficit Projetado</span>
            </span>
            <p className="text-[11px] text-[#7F1D1D] dark:text-[#FECACA]">
              Resultado ≤ R$ 0,00: sem partilha gerencial 70/30 neste cenário.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-[#047857]/30 dark:border-[#10B981]/30 bg-[#ECFDF5]/60 dark:bg-[#10B981]/10 p-3 space-y-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#047857] dark:text-[#34D399] block">
              Divisão Gerencial 70/30 Projetada (somente com Sobra &gt; 0)
            </span>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#334155] dark:text-[#CBD5E1] font-semibold">
                70% Jackson
              </span>
              <strong className="num-value font-extrabold text-[#047857] dark:text-[#34D399]">
                {formatMoney(projection.jacksonShare70BRL, hideValues)}
              </strong>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#334155] dark:text-[#CBD5E1] font-semibold">
                30% Evandro
              </span>
              <strong className="num-value font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(projection.evandroShare30BRL, hideValues)}
              </strong>
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Zeu Deposit Form */}
      {formOpen && (
        <form
          onSubmit={handleSaveItem}
          className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#0057B8]/35 dark:border-[#3B82F6]/40 p-3.5 space-y-3"
        >
          <strong className="text-xs font-extrabold text-[#0F172A] dark:text-[#F8FAFC] block">
            {editingId
              ? 'Editar depósito de Zeu (Simulação)'
              : `Novo depósito/transferência de Zeu — ${formatCompetenciaShort(competencia)}`}
          </strong>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-[#334155] dark:text-[#CBD5E1]">
                Data *
              </span>
              <input
                type="date"
                value={dateInput}
                onChange={(e) => setDateInput(e.target.value)}
                required
                className="w-full min-h-[36px] px-3 rounded-lg bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-[#334155] dark:text-[#CBD5E1]">
                Valor (R$) *
              </span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="Ex.: 480,00"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                required
                className="w-full min-h-[36px] px-3 rounded-lg bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-[#334155] dark:text-[#CBD5E1]">
                Observação (opcional)
              </span>
              <input
                type="text"
                placeholder="Ex.: Pix Zeu extrato Inter"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                className="w-full min-h-[36px] px-3 rounded-lg bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </label>
          </div>

          {formError && (
            <p className="text-xs font-bold text-[#B91C1C] dark:text-[#FCA5A5]">{formError}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              Fica salvo no acumulador de Zeu e não altera Venda Bruta nem lançamentos reais.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingId(null);
                }}
                className="min-h-[34px] px-3 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold text-[#475569] dark:text-[#CBD5E1]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[34px] px-3.5 rounded-lg bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold"
              >
                {editingId ? 'Salvar alteração' : 'Adicionar depósito'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Expandable Auditable Calculation Breakdown + Deposits List */}
      {detailsOpen && (
        <div className="space-y-3 pt-1">
          {/* Auditable Formula Table */}
          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 space-y-1.5 text-xs">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8] pb-1 border-b border-[#E2E8F0] dark:border-[#243044]">
              Memória de Cálculo Auditável (sem dupla contagem)
            </p>
            <div className="flex justify-between gap-2">
              <span className="text-[#475569] dark:text-[#CBD5E1]">
                (+) Recebimento Líquido Estimado (Venda Bruta × Taxa)
              </span>
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(projection.estimatedNetReceiptFromSalesBRL, hideValues)}
              </strong>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#475569] dark:text-[#CBD5E1]">
                (+) Recebidos de Zeu ({includeZeu ? 'Incluído · COM Zeu' : 'Desativado · SEM Zeu'})
              </span>
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(projection.zeuAppliedBRL, hideValues)}
              </strong>
            </div>
            <div className="flex justify-between gap-2 pt-1 border-t border-[#E2E8F0] dark:border-[#243044] font-bold">
              <span className="text-[#0F172A] dark:text-[#F8FAFC]">(=) Base Estimada do Ciclo</span>
              <strong className="num-value text-[#0057B8] dark:text-[#60A5FA]">
                {formatMoney(projection.estimatedCycleBaseBRL, hideValues)}
              </strong>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#475569] dark:text-[#CBD5E1]">
                (−) Despesas Recorrentes / Fixas do Ciclo
              </span>
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(projection.fixedRecurringBRL, hideValues)}
              </strong>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#475569] dark:text-[#CBD5E1]">
                (−) Cartões / Parcelas Comprometidos no Ciclo
              </span>
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(projection.cardsInstallmentsCycleBRL, hideValues)}
              </strong>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#B45309] dark:text-[#FCD34D] font-semibold">
                (−) Acerto Zeu Condicional (Base {formatMoney(projection.zeuFixedBaseBRL, hideValues)} + 20%{' '}
                {formatMoney(projection.zeuCommission20BRL, hideValues)})
              </span>
              <strong className="num-value text-[#B45309] dark:text-[#FCD34D]">
                {formatMoney(projection.zeuConditionalSettlementBRL, hideValues)}
              </strong>
            </div>
            <div className="flex justify-between gap-2 pt-1 border-t border-[#CBD5E1] dark:border-[#334155] font-extrabold">
              <span className="text-[#0F172A] dark:text-[#F8FAFC]">
                (=) Resultado Projetado ({projection.statusLabel})
              </span>
              <strong className={`num-value ${statusStyles.valueText}`}>
                {formatMoney(projection.projectedResultBRL, hideValues)}
              </strong>
            </div>
          </div>

          {/* Zeu Deposits List */}
          <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] overflow-hidden">
            <div className="px-3.5 py-2 bg-[#F8FAFC] dark:bg-[#0B0F17] border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-[#334155] dark:text-[#CBD5E1]">
                Depósitos / Transferências de Zeu ({items.length})
              </span>
              <strong className="text-xs font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                Total: {formatMoney(projection.totalZeuReceivedBRL, hideValues)}
              </strong>
            </div>

            {items.length === 0 ? (
              <p className="px-3.5 py-4 text-xs text-center text-[#64748B] dark:text-[#94A3B8]">
                Nenhum depósito de Zeu adicionado neste ciclo. Clique em &ldquo;Adicionar Zeu&rdquo;
                para registrar.
              </p>
            ) : (
              <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044] max-h-52 overflow-y-auto">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="px-3.5 py-2 bg-white dark:bg-[#141B29] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                          {formatISOToBR(item.date)}
                        </span>
                        {item.note && (
                          <span className="text-[#475569] dark:text-[#CBD5E1] truncate">
                            · {item.note}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                        Registrado por {item.updatedByName}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <strong className="num-value font-extrabold text-[#0F172A] dark:text-[#F8FAFC] mr-1">
                        {formatMoney(item.amount, hideValues)}
                      </strong>
                      <button
                        type="button"
                        onClick={() => openEditForm(item)}
                        aria-label="Editar depósito de Zeu"
                        className="p-1.5 rounded-lg text-[#475569] hover:text-[#0057B8] hover:bg-[#EFF6FF] dark:hover:bg-[#1E3A5F] transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteItem(item)}
                        aria-label="Remover depósito de Zeu"
                        className="p-1.5 rounded-lg text-[#64748B] hover:text-[#B91C1C] hover:bg-[#FEE2E2]/60 dark:hover:bg-[#EF4444]/15 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
