import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Database,
  FileSearch,
  Info,
  Landmark,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  INTER_TRANSFER_ORIGINS,
  PALETTE,
  type CashflowCheckpoint,
  type HistoricalCashViewMode,
  type HistoricalClosingSummary,
  type InterTransferEntry,
  type InterTransferOrigin,
  type InterTransferStatus,
  type LocalFinanceDB,
  type MainTab,
  type OfficialPaymentFilter,
  type ShoppbudTracker,
  type UserRole,
} from '../types/finance';
import {
  buildSelectableCycles,
  computeCycleZeuReconciliation,
  computeEvandroAdvancesForCompetencia,
  computeInterCashSummary,
  computeMonthTotals,
  computeNextCycleOperationalSummary,
  computePartnership7030Split,
  computeRestockCeilingSummary,
  computeZeuRecoverySplit,
  createCashflowCheckpoint,
  createInterTransferEntry,
  getCheckpointsForCompetencia,
  getCycleHistoricalFallback,
  isCycleCloseWindowOpen,
  isCycleLocked,
  PARTNERSHIP_START_COMPETENCIA,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompactBRL,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getTodayISO,
  parseBRL,
} from '../utils/format';
import type { ThemeMode } from '../hooks/useTheme';
import type { AuditDrawerSection } from './AuditDetailsDrawer';
import { BusinessAnalysisCard } from './BusinessAnalysisCard';
import { CycleNavigationBar } from './CycleNavigationBar';
import { FutureCashRadarCard } from './FutureCashRadarCard';
import { GlobalFinanceSearch } from './GlobalFinanceSearch';
import { HistoricalAnalyticsSection } from './HistoricalAnalyticsSection';
import {
  resolverConfigVisaoCiclo,
  sanitizarModoVisao,
} from '../utils/fechamentoGovernanca';

export type FluxoViewMode = 'balanco' | 'entradas';

interface FluxoCaixaTabProps {
  db: LocalFinanceDB;
  mode?: FluxoViewMode;
  effectiveRole: UserRole;
  currentUserEmail: string;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  theme: ThemeMode;
  hideValues: boolean;
  onAddCheckpoint: (checkpoint: CashflowCheckpoint) => void;
  onDeleteCheckpoint: (checkpointId: string) => void;
  onRequestAddInterTransfer: (entry: InterTransferEntry) => void;
  onUpdateInterTransfer: (entry: InterTransferEntry) => void;
  onConfirmInterTransfer: (transferId: string) => void;
  onRevertInterTransferToPending: (transferId: string) => void;
  onDeleteInterTransfer: (transferId: string) => void;
  onUpdateShoppbud: (tracker: ShoppbudTracker) => void;
  onNavigateTab: (tab: MainTab) => void;
  onNavigateToSearchResult?: (
    competencia: string,
    tab: MainTab,
    paymentFilter?: OfficialPaymentFilter
  ) => void;
  onOpenGlobalSearch?: () => void;
  onOpenAuditDrawer?: (section?: AuditDrawerSection) => void;
  onSaveHistoricalCycle?: (summary: HistoricalClosingSummary) => Promise<void> | void;
  onDeleteHistoricalCycle?: (ciclo: string) => Promise<void> | void;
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

export function FluxoCaixaTab({
  db,
  mode = 'balanco',
  effectiveRole,
  currentUserEmail,
  selectedCompetencia,
  onChangeCompetencia,
  theme,
  hideValues,
  onAddCheckpoint,
  onRequestAddInterTransfer,
  onUpdateInterTransfer,
  onConfirmInterTransfer,
  onRevertInterTransferToPending,
  onDeleteInterTransfer,
  onUpdateShoppbud,
  onNavigateTab,
  onNavigateToSearchResult,
  onOpenGlobalSearch,
  onOpenAuditDrawer,
  onSaveHistoricalCycle,
  onDeleteHistoricalCycle,
  onNotify,
}: FluxoCaixaTabProps) {
  const isMaster = effectiveRole === 'master';
  const colors = theme === 'dark' ? PALETTE.dark : PALETTE.light;
  const [inflowOriginFilter, setInflowOriginFilter] = useState<'todos' | InterTransferOrigin>(
    'todos'
  );
  const [inflowStatusFilter, setInflowStatusFilter] = useState<'todos' | 'confirmado' | 'pendente'>(
    'todos'
  );
  const [cashViewMode, setCashViewMode] = useState<HistoricalCashViewMode>('caixa_real');
  const visaoConfig = useMemo(
    () => resolverConfigVisaoCiclo(selectedCompetencia),
    [selectedCompetencia]
  );
  const isPreEvandroCycle = visaoConfig.mostrarToggleSemCrystian;
  const effectiveCashViewMode: HistoricalCashViewMode = isPreEvandroCycle
    ? sanitizarModoVisao(selectedCompetencia, cashViewMode)
    : 'caixa_real';

  useEffect(() => {
    if (!isPreEvandroCycle && cashViewMode !== 'caixa_real') {
      setCashViewMode('caixa_real');
    }
  }, [isPreEvandroCycle, cashViewMode]);

  const summary = useMemo(
    () => computeRestockCeilingSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const interSummary = useMemo(
    () => computeInterCashSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const zeuReconciliation = useMemo(
    () => computeCycleZeuReconciliation(db, selectedCompetencia, interSummary.zeuGrossToInter),
    [db, selectedCompetencia, interSummary.zeuGrossToInter]
  );

  // 3 Fixed Inline-Editable Entradas Slots: Shoppbud/PWA InHouse, PagBank, Zeu (Bruto)
  const formatSlotInput = (val: number) =>
    val > 0
      ? val.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : '';

  const [inlineShoppbudInput, setInlineShoppbudInput] = useState('');
  const [inlinePagbankInput, setInlinePagbankInput] = useState('');
  const [inlineZeuInput, setInlineZeuInput] = useState('');
  const [savedSlotFeedback, setSavedSlotFeedback] = useState<
    'shoppbud' | 'pagbank' | 'zeu' | null
  >(null);

  const shoppbudPlusPwaTotal = Number(
    (interSummary.shoppbudToInter + interSummary.pwaInhouseToInter).toFixed(2)
  );

  useEffect(() => {
    setInlineShoppbudInput(formatSlotInput(shoppbudPlusPwaTotal));
    setInlinePagbankInput(formatSlotInput(interSummary.pagbankToInter));
    setInlineZeuInput(formatSlotInput(interSummary.zeuGrossToInter));
  }, [
    selectedCompetencia,
    shoppbudPlusPwaTotal,
    interSummary.pagbankToInter,
    interSummary.zeuGrossToInter,
  ]);

  const handleSaveInlineEntranceSlot = (slot: 'shoppbud' | 'pagbank' | 'zeu') => {
    if (cycleLocked) {
      onNotify('Ciclo travado — reabra em Fechamento para editar Entradas.', 'warning');
      return;
    }
    const rawStr =
      slot === 'shoppbud'
        ? inlineShoppbudInput
        : slot === 'pagbank'
          ? inlinePagbankInput
          : inlineZeuInput;
    const parsedVal = Math.max(0, Number(parseBRL(rawStr).toFixed(2)));
    const currentTotal =
      slot === 'shoppbud'
        ? shoppbudPlusPwaTotal
        : slot === 'pagbank'
          ? interSummary.pagbankToInter
          : interSummary.zeuGrossToInter;

    if (Math.abs(parsedVal - currentTotal) <= 0.005) {
      if (slot === 'shoppbud') setInlineShoppbudInput(formatSlotInput(parsedVal));
      if (slot === 'pagbank') setInlinePagbankInput(formatSlotInput(parsedVal));
      if (slot === 'zeu') setInlineZeuInput(formatSlotInput(parsedVal));
      return;
    }

    const targetOrigin: InterTransferOrigin =
      slot === 'shoppbud'
        ? 'Shoppbud -> Inter'
        : slot === 'pagbank'
          ? 'PagBank -> Inter'
          : 'Zeu -> Inter';

    const existingSameOrigin = interSummary.confirmedTransfers.filter(
      (t) => t.origin === targetOrigin
    );
    const defaultDate = getTodayISO().startsWith(selectedCompetencia)
      ? getTodayISO()
      : `${selectedCompetencia}-01`;

    // For Shoppbud/PWA combined slot, subtract existing confirmed PWA transfers so combined total equals parsedVal
    const desiredTargetOriginTotal =
      slot === 'shoppbud'
        ? Number(Math.max(0, parsedVal - interSummary.pwaInhouseToInter).toFixed(2))
        : parsedVal;

    if (existingSameOrigin.length === 0) {
      if (desiredTargetOriginTotal > 0) {
        const entry = createInterTransferEntry({
          competencia: selectedCompetencia,
          date: defaultDate,
          origin: targetOrigin,
          grossAmount: desiredTargetOriginTotal,
          status: 'confirmada',
          note: 'Lançado inline em Entradas',
          createdBy: currentUserEmail,
        });
        onRequestAddInterTransfer(entry);
      }
    } else if (existingSameOrigin.length === 1) {
      const target = existingSameOrigin[0];
      if (desiredTargetOriginTotal <= 0) {
        onDeleteInterTransfer(target.id);
      } else {
        onUpdateInterTransfer({
          ...target,
          grossAmount: desiredTargetOriginTotal,
          status: 'confirmada',
        });
      }
    } else {
      const othersSum = existingSameOrigin
        .slice(0, -1)
        .reduce((sum, t) => sum + t.grossAmount, 0);
      const last = existingSameOrigin[existingSameOrigin.length - 1];
      const nextLastAmount = Number((desiredTargetOriginTotal - othersSum).toFixed(2));
      if (nextLastAmount > 0) {
        onUpdateInterTransfer({
          ...last,
          grossAmount: nextLastAmount,
          status: 'confirmada',
        });
      } else {
        const diff = Number((desiredTargetOriginTotal - (othersSum + last.grossAmount)).toFixed(2));
        if (Math.abs(diff) > 0.005) {
          onUpdateInterTransfer({
            ...last,
            grossAmount: Number(Math.max(0.01, desiredTargetOriginTotal).toFixed(2)),
            status: 'confirmada',
          });
        }
      }
    }

    setSavedSlotFeedback(slot);
    window.setTimeout(() => {
      setSavedSlotFeedback((prev) => (prev === slot ? null : prev));
    }, 1800);
  };

  const monthTotals = useMemo(
    () => computeMonthTotals(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const checkpoints = useMemo(
    () => getCheckpointsForCompetencia(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const historicalFallback = useMemo(
    () => (isMaster ? getCycleHistoricalFallback(db, selectedCompetencia) : null),
    [db, selectedCompetencia, isMaster]
  );

  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const closeWindowOpen = useMemo(
    () => isCycleCloseWindowOpen(selectedCompetencia),
    [selectedCompetencia]
  );

  const selectableCycles = useMemo(
    () => buildSelectableCycles(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const nextCycleOps = useMemo(
    () => computeNextCycleOperationalSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const evandroAdvances = useMemo(
    () => (isMaster ? computeEvandroAdvancesForCompetencia(db, selectedCompetencia) : 0),
    [db, selectedCompetencia, isMaster]
  );

  // Checkpoint Modal State (Master-only)
  const [cpModalOpen, setCpModalOpen] = useState(false);
  const [cpCompetencia, setCpCompetencia] = useState(selectedCompetencia);
  const [cpDate, setCpDate] = useState(getTodayISO());
  const [cpCycleMismatchConfirmed, setCpCycleMismatchConfirmed] = useState(false);
  const [grossInput, setGrossInput] = useState('');
  const [availInput, setAvailInput] = useState('');
  const [pagbankInput, setPagbankInput] = useState('');

  // Inter Transfer Modal State (Master-only: EXCLUSIVE for NEW entries)
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [trfDate, setTrfDate] = useState(getTodayISO());
  const [trfOrigin, setTrfOrigin] = useState<InterTransferOrigin>('PagBank -> Inter');
  const [trfAmount, setTrfAmount] = useState('');
  const [trfCompetencia, setTrfCompetencia] = useState(selectedCompetencia);
  const [trfStatus, setTrfStatus] = useState<InterTransferStatus>('pendente');
  const [trfCycleMismatchConfirmed, setTrfCycleMismatchConfirmed] = useState(false);
  const [trfNote, setTrfNote] = useState('');
  const [trfKeepOpen, setTrfKeepOpen] = useState(false);
  const trfAmountInputRef = useRef<HTMLInputElement | null>(null);
  const lastAutoTrfNoteRef = useRef('');

  // Dedicated Edit Modal State for existing Inter transfers (never re-submits as new)
  const [editingTransfer, setEditingTransfer] = useState<InterTransferEntry | null>(null);
  const [editTrfDate, setEditTrfDate] = useState(getTodayISO());
  const [editTrfOrigin, setEditTrfOrigin] = useState<InterTransferOrigin>('PagBank -> Inter');
  const [editTrfAmount, setEditTrfAmount] = useState('');
  const [editTrfCompetencia, setEditTrfCompetencia] = useState(selectedCompetencia);
  const [editTrfCycleMismatchConfirmed, setEditTrfCycleMismatchConfirmed] = useState(false);
  const [editTrfNote, setEditTrfNote] = useState('');

  // Manual Ceiling Editor (Master-only)
  const [editingCeiling, setEditingCeiling] = useState(false);
  const [manualCeilingInput, setManualCeilingInput] = useState('');
  const [safetyMarginInput, setSafetyMarginInput] = useState('10');
  const [showLagTooltip, setShowLagTooltip] = useState(false);

  const cpDateComp = /^\d{4}-\d{2}/.test(cpDate) ? cpDate.slice(0, 7) : '';
  const cpDateDiffersFromCycle = Boolean(cpDateComp && cpDateComp !== cpCompetencia);
  const cpTargetLocked = isCycleLocked(db, cpCompetencia);

  const trfDateComp = /^\d{4}-\d{2}/.test(trfDate) ? trfDate.slice(0, 7) : '';
  const trfDateDiffersFromCycle = Boolean(trfDateComp && trfDateComp !== trfCompetencia);
  const trfTargetLocked = isCycleLocked(db, trfCompetencia);

  const editTrfDateComp = /^\d{4}-\d{2}/.test(editTrfDate) ? editTrfDate.slice(0, 7) : '';
  const editTrfDateDiffersFromCycle = Boolean(
    editTrfDateComp && editTrfDateComp !== editTrfCompetencia
  );
  const editTrfTargetLocked =
    isCycleLocked(db, editTrfCompetencia) ||
    Boolean(editingTransfer && isCycleLocked(db, editingTransfer.competencia));

  const openCheckpointModal = () => {
    const latest = summary.latestCheckpoint;
    setCpCompetencia(selectedCompetencia);
    setCpDate(getTodayISO());
    setCpCycleMismatchConfirmed(false);
    setGrossInput(latest ? latest.grossSalesShoppbud.toFixed(2).replace('.', ',') : '');
    setAvailInput(latest ? latest.availableShoppbud.toFixed(2).replace('.', ',') : '');
    setPagbankInput(latest ? latest.pagbankBalance.toFixed(2).replace('.', ',') : '');
    setCpModalOpen(true);
  };

  const handleSaveCheckpoint = (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-\d{2}$/.test(cpCompetencia)) {
      onNotify('Selecione um ciclo de competência válido.', 'warning');
      return;
    }
    if (isCycleLocked(db, cpCompetencia)) {
      onNotify(
        `O ciclo ${formatCompetenciaLong(cpCompetencia)} está travado. Selecione outro ciclo ou destrave no Fechamento.`,
        'warning'
      );
      return;
    }
    if (cpDateDiffersFromCycle && !cpCycleMismatchConfirmed) {
      onNotify(
        'Confirme o aviso de que a data pertence a outro ciclo antes de salvar o checkpoint.',
        'warning'
      );
      return;
    }
    const gross = parseBRL(grossInput);
    const avail = parseBRL(availInput);
    const pagbank = parseBRL(pagbankInput);
    if (gross <= 0 && avail <= 0 && pagbank <= 0) {
      onNotify('Informe pelo menos um valor válido para registrar o checkpoint.', 'warning');
      return;
    }
    const today = getTodayISO();
    const recordedAt =
      cpDate && cpDate !== today ? `${cpDate}T12:00:00.000Z` : new Date().toISOString();
    const cp = createCashflowCheckpoint({
      competencia: cpCompetencia,
      grossSalesShoppbud: gross,
      availableShoppbud: avail,
      pagbankBalance: pagbank,
      recordedAt,
      recordedBy: currentUserEmail,
    });
    onAddCheckpoint(cp);
    setCpModalOpen(false);
    onNotify(
      `Checkpoint Shoppbud registrado no ciclo ${formatCompetenciaLong(cpCompetencia)}.`
    );
  };

  const buildAutoTransferDefaults = (origin: InterTransferOrigin, comp: string) => {
    const shortComp = formatCompetenciaShort(comp);
    const defaultDate =
      origin === 'Shoppbud -> Inter' || origin === 'PWA InHouse -> Inter'
        ? `${comp}-01`
        : getTodayISO().slice(0, 7) === comp
          ? getTodayISO()
          : `${comp}-10`;
    const defaultNote =
      origin === 'Shoppbud -> Inter'
        ? `Resgate Shoppbud (${shortComp})`
        : origin === 'PWA InHouse -> Inter'
          ? `Repasse PWA InHouse (${shortComp})`
          : origin === 'Zeu -> Inter'
            ? `Repasse Zeu (${shortComp})`
            : `Transferência PagBank (${shortComp})`;
    return { defaultDate, defaultNote };
  };

  const handleSelectTransferOrigin = (origin: InterTransferOrigin) => {
    setTrfOrigin(origin);
    setTrfCycleMismatchConfirmed(false);
    const { defaultDate, defaultNote } = buildAutoTransferDefaults(origin, trfCompetencia);
    setTrfDate(defaultDate);
    if (!trfNote.trim() || trfNote === lastAutoTrfNoteRef.current) {
      setTrfNote(defaultNote);
      lastAutoTrfNoteRef.current = defaultNote;
    }
    window.setTimeout(() => trfAmountInputRef.current?.focus(), 20);
  };

  const openNewTransferModal = (defaultOrigin: InterTransferOrigin = 'PagBank -> Inter') => {
    const { defaultDate, defaultNote } = buildAutoTransferDefaults(
      defaultOrigin,
      selectedCompetencia
    );
    setTrfOrigin(defaultOrigin);
    setTrfCompetencia(selectedCompetencia);
    setTrfStatus('pendente');
    setTrfCycleMismatchConfirmed(false);
    setTrfDate(defaultDate);
    setTrfAmount('');
    setTrfNote(defaultNote);
    lastAutoTrfNoteRef.current = defaultNote;
    setTransferModalOpen(true);
    window.setTimeout(() => trfAmountInputRef.current?.focus(), 50);
  };

  const openEditTransferModal = (entry: InterTransferEntry) => {
    if (isCycleLocked(db, entry.competencia)) {
      onNotify(
        `O ciclo ${formatCompetenciaLong(entry.competencia)} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo) antes de editar.`,
        'warning'
      );
      return;
    }
    setEditingTransfer(entry);
    setEditTrfOrigin(entry.origin);
    setEditTrfCompetencia(entry.competencia);
    setEditTrfDate(entry.date);
    setEditTrfCycleMismatchConfirmed(false);
    setEditTrfAmount(entry.grossAmount.toFixed(2).replace('.', ','));
    setEditTrfNote(entry.note || '');
  };

  const handleSubmitNewTransfer = (e: FormEvent) => {
    e.preventDefault();
    const amount = parseBRL(trfAmount);
    if (amount <= 0) {
      onNotify('Informe um valor bruto maior que zero.', 'warning');
      return;
    }
    if (!/^\d{4}-\d{2}$/.test(trfCompetencia)) {
      onNotify('Informe um ciclo de competência válido (AAAA-MM).', 'warning');
      return;
    }
    if (isCycleLocked(db, trfCompetencia)) {
      onNotify(
        `O ciclo ${formatCompetenciaLong(trfCompetencia)} está travado. Selecione outro ciclo ou destrave no Fechamento.`,
        'warning'
      );
      return;
    }
    if (trfDateDiffersFromCycle && !trfCycleMismatchConfirmed) {
      onNotify(
        'Confirme o aviso de que a data pertence a outro ciclo antes de salvar a entrada.',
        'warning'
      );
      return;
    }
    const entry = createInterTransferEntry({
      competencia: trfCompetencia,
      date: trfDate,
      origin: trfOrigin,
      grossAmount: amount,
      status: trfStatus,
      note: trfNote,
      createdBy: currentUserEmail,
    });

    onRequestAddInterTransfer(entry);

    if (trfKeepOpen) {
      setTrfAmount('');
      window.setTimeout(() => trfAmountInputRef.current?.focus(), 30);
    } else {
      setTransferModalOpen(false);
    }
  };

  const handleSubmitEditTransfer = (e: FormEvent) => {
    e.preventDefault();
    if (!editingTransfer) return;
    const amount = parseBRL(editTrfAmount);
    if (amount <= 0) {
      onNotify('Informe um valor bruto maior que zero.', 'warning');
      return;
    }
    if (!/^\d{4}-\d{2}$/.test(editTrfCompetencia)) {
      onNotify('Informe um ciclo de competência válido (AAAA-MM).', 'warning');
      return;
    }
    if (
      isCycleLocked(db, editTrfCompetencia) ||
      isCycleLocked(db, editingTransfer.competencia)
    ) {
      onNotify(
        'Não é possível editar transferências envolvendo um ciclo fechado. Reabra com motivo no Fechamento.',
        'warning'
      );
      return;
    }
    if (editTrfDateDiffersFromCycle && !editTrfCycleMismatchConfirmed) {
      onNotify(
        'Confirme o aviso de que a data pertence a outro ciclo antes de salvar as alterações.',
        'warning'
      );
      return;
    }
    const updated = createInterTransferEntry({
      id: editingTransfer.id,
      competencia: editTrfCompetencia,
      date: editTrfDate,
      origin: editTrfOrigin,
      grossAmount: amount,
      status: editingTransfer.status === 'pendente' ? 'pendente' : 'confirmada',
      confirmedAt: editingTransfer.confirmedAt,
      confirmedBy: editingTransfer.confirmedBy,
      note: editTrfNote,
      createdBy: editingTransfer.createdBy || currentUserEmail,
    });

    setEditingTransfer(null);
    onUpdateInterTransfer(updated);
  };

  const openCeilingEditor = () => {
    const existing = db.shoppbudByMonth?.[selectedCompetencia];
    setManualCeilingInput(
      existing?.manualBudgetLimit !== null && existing?.manualBudgetLimit !== undefined
        ? existing.manualBudgetLimit.toFixed(2).replace('.', ',')
        : ''
    );
    setSafetyMarginInput(String(existing?.safetyMarginPct ?? 10));
    setEditingCeiling(true);
  };

  const handleSaveCeiling = (e: FormEvent) => {
    e.preventDefault();
    const existing = db.shoppbudByMonth?.[selectedCompetencia];
    const manualVal = manualCeilingInput.trim() === '' ? null : parseBRL(manualCeilingInput);
    const marginVal = Math.max(0, Math.min(50, parseBRL(safetyMarginInput) || 10));
    onUpdateShoppbud({
      competencia: selectedCompetencia,
      accumulatedSales:
        existing?.accumulatedSales || summary.latestCheckpoint?.grossSalesShoppbud || 0,
      updatedUntilDay: existing?.updatedUntilDay || new Date().getDate(),
      manualBudgetLimit: manualVal,
      safetyMarginPct: marginVal,
      updatedAt: new Date().toISOString(),
    });
    setEditingCeiling(false);
    onNotify(
      manualVal !== null
        ? 'Teto manual de Compras de Reposição atualizado.'
        : 'Teto automático de Compras de Reposição reativado.'
    );
  };

  const progressWidthPct = summary.hasActiveCeiling
    ? Math.min(100, Math.max(0, summary.percentUsed))
    : 0;
  const progressBarClass = !summary.hasActiveCeiling
    ? 'bg-[#94A3B8] dark:bg-[#475569]'
    : summary.isExceeded
      ? 'bg-[#B91C1C] dark:bg-[#EF4444]'
      : summary.isWarning80
        ? 'bg-[#B45309] dark:bg-[#F59E0B]'
        : 'bg-[#047857] dark:bg-[#10B981]';

  // Preview values inside checkpoint modal (PURE Shoppbud retention: never mixes PagBank/Zeu!)
  const previewGross = parseBRL(grossInput);
  const previewAvail = parseBRL(availInput);
  const previewPagbank = parseBRL(pagbankInput);
  const previewNetCombined = Number((previewAvail + previewPagbank).toFixed(2));
  const previewShoppbudRetBRL = Number(Math.max(0, previewGross - previewAvail).toFixed(2));
  const previewShoppbudRetPct =
    previewGross > 0 ? Number(((1 - previewAvail / previewGross) * 100).toFixed(2)) : 0;

  // Live Zeu 50/20/30 preview inside transfer modal
  const previewTrfAmount = parseBRL(trfAmount);
  const previewZeuSplit = computeZeuRecoverySplit(previewTrfAmount);

  // ============================================================================
  // USUÁRIO (OPERACIONAL / EVANDRO) — VISÃO SIMPLIFICADA E ESTRITAMENTE RESTRITA
  // Nunca exibir faturamento bruto, margem, retenção, entradas Inter, lucro ou 70/30!
  // ============================================================================
  if (!isMaster) {
    const userChartData = [
      {
        name: 'Teto Ativo',
        valor: summary.tetoAtivo,
        fill: colors.accent,
      },
      {
        name: 'Consumido',
        valor: summary.consumidoReposicao,
        fill: !summary.hasActiveCeiling
          ? colors.muted
          : summary.isExceeded
            ? colors.negative
            : summary.isWarning80
              ? colors.warning
              : colors.positive,
      },
    ];

    return (
      <div className="space-y-4">
        {/* Month selector */}
        <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl px-3 py-2.5">
          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, -1))}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Mês anterior"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="text-center">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
              Teto de Reposição
            </p>
            <p className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {formatCompetenciaLong(selectedCompetencia)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChangeCompetencia(addMonthsToCompetencia(selectedCompetencia, 1))}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Próximo mês"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        {/* Main Teto de Compras de Reposição Card (ONLY allowed info for Usuário) */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Disponível para Compras de Reposição
              </p>
              {summary.hasActiveCeiling ? (
                <p
                  className={`text-3xl font-extrabold num-value mt-1 ${
                    summary.disponivelReposicao < 0
                      ? 'text-[#B91C1C] dark:text-[#EF4444]'
                      : 'text-[#047857] dark:text-[#10B981]'
                  }`}
                >
                  {formatMoney(summary.disponivelReposicao, hideValues)}
                </p>
              ) : (
                <div className="mt-1.5 space-y-1">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F1F5F9] dark:bg-[#1E293B] border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1]">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>Aguardando teto do Master</span>
                  </span>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                    Você já pode lançar suas compras normalmente nos cartões; o saldo disponível
                    aparecerá assim que o Master definir o teto do mês.
                  </p>
                </div>
              )}
            </div>
            {summary.hasActiveCeiling && (
              <span
                className={`text-xs font-bold num-value ${
                  summary.isExceeded
                    ? 'text-[#B91C1C] dark:text-[#EF4444]'
                    : summary.isWarning80
                      ? 'text-[#B45309] dark:text-[#F59E0B]'
                      : 'text-[#047857] dark:text-[#10B981]'
                }`}
              >
                {summary.percentUsed}% usado
              </span>
            )}
          </div>

          {summary.hasActiveCeiling && (
            <div className="w-full h-3 rounded-full bg-[#E2E8F0] dark:bg-[#243044] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${progressBarClass}`}
                style={{ width: `${progressWidthPct}%` }}
              />
            </div>
          )}

          {summary.hasActiveCeiling && summary.isWarning80 && (
            <div
              className={`p-3 rounded-xl flex items-start gap-2.5 text-xs font-semibold ${
                summary.isExceeded
                  ? 'bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5]'
                  : 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]'
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {summary.isExceeded
                  ? 'Atenção: o Teto de Compras de Reposição foi atingido ou ultrapassado neste ciclo.'
                  : 'Alerta: mais de 80% do Teto de Compras de Reposição já foi utilizado.'}
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
            <div>
              <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Já usado em reposição
              </p>
              <p className="text-xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(summary.consumidoReposicao, hideValues)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Teto ativo do mês
              </p>
              {summary.hasActiveCeiling ? (
                <p className="text-xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                  {formatMoney(summary.tetoAtivo, hideValues)}
                </p>
              ) : (
                <p className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8] mt-1.5">
                  Aguardando teto do Master
                </p>
              )}
            </div>
          </div>

          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
            Somente compras classificadas em <strong>Compras de Reposição</strong> abatem deste
            teto.
          </p>
        </section>

        {/* Card Operacional: Compromissos do Próximo Ciclo (SOMENTE 2 totais agregados + Margem estimada) */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Compromissos do Próximo Ciclo
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Previsão agregada para {formatCompetenciaLong(nextCycleOps.nextCompetencia)}
              </p>
            </div>
            <CalendarClock className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
              <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Parcelas futuras dos cartões
              </p>
              <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(nextCycleOps.futureCardInstallmentsTotal, hideValues)}
              </p>
              <p className="text-[10px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                {nextCycleOps.futureCardInstallmentsCount} parcela(s) de compras em Nx
              </p>
            </div>

            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
              <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                Recorrentes mensais previstos
              </p>
              <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {formatMoney(nextCycleOps.nextCycleRecurringTotal, hideValues)}
              </p>
              <p className="text-[10px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                Total previsto de Boletos e Pix
              </p>
            </div>
          </div>

          <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
              Margem estimada para compra
            </span>
            {summary.hasActiveCeiling ? (
              <strong
                className={`text-sm font-extrabold num-value ${
                  summary.disponivelReposicao < 0
                    ? 'text-[#B91C1C] dark:text-[#EF4444]'
                    : 'text-[#047857] dark:text-[#10B981]'
                }`}
              >
                {formatMoney(summary.disponivelReposicao, hideValues)}
              </strong>
            ) : (
              <span className="text-xs font-bold text-[#475569] dark:text-[#94A3B8]">
                Aguardando definição do Master
              </span>
            )}
          </div>
        </section>

        {/* Simple Teto vs Consumido Chart */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Teto vs. Consumido ({formatCompetenciaShort(selectedCompetencia)})
          </h2>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={userChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: colors.muted, fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: colors.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => (hideValues ? '•••' : formatCompactBRL(v))}
                />
                <Tooltip
                  formatter={(v) => formatMoney(Number(v ?? 0), hideValues)}
                  contentStyle={{
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderRadius: 12,
                    color: colors.text,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="valor" radius={[8, 8, 0, 0]} maxBarSize={64}>
                  {userChartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Primary Action CTA for Evandro */}
        <button
          type="button"
          onClick={() => onNavigateTab('compras_custos')}
          className="w-full min-h-[52px] px-5 rounded-2xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-colors"
        >
          <CreditCard className="w-5 h-5" />
          <span>Lançar compra no cartão</span>
        </button>
      </div>
    );
  }

  // ============================================================================
  // MASTER VIEW — BALANÇO (mode === 'balanco') | ENTRADAS (mode === 'entradas')
  // ============================================================================
  const savedClosing = db.monthlyClosings[selectedCompetencia];
  const isHistoricalFallback = Boolean(
    historicalFallback?.isHistoricalConsolidatedFallback && historicalFallback.record
  );
  const histRec = isHistoricalFallback ? historicalFallback!.record! : null;

  const displayEntradasInter = histRec
    ? histRec.totalEntradasInter
    : interSummary.interTotalAvailable;
  const displayCompromissos = histRec ? histRec.totalCompromissos : monthTotals.totalContasPagar;
  const displayPagoNoCiclo = histRec ? histRec.pagoNoCiclo : monthTotals.totalPago;
  const displayPendenteNoCiclo = histRec ? histRec.pendenteNoCiclo : monthTotals.faltaPagar;
  const displayGrossSales = histRec
    ? histRec.vendaBrutaRefMesAnt
    : interSummary.grossSalesShoppbud;
  const displayRetentionPct = histRec
    ? histRec.retencaoShoppbudPct
    : interSummary.shoppbudRetentionPct;

  const liveNetResult = Number(
    (interSummary.interTotalAvailable - monthTotals.totalContasPagar).toFixed(2)
  );
  const effectiveNetResult = histRec
    ? histRec.liquidoTotal
    : savedClosing && cycleLocked
      ? savedClosing.netProfit
      : liveNetResult;
  const currentCycleRetiradaCrystian = Number(
    Math.max(
      0,
      db.historicoFechamento?.[selectedCompetencia]?.retiradaInvestimentoCrystian || 0
    ).toFixed(2)
  );
  const operacionalLimpoNetResult = Number(
    (effectiveNetResult + currentCycleRetiradaCrystian).toFixed(2)
  );
  const displayedNetResult =
    effectiveCashViewMode === 'operacional_limpa' ? operacionalLimpoNetResult : effectiveNetResult;
  // 70/30 distribution ALWAYS stays strictly based on real Liquido_Total (never altered by Crystian)
  const effectiveSplit = computePartnership7030Split(selectedCompetencia, effectiveNetResult);
  const effectiveMaster70 = effectiveSplit.retidoLoja70;
  const effectiveEvandro30 = effectiveSplit.repasseEvandro30;
  const effectiveEvandroAdvances = histRec ? histRec.adiantamentosEvandro : evandroAdvances;
  const evandroBalanceAfterAdvances = Number(
    (effectiveEvandro30 - effectiveEvandroAdvances).toFixed(2)
  );
  const hasProfitDistribution = effectiveNetResult > 0 && (effectiveMaster70 > 0 || effectiveEvandro30 > 0);

  const chart1Data = [
    {
      name: histRec ? 'Entradas Inter' : 'Caixa Ciclo',
      valor: histRec ? displayEntradasInter : summary.totalLiquidoCiclo,
      fill: colors.accent,
    },
    {
      name: 'Compromissos',
      valor: histRec ? displayCompromissos : summary.totalParcelasBoletosFixos,
      fill: colors.fixos,
    },
    {
      name: histRec ? 'Venda Bruta' : 'Teto Rep.',
      valor: histRec ? displayGrossSales : summary.tetoAtivo,
      fill: colors.evandro,
    },
    {
      name: histRec
        ? effectiveCashViewMode === 'operacional_limpa'
          ? 'Líq. Oper.'
          : 'Líquido'
        : 'Consumido',
      valor: histRec ? Math.max(0, displayedNetResult) : summary.consumidoReposicao,
      fill: histRec
        ? displayedNetResult >= 0
          ? colors.positive
          : colors.negative
        : !summary.hasActiveCeiling
          ? colors.muted
          : summary.isExceeded
            ? colors.negative
            : summary.isWarning80
              ? colors.warning
              : colors.positive,
    },
  ];

  const chart2LeftVal = histRec ? displayCompromissos : summary.faltaPagarNoCiclo;
  const chart2RightVal = histRec ? displayEntradasInter : summary.caixaDisponivelReceber;
  const coverageGap = Number((chart2RightVal - chart2LeftVal).toFixed(2));

  // Horizontal 100% stacked bar breakdown (eliminates disproportionate vertical bar scale)
  const coveragePaidVal = histRec
    ? Math.max(0, Math.min(displayCompromissos, displayEntradasInter))
    : Math.max(0, summary.totalParcelasBoletosFixos - summary.faltaPagarNoCiclo);
  const coverageOpenVal = histRec
    ? Math.max(0, displayCompromissos - coveragePaidVal)
    : Math.max(0, summary.faltaPagarNoCiclo);
  const coverageSurplusVal = Math.max(0, displayEntradasInter - displayCompromissos);
  const coverageDeficitVal = Math.max(0, displayCompromissos - displayEntradasInter);
  const coverageBaseTotal = Math.max(
    0.01,
    coveragePaidVal + coverageOpenVal + coverageSurplusVal
  );
  const coveragePaidPct = Number(((coveragePaidVal / coverageBaseTotal) * 100).toFixed(1));
  const coverageOpenPct = Number(((coverageOpenVal / coverageBaseTotal) * 100).toFixed(1));
  const coverageSurplusPct = Number(
    Math.max(0, 100 - coveragePaidPct - coverageOpenPct).toFixed(1)
  );

  const handleOpenCheckpoint = () => {
    if (onOpenAuditDrawer) {
      onOpenAuditDrawer('checkpoint');
    } else {
      openCheckpointModal();
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Month Navigation + Year/Month/Full History + Context Actions */}
      <div className="flex flex-col gap-3 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {mode === 'entradas' ? 'Entradas' : 'Balanço'} ·{' '}
                {formatCompetenciaLong(selectedCompetencia)}
              </h1>
              {isHistoricalFallback && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#E0E7FF] dark:bg-[#4338CA]/30 text-[#3730A3] dark:text-[#A5B4FC] text-[10px] font-bold">
                  <Database className="w-3 h-3" />
                  Histórico/Consolidado
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                  cycleLocked
                    ? 'text-[#047857] dark:text-[#10B981]'
                    : 'text-[#0057B8] dark:text-[#3B82F6]'
                }`}
              >
                {cycleLocked && <Lock className="w-3.5 h-3.5" />}
                {histRec?.status || (cycleLocked ? 'Fechado' : 'Aberto')}
              </span>
            </div>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              {isHistoricalFallback
                ? 'Modo Histórico/Consolidado (Historico_Fechamento) · visualização somente leitura'
                : mode === 'entradas'
                  ? `${interSummary.confirmedTransfers.length} confirmada(s)${
                      interSummary.pendingCount > 0
                        ? ` · ${interSummary.pendingCount} pendente(s) de conferência`
                        : ' · regime de caixa Banco Inter'
                    }`
                  : summary.latestCheckpoint
                    ? `Checkpoint ref. ${formatDateTimeBR(summary.latestCheckpoint.recordedAt)} · caixa separado no Inter`
                    : 'Visão consolidada do ciclo · caixa Inter separado da competência Shoppbud'}
            </p>
          </div>

          <CycleNavigationBar
            db={db}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={onChangeCompetencia}
            hideValues={hideValues}
            isMaster={isMaster}
            cashViewMode={effectiveCashViewMode}
            onChangeCashViewMode={setCashViewMode}
            onSaveHistoricalCycle={onSaveHistoricalCycle}
            onDeleteHistoricalCycle={onDeleteHistoricalCycle}
            onOpenGlobalSearch={onOpenGlobalSearch}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
          {mode === 'balanco' ? (
            isPreEvandroCycle ? (
              <div
                role="tablist"
                aria-label="Modo de exibição do caixa"
                className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveCashViewMode === 'caixa_real'}
                  onClick={() => setCashViewMode('caixa_real')}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors ${
                    effectiveCashViewMode === 'caixa_real'
                      ? 'bg-[#0057B8] text-white'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  Caixa Real
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveCashViewMode === 'operacional_limpa'}
                  onClick={() => setCashViewMode('operacional_limpa')}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors ${
                    effectiveCashViewMode === 'operacional_limpa'
                      ? 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17]'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  {visaoConfig.labelAlternativo}
                </button>
              </div>
            ) : (
              <span className="inline-flex items-center px-3 py-1.5 rounded-lg bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA] text-xs font-bold">
                Caixa Real
              </span>
            )
          ) : (
            <span />
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
          {mode === 'entradas' ? (
            <button
              type="button"
              disabled={cycleLocked}
              onClick={() => openNewTransferModal('PagBank -> Inter')}
              className="flex-1 sm:flex-initial min-h-[44px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Nova Entrada</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleOpenCheckpoint}
                className="flex-1 sm:flex-initial min-h-[44px] px-3.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <FileSearch className="w-4 h-4 shrink-0 text-[#0057B8] dark:text-[#3B82F6]" />
                <span>Detalhes / Auditoria</span>
              </button>
              {closeWindowOpen && !cycleLocked && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('fechamento')}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] dark:hover:bg-[#059669] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5 transition-colors shrink-0 whitespace-nowrap"
                  title="Fechar ciclo e emitir Prestação de Contas"
                >
                  <CalendarClock className="w-4 h-4 shrink-0" />
                  <span>Fechar ciclo</span>
                </button>
              )}
            </>
          )}
          </div>
        </div>
      </div>

      {/* Closed-cycle lock notice */}
      {cycleLocked && (
        <div className="rounded-2xl p-3.5 border border-[#B45309]/40 dark:border-[#F59E0B]/40 bg-[#FEF3C7]/80 dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309] dark:text-[#F59E0B]" />
            <div>
              <p className="font-bold">
                Ciclo {formatCompetenciaLong(selectedCompetencia)} fechado (somente leitura)
              </p>
              <p className="opacity-90">
                Para editar lançamentos, acesse Fechamento e utilize{' '}
                <strong>"Reabrir para ajuste"</strong> registrando o motivo.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('fechamento')}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#B45309] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] text-xs font-bold shrink-0 whitespace-nowrap"
          >
            Ir para Fechamento
          </button>
        </div>
      )}

      {/* ======================================================================== */}
      {/* ABA 2: ENTRADAS (PWA InHouse dia 01, Shoppbud, PagBank, Zeu 50/20/30)    */}
      {/* ======================================================================== */}
      {mode === 'entradas' && (() => {
        const inflowChartData = [
          {
            name: 'PWA InHouse',
            valor: interSummary.pwaInhouseToInter,
            fill: '#7C3AED',
          },
          {
            name: 'Shoppbud',
            valor: interSummary.shoppbudToInter,
            fill: colors.positive,
          },
          {
            name: 'PagBank',
            valor: interSummary.pagbankToInter,
            fill: colors.accent,
          },
          {
            name: 'Zeu (Bruto)',
            valor: interSummary.zeuGrossToInter,
            fill: colors.evandro,
          },
        ].filter((row) => row.valor > 0 || row.name !== 'PWA InHouse');
        const filteredPending =
          inflowOriginFilter === 'todos'
            ? interSummary.pendingTransfers
            : interSummary.pendingTransfers.filter((t) => t.origin === inflowOriginFilter);
        const filteredConfirmed =
          inflowOriginFilter === 'todos'
            ? interSummary.confirmedTransfers
            : interSummary.confirmedTransfers.filter((t) => t.origin === inflowOriginFilter);

        return (
          <div className="space-y-4">
            {/* 3 Espaços Fixos Editáveis Inline (Shoppbud/PWA InHouse, PagBank, Zeu Bruto) */}
            <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                    <Landmark className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
                    <span>
                      Entradas em 3 Canais Fixos ({formatCompetenciaShort(selectedCompetencia)})
                    </span>
                  </h2>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                    {cycleLocked
                      ? 'Ciclo travado — edição direta bloqueada. Reabra em Fechamento para alterar.'
                      : 'Edite diretamente em qualquer espaço e pressione Enter para salvar mantendo o foco.'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                    Total 100% Bruto: {formatMoney(interSummary.interTotalAvailable, hideValues)}
                  </span>
                  {cycleLocked && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#B45309] dark:text-[#FCD34D]">
                      <Lock className="w-3.5 h-3.5" />
                      Travado
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Slot 1: Shoppbud / PWA InHouse -> Inter */}
                <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="inline-entrada-shoppbud"
                      className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                    >
                      1. Shoppbud / PWA InHouse → Inter
                    </label>
                    {savedSlotFeedback === 'shoppbud' && (
                      <span className="text-[10px] font-bold text-[#047857] dark:text-[#34D399]">
                        Salvo ✓
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#64748B]">
                      R$
                    </span>
                    <input
                      id="inline-entrada-shoppbud"
                      type="text"
                      inputMode="decimal"
                      disabled={cycleLocked}
                      value={inlineShoppbudInput}
                      onChange={(e) => setInlineShoppbudInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSaveInlineEntranceSlot('shoppbud');
                        }
                      }}
                      onBlur={() => handleSaveInlineEntranceSlot('shoppbud')}
                      placeholder="0,00"
                      className="w-full min-h-[42px] pl-9 pr-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#047857] dark:focus:border-[#10B981] focus:outline-none text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                    Shoppbud {formatMoney(interSummary.shoppbudToInter, hideValues)}
                    {interSummary.pwaInhouseToInter > 0
                      ? ` · PWA ${formatMoney(interSummary.pwaInhouseToInter, hideValues)}`
                      : ' · Enter salva'}
                  </p>
                </div>

                {/* Slot 2: PagBank -> Inter */}
                <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="inline-entrada-pagbank"
                      className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                    >
                      2. PagBank → Inter
                    </label>
                    {savedSlotFeedback === 'pagbank' && (
                      <span className="text-[10px] font-bold text-[#047857] dark:text-[#34D399]">
                        Salvo ✓
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#64748B]">
                      R$
                    </span>
                    <input
                      id="inline-entrada-pagbank"
                      type="text"
                      inputMode="decimal"
                      disabled={cycleLocked}
                      value={inlinePagbankInput}
                      onChange={(e) => setInlinePagbankInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSaveInlineEntranceSlot('pagbank');
                        }
                      }}
                      onBlur={() => handleSaveInlineEntranceSlot('pagbank')}
                      placeholder="0,00"
                      className="w-full min-h-[42px] pl-9 pr-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#0057B8] dark:focus:border-[#3B82F6] focus:outline-none text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                    Confirmado no Inter · Enter salva mantendo foco
                  </p>
                </div>

                {/* Slot 3: Zeu -> Inter (Bruto) */}
                <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="inline-entrada-zeu"
                      className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                    >
                      3. Zeu → Inter (Bruto)
                    </label>
                    {savedSlotFeedback === 'zeu' && (
                      <span className="text-[10px] font-bold text-[#047857] dark:text-[#34D399]">
                        Salvo ✓
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#64748B]">
                      R$
                    </span>
                    <input
                      id="inline-entrada-zeu"
                      type="text"
                      inputMode="decimal"
                      disabled={cycleLocked}
                      value={inlineZeuInput}
                      onChange={(e) => setInlineZeuInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSaveInlineEntranceSlot('zeu');
                        }
                      }}
                      onBlur={() => handleSaveInlineEntranceSlot('zeu')}
                      placeholder="0,00"
                      className="w-full min-h-[42px] pl-9 pr-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#334155] focus:border-[#0057B8] dark:focus:border-[#3B82F6] focus:outline-none text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                    Ref. 50% {formatMoney(interSummary.zeuRestock50, hideValues)} · 20%{' '}
                    {formatMoney(interSummary.zeuCommission20, hideValues)} · 30%{' '}
                    {formatMoney(interSummary.zeuSurplus30, hideValues)}
                  </p>
                </div>
              </div>

              {/* Badge de divergência Zeu quando realizado em Saídas difere da sugestão 20% (overrideManual) */}
              {(zeuReconciliation.hasManualOverrideDivergence ||
                (zeuReconciliation.confirmedCommissionAmount > 0 &&
                  Math.abs(zeuReconciliation.commissionDivergenceBRL) > 0.01)) && (
                <div className="rounded-xl border border-[#B45309]/40 dark:border-[#F59E0B]/40 bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/12 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309] dark:text-[#F59E0B]" />
                    <span>
                      <strong>
                        Divergência Zeu (Saídas × Entradas
                        {zeuReconciliation.hasManualOverride ? ' · overrideManual' : ''}):
                      </strong>{' '}
                      Comissão realizada em Saídas é{' '}
                      <strong className="num-value">
                        {formatMoney(zeuReconciliation.confirmedCommissionAmount, hideValues)}
                      </strong>{' '}
                      vs. sugestão 20% de{' '}
                      <strong className="num-value">
                        {formatMoney(zeuReconciliation.suggestedCommission20, hideValues)}
                      </strong>{' '}
                      (dif.{' '}
                      <strong className="num-value">
                        {formatMoney(zeuReconciliation.commissionDivergenceBRL, hideValues)}
                      </strong>
                      ). O valor manual em Saídas foi preservado.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('compras_custos')}
                    className="text-[11px] font-bold underline shrink-0"
                  >
                    Conferir em Saídas
                  </button>
                </div>
              )}
            </section>

            {/* Composition KPIs + Origin Chart */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <section className="lg:col-span-5 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                    <ArrowDownLeft className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
                    <span>Soma das Entradas ({formatCompetenciaShort(selectedCompetencia)})</span>
                  </h2>
                  {!cycleLocked && (
                    <button
                      type="button"
                      onClick={() => openNewTransferModal('Zeu -> Inter')}
                      className="text-xs font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                    >
                      + Nova entrada
                    </button>
                  )}
                </div>

                <div className="rounded-xl bg-[#047857]/8 dark:bg-[#10B981]/12 border border-[#047857]/25 dark:border-[#10B981]/30 p-3">
                  <p className="text-[11px] font-semibold text-[#047857] dark:text-[#10B981]">
                    Total bruto confirmado no caixa (100% canais)
                  </p>
                  <p className="text-2xl font-extrabold num-value text-[#047857] dark:text-[#10B981] mt-0.5">
                    {formatMoney(interSummary.interTotalAvailable, hideValues)}
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                    Bruto depositado: {formatMoney(interSummary.interGrossDeposited, hideValues)} ·{' '}
                    {interSummary.confirmedTransfers.length} confirmada(s)
                    {interSummary.pendingCount > 0
                      ? ` · ${interSummary.pendingCount} pendente(s) (${formatMoney(interSummary.pendingTotalGross, hideValues)})`
                      : ''}
                  </p>
                </div>

                <div className="space-y-2 text-xs">
                  {interSummary.pwaInhouseToInter > 0 && (
                    <div className="flex items-center justify-between py-1.5 border-b border-[#E2E8F0] dark:border-[#243044]">
                      <span className="text-[#475569] dark:text-[#94A3B8]">
                        PWA InHouse (dia 01) → Inter
                      </span>
                      <strong className="num-value text-[#7C3AED] dark:text-[#A78BFA]">
                        {formatMoney(interSummary.pwaInhouseToInter, hideValues)}
                      </strong>
                    </div>
                  )}
                  <div className="flex items-center justify-between py-1.5 border-b border-[#E2E8F0] dark:border-[#243044]">
                    <span className="text-[#475569] dark:text-[#94A3B8]">PagBank → Inter</span>
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(interSummary.pagbankToInter, hideValues)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-[#E2E8F0] dark:border-[#243044]">
                    <span className="text-[#475569] dark:text-[#94A3B8]">Shoppbud → Inter</span>
                    <strong className="num-value text-[#047857] dark:text-[#10B981]">
                      {formatMoney(interSummary.shoppbudToInter, hideValues)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-[#475569] dark:text-[#94A3B8]">
                      Zeu → Inter (Bruto · {interSummary.confirmedTransfers.filter((t) => t.origin === 'Zeu -> Inter').length} repasse(s))
                    </span>
                    <strong className="num-value text-[#0057B8] dark:text-[#3B82F6]">
                      {formatMoney(interSummary.zeuGrossToInter, hideValues)}
                    </strong>
                  </div>
                  {interSummary.zeuGrossToInter > 0 && (
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17] p-2">
                      Referência Zeu — 50% Reposição:{' '}
                      <strong>{formatMoney(interSummary.zeuRestock50, hideValues)}</strong> · 20%
                      Comissão (sug.):{' '}
                      <strong>{formatMoney(interSummary.zeuCommission20, hideValues)}</strong> · 30%
                      Saldo: <strong>{formatMoney(interSummary.zeuSurplus30, hideValues)}</strong>
                    </p>
                  )}
                </div>
              </section>

              <section className="lg:col-span-7 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
                <div>
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Composição das Entradas por Origem
                  </h2>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                    Somatório automático das transferências confirmadas em{' '}
                    {formatCompetenciaLong(selectedCompetencia)}
                  </p>
                </div>
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={inflowChartData}
                      margin={{ top: 10, right: 12, left: 8, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                      <XAxis
                        dataKey="name"
                        tick={{ fill: colors.muted, fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        width={62}
                        tickMargin={6}
                        tick={{ fill: colors.muted, fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v: number) => (hideValues ? '•••' : formatCompactBRL(v))}
                      />
                      <Tooltip
                        formatter={(v) => formatMoney(Number(v ?? 0), hideValues)}
                        contentStyle={{
                          backgroundColor: colors.card,
                          borderColor: colors.border,
                          borderRadius: 12,
                          color: colors.text,
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="valor" radius={[8, 8, 0, 0]} maxBarSize={64}>
                        {inflowChartData.map((entry) => (
                          <Cell key={entry.name} fill={entry.fill} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>
            </div>

            {/* Filter by Status & Origin + Unified Transfer List */}
            <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3.5">
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {/* Status Filter */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'todos', label: 'Todos status' },
                        {
                          id: 'confirmado',
                          label: `Confirmados (${interSummary.confirmedTransfers.length})`,
                        },
                        {
                          id: 'pendente',
                          label: `Pendentes (${interSummary.pendingCount})`,
                        },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setInflowStatusFilter(st.id)}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                          inflowStatusFilter === st.id
                            ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                            : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  {/* Quick Origin Launchers */}
                  {!cycleLocked && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {INTER_TRANSFER_ORIGINS.map((origin) => (
                        <button
                          key={origin}
                          type="button"
                          onClick={() => openNewTransferModal(origin)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-[#0057B8]/35 dark:border-[#3B82F6]/35 text-[11px] font-bold text-[#0057B8] dark:text-[#3B82F6] hover:bg-[#0057B8]/8 whitespace-nowrap"
                        >
                          + {origin.replace(' -> Inter', '')}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Origin Filter */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['todos', ...INTER_TRANSFER_ORIGINS] as const).map((orig) => (
                    <button
                      key={orig}
                      type="button"
                      onClick={() => setInflowOriginFilter(orig)}
                      className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                        inflowOriginFilter === orig
                          ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent'
                          : 'bg-white dark:bg-[#141B29] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                      }`}
                    >
                      {orig === 'todos' ? 'Todas origens' : orig.replace(' -> Inter', '')}
                    </button>
                  ))}
                </div>
              </div>

              {interSummary.previousCheckpointComparison.hasPreviousCheckpoint && (
                <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#475569] dark:text-[#94A3B8]">
                    Conferência visual vs. Checkpoint{' '}
                    {formatCompetenciaShort(
                      interSummary.previousCheckpointComparison.prevCompetencia
                    )}{' '}
                    (Disp. + PagBank):{' '}
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(
                        interSummary.previousCheckpointComparison.prevExpectedDispPlusPagbank,
                        hideValues
                      )}
                    </strong>
                  </span>
                  <span
                    className={`font-bold num-value ${
                      interSummary.previousCheckpointComparison.matches
                        ? 'text-[#047857] dark:text-[#10B981]'
                        : 'text-[#B45309] dark:text-[#FBBF24]'
                    }`}
                  >
                    {interSummary.previousCheckpointComparison.matches
                      ? 'Bate com o Checkpoint anterior'
                      : `Diferença de ${formatMoney(
                          interSummary.previousCheckpointComparison.absDiffBRL,
                          hideValues
                        )}`}
                  </span>
                </div>
              )}

              {(inflowStatusFilter === 'todos' || inflowStatusFilter === 'pendente') &&
                filteredPending.length > 0 && (
                  <div className="rounded-xl border border-[#B45309]/30 dark:border-[#F59E0B]/30 bg-[#FEF3C7]/35 dark:bg-[#F59E0B]/8 p-3 space-y-2">
                    <p className="text-xs font-bold text-[#92400E] dark:text-[#FBBF24]">
                      Pendentes de conferência ({filteredPending.length})
                    </p>
                    <div className="divide-y divide-[#B45309]/15 dark:divide-[#F59E0B]/20">
                      {filteredPending.map((trf) => {
                        const split =
                          trf.origin === 'Zeu -> Inter'
                            ? computeZeuRecoverySplit(trf.grossAmount)
                            : null;
                        return (
                          <div
                            key={trf.id}
                            className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                                {trf.origin}{' '}
                                <span className="font-normal text-[#475569] dark:text-[#94A3B8]">
                                  · {formatISOToBR(trf.date)} · Pendente
                                </span>
                              </p>
                              {trf.note && (
                                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                                  {trf.note}
                                </p>
                              )}
                              {split && (
                                <p className="text-[11px] text-[#0057B8] dark:text-[#3B82F6] font-medium">
                                  Rateio 50/20/30: Reposição{' '}
                                  {formatMoney(split.restock50, hideValues)} · Zeu{' '}
                                  {formatMoney(split.zeuCommission20, hideValues)} · Saldo{' '}
                                  {formatMoney(split.surplus30, hideValues)}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0 flex-wrap">
                              <span className="font-extrabold num-value text-[#B45309] dark:text-[#FBBF24]">
                                {formatMoney(trf.grossAmount, hideValues)}
                              </span>
                              <button
                                type="button"
                                disabled={cycleLocked}
                                onClick={() => onConfirmInterTransfer(trf.id)}
                                className="min-h-[34px] px-2.5 rounded-lg bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-45"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Confirmar</span>
                              </button>
                              {!cycleLocked && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditTransferModal(trf)}
                                    className="min-h-[34px] px-2 rounded-lg border border-[#E2E8F0] dark:border-[#243044] text-[#0F172A] dark:text-[#F8FAFC] text-[11px] font-semibold"
                                  >
                                    Editar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteInterTransfer(trf.id)}
                                    className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#B91C1C] dark:text-[#EF4444]"
                                    aria-label="Excluir entrada"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              {(inflowStatusFilter === 'todos' || inflowStatusFilter === 'confirmado') && (
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Transferências confirmadas ({filteredConfirmed.length})
                  </p>
                  {filteredConfirmed.length === 0 ? (
                    <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-6 text-center">
                      Nenhuma entrada confirmada encontrada neste filtro.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044]">
                      {filteredConfirmed.map((trf) => {
                        const split =
                          trf.origin === 'Zeu -> Inter'
                            ? computeZeuRecoverySplit(trf.grossAmount)
                            : null;
                        return (
                          <div
                            key={trf.id}
                            className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                                {trf.origin}{' '}
                                <span className="font-normal text-[#475569] dark:text-[#94A3B8]">
                                  · {formatISOToBR(trf.date)} · Ciclo{' '}
                                  {formatCompetenciaShort(trf.competencia)} · Confirmado
                                </span>
                              </p>
                              {trf.note && (
                                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                                  {trf.note}
                                </p>
                              )}
                              {split && (
                                <p className="text-[11px] text-[#0057B8] dark:text-[#3B82F6] font-medium">
                                  50% Rep.: {formatMoney(split.restock50, hideValues)} · 20% Com.
                                  Zeu: {formatMoney(split.zeuCommission20, hideValues)} · 30% Saldo:{' '}
                                  {formatMoney(split.surplus30, hideValues)}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                              <span className="text-sm font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                                + {formatMoney(trf.grossAmount, hideValues)}
                              </span>
                              {!cycleLocked && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => onRevertInterTransferToPending(trf.id)}
                                    className="min-h-[32px] px-2 rounded-lg border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] hover:text-[#B45309]"
                                    title="Voltar para pendente"
                                  >
                                    <RotateCcw className="w-3 h-3 inline mr-1" />
                                    Pendente
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditTransferModal(trf)}
                                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
                                    aria-label="Editar entrada"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteInterTransfer(trf.id)}
                                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[#B91C1C] dark:text-[#EF4444] hover:bg-[#B91C1C]/10"
                                    aria-label="Excluir entrada"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {inflowStatusFilter === 'pendente' && filteredPending.length === 0 && (
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] py-6 text-center">
                  Nenhuma entrada pendente de conferência neste ciclo.
                </p>
              )}
            </section>
          </div>
        );
      })()}

      {/* ======================================================================== */}
      {/* ABA 1: BALANÇO (Entradas Inter, Compras/Custos, Líquido 70/30, Teto)     */}
      {/* ======================================================================== */}
      {mode === 'balanco' && (
        <>
          {/* Global Search Bar across all cycles (Entradas, Compras/Custos, Faturas, Parcelas k/N, Recorrentes) */}
          <GlobalFinanceSearch
            db={db}
            hideValues={hideValues}
            variant="inline"
            onNavigateToResult={(comp, tab, paymentFilter) => {
              if (onNavigateToSearchResult) {
                onNavigateToSearchResult(comp, tab, paymentFilter);
              } else {
                onChangeCompetencia(comp);
                onNavigateTab(tab);
              }
            }}
          />

          {/* Future Cycle Cash Radar (Sobra / Fôlego do Ciclo for 2027-01+ / projected cycles) */}
          <FutureCashRadarCard
            db={db}
            selectedCompetencia={selectedCompetencia}
            hideValues={hideValues}
            onNavigateTab={onNavigateTab}
          />

          {/* Read-Only Fallback Banner for Historico_Fechamento Consolidated Cycles */}
          {isHistoricalFallback && histRec && (
            <div className="rounded-2xl p-3.5 border border-[#0057B8]/35 dark:border-[#3B82F6]/40 bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 text-[#0F172A] dark:text-[#F8FAFC] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
              <div className="flex items-start gap-2.5">
                <Database className="w-4 h-4 shrink-0 mt-0.5 text-[#0057B8] dark:text-[#3B82F6]" />
                <div>
                  <p className="font-bold flex flex-wrap items-center gap-2">
                    <span>Modo Histórico/Consolidado (Historico_Fechamento)</span>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-white dark:bg-[#141B29] border border-[#0057B8]/30 text-[#0057B8] dark:text-[#3B82F6]">
                      Status: {histRec.status}
                    </span>
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                    Este ciclo não possui lançamentos individuais em Lancamentos_Entradas /
                    Lancamentos_Saidas. Exibindo os totais consolidados somente leitura de
                    Historico_Fechamento.
                    {histRec.observacoes ? ` Obs.: ${histRec.observacoes}` : ''}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Shoppbud Drop Alert (when Disponível para saque drops without day-01 withdrawal) */}
          {!isHistoricalFallback && interSummary.shoppbudDropAlert && (
            <div className="rounded-2xl p-4 border border-[#B91C1C]/40 dark:border-[#EF4444]/40 bg-[#FEE2E2]/80 dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="text-xs sm:text-sm space-y-0.5">
                  <p className="font-bold">
                    Alerta Shoppbud: queda de{' '}
                    {formatMoney(interSummary.shoppbudDropAlert.dropAmount, hideValues)} no saldo
                    disponível sem resgate do dia 01 registrado
                  </p>
                  <p className="text-xs opacity-90">
                    Disponível caiu de{' '}
                    <strong>
                      {formatMoney(interSummary.shoppbudDropAlert.droppedFrom, hideValues)}
                    </strong>{' '}
                    para{' '}
                    <strong>
                      {formatMoney(interSummary.shoppbudDropAlert.droppedTo, hideValues)}
                    </strong>
                    . Verifique estorno/retenção ou registre a transferência{' '}
                    <strong>Shoppbud → Inter</strong>.
                  </p>
                </div>
              </div>
              {!cycleLocked && (
                <button
                  type="button"
                  onClick={() => openNewTransferModal('Shoppbud -> Inter')}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#B91C1C] dark:bg-[#EF4444] text-white text-xs font-bold shrink-0"
                >
                  Registrar resgate Shoppbud
                </button>
              )}
            </div>
          )}

          {/* Top 4 Financial KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {/* KPI 1: Entradas (Inter) */}
            <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-3">
              <div>
                <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Entradas (Inter)
                </p>
                <p className="text-2xl font-extrabold num-value text-[#047857] dark:text-[#10B981] mt-1">
                  {formatMoney(displayEntradasInter, hideValues)}
                </p>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                  {isHistoricalFallback
                    ? 'Consolidado (Total_Entradas_Inter)'
                    : `${interSummary.confirmedTransfers.length} confirmada(s)${
                        interSummary.pendingCount > 0
                          ? ` · ${interSummary.pendingCount} pendente(s)`
                          : ' no caixa do ciclo'
                      }`}
                </p>
              </div>
              <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between text-xs">
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  {isHistoricalFallback ? 'Historico_Fechamento' : 'Regime de caixa'}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateTab('entradas')}
                  className="inline-flex items-center gap-1 font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                >
                  <span>Ver entradas</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>

            {/* KPI 2: Saídas */}
            <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-3">
              <div>
                <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Saídas
                </p>
                <p className="text-2xl font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-1">
                  {formatMoney(displayCompromissos, hideValues)}
                </p>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5 num-value">
                  {isHistoricalFallback
                    ? `Consolidado (Total_Compromissos)`
                    : `Pago ${formatMoney(displayPagoNoCiclo, hideValues)} · Em aberto ${formatMoney(
                        displayPendenteNoCiclo,
                        hideValues
                      )}`}
                </p>
              </div>
              <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between text-xs">
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  {isHistoricalFallback ? 'Historico_Fechamento' : 'Cartões + Fixos/Pix'}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateTab('compras_custos')}
                  className="inline-flex items-center gap-1 font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                >
                  <span>Ver saídas</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>

            {/* KPI 3: Resultado Líquido */}
            <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-3">
              <div>
                <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  {isPreEvandroCycle &&
                  effectiveCashViewMode === 'operacional_limpa' &&
                  currentCycleRetiradaCrystian > 0
                    ? 'Resultado Líquido (Operacional Limpo)'
                    : 'Resultado Líquido'}
                </p>
                <p
                  className={`text-2xl font-extrabold num-value mt-1 ${
                    displayedNetResult >= 0
                      ? 'text-[#047857] dark:text-[#10B981]'
                      : 'text-[#B91C1C] dark:text-[#EF4444]'
                  }`}
                >
                  {displayedNetResult < 0 ? '− ' : ''}
                  {formatMoney(Math.abs(displayedNetResult), hideValues)}
                </p>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                  {isPreEvandroCycle &&
                  effectiveCashViewMode === 'operacional_limpa' &&
                  currentCycleRetiradaCrystian > 0
                    ? `Caixa Real: ${effectiveNetResult < 0 ? '− ' : ''}${formatMoney(
                        Math.abs(effectiveNetResult),
                        hideValues
                      )} + Retirada Crystian`
                    : isHistoricalFallback
                      ? 'Consolidado (Liquido_Total)'
                      : savedClosing && cycleLocked
                        ? 'Consolidado no fechamento'
                        : 'Entradas (Inter) − Saídas'}
                </p>
                {isPreEvandroCycle && currentCycleRetiradaCrystian > 0 && (
                  <p className="text-[11px] font-medium text-[#475569] dark:text-[#CBD5E1] bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] rounded-lg px-2.5 py-1.5 mt-2 num-value">
                    Inclui retirada p/ Crystian:{' '}
                    <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(currentCycleRetiradaCrystian, hideValues)}
                    </strong>{' '}
                    • Caixa operacional limpo:{' '}
                    <strong
                      className={
                        operacionalLimpoNetResult >= 0
                          ? 'text-[#047857] dark:text-[#10B981]'
                          : 'text-[#B91C1C] dark:text-[#EF4444]'
                      }
                    >
                      {operacionalLimpoNetResult < 0 ? '− ' : ''}
                      {formatMoney(Math.abs(operacionalLimpoNetResult), hideValues)}
                    </strong>
                  </p>
                )}
              </div>
              <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between text-xs">
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  {hasProfitDistribution ? 'Regra 70% / 30% ativa' : 'Sem distribuição'}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateTab('fechamento')}
                  className="inline-flex items-center gap-1 font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                >
                  <span>Fechamento</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>

            {/* KPI 4: Teto de Reposição */}
            <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Teto de Reposição
                  </p>
                  {summary.hasActiveCeiling ? (
                    <>
                      <p
                        className={`text-2xl font-extrabold num-value mt-1 ${
                          summary.disponivelReposicao < 0
                            ? 'text-[#B91C1C] dark:text-[#EF4444]'
                            : 'text-[#047857] dark:text-[#10B981]'
                        }`}
                      >
                        {formatMoney(summary.disponivelReposicao, hideValues)}
                      </p>
                      <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate">
                        livre de {formatMoney(summary.tetoAtivo, hideValues)} (
                        {summary.isManualTeto ? 'manual' : 'auto'})
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-base font-bold text-[#475569] dark:text-[#94A3B8] mt-1.5">
                        Aguardando teto
                      </p>
                      <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        Defina manual ou via checkpoint
                      </p>
                    </>
                  )}
                </div>
                {!cycleLocked && (
                  <button
                    type="button"
                    onClick={openCeilingEditor}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] shrink-0"
                    title="Ajustar teto de compras"
                    aria-label="Ajustar teto de compras"
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span className="text-[#475569] dark:text-[#94A3B8] num-value">
                    Usado: {formatMoney(summary.consumidoReposicao, hideValues)}
                  </span>
                  <span
                    className={`num-value ${
                      !summary.hasActiveCeiling
                        ? 'text-[#475569] dark:text-[#94A3B8]'
                        : summary.isExceeded
                          ? 'text-[#B91C1C] dark:text-[#EF4444]'
                          : summary.isWarning80
                            ? 'text-[#B45309] dark:text-[#F59E0B]'
                            : 'text-[#047857] dark:text-[#10B981]'
                    }`}
                  >
                    {summary.hasActiveCeiling ? `${summary.percentUsed}%` : '—'}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-[#E2E8F0] dark:bg-[#243044] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${progressBarClass}`}
                    style={{ width: `${progressWidthPct}%` }}
                  />
                </div>
              </div>
            </section>
          </div>

          {/* Visual Alert Banner when Restock Ceiling exceeds 80% */}
          {summary.hasActiveCeiling && summary.isWarning80 && (
            <div
              className={`rounded-2xl p-3.5 border flex items-start gap-3 text-xs sm:text-sm font-semibold ${
                summary.isExceeded
                  ? 'bg-[#FEE2E2]/80 dark:bg-[#EF4444]/15 border-[#B91C1C]/35 dark:border-[#EF4444]/35 text-[#B91C1C] dark:text-[#FCA5A5]'
                  : 'bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border-[#B45309]/35 dark:border-[#F59E0B]/35 text-[#B45309] dark:text-[#FCD34D]'
              }`}
            >
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <p>
                  {summary.isExceeded
                    ? `Teto de Reposição ultrapassado (${summary.percentUsed}% consumido)`
                    : `Alerta de Teto de Reposição: ${summary.percentUsed}% já consumido`}
                </p>
                <p className="text-xs font-normal opacity-90 mt-0.5">
                  Consumido em Compras de Reposição:{' '}
                  {formatMoney(summary.consumidoReposicao, hideValues)} de{' '}
                  {formatMoney(summary.tetoAtivo, hideValues)}.
                </p>
              </div>
            </div>
          )}

          {/* Inline Manual Ceiling Adjustment Drawer */}
          {editingCeiling && (
            <form
              onSubmit={handleSaveCeiling}
              className="bg-white dark:bg-[#141B29] border border-[#0057B8]/40 dark:border-[#3B82F6]/40 rounded-2xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Configurar Teto de Compras de Reposição
                </h2>
                <button
                  type="button"
                  onClick={() => setEditingCeiling(false)}
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Teto manual (R$) — deixe vazio p/ automático (
                    {formatMoney(summary.tetoSugerido, hideValues)})
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={manualCeilingInput}
                    onChange={(e) => setManualCeilingInput(e.target.value)}
                    placeholder="Ex.: 4500,00"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Margem de segurança p/ teto automático (%)
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={1}
                    value={safetyMarginInput}
                    onChange={(e) => setSafetyMarginInput(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingCeiling(false)}
                  className="min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#94A3B8]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="min-h-[42px] px-4 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-semibold"
                >
                  Salvar teto
                </button>
              </div>
            </form>
          )}

          {/* Row 2: Registro Líquido 70/30 + Retenção Shoppbud (Defasagem separada do caixa) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Líquido Total + 70% Loja + 30% Evandro */}
            <section className="lg:col-span-6 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Distribuição do Resultado · 70% Loja / 30% Evandro
                  </h2>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                    {savedClosing && cycleLocked
                      ? `Valores consolidados no fechamento de ${formatCompetenciaLong(selectedCompetencia)}`
                      : `Prévia em tempo real do ciclo ${formatCompetenciaShort(selectedCompetencia)}`}
                  </p>
                </div>
                <span className="text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] shrink-0">
                  {savedClosing && cycleLocked ? 'Consolidado' : 'Prévia'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
                  <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Líquido Total
                  </p>
                  <p
                    className={`text-lg font-extrabold num-value mt-0.5 ${
                      effectiveNetResult >= 0
                        ? 'text-[#047857] dark:text-[#10B981]'
                        : 'text-[#B91C1C] dark:text-[#EF4444]'
                    }`}
                  >
                    {effectiveNetResult < 0 ? '− ' : ''}
                    {formatMoney(Math.abs(effectiveNetResult), hideValues)}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
                  <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                    70% Loja (InHouse)
                  </p>
                  <p className="text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                    {formatMoney(effectiveMaster70, hideValues)}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
                  <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                    30% Evandro
                  </p>
                  <p className="text-lg font-extrabold num-value text-[#0057B8] dark:text-[#3B82F6] mt-0.5">
                    {formatMoney(effectiveEvandro30, hideValues)}
                  </p>
                </div>
              </div>

              {!hasProfitDistribution ? (
                <p className="text-xs text-[#92400E] dark:text-[#FCD34D] bg-[#FEF3C7]/60 dark:bg-[#F59E0B]/10 border border-[#B45309]/25 dark:border-[#F59E0B]/30 rounded-xl px-3 py-2">
                  {selectedCompetencia < PARTNERSHIP_START_COMPETENCIA
                    ? 'Ciclo anterior à parceria 70/30 (início oficial em 2026-03): distribuição mantida em R$ 0,00.'
                    : 'Resultado líquido zerado ou negativo no ciclo: divisão 70/30 mantida em R$ 0,00 (sem distribuição em déficit).'}
                </p>
              ) : effectiveEvandroAdvances > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2">
                  <span className="text-[#475569] dark:text-[#94A3B8]">
                    Adiantamentos Evandro no ciclo:{' '}
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(effectiveEvandroAdvances, hideValues)}
                    </strong>
                  </span>
                  <span className="font-bold num-value text-[#0057B8] dark:text-[#3B82F6]">
                    Saldo líquido 30%: {formatMoney(evandroBalanceAfterAdvances, hideValues)}
                  </span>
                </div>
              ) : (
                <div className="flex items-center justify-between text-xs pt-1 border-t border-[#E2E8F0] dark:border-[#243044]">
                  <span className="text-[#475569] dark:text-[#94A3B8]">
                    {isHistoricalFallback
                      ? 'Consolidado somente leitura de Historico_Fechamento'
                      : 'Base: caixa confirmado no Inter menos compromissos do ciclo'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('fechamento')}
                    className="font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline shrink-0"
                  >
                    Conferir no Fechamento
                  </button>
                </div>
              )}
            </section>

            {/* Retenção Shoppbud (Defasagem do mês anterior separada do caixa) */}
            <section className="lg:col-span-6 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Retenção Shoppbud · Referência Separada do Caixa
                  </h2>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                    {isHistoricalFallback
                      ? 'Venda Bruta de referência (Venda_Bruta_Ref_Mes_Ant) carregada de Historico_Fechamento'
                      : 'Fotografia de competência (sem PagBank nem Zeu) — não substitui o extrato Inter'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLagTooltip((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline shrink-0"
                >
                  <Info className="w-3.5 h-3.5" />
                  <span>Defasagem</span>
                </button>
              </div>

              {showLagTooltip && (
                <div className="rounded-xl bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 border border-[#0057B8]/25 dark:border-[#3B82F6]/30 px-3 py-2 text-[11px] text-[#0F172A] dark:text-[#E2E8F0] leading-relaxed">
                  O <strong>Checkpoint Shoppbud</strong> registra a venda bruta e retenção do mês
                  de competência. O resgate cai no <strong>Banco Inter</strong> no ciclo seguinte
                  (defasagem de repasse), mantido sempre separado do caixa atual.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Retenção Shoppbud
                  </p>
                  {displayGrossSales > 0 ? (
                    <>
                      <p className="text-lg font-extrabold num-value text-[#B45309] dark:text-[#F59E0B] mt-0.5">
                        {hideValues
                          ? '•••%'
                          : `${displayRetentionPct.toFixed(1).replace('.', ',')}%`}
                      </p>
                      <p className="text-[11px] num-value text-[#475569] dark:text-[#94A3B8]">
                        {isHistoricalFallback
                          ? 'Histórico consolidado'
                          : formatMoney(interSummary.shoppbudRetentionBRL, hideValues)}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs font-bold text-[#475569] dark:text-[#94A3B8] mt-1.5">
                      Sem checkpoint
                    </p>
                  )}
                </div>

                <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-dashed border-[#94A3B8] dark:border-[#334155] p-3">
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Venda Bruta (Ref.{' '}
                    {formatCompetenciaShort(addMonthsToCompetencia(selectedCompetencia, -1))})
                  </p>
                  <p className="text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                    {formatMoney(displayGrossSales, hideValues)}
                  </p>
                  <p className="text-[11px] num-value text-[#047857] dark:text-[#10B981]">
                    Referência (fora do Líquido e 70/30)
                  </p>
                </div>

                <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-dashed border-[#94A3B8] dark:border-[#334155] p-3">
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Estimativa Ref. (
                    {formatCompetenciaShort(
                      interSummary.previousCheckpointComparison.prevCompetencia
                    )}
                    )
                  </p>
                  {interSummary.previousCheckpointComparison.hasPreviousCheckpoint ? (
                    <>
                      <p className="text-lg font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                        {formatMoney(
                          interSummary.previousCheckpointComparison.prevExpectedDispPlusPagbank,
                          hideValues
                        )}
                      </p>
                      <p
                        className={`text-[11px] font-semibold ${
                          interSummary.previousCheckpointComparison.matches
                            ? 'text-[#047857] dark:text-[#10B981]'
                            : 'text-[#B45309] dark:text-[#FBBF24]'
                        }`}
                      >
                        {interSummary.previousCheckpointComparison.matches
                          ? 'Bate com Inter'
                          : `Dif. ${formatMoney(
                              interSummary.previousCheckpointComparison.absDiffBRL,
                              hideValues
                            )}`}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mt-1.5">
                      {isHistoricalFallback ? 'Modo consolidado' : 'Sem checkpoint ant.'}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between text-xs pt-1 border-t border-[#E2E8F0] dark:border-[#243044]">
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  {isHistoricalFallback
                    ? 'Dados consolidados via Historico_Fechamento'
                    : `${checkpoints.length} checkpoint(s) registrado(s) neste ciclo`}
                </span>
                <button
                  type="button"
                  onClick={handleOpenCheckpoint}
                  className="font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline shrink-0"
                >
                  Registrar / Ver Checkpoints
                </button>
              </div>
            </section>
          </div>

      {/* 2 Objective Recharts Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Gráfico 1: Teto vs. Compromissos */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                <span>Teto vs. Compromissos</span>
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Caixa do ciclo × Compromissos × Teto de Reposição × Consumido
              </p>
            </div>
            {summary.hasActiveCeiling && summary.isWarning80 && (
              <span
                className={`text-xs font-bold num-value ${
                  summary.isExceeded
                    ? 'text-[#B91C1C] dark:text-[#EF4444]'
                    : 'text-[#B45309] dark:text-[#F59E0B]'
                }`}
              >
                {summary.percentUsed}% do teto
              </span>
            )}
          </div>

          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart1Data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.border} vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: colors.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: colors.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => (hideValues ? '•••' : formatCompactBRL(v))}
                />
                <Tooltip
                  formatter={(v) => formatMoney(Number(v ?? 0), hideValues)}
                  contentStyle={{
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderRadius: 12,
                    color: colors.text,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="valor" radius={[8, 8, 0, 0]} maxBarSize={52}>
                  {chart1Data.map((entry) => (
                    <Cell key={entry.name} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Gráfico 2: Cobertura do Ciclo (Barra 100% empilhada horizontal sem distorção de escala) */}
        <section className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 flex flex-col justify-between space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
                <span>Cobertura do Ciclo (100% Empilhada)</span>
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Composição proporcional: Pago · Em aberto · {coverageDeficitVal > 0 ? 'Déficit' : 'Folga'}
              </p>
            </div>
            <span
              className={`text-xs font-bold num-value ${
                coverageGap >= 0
                  ? 'text-[#047857] dark:text-[#10B981]'
                  : 'text-[#B91C1C] dark:text-[#EF4444]'
              }`}
            >
              {summary.coberturaPct}% coberto
            </span>
          </div>

          <div className="space-y-3.5 py-2">
            {/* Horizontal 100% Stacked Bar */}
            <div className="space-y-1.5">
              <div
                className="h-9 w-full rounded-xl overflow-hidden bg-[#F1F5F9] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] flex"
                role="img"
                aria-label={`Pago ${coveragePaidPct}%, Em aberto ${coverageOpenPct}%, Folga ${coverageSurplusPct}%`}
              >
                {coveragePaidPct > 0 && (
                  <div
                    style={{ width: `${coveragePaidPct}%` }}
                    className="h-full bg-[#047857] dark:bg-[#10B981] flex items-center justify-center text-[11px] font-bold text-white dark:text-[#0B0F17] num-value transition-all"
                    title={`Pago: ${formatMoney(coveragePaidVal, hideValues)} (${coveragePaidPct}%)`}
                  >
                    {coveragePaidPct >= 14 ? `${coveragePaidPct.toFixed(0)}%` : ''}
                  </div>
                )}
                {coverageOpenPct > 0 && (
                  <div
                    style={{ width: `${coverageOpenPct}%` }}
                    className={`h-full flex items-center justify-center text-[11px] font-bold text-white dark:text-[#0B0F17] num-value transition-all ${
                      coverageDeficitVal > 0
                        ? 'bg-[#B91C1C] dark:bg-[#EF4444]'
                        : 'bg-[#D97706] dark:bg-[#F59E0B]'
                    }`}
                    title={`Em aberto: ${formatMoney(coverageOpenVal, hideValues)} (${coverageOpenPct}%)`}
                  >
                    {coverageOpenPct >= 14 ? `${coverageOpenPct.toFixed(0)}%` : ''}
                  </div>
                )}
                {coverageSurplusPct > 0 && (
                  <div
                    style={{ width: `${coverageSurplusPct}%` }}
                    className="h-full bg-[#0057B8] dark:bg-[#3B82F6] flex items-center justify-center text-[11px] font-bold text-white num-value transition-all"
                    title={`Folga: ${formatMoney(coverageSurplusVal, hideValues)} (${coverageSurplusPct}%)`}
                  >
                    {coverageSurplusPct >= 14 ? `${coverageSurplusPct.toFixed(0)}%` : ''}
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8] num-value">
                <span>0%</span>
                <span>50%</span>
                <span>100%</span>
              </div>
            </div>

            {/* Clean 3-column breakdown matching the 100% bar */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-2.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#047857] dark:bg-[#10B981] shrink-0" />
                  <span>Pago</span>
                </span>
                <p className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-1">
                  {formatMoney(coveragePaidVal, hideValues)}
                </p>
                <p className="text-[10px] font-semibold num-value text-[#047857] dark:text-[#34D399]">
                  {coveragePaidPct.toFixed(1).replace('.', ',')}%
                </p>
              </div>

              <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-2.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  <span
                    className={`w-2.5 h-2.5 rounded-xs shrink-0 ${
                      coverageDeficitVal > 0
                        ? 'bg-[#B91C1C] dark:bg-[#EF4444]'
                        : 'bg-[#D97706] dark:bg-[#F59E0B]'
                    }`}
                  />
                  <span>Em aberto</span>
                </span>
                <p className="text-sm font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] mt-1">
                  {formatMoney(coverageOpenVal, hideValues)}
                </p>
                <p
                  className={`text-[10px] font-semibold num-value ${
                    coverageDeficitVal > 0
                      ? 'text-[#B91C1C] dark:text-[#F87171]'
                      : 'text-[#B45309] dark:text-[#FCD34D]'
                  }`}
                >
                  {coverageOpenPct.toFixed(1).replace('.', ',')}%
                </p>
              </div>

              <div className="rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F8FAFC] dark:bg-[#0B0F17] p-2.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                  <span
                    className={`w-2.5 h-2.5 rounded-xs shrink-0 ${
                      coverageDeficitVal > 0
                        ? 'bg-[#B91C1C] dark:bg-[#EF4444]'
                        : 'bg-[#0057B8] dark:bg-[#3B82F6]'
                    }`}
                  />
                  <span>{coverageDeficitVal > 0 ? 'Déficit' : 'Folga'}</span>
                </span>
                <p
                  className={`text-sm font-extrabold num-value mt-1 ${
                    coverageDeficitVal > 0
                      ? 'text-[#B91C1C] dark:text-[#F87171]'
                      : 'text-[#0057B8] dark:text-[#60A5FA]'
                  }`}
                >
                  {formatMoney(
                    coverageDeficitVal > 0 ? coverageDeficitVal : coverageSurplusVal,
                    hideValues
                  )}
                </p>
                <p className="text-[10px] font-semibold num-value text-[#64748B] dark:text-[#94A3B8]">
                  {coverageDeficitVal > 0
                    ? 'Abaixo do caixa'
                    : `${coverageSurplusPct.toFixed(1).replace('.', ',')}%`}
                </p>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between text-xs">
            <span className="text-[#475569] dark:text-[#94A3B8]">
              {coverageGap >= 0
                ? 'Caixa Inter disponível após pagar pendências'
                : 'Falta de caixa p/ cobrir pendências'}
            </span>
            <span
              className={`font-bold num-value ${
                coverageGap >= 0
                  ? 'text-[#047857] dark:text-[#10B981]'
                  : 'text-[#B91C1C] dark:text-[#EF4444]'
              }`}
            >
              {formatMoney(Math.abs(coverageGap), hideValues)}
            </span>
          </div>
        </section>
      </div>

      {/* Caixa Executiva: Análise do Negócio (Histórico) */}
      <BusinessAnalysisCard
        db={db}
        hideValues={hideValues}
        selectedCompetencia={selectedCompetencia}
        cashViewMode={effectiveCashViewMode}
        onSelectCompetencia={onChangeCompetencia}
      />

      {/* Gráficos Históricos em Conjunto, Separado por Fase, Ano a Ano + Bloco 70/30 */}
      <HistoricalAnalyticsSection
        db={db}
        selectedCompetencia={selectedCompetencia}
        onSelectCompetencia={onChangeCompetencia}
        theme={theme}
        hideValues={hideValues}
        cashViewMode={effectiveCashViewMode}
      />

        </>
      )}

      {/* Modal: Adicionar / Editar Transferência para o Banco Inter */}
      {transferModalOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inter-transfer-modal-title"
          onClick={() => setTransferModalOpen(false)}
        >
          <form
            onSubmit={handleSubmitNewTransfer}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
              <div>
                <h2
                  id="inter-transfer-modal-title"
                  className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Registrar Entrada no Inter
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Novo lançamento · regime de caixa do ciclo selecionado (sem duplicar outros meses)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8]"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 max-h-[75vh] overflow-y-auto">
              {/* Origin selector */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">Origem</span>
                <div className="grid grid-cols-3 gap-2">
                  {INTER_TRANSFER_ORIGINS.map((origin) => {
                    const active = trfOrigin === origin;
                    return (
                      <button
                        key={origin}
                        type="button"
                        onClick={() => handleSelectTransferOrigin(origin)}
                        className={`min-h-[42px] px-2 rounded-xl text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                            : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                        }`}
                      >
                        {origin.replace(' -> Inter', '')}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Status inicial de conferência */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Situação na conferência
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTrfStatus('pendente')}
                    className={`min-h-[42px] px-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                      trfStatus === 'pendente'
                        ? 'bg-[#B45309] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] border-transparent'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                    }`}
                  >
                    Pendente de conferência
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrfStatus('confirmada')}
                    className={`min-h-[42px] px-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                      trfStatus === 'confirmada'
                        ? 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] border-transparent'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                    }`}
                  >
                    Já confirmada no Inter
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Data da transferência
                  </span>
                  <input
                    type="date"
                    required
                    value={trfDate}
                    onChange={(e) => {
                      setTrfDate(e.target.value);
                      setTrfCycleMismatchConfirmed(false);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Ciclo de competência
                  </span>
                  <select
                    required
                    value={trfCompetencia}
                    onChange={(e) => {
                      setTrfCompetencia(e.target.value);
                      setTrfCycleMismatchConfirmed(false);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {Array.from(new Set([trfCompetencia, ...selectableCycles]))
                      .sort((a, b) => b.localeCompare(a))
                      .map((comp) => (
                        <option key={comp} value={comp}>
                          {formatCompetenciaLong(comp)}
                        </option>
                      ))}
                  </select>
                </label>
              </div>

              {trfTargetLocked && (
                <div className="rounded-xl bg-[#FEE2E2]/80 dark:bg-[#EF4444]/15 border border-[#B91C1C]/35 dark:border-[#EF4444]/35 p-3 text-xs font-semibold text-[#B91C1C] dark:text-[#FCA5A5] flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>
                    O ciclo {formatCompetenciaLong(trfCompetencia)} está travado. Selecione outro
                    ciclo ou destrave na aba Fechamento.
                  </span>
                </div>
              )}

              {trfDateDiffersFromCycle && !trfTargetLocked && (
                <div className="rounded-xl bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border border-[#B45309]/40 dark:border-[#F59E0B]/40 p-3 space-y-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309] dark:text-[#F59E0B]" />
                    <span>
                      A data informada ({formatISOToBR(trfDate)}) pertence a{' '}
                      <strong>{formatCompetenciaLong(trfDateComp)}</strong>, diferente do ciclo
                      selecionado (<strong>{formatCompetenciaLong(trfCompetencia)}</strong>).
                    </span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    <input
                      type="checkbox"
                      checked={trfCycleMismatchConfirmed}
                      onChange={(e) => setTrfCycleMismatchConfirmed(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#B45309] shrink-0"
                    />
                    <span>
                      Confirmo lançar no ciclo {formatCompetenciaLong(trfCompetencia)} mesmo com
                      data de {formatCompetenciaLong(trfDateComp)}
                    </span>
                  </label>
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Valor bruto recebido no Inter (R$)
                </span>
                <input
                  ref={trfAmountInputRef}
                  type="text"
                  inputMode="decimal"
                  required
                  value={trfAmount}
                  onChange={(e) => setTrfAmount(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              {/* Automatic 50/20/30 Split Preview for Zeu -> Inter */}
              {trfOrigin === 'Zeu -> Inter' && (
                <div className="rounded-xl bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 border border-[#0057B8]/25 dark:border-[#3B82F6]/30 p-3.5 space-y-1.5 text-xs">
                  <p className="font-bold text-[#0057B8] dark:text-[#3B82F6]">
                    Rateio automático Zeu (50% / 20% / 30%)
                  </p>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569] dark:text-[#94A3B8]">
                      50% Reposição de mercadoria (empresa)
                    </span>
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(previewZeuSplit.restock50, hideValues)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569] dark:text-[#94A3B8]">
                      20% Comissão Zeu (separada do fixo R$ 100)
                    </span>
                    <strong className="num-value text-[#B45309] dark:text-[#F59E0B]">
                      {formatMoney(previewZeuSplit.zeuCommission20, hideValues)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-[#0057B8]/20 dark:border-[#3B82F6]/25">
                    <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      30% Saldo p/ o mês (entra no caixa; 70/30 só se lucro &gt; 0)
                    </span>
                    <strong className="num-value text-[#047857] dark:text-[#10B981]">
                      {formatMoney(previewZeuSplit.surplus30, hideValues)}
                    </strong>
                  </div>
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Observação (opcional)
                </span>
                <input
                  type="text"
                  value={trfNote}
                  onChange={(e) => setTrfNote(e.target.value)}
                  placeholder={
                    trfOrigin === 'PWA InHouse -> Inter'
                      ? 'Ex.: Repasse PWA InHouse dia 01'
                      : trfOrigin === 'Shoppbud -> Inter'
                        ? 'Ex.: Resgate geral do dia 01'
                        : trfOrigin === 'Zeu -> Inter'
                          ? 'Ex.: Repasse Zeu quinzena 1'
                          : 'Ex.: Transferência Pix PagBank'
                  }
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] space-y-2.5">
              <label className="flex items-center gap-2 text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={trfKeepOpen}
                  onChange={(e) => setTrfKeepOpen(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#0057B8]"
                />
                <span>Manter aberto para próximo lançamento (Enter)</span>
              </label>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTransferModalOpen(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
                >
                  Fechar
                </button>
                <button
                  type="submit"
                  disabled={trfTargetLocked || (trfDateDiffersFromCycle && !trfCycleMismatchConfirmed)}
                  className="min-h-[44px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {trfKeepOpen
                    ? 'Salvar e próximo (Enter)'
                    : trfStatus === 'pendente'
                      ? 'Salvar como pendente'
                      : 'Salvar e confirmar'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Modal Dedicado: Editar Entrada Existente no Inter (sem reenviar como novo lançamento) */}
      {editingTransfer && (
        <div
          className="fixed inset-0 z-[72] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-inter-transfer-modal-title"
          onClick={() => setEditingTransfer(null)}
        >
          <form
            onSubmit={handleSubmitEditTransfer}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
              <div>
                <h2
                  id="edit-inter-transfer-modal-title"
                  className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Editar Entrada no Inter
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Atualiza o registro existente ({editingTransfer.status === 'pendente' ? 'Pendente' : 'Confirmada'}) sem duplicar
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTransfer(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8]"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 max-h-[75vh] overflow-y-auto">
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">Origem</span>
                <div className="grid grid-cols-3 gap-2">
                  {INTER_TRANSFER_ORIGINS.map((origin) => {
                    const active = editTrfOrigin === origin;
                    return (
                      <button
                        key={origin}
                        type="button"
                        onClick={() => setEditTrfOrigin(origin)}
                        className={`min-h-[42px] px-2 rounded-xl text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                            : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                        }`}
                      >
                        {origin.replace(' -> Inter', '')}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Data da transferência
                  </span>
                  <input
                    type="date"
                    required
                    value={editTrfDate}
                    onChange={(e) => {
                      setEditTrfDate(e.target.value);
                      setEditTrfCycleMismatchConfirmed(false);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Ciclo de competência
                  </span>
                  <select
                    required
                    value={editTrfCompetencia}
                    onChange={(e) => {
                      setEditTrfCompetencia(e.target.value);
                      setEditTrfCycleMismatchConfirmed(false);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {Array.from(new Set([editTrfCompetencia, ...selectableCycles]))
                      .sort((a, b) => b.localeCompare(a))
                      .map((comp) => (
                        <option key={comp} value={comp}>
                          {formatCompetenciaLong(comp)}
                        </option>
                      ))}
                  </select>
                </label>
              </div>

              {editTrfTargetLocked && (
                <div className="rounded-xl bg-[#FEE2E2]/80 dark:bg-[#EF4444]/15 border border-[#B91C1C]/35 dark:border-[#EF4444]/35 p-3 text-xs font-semibold text-[#B91C1C] dark:text-[#FCA5A5] flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>
                    Ciclo fechado envolvido. Reabra com motivo na aba Fechamento antes de editar.
                  </span>
                </div>
              )}

              {editTrfDateDiffersFromCycle && !editTrfTargetLocked && (
                <div className="rounded-xl bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border border-[#B45309]/40 dark:border-[#F59E0B]/40 p-3 space-y-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309] dark:text-[#F59E0B]" />
                    <span>
                      A data informada ({formatISOToBR(editTrfDate)}) pertence a{' '}
                      <strong>{formatCompetenciaLong(editTrfDateComp)}</strong>, diferente do ciclo
                      selecionado (<strong>{formatCompetenciaLong(editTrfCompetencia)}</strong>).
                    </span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    <input
                      type="checkbox"
                      checked={editTrfCycleMismatchConfirmed}
                      onChange={(e) => setEditTrfCycleMismatchConfirmed(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#B45309] shrink-0"
                    />
                    <span>
                      Confirmo manter no ciclo {formatCompetenciaLong(editTrfCompetencia)} com data
                      de {formatCompetenciaLong(editTrfDateComp)}
                    </span>
                  </label>
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Valor bruto (R$)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={editTrfAmount}
                  onChange={(e) => setEditTrfAmount(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Observação (opcional)
                </span>
                <input
                  type="text"
                  value={editTrfNote}
                  onChange={(e) => setEditTrfNote(e.target.value)}
                  placeholder="Referência da transferência"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>
            </div>

            <div className="px-5 py-4 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingTransfer(null)}
                className="min-h-[46px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={
                  editTrfTargetLocked ||
                  (editTrfDateDiffersFromCycle && !editTrfCycleMismatchConfirmed)
                }
                className="min-h-[46px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Salvar alterações
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Registrar Checkpoint Shoppbud */}
      {cpModalOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkpoint-modal-title"
          onClick={() => setCpModalOpen(false)}
        >
          <form
            onSubmit={handleSaveCheckpoint}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-2">
              <div>
                <h2
                  id="checkpoint-modal-title"
                  className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Checkpoint Shoppbud
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Ciclo {formatCompetenciaLong(cpCompetencia)} · Referência de venda/retenção — não
                  substitui o extrato de caixa
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCpModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8]"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Explicit Competência Cycle Selector + Checkpoint Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Ciclo de Competência
                  </span>
                  <select
                    required
                    value={cpCompetencia}
                    onChange={(e) => {
                      setCpCompetencia(e.target.value);
                      setCpCycleMismatchConfirmed(false);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    {Array.from(new Set([cpCompetencia, ...selectableCycles]))
                      .sort((a, b) => b.localeCompare(a))
                      .map((comp) => (
                        <option key={comp} value={comp}>
                          {formatCompetenciaLong(comp)}
                        </option>
                      ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Data do checkpoint
                  </span>
                  <input
                    type="date"
                    required
                    value={cpDate}
                    onChange={(e) => {
                      setCpDate(e.target.value);
                      setCpCycleMismatchConfirmed(false);
                    }}
                    className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </label>
              </div>

              {cpTargetLocked && (
                <div className="rounded-xl bg-[#FEE2E2]/80 dark:bg-[#EF4444]/15 border border-[#B91C1C]/35 dark:border-[#EF4444]/35 p-3 text-xs font-semibold text-[#B91C1C] dark:text-[#FCA5A5] flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>
                    O ciclo {formatCompetenciaLong(cpCompetencia)} está travado. Selecione outro
                    ciclo ou destrave na aba Fechamento.
                  </span>
                </div>
              )}

              {cpDateDiffersFromCycle && !cpTargetLocked && (
                <div className="rounded-xl bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border border-[#B45309]/40 dark:border-[#F59E0B]/40 p-3 space-y-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309] dark:text-[#F59E0B]" />
                    <span>
                      A data informada ({formatISOToBR(cpDate)}) pertence a{' '}
                      <strong>{formatCompetenciaLong(cpDateComp)}</strong>, diferente do ciclo
                      selecionado (<strong>{formatCompetenciaLong(cpCompetencia)}</strong>).
                    </span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    <input
                      type="checkbox"
                      checked={cpCycleMismatchConfirmed}
                      onChange={(e) => setCpCycleMismatchConfirmed(e.target.checked)}
                      className="w-4 h-4 rounded accent-[#B45309] shrink-0"
                    />
                    <span>
                      Confirmo registrar no ciclo {formatCompetenciaLong(cpCompetencia)} mesmo com
                      data de {formatCompetenciaLong(cpDateComp)}
                    </span>
                  </label>
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  1. Venda Bruta (Shoppbud)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={grossInput}
                  onChange={(e) => setGrossInput(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  2. Disponível para saque (Shoppbud)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={availInput}
                  onChange={(e) => setAvailInput(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  3. Saldo PagBank (Pix + cartão PWA)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={pagbankInput}
                  onChange={(e) => setPagbankInput(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-base font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              {/* Live Calculated Preview (Pure Shoppbud Retention!) */}
              <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <p className="text-[#475569] dark:text-[#94A3B8]">Retenção Shoppbud (pura)</p>
                  <p className="text-base font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    {previewShoppbudRetPct.toFixed(1).replace('.', ',')}%{' '}
                    <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                      ({formatMoney(previewShoppbudRetBRL, hideValues)})
                    </span>
                  </p>
                </div>
                <div>
                  <p className="text-[#475569] dark:text-[#94A3B8]">Disp. + PagBank pendente</p>
                  <p className="text-base font-extrabold num-value text-[#047857] dark:text-[#10B981]">
                    {formatMoney(previewNetCombined, hideValues)}
                  </p>
                </div>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCpModalOpen(false)}
                className="min-h-[46px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={cpTargetLocked || (cpDateDiffersFromCycle && !cpCycleMismatchConfirmed)}
                className="min-h-[46px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Salvar Checkpoint
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
