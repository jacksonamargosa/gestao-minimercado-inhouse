import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cloud,
  FileSpreadsheet,
  FileText,
  History,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AuthUserSession,
  CashflowCheckpoint,
  LocalFinanceDB,
  SheetComparisonReport,
} from '../types/finance';
import { PartnerClosingReportModal } from './PartnerClosingReportModal';
import { ClosingChecklistCard } from './ClosingChecklistCard';
import {
  buildSelectableCycles,
  createCashflowCheckpoint,
  getCheckpointsForCompetencia,
  getEffectiveTransactionsForCompetencia,
  isCycleLocked,
} from '../storage/localDb';
import {
  detectCrossCycleInvoicePixDuplicates,
  summarizeOutflowNature,
} from '../utils/duplicityAudit';
import {
  addMonthsToCompetencia,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getTodayISO,
  parseBRL,
} from '../utils/format';
import { APP_BUILD_TIME_BR, APP_VERSION } from '../utils/appVersion';

export type AuditDrawerSection = 'checkpoint' | 'oauth' | 'logs';

interface AuditDetailsDrawerProps {
  open: boolean;
  initialSection?: AuditDrawerSection;
  db: LocalFinanceDB;
  session: AuthUserSession;
  selectedCompetencia: string;
  hideValues: boolean;
  isOnline: boolean;
  isGoogleTokenValid: boolean;
  isSyncing: boolean;
  pendingSyncCount: number;
  onClose: () => void;
  onAddCheckpoint: (checkpoint: CashflowCheckpoint) => void;
  onDeleteCheckpoint: (checkpointId: string) => void;
  onReauthorizeGoogle: () => void;
  onOpenSyncModal: () => void;
  onOpenSettings: () => void;
  onOneClickBackup: () => void;
  onCompareWithSheets?: (
    competencia?: string
  ) => Promise<{ report?: SheetComparisonReport; error?: string }>;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

function formatDateTimeBR(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} às ${hh}:${min}`;
}

export function AuditDetailsDrawer({
  open,
  initialSection = 'checkpoint',
  db,
  session,
  selectedCompetencia,
  hideValues,
  isOnline,
  isGoogleTokenValid,
  isSyncing,
  pendingSyncCount,
  onClose,
  onAddCheckpoint,
  onDeleteCheckpoint,
  onReauthorizeGoogle,
  onOpenSyncModal,
  onOpenSettings,
  onOneClickBackup,
  onCompareWithSheets,
  onNotify,
}: AuditDetailsDrawerProps) {
  const [section, setSection] = useState<AuditDrawerSection>(initialSection);
  const [partnerReportOpen, setPartnerReportOpen] = useState(false);

  // Checkpoint Form State (explicit Ciclo de Competência + date mismatch confirmation)
  const [showCpForm, setShowCpForm] = useState(false);
  const [cpCompetencia, setCpCompetencia] = useState(selectedCompetencia);
  const [cpDate, setCpDate] = useState(getTodayISO);
  const [cpGross, setCpGross] = useState('');
  const [cpAvail, setCpAvail] = useState('');
  const [cpPagbank, setCpPagbank] = useState('');
  const [cpMismatchConfirmed, setCpMismatchConfirmed] = useState(false);

  useEffect(() => {
    if (open) {
      setSection(initialSection);
      setCpCompetencia(selectedCompetencia);
      setCpMismatchConfirmed(false);
    } else {
      setPartnerReportOpen(false);
    }
  }, [open, initialSection, selectedCompetencia]);

  const selectableCycles = useMemo(
    () => buildSelectableCycles(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const checkpoints = useMemo(
    () => getCheckpointsForCompetencia(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const prevComp = useMemo(
    () => addMonthsToCompetencia(selectedCompetencia, -1),
    [selectedCompetencia]
  );
  const prevCheckpoints = useMemo(
    () => getCheckpointsForCompetencia(db, prevComp),
    [db, prevComp]
  );

  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const cpTargetLocked = useMemo(
    () => isCycleLocked(db, cpCompetencia),
    [db, cpCompetencia]
  );
  const cpDateDiffers = Boolean(cpDate && cpDate.slice(0, 7) !== cpCompetencia);

  const reopenHistory = db.monthlyClosings[selectedCompetencia]?.reopenHistory || [];
  const auditLogs = useMemo(() => (db.auditLog || []).slice(0, 40), [db.auditLog]);
  const cycleNatureSummary = useMemo(
    () =>
      summarizeOutflowNature(
        getEffectiveTransactionsForCompetencia(db, selectedCompetencia),
        selectedCompetencia
      ),
    [db, selectedCompetencia]
  );
  const crossCyclePixAlerts = useMemo(
    () => detectCrossCycleInvoicePixDuplicates(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  if (!open) return null;

  const openNewCheckpointForm = () => {
    setCpCompetencia(selectedCompetencia);
    setCpDate(
      getTodayISO().slice(0, 7) === selectedCompetencia
        ? getTodayISO()
        : `${selectedCompetencia}-01`
    );
    setCpGross('');
    setCpAvail('');
    setCpPagbank('');
    setCpMismatchConfirmed(false);
    setShowCpForm(true);
  };

  const handleSubmitCheckpoint = (e: FormEvent) => {
    e.preventDefault();
    if (cpTargetLocked) {
      onNotify(
        `Ciclo ${formatCompetenciaLong(cpCompetencia)} está travado. Reabra no Fechamento antes de registrar checkpoint.`,
        'warning'
      );
      return;
    }
    const gross = parseBRL(cpGross);
    const avail = parseBRL(cpAvail);
    const pagbank = parseBRL(cpPagbank);
    if (gross <= 0) {
      onNotify('Informe a Venda Bruta (Shoppbud) maior que zero.', 'warning');
      return;
    }
    if (cpDateDiffers && !cpMismatchConfirmed) {
      onNotify(
        'Confirme o aviso de divergência entre a data informada e o ciclo de competência selecionado.',
        'warning'
      );
      return;
    }
    const cp = createCashflowCheckpoint({
      competencia: cpCompetencia,
      recordedAt: `${cpDate}T12:00:00.000Z`,
      grossSalesShoppbud: gross,
      availableShoppbud: avail,
      pagbankBalance: pagbank,
      recordedBy: session.email,
    });
    onAddCheckpoint(cp);
    setShowCpForm(false);
    onNotify(`Checkpoint Shoppbud registrado em ${formatCompetenciaLong(cpCompetencia)}.`);
  };

  return (
    <div
      className="print:hidden fixed inset-0 z-[75] flex justify-end bg-black/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-drawer-title"
      onClick={onClose}
    >
      <aside
        className="w-full max-w-lg h-full bg-white dark:bg-[#141B29] border-l border-[#E2E8F0] dark:border-[#243044] shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="audit-drawer-title"
              className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2"
            >
              <ShieldCheck className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
              <span className="truncate">Detalhes / Auditoria</span>
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Checkpoint Shoppbud, conexão Google Sheets/OAuth e trilha de logs
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Fechar painel Detalhes e Auditoria"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Quick Access: Relatório de Fechamento (Sócio) */}
        <div className="px-5 pt-3 pb-1">
          <button
            type="button"
            onClick={() => setPartnerReportOpen(true)}
            className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-[#0057B8]/35 dark:border-[#3B82F6]/40 bg-[#EFF6FF] hover:bg-[#DBEAFE] dark:bg-[#1E3A5F]/45 dark:hover:bg-[#1E3A5F]/75 text-[#0057B8] dark:text-[#93C5FD] flex items-center justify-between gap-2 text-left transition-colors"
          >
            <span className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 shrink-0" />
              <span className="min-w-0">
                <span className="block text-xs font-bold leading-tight truncate">
                  Relatório de Fechamento (Sócio)
                </span>
                <span className="block text-[10px] opacity-85 truncate">
                  Pré-checagem, WhatsApp (Evandro) e PDF · {formatCompetenciaShort(selectedCompetencia)}
                </span>
              </span>
            </span>
            <span className="text-[11px] font-bold shrink-0">Abrir</span>
          </button>
        </div>

        {/* Segmented Tabs inside Drawer */}
        <div className="px-5 pt-2.5 pb-2 border-b border-[#E2E8F0] dark:border-[#243044]">
          <div
            role="tablist"
            className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]"
          >
            {(
              [
                { id: 'checkpoint', label: 'Checkpoint', icon: Clock },
                { id: 'oauth', label: 'OAuth / Sheets', icon: Cloud },
                { id: 'logs', label: 'Logs', icon: History },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSection(item.id)}
                  className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#141B29] text-[#0F172A] dark:text-[#F8FAFC] shadow-xs'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* SECTION 1: CHECKPOINT SHOPPBUD + CHECKLIST & CONCILIAÇÃO */}
          {section === 'checkpoint' && (
            <div className="space-y-4">
              {/* Conciliação & Encargos do Ciclo */}
              <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Conciliação &amp; Encargos ({formatCompetenciaShort(selectedCompetencia)})
                  </span>
                  <span className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                    Separação por natureza
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2">
                    <span className="block text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                      Reposição ({cycleNatureSummary.reposicao.count})
                    </span>
                    <strong className="text-xs font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(cycleNatureSummary.reposicao.totalBRL, hideValues)}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2">
                    <span className="block text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                      Parcelas k/N ({cycleNatureSummary.parcelasHerdadas.count})
                    </span>
                    <strong className="text-xs font-extrabold num-value text-[#0057B8] dark:text-[#60A5FA]">
                      {formatMoney(cycleNatureSummary.parcelasHerdadas.totalBRL, hideValues)}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-2">
                    <span className="block text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                      Encargos ({cycleNatureSummary.encargos.count})
                    </span>
                    <strong className="text-xs font-extrabold num-value text-[#B45309] dark:text-[#FCD34D]">
                      {formatMoney(cycleNatureSummary.encargos.totalBRL, hideValues)}
                    </strong>
                  </div>
                </div>
                {crossCyclePixAlerts.length > 0 && (
                  <div className="rounded-lg border border-[#B45309]/40 bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/15 p-2 text-[11px] text-[#92400E] dark:text-[#FCD34D] flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      <strong>{crossCyclePixAlerts.length} alerta(s) Fatura × PIX:</strong> possível
                      duplicidade entre pagamento de fatura e PIX/crédito entre ciclos. Revise na aba
                      Saídas antes de travar.
                    </span>
                  </div>
                )}
              </div>

              {/* Checklist Obrigatório de Fechamento sincronizado com Fechamento */}
              <ClosingChecklistCard
                db={db}
                competencia={selectedCompetencia}
                pendingSyncCount={pendingSyncCount}
                compact
              />

              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Checkpoint Shoppbud ({formatCompetenciaLong(selectedCompetencia)})
                  </h3>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                    Referência de venda/retenção — não substitui o extrato de caixa do Banco Inter.
                  </p>
                </div>
                {!showCpForm && (
                  <button
                    type="button"
                    onClick={openNewCheckpointForm}
                    className="min-h-[38px] px-3 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Novo checkpoint</span>
                  </button>
                )}
              </div>

              {showCpForm && (
                <form
                  onSubmit={handleSubmitCheckpoint}
                  className="rounded-xl border border-[#0057B8]/35 dark:border-[#3B82F6]/35 bg-[#F4F6F8] dark:bg-[#0B0F17] p-3.5 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Registrar Checkpoint Shoppbud
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowCpForm(false)}
                      className="text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
                        Ciclo de Competência
                      </span>
                      <select
                        value={cpCompetencia}
                        onChange={(e) => {
                          setCpCompetencia(e.target.value);
                          setCpMismatchConfirmed(false);
                        }}
                        className="w-full min-h-[40px] px-2.5 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                      >
                        {selectableCycles.map((c) => (
                          <option key={c} value={c}>
                            {formatCompetenciaLong(c)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
                        Data da fotografia
                      </span>
                      <input
                        type="date"
                        required
                        value={cpDate}
                        onChange={(e) => {
                          setCpDate(e.target.value);
                          setCpMismatchConfirmed(false);
                        }}
                        className="w-full min-h-[40px] px-2.5 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                      />
                    </label>
                  </div>

                  {cpTargetLocked && (
                    <div className="p-2.5 rounded-lg bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D] flex items-center gap-2 font-semibold">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      <span>Ciclo travado. Reabra no Fechamento para alterar.</span>
                    </div>
                  )}

                  {cpDateDiffers && (
                    <label className="flex items-start gap-2 p-2.5 rounded-lg bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border border-[#B45309]/40 text-[#92400E] dark:text-[#FCD34D] cursor-pointer">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={cpMismatchConfirmed}
                        onChange={(e) => setCpMismatchConfirmed(e.target.checked)}
                      />
                      <span>
                        A data informada ({formatISOToBR(cpDate)}) pertence a outro mês. Confirmo
                        registrar esta fotografia na competência{' '}
                        <strong>{formatCompetenciaLong(cpCompetencia)}</strong>.
                      </span>
                    </label>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
                        Venda Bruta (R$)
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        required
                        value={cpGross}
                        onChange={(e) => setCpGross(e.target.value)}
                        placeholder="0,00"
                        className="w-full min-h-[40px] px-2.5 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
                        Disp. Saque (R$)
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={cpAvail}
                        onChange={(e) => setCpAvail(e.target.value)}
                        placeholder="0,00"
                        className="w-full min-h-[40px] px-2.5 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
                        Saldo PagBank (R$)
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={cpPagbank}
                        onChange={(e) => setCpPagbank(e.target.value)}
                        placeholder="0,00"
                        className="w-full min-h-[40px] px-2.5 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                      />
                    </label>
                  </div>

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowCpForm(false)}
                      className="min-h-[38px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] font-semibold text-[#475569] dark:text-[#94A3B8]"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={cpTargetLocked || (cpDateDiffers && !cpMismatchConfirmed)}
                      className="min-h-[38px] px-4 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white font-bold disabled:opacity-50"
                    >
                      Salvar checkpoint
                    </button>
                  </div>
                </form>
              )}

              {/* Previous Cycle Lag Reference */}
              {prevCheckpoints.length > 0 && (
                <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8]/70 dark:bg-[#0B0F17]/70 p-3 text-xs space-y-1">
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Referência de defasagem — {formatCompetenciaLong(prevComp)}
                  </p>
                  <p className="text-[#475569] dark:text-[#94A3B8]">
                    Venda Bruta:{' '}
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(prevCheckpoints[0].grossSalesShoppbud, hideValues)}
                    </strong>{' '}
                    · Disp. saque:{' '}
                    <strong className="num-value text-[#047857] dark:text-[#10B981]">
                      {formatMoney(prevCheckpoints[0].availableShoppbud, hideValues)}
                    </strong>
                    {prevCheckpoints[0].pagbankBalance > 0
                      ? ` · PagBank: ${formatMoney(prevCheckpoints[0].pagbankBalance, hideValues)}`
                      : ''}
                  </p>
                </div>
              )}

              {/* Current Cycle Checkpoints List */}
              <div className="space-y-2">
                <p className="text-xs font-bold text-[#475569] dark:text-[#94A3B8]">
                  Registros em {formatCompetenciaShort(selectedCompetencia)} ({checkpoints.length})
                </p>
                {checkpoints.length === 0 ? (
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-6 text-center border border-dashed border-[#CBD5E1] dark:border-[#334155] rounded-xl">
                    Nenhum checkpoint registrado para {formatCompetenciaLong(selectedCompetencia)}.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#E2E8F0] dark:border-[#243044] rounded-xl overflow-hidden">
                    {checkpoints.map((cp) => {
                      const retPct =
                        cp.grossSalesShoppbud > 0
                          ? ((1 - cp.availableShoppbud / cp.grossSalesShoppbud) * 100)
                              .toFixed(1)
                              .replace('.', ',')
                          : '0,0';
                      return (
                        <div
                          key={cp.id}
                          className="p-3 flex items-start justify-between gap-2 text-xs bg-white dark:bg-[#141B29]"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC] num-value">
                              Bruto {formatMoney(cp.grossSalesShoppbud, hideValues)} · Disp.{' '}
                              {formatMoney(cp.availableShoppbud, hideValues)}
                            </p>
                            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                              {formatDateTimeBR(cp.recordedAt)} · Retenção {hideValues ? '••%' : `${retPct}%`}
                              {cp.pagbankBalance > 0
                                ? ` · PagBank ${formatMoney(cp.pagbankBalance, hideValues)}`
                                : ''}
                            </p>
                          </div>
                          {!cycleLocked && (
                            <button
                              type="button"
                              onClick={() => onDeleteCheckpoint(cp.id)}
                              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#B91C1C] dark:text-[#EF4444] hover:bg-[#B91C1C]/10 shrink-0"
                              aria-label="Excluir checkpoint"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SECTION 2: OAUTH & GOOGLE SHEETS */}
          {section === 'oauth' && (
            <div className="space-y-4 text-xs">
              <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                    Google Sheets & OAuth
                  </span>
                  <span
                    className={`font-bold ${
                      isOnline && isGoogleTokenValid
                        ? 'text-[#047857] dark:text-[#10B981]'
                        : 'text-[#B45309] dark:text-[#F59E0B]'
                    }`}
                  >
                    {!isOnline
                      ? 'Offline (cache local)'
                      : isGoogleTokenValid
                        ? 'Sessão ativa'
                        : 'Sessão expirada'}
                  </span>
                </div>

                <div className="space-y-1.5 text-[#475569] dark:text-[#94A3B8] pt-1 border-t border-[#E2E8F0] dark:border-[#243044]">
                  <div className="flex items-center justify-between gap-2">
                    <span>Conta conectada</span>
                    <strong className="text-[#0F172A] dark:text-[#F8FAFC] truncate max-w-[230px]">
                      {session.email}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Planilha vinculada</span>
                    <strong className="text-[#0F172A] dark:text-[#F8FAFC] truncate max-w-[230px]">
                      {db.sheetsMeta.spreadsheetName || '20261228_InHouse_PalmVille_v2_DB'}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Alterações pendentes na fila</span>
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {pendingSyncCount}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Última sincronização</span>
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {db.sheetsMeta.lastSyncedAt
                        ? formatDateTimeBR(db.sheetsMeta.lastSyncedAt)
                        : 'Ainda não sincronizada'}
                    </strong>
                  </div>
                </div>
              </div>

              {(!isOnline || !isGoogleTokenValid || pendingSyncCount > 0) && (
                <div className="rounded-xl bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/12 border border-[#B45309]/35 p-3 text-[#92400E] dark:text-[#FCD34D] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {!isOnline
                      ? 'Sem internet no momento. Seus lançamentos ficam protegidos no IndexedDB e na fila local.'
                      : !isGoogleTokenValid
                        ? 'Sua sessão Google OAuth expirou. Clique em "Reautorizar Google" para enviar/puxar dados da planilha.'
                        : `Existem ${pendingSyncCount} alteração(ões) local(is) aguardando envio para o Google Sheets.`}
                  </span>
                </div>
              )}

              <div className="space-y-2">
                {!isGoogleTokenValid && (
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={onReauthorizeGoogle}
                    className="w-full min-h-[44px] px-4 rounded-xl bg-[#B45309] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>Reautorizar sessão Google (OAuth)</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={!isOnline || isSyncing}
                  onClick={() => {
                    onClose();
                    onOpenSyncModal();
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>Sincronizar com Google Sheets (4 abas + legado)</span>
                </button>

                <button
                  type="button"
                  onClick={onOneClickBackup}
                  className="w-full min-h-[44px] px-4 rounded-xl border border-[#047857]/40 dark:border-[#10B981]/40 text-[#047857] dark:text-[#10B981] font-bold inline-flex items-center justify-center gap-2 hover:bg-[#047857]/8"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>Backup Excel (4 abas fixas)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-[#0F172A] dark:text-[#F8FAFC] font-semibold inline-flex items-center justify-center gap-2 hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
                >
                  <Settings className="w-4 h-4" />
                  <span>Configurações de Planilha, Cartões & Usuários</span>
                </button>
              </div>
            </div>
          )}

          {/* SECTION 3: LOGS & AUDITORIA */}
          {section === 'logs' && (
            <div className="space-y-4 text-xs">
              {reopenHistory.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-bold text-[#B45309] dark:text-[#F59E0B]">
                    Reaberturas do ciclo {formatCompetenciaShort(selectedCompetencia)} (
                    {reopenHistory.length})
                  </h3>
                  <div className="space-y-1.5">
                    {reopenHistory.map((item, idx) => (
                      <div
                        key={`${item.reopenedAt}-${idx}`}
                        className="rounded-xl border border-[#B45309]/30 bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10 p-3 space-y-0.5"
                      >
                        <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                          {item.reason}
                        </p>
                        <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                          {formatDateTimeBR(item.reopenedAt)} · {item.reopenedBy}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Trilha de auditoria ({auditLogs.length})
                  </h3>
                  <span className="text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                    {APP_VERSION} · {APP_BUILD_TIME_BR}
                  </span>
                </div>

                {auditLogs.length === 0 ? (
                  <p className="text-[#475569] dark:text-[#94A3B8] py-6 text-center border border-dashed border-[#CBD5E1] dark:border-[#334155] rounded-xl">
                    Nenhuma ação registrada ainda no histórico local.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#E2E8F0] dark:border-[#243044] rounded-xl overflow-hidden">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="p-3 space-y-0.5 bg-white dark:bg-[#141B29]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#047857] dark:text-[#10B981] shrink-0" />
                            <span>{log.action}</span>
                          </span>
                          <span className="text-[10px] text-[#475569] dark:text-[#94A3B8] num-value shrink-0">
                            {formatDateTimeBR(log.timestamp)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                          {log.detail}
                        </p>
                        <p className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                          {log.userEmail}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>

      <PartnerClosingReportModal
        open={partnerReportOpen}
        db={db}
        competencia={selectedCompetencia}
        hideValues={hideValues}
        onCompareWithSheets={onCompareWithSheets}
        onClose={() => setPartnerReportOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}
