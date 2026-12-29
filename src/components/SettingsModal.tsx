import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  CloudDownload,
  CreditCard,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FolderSearch,
  History,
  Link2,
  ListChecks,
  Loader2,
  LogOut,
  Monitor,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Shield,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  UserX,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import {
  CARD_BRAND_OPTIONS,
  type AuthUserSession,
  type CardBillingMode,
  type CardBrand,
  type CategoryConfig,
  type CreditCardConfig,
  type DisplayMode,
  type FinanceTransaction,
  type LocalFinanceDB,
  type MonthlyPaymentTemplateItem,
  type SheetComparisonReport,
  type SheetConflictItem,
  type SpreadsheetLinkStatus,
  type UserRole,
} from '../types/finance';
import { CategoryManagerSection } from './CategoryManagerSection';
import { CycleSheetDiffCard } from './CycleSheetDiffCard';
import {
  clampDay,
  createDatedBackupSnapshot,
  exportTransactionsToCSV,
  getAllCards,
  getCardActiveFutureInstallmentsCount,
  isCycleLocked,
} from '../storage/localDb';
import {
  downloadDatedExcelBackup,
  downloadSafetySnapshotCsv,
  downloadSafetySnapshotJson,
  getLatestSafetySnapshotMeta,
} from '../utils/backupWorkbook';
import {
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  generateId,
  parseBRL,
} from '../utils/format';
import { APP_BUILD_TIME_BR, APP_VERSION } from '../utils/appVersion';
import {
  buildDriveLocateUrl,
  buildSpreadsheetOpenUrl,
  DRIVE_FOLDER_NAME,
  formatShortSpreadsheetId,
  SPREADSHEET_NAME,
  type DriveSpreadsheetCandidate,
  type SpreadsheetVerificationResult,
} from '../services/googleSheetsSync';

const CARD_COLOR_SWATCHES = ['#059669', '#EA580C', '#0284C7', '#7C3AED', '#DB2777', '#0F766E'];

interface SettingsModalProps {
  open: boolean;
  db: LocalFinanceDB;
  session: AuthUserSession;
  realRole: UserRole;
  effectiveRole: UserRole;
  displayMode: DisplayMode;
  onChangeDisplayMode: (mode: DisplayMode) => void;
  hideValues: boolean;
  isSyncing: boolean;
  isCheckingLink: boolean;
  isOnline: boolean;
  onClose: () => void;
  onOpenSyncModal: () => void;
  onPushToSheetsNow: () => Promise<void>;
  onVerifySpreadsheetLink: (silent?: boolean) => Promise<void>;
  onListDriveSpreadsheets: (
    searchQuery?: string
  ) => Promise<{ files: DriveSpreadsheetCandidate[]; error?: string }>;
  onConnectSpreadsheet: (idOrUrl: string) => Promise<SpreadsheetVerificationResult>;
  onCompareWithSheets: () => Promise<{ report?: SheetComparisonReport; error?: string }>;
  onPullSheetItems: (items: FinanceTransaction[]) => void;
  onResolveConflict: (conflict: SheetConflictItem, winner: 'app' | 'sheet') => Promise<void>;
  onTrashDuplicate: (txId: string) => void;
  onOverwriteFromSheets: () => void;
  onResetLocalCache: () => void;
  onAddAuthorizedUser: (name: string, email: string, role?: UserRole) => void;
  onToggleAuthorizedUserActive: (userId: string) => void;
  onRemoveAuthorizedUser: (userId: string) => void;
  onRestoreTrashItem: (trashId: string) => void;
  onSaveCards: (cards: CreditCardConfig[]) => void;
  onSaveCategories: (categories: CategoryConfig[]) => void;
  onMigrateAndSaveCategories: (params: {
    sourceCategory: string;
    sourceSubcategory?: string;
    targetCategory: string;
    targetSubcategory: string;
    nextCategories: CategoryConfig[];
  }) => void;
  onSaveMonthlyTemplates: (templates: MonthlyPaymentTemplateItem[]) => void;
  onImportBackupJSON: (jsonText: string) => void;
  onCaptureSafetySnapshot?: (reason: string) => void;
  onLogout: () => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

function triggerFileDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const ROLE_LABEL: Record<UserRole, string> = {
  master: 'Master (Administrador)',
  secundario: 'Sócio (Operacional)',
};

export function SettingsModal({
  open,
  db,
  session,
  realRole,
  effectiveRole,
  displayMode,
  onChangeDisplayMode,
  hideValues,
  isSyncing,
  isCheckingLink,
  isOnline,
  onClose,
  onOpenSyncModal,
  onPushToSheetsNow,
  onVerifySpreadsheetLink,
  onListDriveSpreadsheets,
  onConnectSpreadsheet,
  onCompareWithSheets,
  onPullSheetItems,
  onResolveConflict,
  onTrashDuplicate,
  onOverwriteFromSheets,
  onResetLocalCache,
  onAddAuthorizedUser,
  onToggleAuthorizedUserActive,
  onRemoveAuthorizedUser,
  onRestoreTrashItem,
  onSaveCards,
  onSaveCategories,
  onMigrateAndSaveCategories,
  onSaveMonthlyTemplates,
  onImportBackupJSON,
  onCaptureSafetySnapshot,
  onLogout,
  onNotify,
}: SettingsModalProps) {
  const isMasterView = realRole === 'master' && effectiveRole === 'master';
  const isSecundarioView = effectiveRole === 'secundario';
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [snapshotMeta, setSnapshotMeta] = useState(() => getLatestSafetySnapshotMeta());

  // App vs Google Sheets divergence checker state
  const [isComparing, setIsComparing] = useState(false);
  const [isResolvingAction, setIsResolvingAction] = useState(false);
  const [compareReport, setCompareReport] = useState<SheetComparisonReport | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);

  const handleRunCompare = async () => {
    setIsComparing(true);
    setCompareError(null);
    try {
      const { report, error } = await onCompareWithSheets();
      if (error) {
        setCompareError(error);
      } else if (report) {
        setCompareReport(report);
      }
    } finally {
      setIsComparing(false);
    }
  };

  // Reconnect / Switch Spreadsheet state (Master only)
  const [reconnectOpen, setReconnectOpen] = useState(false);
  const [manualIdOrUrl, setManualIdOrUrl] = useState('');
  const [driveSearchQuery, setDriveSearchQuery] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveSpreadsheetCandidate[]>([]);
  const [driveSearchedOnce, setDriveSearchedOnce] = useState(false);
  const [isLoadingDrive, setIsLoadingDrive] = useState(false);
  const [isConnectingSheet, setIsConnectingSheet] = useState(false);
  const [reconnectFeedback, setReconnectFeedback] = useState<{
    tone: 'error' | 'success';
    message: string;
  } | null>(null);

  // Authorized Users state
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('secundario');
  const [userError, setUserError] = useState<string | null>(null);

  // Master Card CRUD state
  const allCards = getAllCards(db);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [cardFormOpen, setCardFormOpen] = useState(false);
  const [cardNameInput, setCardNameInput] = useState('');
  const [cardBrandInput, setCardBrandInput] = useState<CardBrand>('Mastercard');
  const [cardCloseInput, setCardCloseInput] = useState('10');
  const [cardDueInput, setCardDueInput] = useState('20');
  const [cardLimitInput, setCardLimitInput] = useState('');
  const [cardModeInput, setCardModeInput] = useState<CardBillingMode>('consolidado');
  const [cardColorInput, setCardColorInput] = useState(CARD_COLOR_SWATCHES[3]);
  const [cardFormError, setCardFormError] = useState<string | null>(null);
  const [confirmDeleteCardId, setConfirmDeleteCardId] = useState<string | null>(null);

  // Monthly payment templates editor state
  const [templatesDraft, setTemplatesDraft] = useState<
    Array<{
      id: string;
      name: string;
      defaultExpectedStr: string;
      autoSource: MonthlyPaymentTemplateItem['autoSource'];
      isZeuProLabore?: boolean;
      category: MonthlyPaymentTemplateItem['category'];
    }>
  >(() =>
    db.monthlyPaymentTemplates.map((t) => ({
      id: t.id,
      name: t.name,
      defaultExpectedStr: t.defaultExpected.toFixed(2).replace('.', ','),
      autoSource: t.autoSource,
      isZeuProLabore: t.isZeuProLabore,
      category: t.category,
    }))
  );
  const [newTemplateName, setNewTemplateName] = useState('');
  const [newTemplateValue, setNewTemplateValue] = useState('');

  const backupInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const pendingSyncCount = db.pendingSyncQueue?.length || 0;

  const handleAddUser = (e: FormEvent) => {
    e.preventDefault();
    setUserError(null);
    const cleanEmail = newUserEmail.trim().toLowerCase();
    const cleanName = newUserName.trim();
    if (!cleanName || !cleanEmail.includes('@')) {
      setUserError('Informe um nome e um endereço Gmail válido.');
      return;
    }
    if (db.authorizedUsers.some((u) => u.email.toLowerCase() === cleanEmail)) {
      setUserError('Este e-mail já está autorizado.');
      return;
    }
    onAddAuthorizedUser(cleanName, cleanEmail, newUserRole);
    setNewUserName('');
    setNewUserEmail('');
    setNewUserRole('secundario');
  };

  const resetCardForm = () => {
    setEditingCardId(null);
    setCardFormOpen(false);
    setCardNameInput('');
    setCardBrandInput('Mastercard');
    setCardCloseInput('10');
    setCardDueInput('20');
    setCardLimitInput('');
    setCardModeInput('consolidado');
    setCardColorInput(CARD_COLOR_SWATCHES[3]);
    setCardFormError(null);
  };

  const startEditCard = (card: CreditCardConfig) => {
    setEditingCardId(card.id);
    setCardNameInput(card.name);
    setCardBrandInput(card.brand);
    setCardCloseInput(String(card.closingDay));
    setCardDueInput(String(card.dueDay));
    setCardLimitInput(card.limit > 0 ? card.limit.toFixed(2).replace('.', ',') : '');
    setCardModeInput(card.mode);
    setCardColorInput(card.color || CARD_COLOR_SWATCHES[0]);
    setCardFormError(null);
    setCardFormOpen(true);
    setConfirmDeleteCardId(null);
  };

  const handleSubmitCard = (e: FormEvent) => {
    e.preventDefault();
    setCardFormError(null);
    const cleanName = cardNameInput.trim();
    if (!cleanName) {
      setCardFormError('Informe o nome do cartão.');
      return;
    }
    const duplicate = allCards.find(
      (c) => c.id !== editingCardId && c.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) {
      setCardFormError('Já existe um cartão com esse nome.');
      return;
    }

    const closingDay = clampDay(cardCloseInput, 10);
    const dueDay = clampDay(cardDueInput, 20);
    const limit = Number(Math.max(0, parseBRL(cardLimitInput)).toFixed(2));

    if (editingCardId) {
      const nextCards = allCards.map((c) =>
        c.id === editingCardId
          ? {
              ...c,
              name: cleanName,
              brand: cardBrandInput,
              closingDay,
              dueDay,
              limit,
              mode: cardModeInput,
              color: cardColorInput,
            }
          : c
      );
      onSaveCards(nextCards);
      onNotify(`Cartão "${cleanName}" atualizado.`);
    } else {
      const newCard: CreditCardConfig = {
        id: generateId('card'),
        name: cleanName,
        brand: cardBrandInput,
        closingDay,
        dueDay,
        limit,
        mode: cardModeInput,
        color: cardColorInput,
        archived: false,
      };
      onSaveCards([...allCards, newCard]);
      onNotify(`Cartão "${cleanName}" adicionado.`);
    }
    resetCardForm();
  };

  const handleToggleArchiveCard = (cardId: string) => {
    const target = allCards.find((c) => c.id === cardId);
    if (!target) return;
    const nextArchived = !target.archived;
    if (nextArchived && allCards.filter((c) => !c.archived).length <= 1) {
      onNotify('Mantenha pelo menos um cartão ativo no aplicativo.');
      return;
    }
    const nextCards = allCards.map((c) =>
      c.id === cardId ? { ...c, archived: nextArchived } : c
    );
    onSaveCards(nextCards);
    setConfirmDeleteCardId(null);
    onNotify(
      nextArchived
        ? `Cartão "${target.name}" arquivado (histórico preservado).`
        : `Cartão "${target.name}" reativado.`
    );
  };

  const handleConfirmDeleteCard = (cardId: string) => {
    const target = allCards.find((c) => c.id === cardId);
    if (!target) return;
    if (allCards.filter((c) => !c.archived && c.id !== cardId).length === 0) {
      onNotify('Mantenha pelo menos um cartão ativo no aplicativo.');
      return;
    }
    const nextCards = allCards.filter((c) => c.id !== cardId);
    onSaveCards(nextCards);
    setConfirmDeleteCardId(null);
    onNotify(`Cartão "${target.name}" removido da lista.`);
  };

  const handleSaveTemplates = (e: FormEvent) => {
    e.preventDefault();
    const updated: MonthlyPaymentTemplateItem[] = templatesDraft
      .filter((t) => t.name.trim().length > 0)
      .map((t) => ({
        id: t.id,
        name: t.name.trim(),
        defaultExpected: Number(Math.max(0, parseBRL(t.defaultExpectedStr)).toFixed(2)),
        autoSource: t.autoSource,
        isZeuProLabore: t.isZeuProLabore,
        category: t.category,
      }));
    onSaveMonthlyTemplates(updated);
    onNotify('Itens padrão da lista mensal salvos.');
  };

  const handleAddTemplateItem = () => {
    const cleanName = newTemplateName.trim();
    if (!cleanName) return;
    const val = Math.max(0, parseBRL(newTemplateValue));
    setTemplatesDraft((prev) => [
      ...prev,
      {
        id: generateId('tpl'),
        name: cleanName,
        defaultExpectedStr: val.toFixed(2).replace('.', ','),
        autoSource: 'manual',
        category: 'fixo',
      },
    ]);
    setNewTemplateName('');
    setNewTemplateValue('');
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      onImportBackupJSON(text);
    } catch {
      onNotify('Não foi possível ler o arquivo de backup.');
    } finally {
      if (backupInputRef.current) backupInputRef.current.value = '';
    }
  };

  const formattedLastSync = db.sheetsMeta.lastSyncedAt
    ? new Date(db.sheetsMeta.lastSyncedAt).toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  const formattedLastCheck = db.sheetsMeta.lastCheckedAt
    ? new Date(db.sheetsMeta.lastCheckedAt).toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  const savedSpreadsheetId = db.sheetsMeta.spreadsheetId?.trim() || '';
  const hasSpreadsheetId = savedSpreadsheetId.length > 0;
  const openSpreadsheetHref = hasSpreadsheetId ? buildSpreadsheetOpenUrl(savedSpreadsheetId) : '';
  const locateDriveHref = buildDriveLocateUrl(db.sheetsMeta.folderId);
  const effectiveLinkStatus: SpreadsheetLinkStatus =
    db.sheetsMeta.linkStatus || (hasSpreadsheetId ? 'unverified' : 'unverified');

  const linkStatusConfig: Record<
    SpreadsheetLinkStatus,
    { label: string; badgeClass: string; Icon: typeof CheckCircle2 }
  > = {
    linked: {
      label: 'Vinculada',
      badgeClass:
        'bg-[#047857]/12 dark:bg-[#10B981]/15 text-[#047857] dark:text-[#10B981] border-[#047857]/30 dark:border-[#10B981]/30',
      Icon: CheckCircle2,
    },
    not_found: {
      label: 'Não encontrada',
      badgeClass:
        'bg-[#B91C1C]/12 dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#EF4444] border-[#B91C1C]/30 dark:border-[#EF4444]/30',
      Icon: AlertCircle,
    },
    no_permission: {
      label: 'Sem permissão',
      badgeClass:
        'bg-[#B45309]/12 dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#F59E0B] border-[#B45309]/30 dark:border-[#F59E0B]/30',
      Icon: ShieldAlert,
    },
    unverified: {
      label: hasSpreadsheetId ? 'Aguardando verificação' : 'Não vinculada',
      badgeClass:
        'bg-[#475569]/10 dark:bg-[#94A3B8]/15 text-[#475569] dark:text-[#94A3B8] border-[#CBD5E1] dark:border-[#334155]',
      Icon: AlertTriangle,
    },
  };

  const currentStatusBadge = linkStatusConfig[effectiveLinkStatus];
  const StatusBadgeIcon = currentStatusBadge.Icon;

  const handleSearchDrive = async (queryOverride?: string) => {
    setIsLoadingDrive(true);
    setReconnectFeedback(null);
    try {
      const q = typeof queryOverride === 'string' ? queryOverride : driveSearchQuery;
      const { files, error } = await onListDriveSpreadsheets(q);
      setDriveSearchedOnce(true);
      setDriveFiles(files);
      if (error) {
        setReconnectFeedback({ tone: 'error', message: error });
      }
    } finally {
      setIsLoadingDrive(false);
    }
  };

  const handleToggleReconnectPanel = () => {
    const next = !reconnectOpen;
    setReconnectOpen(next);
    setReconnectFeedback(null);
    if (next && !driveSearchedOnce && !isLoadingDrive) {
      void handleSearchDrive('');
    }
  };

  const handleConnectByInput = async (e: FormEvent) => {
    e.preventDefault();
    if (!manualIdOrUrl.trim()) {
      setReconnectFeedback({
        tone: 'error',
        message: 'Cole a URL completa ou o ID da planilha do Google Sheets.',
      });
      return;
    }
    setIsConnectingSheet(true);
    setReconnectFeedback(null);
    try {
      const result = await onConnectSpreadsheet(manualIdOrUrl.trim());
      if (result.status === 'linked') {
        setManualIdOrUrl('');
        setReconnectOpen(false);
      } else {
        setReconnectFeedback({ tone: 'error', message: result.message });
      }
    } finally {
      setIsConnectingSheet(false);
    }
  };

  const handleSelectDriveFile = async (file: DriveSpreadsheetCandidate) => {
    setIsConnectingSheet(true);
    setReconnectFeedback(null);
    try {
      const result = await onConnectSpreadsheet(file.id);
      if (result.status === 'linked') {
        setReconnectOpen(false);
      } else {
        setReconnectFeedback({ tone: 'error', message: result.message });
      }
    } finally {
      setIsConnectingSheet(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full sm:max-w-lg max-h-[92vh] flex flex-col bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044]">
          <div>
            <h2
              id="settings-modal-title"
              className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
            >
              Configurações e Sincronização
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              {session.email} · {ROLE_LABEL[realRole]}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Fechar configurações"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* 0. Modo de visualização (Automático | Compacto Celular | Amplo PC) */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-2">
              <Monitor className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Modo de visualização
              </h3>
            </div>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Escolha como prefere visualizar as telas no seu aparelho ou deixe no automático.
            </p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'auto', label: 'Automático', icon: Sparkles },
                  { id: 'compact', label: 'Compacto (Celular)', icon: Smartphone },
                  { id: 'wide', label: 'Amplo (PC)', icon: Monitor },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = displayMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeDisplayMode(opt.id)}
                    className={`min-h-[48px] px-2.5 py-2 rounded-xl border text-xs font-semibold flex flex-col items-center justify-center gap-1 transition-colors text-center ${
                      active
                        ? 'bg-[#0057B8] dark:bg-[#3B82F6] border-[#0057B8] dark:border-[#3B82F6] text-white'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="leading-tight">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Offline / Pending Sync Queue Discreet Strip */}
          {(!isOnline || pendingSyncCount > 0) && (
            <div className="p-3 rounded-xl bg-[#B45309]/10 dark:bg-[#F59E0B]/12 border border-[#B45309]/30 dark:border-[#F59E0B]/30 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-[#B45309] dark:text-[#F59E0B] font-semibold">
                {!isOnline ? (
                  <WifiOff className="w-4 h-4 shrink-0" />
                ) : (
                  <RefreshCw className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {!isOnline
                    ? `Sem internet · ${pendingSyncCount} alteração(ões) na fila local`
                    : `${pendingSyncCount} alteração(ões) aguardando sincronização`}
                </span>
              </div>
              {isOnline && pendingSyncCount > 0 && (
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => void onPushToSheetsNow()}
                  className="min-h-[34px] px-3 rounded-lg bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-[11px] font-semibold disabled:opacity-60"
                >
                  {isSyncing ? 'Sincronizando...' : 'Sincronizar agora'}
                </button>
              )}
            </div>
          )}

          {/* 1. Google Drive & Google Sheets Bidirectional Sync (EXCLUSIVO PARA MASTER) */}
          {isMasterView && (
            <section className="space-y-3 pt-4 border-t border-[#E2E8F0] dark:border-[#243044]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Planilha Google Sheets
                  </h3>
                </div>
                <span className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                  Exclusivo Master
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-3 text-xs">
                {/* Vínculo: Nome, ID curto e Status da última verificação */}
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {db.sheetsMeta.spreadsheetName || SPREADSHEET_NAME}
                      </p>
                      <p className="text-[#475569] dark:text-[#94A3B8] mt-0.5">
                        Pasta no Drive: {DRIVE_FOLDER_NAME}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold shrink-0 ${currentStatusBadge.badgeClass}`}
                    >
                      <StatusBadgeIcon className="w-3.5 h-3.5 shrink-0" />
                      <span>{currentStatusBadge.label}</span>
                    </span>
                  </div>

                  {/* ID curto + botão Verificar vínculo */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#E2E8F0] dark:border-[#243044]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[#475569] dark:text-[#94A3B8]">ID da planilha:</span>
                      <span
                        title={
                          hasSpreadsheetId
                            ? savedSpreadsheetId
                            : 'Nenhum ID salvo ainda. Sincronize ou reconecte.'
                        }
                        className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] num-value px-1.5 py-0.5 rounded bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]"
                      >
                        {formatShortSpreadsheetId(savedSpreadsheetId)}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={isCheckingLink || isSyncing}
                      onClick={() => void onVerifySpreadsheetLink(false)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline disabled:opacity-50"
                      title="Verificar se a planilha vinculada continua acessível no Google Drive"
                    >
                      {isCheckingLink ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      <span>{isCheckingLink ? 'Verificando...' : 'Verificar vínculo'}</span>
                    </button>
                  </div>

                  {/* Detalhe da última verificação + última sincronização */}
                  <div className="space-y-0.5 text-[11px]">
                    {db.sheetsMeta.lastCheckMessage && (
                      <p
                        className={
                          effectiveLinkStatus === 'not_found'
                            ? 'text-[#B91C1C] dark:text-[#EF4444] font-medium'
                            : effectiveLinkStatus === 'no_permission'
                              ? 'text-[#B45309] dark:text-[#F59E0B] font-medium'
                              : 'text-[#475569] dark:text-[#94A3B8]'
                        }
                      >
                        {db.sheetsMeta.lastCheckMessage}
                        {formattedLastCheck ? ` (${formattedLastCheck})` : ''}
                      </p>
                    )}
                    {formattedLastSync && (
                      <p className="text-[#047857] dark:text-[#10B981] font-medium num-value">
                        Última sincronização: {formattedLastSync}
                      </p>
                    )}
                  </div>
                </div>

                {/* Botões de Acesso, Sincronização e Localização */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSyncModal();
                    }}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white font-semibold transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                    <span>Sincronizar agora</span>
                  </button>

                  {hasSpreadsheetId ? (
                    <a
                      href={openSpreadsheetHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-[#0F172A] dark:text-[#F8FAFC] font-semibold hover:border-[#047857] dark:hover:border-[#10B981] transition-colors"
                      title={`Abrir planilha no Google Sheets (${formatShortSpreadsheetId(savedSpreadsheetId)})`}
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-[#047857] dark:text-[#10B981]" />
                      <span>Abrir Planilha</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled
                      title='Nenhuma planilha vinculada ainda. Clique em "Sincronizar agora" ou "Reconectar / Trocar Planilha" para vincular.'
                      className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-white/60 dark:bg-[#141B29]/50 text-[#94A3B8] dark:text-[#64748B] font-semibold cursor-not-allowed"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Abrir Planilha</span>
                    </button>
                  )}

                  <a
                    href={locateDriveHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={
                      db.sheetsMeta.folderId
                        ? `Abrir pasta "${DRIVE_FOLDER_NAME}" no Google Drive`
                        : `Pesquisar "${SPREADSHEET_NAME}" no Google Drive`
                    }
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-[#0F172A] dark:text-[#F8FAFC] font-semibold hover:border-[#0057B8] dark:hover:border-[#3B82F6] transition-colors"
                  >
                    <FolderSearch className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#3B82F6]" />
                    <span>Abrir Pasta no Drive</span>
                  </a>

                  <button
                    type="button"
                    onClick={handleToggleReconnectPanel}
                    className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border font-semibold transition-colors ${
                      reconnectOpen
                        ? 'border-[#0057B8] dark:border-[#3B82F6] bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#3B82F6]'
                        : 'border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0057B8] dark:hover:border-[#3B82F6]'
                    }`}
                  >
                    <Link2 className="w-3.5 h-3.5 text-[#6D28D9] dark:text-[#A78BFA]" />
                    <span>Reconectar / Trocar Planilha</span>
                  </button>
                </div>

                {/* Painel expansível: Reconectar / Trocar Planilha */}
                {reconnectOpen && (
                  <div className="pt-3 mt-1 border-t border-[#E2E8F0] dark:border-[#243044] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        Selecionar outra planilha ou informar URL / ID
                      </p>
                      <button
                        type="button"
                        onClick={() => setReconnectOpen(false)}
                        className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] hover:underline"
                      >
                        Fechar
                      </button>
                    </div>

                    {reconnectFeedback && (
                      <div
                        className={`p-2.5 rounded-lg border text-[11px] font-medium ${
                          reconnectFeedback.tone === 'error'
                            ? 'bg-[#B91C1C]/10 dark:bg-[#EF4444]/15 border-[#B91C1C]/30 dark:border-[#EF4444]/30 text-[#B91C1C] dark:text-[#EF4444]'
                            : 'bg-[#047857]/10 dark:bg-[#10B981]/15 border-[#047857]/30 dark:border-[#10B981]/30 text-[#047857] dark:text-[#10B981]'
                        }`}
                      >
                        {reconnectFeedback.message}
                      </div>
                    )}

                    {/* Informar URL ou ID manualmente */}
                    <form onSubmit={handleConnectByInput} className="space-y-1.5">
                      <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                        Colar URL ou ID da planilha
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={manualIdOrUrl}
                          onChange={(e) => setManualIdOrUrl(e.target.value)}
                          placeholder="https://docs.google.com/spreadsheets/d/..."
                          className="flex-1 min-w-0 px-3 py-2 min-h-[44px] rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                        />
                        <button
                          type="submit"
                          disabled={isConnectingSheet}
                          className="min-h-[38px] px-3 rounded-lg bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
                        >
                          {isConnectingSheet ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Link2 className="w-3.5 h-3.5" />
                          )}
                          <span>Vincular</span>
                        </button>
                      </div>
                    </form>

                    {/* Buscar planilhas existentes no Google Drive */}
                    <div className="space-y-2">
                      <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                        Ou escolher uma planilha existente no Google Drive
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={driveSearchQuery}
                          onChange={(e) => setDriveSearchQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSearchDrive();
                            }
                          }}
                          placeholder="Filtrar por nome (ex: Minimercado)..."
                          className="flex-1 min-w-0 px-3 py-2 min-h-[44px] rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                        />
                        <button
                          type="button"
                          disabled={isLoadingDrive}
                          onClick={() => void handleSearchDrive()}
                          className="min-h-[38px] px-3 rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
                        >
                          {isLoadingDrive ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Search className="w-3.5 h-3.5" />
                          )}
                          <span>Buscar</span>
                        </button>
                      </div>

                      {isLoadingDrive ? (
                        <div className="flex items-center justify-center gap-2 py-4 text-xs text-[#475569] dark:text-[#94A3B8]">
                          <Loader2 className="w-4 h-4 animate-spin text-[#0057B8] dark:text-[#3B82F6]" />
                          <span>Buscando planilhas no Google Drive...</span>
                        </div>
                      ) : driveFiles.length > 0 ? (
                        <ul className="max-h-44 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#E2E8F0] dark:border-[#243044] rounded-xl bg-white dark:bg-[#141B29]">
                          {driveFiles.map((file) => {
                            const isCurrent = file.id === savedSpreadsheetId;
                            const modifiedLabel = file.modifiedTime
                              ? new Date(file.modifiedTime).toLocaleDateString('pt-BR')
                              : null;
                            return (
                              <li
                                key={file.id}
                                className="px-3 py-2.5 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                                    {file.name}
                                  </p>
                                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                                    ID: {formatShortSpreadsheetId(file.id)}
                                    {modifiedLabel ? ` · Atualizada em ${modifiedLabel}` : ''}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={isConnectingSheet || isCurrent}
                                  onClick={() => void handleSelectDriveFile(file)}
                                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0 transition-colors ${
                                    isCurrent
                                      ? 'bg-[#047857]/12 dark:bg-[#10B981]/15 text-[#047857] dark:text-[#10B981] cursor-default'
                                      : 'bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white disabled:opacity-60'
                                  }`}
                                >
                                  {isCurrent ? 'Atual' : 'Selecionar'}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      ) : driveSearchedOnce ? (
                        <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] py-2">
                          Nenhuma planilha encontrada com esse filtro. Você pode colar a URL/ID
                          acima ou clicar em &ldquo;Sincronizar agora&rdquo; para localizar/criar a
                          planilha padrão.
                        </p>
                      ) : null}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* 2. Usuários Autorizados (EXCLUSIVO MASTER) */}
          {isMasterView && (
            <section className="space-y-3 pt-4 border-t border-[#E2E8F0] dark:border-[#243044]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Gestão de Usuários (Config_Usuarios)
                  </h3>
                </div>
                <span className="text-[11px] font-medium text-[#475569] dark:text-[#94A3B8]">
                  Salva na planilha
                </span>
              </div>

              <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#E2E8F0] dark:border-[#243044] rounded-xl overflow-hidden">
                {db.authorizedUsers.map((u) => {
                  const isActive = u.active !== false;
                  const isPrimaryMaster =
                    u.email.trim().toLowerCase() === db.masterEmail.trim().toLowerCase();
                  return (
                    <li
                      key={u.id}
                      className="px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-[#F4F6F8]/50 dark:bg-[#0B0F17]/40"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p
                            className={`text-sm font-semibold truncate ${
                              isActive
                                ? 'text-[#0F172A] dark:text-[#F8FAFC]'
                                : 'text-[#475569] dark:text-[#94A3B8] line-through'
                            }`}
                          >
                            {u.name}
                          </p>
                          {!isPrimaryMaster && !isActive && (
                            <span className="text-[11px] font-semibold text-[#B91C1C] dark:text-[#EF4444]">
                              Inativo
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#475569] dark:text-[#94A3B8] truncate">
                          {u.email}
                        </p>
                      </div>
                      {isPrimaryMaster ? (
                        <span className="text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6] shrink-0">
                          Master (Principal)
                        </span>
                      ) : (
                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-md mr-0.5 ${
                              u.role === 'master'
                                ? 'bg-[#0057B8]/12 dark:bg-[#3B82F6]/20 text-[#0057B8] dark:text-[#93C5FD]'
                                : 'bg-[#0284C7]/12 dark:bg-[#38BDF8]/15 text-[#0284C7] dark:text-[#38BDF8]'
                            }`}
                          >
                            {u.role === 'master' ? 'Master' : 'Sócio'}
                          </span>
                          <button
                            type="button"
                            onClick={() => onToggleAuthorizedUserActive(u.id)}
                            className={`min-h-[40px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                              isActive
                                ? 'border-[#B45309]/40 dark:border-[#F59E0B]/40 text-[#B45309] dark:text-[#F59E0B] hover:bg-[#B45309]/10'
                                : 'border-[#047857]/40 dark:border-[#10B981]/40 text-[#047857] dark:text-[#10B981] hover:bg-[#047857]/10'
                            }`}
                            title={isActive ? 'Desativar acesso sem excluir' : 'Reativar acesso'}
                          >
                            {isActive ? (
                              <>
                                <UserX className="w-3.5 h-3.5" />
                                <span>Desativar</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>Reativar</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveAuthorizedUser(u.id)}
                            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#B91C1C] dark:text-[#EF4444] hover:bg-[#B91C1C]/10"
                            aria-label={`Remover acesso de ${u.email}`}
                            title="Remover usuário"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {userError && (
                <p className="text-xs font-medium text-[#B91C1C] dark:text-[#EF4444]">{userError}</p>
              )}

              <form onSubmit={handleAddUser} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    required
                    placeholder="Nome (ex: Evandro)"
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                  <input
                    type="email"
                    required
                    placeholder="email@gmail.com"
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                  <select
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                    aria-label="Papel do usuário"
                    className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                  >
                    <option value="secundario">Sócio (Operacional)</option>
                    <option value="master">Master (Administrador)</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>
                    Autorizar E-mail ({newUserRole === 'master' ? 'Master' : 'Sócio / Operacional'})
                  </span>
                </button>
              </form>
            </section>
          )}

          {/* 3. Gestão de Cartões de Crédito (CRUD EXCLUSIVO MASTER — Config_Usuarios) */}
          {isMasterView && (
            <section className="space-y-3 pt-4 border-t border-[#E2E8F0] dark:border-[#243044]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#059669] dark:text-[#34D399]" />
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Gestão de Cartões ({allCards.filter((c) => !c.archived).length} ativos)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (cardFormOpen && !editingCardId) {
                      resetCardForm();
                    } else {
                      resetCardForm();
                      setCardFormOpen(true);
                    }
                  }}
                  className="min-h-[34px] px-2.5 rounded-lg bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Novo cartão</span>
                </button>
              </div>

              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Cadastre, edite, arquive ou remova cartões. Salvo automaticamente em{' '}
                <strong>Config_Usuarios</strong> (CARTAO).
              </p>

              {/* Inline Add / Edit Card Form */}
              {cardFormOpen && (
                <form
                  onSubmit={handleSubmitCard}
                  className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#0057B8]/40 dark:border-[#3B82F6]/40 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#0057B8] dark:text-[#3B82F6]">
                      {editingCardId ? 'Editar cartão' : 'Adicionar novo cartão'}
                    </span>
                    <button
                      type="button"
                      onClick={resetCardForm}
                      className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8] hover:underline"
                    >
                      Cancelar
                    </button>
                  </div>

                  {cardFormError && (
                    <p className="text-xs font-semibold text-[#B91C1C] dark:text-[#EF4444]">
                      {cardFormError}
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                        Nome do cartão
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Ex: Nubank Loja"
                        value={cardNameInput}
                        onChange={(e) => setCardNameInput(e.target.value)}
                        className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                        Bandeira
                      </label>
                      <select
                        value={cardBrandInput}
                        onChange={(e) => setCardBrandInput(e.target.value as CardBrand)}
                        className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                      >
                        {CARD_BRAND_OPTIONS.map((brand) => (
                          <option key={brand} value={brand}>
                            {brand}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                        Fechamento
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        value={cardCloseInput}
                        onChange={(e) => setCardCloseInput(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[42px] rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-base sm:text-sm num-value text-[#0F172A] dark:text-[#F8FAFC]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                        Vencimento
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        value={cardDueInput}
                        onChange={(e) => setCardDueInput(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[42px] rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-base sm:text-sm num-value text-[#0F172A] dark:text-[#F8FAFC]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                        Limite (R$)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={cardLimitInput}
                        onChange={(e) => setCardLimitInput(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[42px] rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-base sm:text-sm num-value text-[#0F172A] dark:text-[#F8FAFC]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                        Modo no resumo
                      </label>
                      <select
                        value={cardModeInput}
                        onChange={(e) => setCardModeInput(e.target.value as CardBillingMode)}
                        className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                      >
                        <option value="consolidado">Consolidado (faturas principais)</option>
                        <option value="separado">Subtotal separado (ex: Evandro)</option>
                      </select>
                    </div>
                    <div>
                      <span className="block text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5">
                        Cor de destaque
                      </span>
                      <div className="flex items-center gap-2">
                        {CARD_COLOR_SWATCHES.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => setCardColorInput(hex)}
                            className={`w-7 h-7 rounded-full border-2 transition-transform ${
                              cardColorInput === hex
                                ? 'border-[#0F172A] dark:border-white scale-110'
                                : 'border-transparent'
                            }`}
                            style={{ backgroundColor: hex }}
                            aria-label={`Selecionar cor ${hex}`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="w-full min-h-[44px] rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs sm:text-sm font-semibold"
                  >
                    {editingCardId ? 'Salvar alterações do cartão' : 'Adicionar cartão'}
                  </button>
                </form>
              )}

              {/* Registered Cards List */}
              <div className="space-y-2">
                {allCards.map((card) => {
                  const futureCount = getCardActiveFutureInstallmentsCount(db, card.name);
                  const confirmingDelete = confirmDeleteCardId === card.id;

                  return (
                    <div
                      key={card.id}
                      className={`p-3 rounded-xl border space-y-2 ${
                        card.archived
                          ? 'bg-[#F4F6F8]/60 dark:bg-[#0B0F17]/40 border-[#E2E8F0] dark:border-[#243044] opacity-75'
                          : 'bg-[#F4F6F8] dark:bg-[#0B0F17] border-[#E2E8F0] dark:border-[#243044]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: card.color || '#0057B8' }}
                            />
                            <p className="text-xs sm:text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                              {card.name}
                            </p>
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]">
                              {card.brand}
                            </span>
                            {card.archived && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#B45309]/12 text-[#B45309] dark:text-[#F59E0B]">
                                Arquivado
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-1 num-value">
                            Fecha dia {card.closingDay} · Vence dia {card.dueDay} · Limite{' '}
                            {card.limit > 0 ? formatMoney(card.limit, hideValues) : 'não definido'}
                          </p>
                          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                            Modo:{' '}
                            {card.mode === 'separado'
                              ? 'Subtotal separado'
                              : 'Consolidado'}
                            {futureCount > 0 ? ` · ${futureCount} parcela(s) futura(s)` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEditCard(card)}
                            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#0057B8] dark:text-[#3B82F6] hover:bg-[#0057B8]/10"
                            title={`Editar ${card.name}`}
                            aria-label={`Editar ${card.name}`}
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleArchiveCard(card.id)}
                            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#B45309] dark:text-[#F59E0B] hover:bg-[#B45309]/10"
                            title={
                              card.archived
                                ? `Reativar ${card.name}`
                                : `Arquivar ${card.name} (preserva histórico)`
                            }
                            aria-label={card.archived ? `Reativar ${card.name}` : `Arquivar ${card.name}`}
                          >
                            {card.archived ? (
                              <ArchiveRestore className="w-4 h-4" />
                            ) : (
                              <Archive className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteCardId(confirmingDelete ? null : card.id)
                            }
                            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#B91C1C] dark:text-[#EF4444] hover:bg-[#B91C1C]/10"
                            title={`Excluir ${card.name}`}
                            aria-label={`Excluir ${card.name}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Safe Delete Confirmation with Future Installments Protection */}
                      {confirmingDelete && (
                        <div className="p-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#B91C1C]/40 dark:border-[#EF4444]/40 space-y-2 text-xs">
                          <p className="font-semibold text-[#B91C1C] dark:text-[#EF4444]">
                            {futureCount > 0
                              ? `Atenção: "${card.name}" possui ${futureCount} parcela(s) futura(s) em aberto. Recomendamos Arquivar para preservar todo o histórico.`
                              : `Deseja excluir o cartão "${card.name}"?`}
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            {!card.archived && (
                              <button
                                type="button"
                                onClick={() => handleToggleArchiveCard(card.id)}
                                className="min-h-[36px] px-3 rounded-lg bg-[#B45309] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] text-[11px] font-semibold"
                              >
                                Arquivar cartão (Recomendado)
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleConfirmDeleteCard(card.id)}
                              className="min-h-[36px] px-3 rounded-lg bg-[#B91C1C] dark:bg-[#EF4444] text-white text-[11px] font-semibold"
                            >
                              {futureCount > 0 ? 'Excluir mesmo assim' : 'Confirmar exclusão'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCardId(null)}
                              className="min-h-[36px] px-2.5 rounded-lg border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 3b. Categorias e Subcategorias com Migração Segura (EXCLUSIVO MASTER) */}
          {isMasterView && (
            <section className="space-y-3 pt-4 border-t border-[#E2E8F0] dark:border-[#243044]">
              <CategoryManagerSection
                db={db}
                hideValues={hideValues}
                onSaveCategories={onSaveCategories}
                onMigrateAndSaveCategories={onMigrateAndSaveCategories}
                onNotify={onNotify}
              />
            </section>
          )}

          {/* 4. Edição de itens padrão da lista mensal (EXCLUSIVO MASTER) */}
          {isMasterView && (
          <section className="space-y-3 pt-4 border-t border-[#E2E8F0] dark:border-[#243044]">
            <div className="flex items-center gap-2">
              <ListChecks className="w-4 h-4 text-[#6D28D9] dark:text-[#A78BFA]" />
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Itens padrão da lista mensal
              </h3>
            </div>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Ajuste os valores fixos padrão (Palm, MEI, Internet, Inhouse, Totem...) ou adicione
              novos itens mensais.
            </p>

            <form onSubmit={handleSaveTemplates} className="space-y-2.5">
              <div className="max-h-52 overflow-y-auto space-y-2 pr-1">
                {templatesDraft
                  .filter((t) => !(isSecundarioView && t.isZeuProLabore))
                  .map((tpl) => {
                    const isAuto = tpl.autoSource !== 'manual';
                    return (
                      <div
                        key={tpl.id}
                        className="flex items-center gap-2 p-2 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]"
                      >
                        <input
                          type="text"
                          value={tpl.name}
                          disabled={isAuto}
                          onChange={(e) =>
                            setTemplatesDraft((prev) =>
                              prev.map((item) =>
                                item.id === tpl.id ? { ...item, name: e.target.value } : item
                              )
                            )
                          }
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-65"
                        />
                        <input
                          type="text"
                          inputMode="decimal"
                          disabled={isAuto}
                          value={isAuto ? 'Auto' : tpl.defaultExpectedStr}
                          onChange={(e) =>
                            setTemplatesDraft((prev) =>
                              prev.map((item) =>
                                item.id === tpl.id
                                  ? { ...item, defaultExpectedStr: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="w-24 px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-xs font-semibold num-value text-right text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-65"
                        />
                        {!isAuto && !tpl.isZeuProLabore && (
                          <button
                            type="button"
                            onClick={() =>
                              setTemplatesDraft((prev) => prev.filter((item) => item.id !== tpl.id))
                            }
                            className="p-1.5 rounded-lg text-[#475569] hover:text-[#B91C1C] dark:text-[#94A3B8] dark:hover:text-[#EF4444]"
                            aria-label={`Remover ${tpl.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  placeholder="Novo item mensal..."
                  value={newTemplateName}
                  onChange={(e) => setNewTemplateName(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-2 min-h-[40px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                />
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Valor (R$)"
                  value={newTemplateValue}
                  onChange={(e) => setNewTemplateValue(e.target.value)}
                  className="w-24 px-3 py-2 min-h-[40px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-xs num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
                <button
                  type="button"
                  onClick={handleAddTemplateItem}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white"
                  aria-label="Adicionar item padrão"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              <button
                type="submit"
                className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-[#6D28D9] dark:border-[#A78BFA] text-[#6D28D9] dark:text-[#A78BFA] text-xs sm:text-sm font-semibold hover:bg-[#6D28D9]/5 transition-colors"
              >
                Salvar itens padrão da lista mensal
              </button>
            </form>
          </section>
          )}

          {/* 5. Lixeira (Auditoria e Restauração — EXCLUSIVO MASTER) */}
          {isMasterView && (
          <section className="space-y-3 pt-4 border-t border-[#E2E8F0] dark:border-[#243044]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-[#B91C1C] dark:text-[#EF4444]" />
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Lixeira ({db.trash.length})
                </h3>
              </div>
              <span className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Auditoria / restauração
              </span>
            </div>

            {db.trash.length === 0 ? (
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
                Nenhum item excluído na lixeira.
              </p>
            ) : (
              <ul className="max-h-44 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#E2E8F0] dark:border-[#243044] rounded-xl overflow-hidden">
                {db.trash.map((item) => (
                  <li
                    key={item.id}
                    className="px-3 py-2.5 flex items-center justify-between gap-2 bg-[#F4F6F8]/50 dark:bg-[#0B0F17]/40 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {item.original.description}
                      </p>
                      <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
                        {formatISOToBR(item.original.purchaseDate)} ·{' '}
                        {formatMoney(item.original.amount, hideValues)} · por {item.deletedBy}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRestoreTrashItem(item.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#047857] dark:border-[#10B981] text-[#047857] dark:text-[#10B981] font-semibold shrink-0 hover:bg-[#047857]/10"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restaurar</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          )}

          {/* 6. Backup & Exportação (Todo o Período) — EXCLUSIVO MASTER */}
          {isMasterView && (
          <section className="space-y-3 pt-4 border-t border-[#E2E8F0] dark:border-[#243044]">
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-[#047857] dark:text-[#10B981]" />
                <span>Backup & Exportação (Todo o Período)</span>
              </h3>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                Exporta todo o histórico consolidado, lançamentos de cartões, entradas e
                configurações (exclusivo Master).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const { filename } = downloadDatedExcelBackup(db);
                  onNotify(`Backup Excel 4 abas "${filename}" salvo no dispositivo.`);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold transition-colors"
                title="Baixar snapshot Excel com 4 abas fixas (Historico_Fechamento, Lancamentos_Saidas, Lancamentos_Entradas, Config_Cartoes_Backup)"
              >
                <FileSpreadsheet className="w-4 h-4 shrink-0" />
                <span>Backup Excel (4 abas)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const snap = createDatedBackupSnapshot(db);
                  triggerFileDownload(snap.filename, snap.json, 'application/json');
                  onNotify(`Backup completo "${snap.filename}" exportado.`);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl border border-[#047857]/35 dark:border-[#10B981]/35 bg-[#F4F6F8] dark:bg-[#0B0F17] text-xs font-bold text-[#047857] dark:text-[#10B981] hover:bg-[#047857]/10 transition-colors"
                title="Baixar cópia técnica completa em JSON"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>Backup JSON</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const dateTag = new Date().toISOString().slice(0, 10);
                  triggerFileDownload(
                    `lancamentos-minimercado-inhouse-${dateTag}.csv`,
                    exportTransactionsToCSV(db),
                    'text/csv;charset=utf-8'
                  );
                  onNotify('Planilha de lançamentos (.csv) exportada.');
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0057B8] transition-colors"
              >
                <Download className="w-4 h-4 shrink-0 text-[#0057B8] dark:text-[#3B82F6]" />
                <span>Exportar CSV</span>
              </button>
            </div>

            <input
              ref={backupInputRef}
              type="file"
              accept=".json"
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#475569] dark:text-[#94A3B8] hover:border-[#0057B8] dark:hover:border-[#3B82F6]"
            >
              <Upload className="w-4 h-4" />
              <span>Importar / restaurar backup (.json)</span>
            </button>

            {/* Snapshot de Segurança Pré-Refatoração / Pré-Importação */}
            <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#243044] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Snapshot Local de Segurança (Pré-Importação / Migração)
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    {snapshotMeta
                      ? `Último snapshot: ${new Date(snapshotMeta.createdAt).toLocaleString('pt-BR')} · ${snapshotMeta.reason} (${snapshotMeta.transactionsCount} saídas, ${snapshotMeta.transfersCount} entradas, ${snapshotMeta.historicoCount} ciclos históricos)`
                      : 'Gere uma cópia local instantânea antes de importações em lote ou ajustes estruturais.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onCaptureSafetySnapshot && (
                  <button
                    type="button"
                    onClick={() => {
                      onCaptureSafetySnapshot('Snapshot manual via Configurações');
                      setSnapshotMeta(getLatestSafetySnapshotMeta());
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    <span>Salvar Snapshot Local</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onCaptureSafetySnapshot?.('Download Snapshot JSON');
                    setSnapshotMeta(getLatestSafetySnapshotMeta());
                    const { filename } = downloadSafetySnapshotJson(db);
                    onNotify(`Snapshot JSON "${filename}" baixado e registrado na auditoria.`);
                  }}
                  className="min-h-[36px] px-3 rounded-lg border border-[#047857]/40 text-[#047857] dark:text-[#10B981] bg-white dark:bg-[#141B29] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Baixar Snapshot JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onCaptureSafetySnapshot?.('Download Snapshot CSV');
                    setSnapshotMeta(getLatestSafetySnapshotMeta());
                    const { filename } = downloadSafetySnapshotCsv(db);
                    onNotify(`Snapshot CSV "${filename}" baixado e registrado na auditoria.`);
                  }}
                  className="min-h-[36px] px-3 rounded-lg border border-[#E2E8F0] dark:border-[#243044] text-[#0F172A] dark:text-[#F8FAFC] bg-white dark:bg-[#141B29] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Baixar Snapshot CSV</span>
                </button>
              </div>
            </div>
          </section>
          )}

          {/* 7. Manutenção e Dados Locais (Somente Master) */}
          {isMasterView && (
            <section className="space-y-3 pt-4 border-t border-[#E2E8F0] dark:border-[#243044]">
              <div className="p-4 rounded-2xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] space-y-3">
                <div className="flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Manutenção e Dados Locais
                  </h3>
                </div>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                  Ferramentas do Administrador para sincronizar forçadamente a partir da planilha ou
                  limpar o cache salvo neste aparelho sem apagar seus dados no Google Sheets.
                </p>

                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={onOverwriteFromSheets}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-xs sm:text-sm font-semibold transition-colors disabled:opacity-60"
                  >
                    {isSyncing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CloudDownload className="w-4 h-4" />
                    )}
                    <span>Importar da Planilha (Sobrescrever App)</span>
                  </button>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] leading-snug px-0.5">
                    Lê também a aba <strong>Historico_Fechamento</strong> (modo Histórico/Consolidado)
                    e protege ciclos já travados localmente com dados (como Dezembro 2026), exibindo
                    aviso de conflito/comparativo sem apagar lançamentos existentes.
                  </p>

                  <button
                    type="button"
                    disabled={isSyncing || isComparing || isResolvingAction}
                    onClick={() => void handleRunCompare()}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-[#047857]/50 dark:border-[#10B981]/50 bg-white dark:bg-[#141B29] text-[#047857] dark:text-[#10B981] text-xs sm:text-sm font-semibold hover:bg-[#047857]/10 transition-colors disabled:opacity-60"
                  >
                    {isComparing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Scale className="w-4 h-4" />
                    )}
                    <span>
                      {isComparing
                        ? 'Verificando divergências...'
                        : 'Verificar divergências (App × Planilha)'}
                    </span>
                  </button>

                  {compareError && (
                    <div className="p-2.5 rounded-xl bg-[#B91C1C]/10 border border-[#B91C1C]/30 text-[11px] font-medium text-[#B91C1C] dark:text-[#EF4444]">
                      {compareError}
                    </div>
                  )}

                  {compareReport && (
                    <div className="p-3.5 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] space-y-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                          Divergências App × Planilha
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            compareReport.onlyInAppCount === 0 &&
                            compareReport.onlyInSheetCount === 0 &&
                            compareReport.conflictsCount === 0 &&
                            compareReport.duplicateInAppCount === 0
                              ? 'text-[#047857] dark:text-[#10B981]'
                              : 'text-[#B45309] dark:text-[#F59E0B]'
                          }`}
                        >
                          {compareReport.onlyInAppCount === 0 &&
                          compareReport.onlyInSheetCount === 0 &&
                          compareReport.conflictsCount === 0 &&
                          compareReport.duplicateInAppCount === 0
                            ? '100% em sincronia'
                            : 'Divergências detectadas'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 num-value">
                        <div className="p-2 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17]">
                          <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                            No App ({compareReport.appTxCount} lanç.)
                          </p>
                          <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                            {formatMoney(compareReport.appTxTotal, hideValues)}
                          </p>
                        </div>
                        <div className="p-2 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17]">
                          <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                            Na Planilha ({compareReport.sheetTxCount} lanç.)
                          </p>
                          <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                            {formatMoney(compareReport.sheetTxTotal, hideValues)}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 text-[11px] num-value">
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17]">
                          Só no App: <strong>{compareReport.onlyInAppCount}</strong>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17]">
                          Só na Planilha: <strong>{compareReport.onlyInSheetCount}</strong>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17]">
                          Conflitos: <strong>{compareReport.conflictsCount}</strong>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17]">
                          Duplicidades: <strong>{compareReport.duplicateInAppCount}</strong>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        Batimento RESUMO / Pagamentos Mês com tolerância{' '}
                        <strong>±{formatMoney(compareReport.toleranceBRL ?? 0.05, hideValues)}</strong>
                        {(compareReport.absorbedRoundingCount ?? 0) > 0
                          ? ` · ${compareReport.absorbedRoundingCount} diferença(s) de centavos absorvida(s)`
                          : compareReport.withinTolerance
                            ? ' · Totais dentro da tolerância'
                            : ''}
                      </p>

                      {compareReport.cycleDiffDetails && (
                        <CycleSheetDiffCard
                          diff={compareReport.cycleDiffDetails}
                          hideValues={hideValues}
                        />
                      )}

                      {/* 1. Só no App -> Enviar para Planilha */}
                      {compareReport.onlyInAppItems.length > 0 && (
                        <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                              Somente no App ({compareReport.onlyInAppItems.length})
                            </p>
                            <button
                              type="button"
                              disabled={
                                isResolvingAction ||
                                isSyncing ||
                                Boolean(compareReport.cycleDiffDetails?.cycleLocked)
                              }
                              title={
                                compareReport.cycleDiffDetails?.cycleLocked
                                  ? 'Ciclo Travado — reabra formalmente com motivo no Fechamento antes de alterar.'
                                  : undefined
                              }
                              onClick={async () => {
                                setIsResolvingAction(true);
                                try {
                                  await onPushToSheetsNow();
                                  await handleRunCompare();
                                } finally {
                                  setIsResolvingAction(false);
                                }
                              }}
                              className="min-h-[32px] px-2.5 rounded-lg bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <ArrowUpFromLine className="w-3.5 h-3.5" />
                              <span>Enviar para Planilha</span>
                            </button>
                          </div>
                          <ul className="max-h-28 overflow-y-auto space-y-1 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                            {compareReport.onlyInAppItems.slice(0, 10).map((tx) => (
                              <li key={tx.id} className="flex items-center justify-between gap-2">
                                <span className="truncate">
                                  {formatCompetenciaShort(tx.competencia)} · {tx.description}
                                </span>
                                <span className="num-value font-semibold shrink-0">
                                  {formatMoney(tx.amount, hideValues)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* 2. Só na Planilha -> Puxar da Planilha */}
                      {compareReport.onlyInSheetItems.length > 0 && (
                        <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                              Somente na Planilha ({compareReport.onlyInSheetItems.length})
                            </p>
                            <button
                              type="button"
                              disabled={isResolvingAction || isSyncing}
                              onClick={async () => {
                                setIsResolvingAction(true);
                                try {
                                  onPullSheetItems(compareReport.onlyInSheetItems);
                                  await handleRunCompare();
                                } finally {
                                  setIsResolvingAction(false);
                                }
                              }}
                              className="min-h-[32px] px-2.5 rounded-lg bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-60"
                            >
                              <ArrowDownToLine className="w-3.5 h-3.5" />
                              <span>Puxar da Planilha</span>
                            </button>
                          </div>
                          <ul className="max-h-28 overflow-y-auto space-y-1 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                            {compareReport.onlyInSheetItems.slice(0, 10).map((tx) => (
                              <li key={tx.id} className="flex items-center justify-between gap-2">
                                <span className="truncate">
                                  {formatCompetenciaShort(tx.competencia)} · {tx.description}
                                </span>
                                <span className="num-value font-semibold shrink-0">
                                  {formatMoney(tx.amount, hideValues)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* 3. Conflitos Valor/Status/Mês -> Resolver conflito */}
                      {compareReport.conflictingItems.length > 0 && (
                        <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-2">
                          <p className="text-[11px] font-bold text-[#B45309] dark:text-[#F59E0B]">
                            Valor / Status / Mês divergente ({compareReport.conflictingItems.length})
                          </p>
                          <div className="max-h-48 overflow-y-auto space-y-2">
                            {compareReport.conflictingItems.map((conflict) => (
                              <div
                                key={conflict.id}
                                className="p-2.5 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-1.5 text-[11px]"
                              >
                                <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                                  {conflict.appTx.description} ({conflict.differences.join(', ')})
                                </p>
                                <div className="grid grid-cols-2 gap-2 text-[10px] num-value">
                                  <div>
                                    <span className="text-[#475569] dark:text-[#94A3B8]">App: </span>
                                    <strong>
                                      {formatMoney(conflict.appTx.amount, hideValues)} ·{' '}
                                      {conflict.appTx.checked ? 'Pago' : 'Aberto'} ·{' '}
                                      {formatCompetenciaShort(conflict.appTx.competencia)}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="text-[#475569] dark:text-[#94A3B8]">
                                      Planilha:{' '}
                                    </span>
                                    <strong>
                                      {formatMoney(conflict.sheetTx.amount, hideValues)} ·{' '}
                                      {conflict.sheetTx.checked ? 'Pago' : 'Aberto'} ·{' '}
                                      {formatCompetenciaShort(conflict.sheetTx.competencia)}
                                    </strong>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 pt-0.5">
                                  <button
                                    type="button"
                                    disabled={isResolvingAction}
                                    onClick={async () => {
                                      setIsResolvingAction(true);
                                      try {
                                        await onResolveConflict(conflict, 'app');
                                        await handleRunCompare();
                                      } finally {
                                        setIsResolvingAction(false);
                                      }
                                    }}
                                    className="min-h-[30px] px-2.5 rounded-lg bg-[#0057B8] dark:bg-[#3B82F6] text-white text-[11px] font-semibold disabled:opacity-60"
                                  >
                                    Usar App
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isResolvingAction}
                                    onClick={async () => {
                                      setIsResolvingAction(true);
                                      try {
                                        await onResolveConflict(conflict, 'sheet');
                                        await handleRunCompare();
                                      } finally {
                                        setIsResolvingAction(false);
                                      }
                                    }}
                                    className="min-h-[30px] px-2.5 rounded-lg bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-[11px] font-semibold disabled:opacity-60"
                                  >
                                    Usar Planilha
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 4. Possíveis duplicidades -> Mover para Lixeira */}
                      {compareReport.duplicateAppItems.length > 0 && (
                        <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-2">
                          <p className="text-[11px] font-bold text-[#B91C1C] dark:text-[#EF4444]">
                            Possíveis duplicidades no App ({compareReport.duplicateAppItems.length})
                          </p>
                          <div className="max-h-40 overflow-y-auto space-y-1.5">
                            {compareReport.duplicateAppItems.map((dup) => (
                              <div
                                key={dup.tx.id}
                                className="p-2 rounded-lg bg-[#B91C1C]/6 dark:bg-[#EF4444]/10 border border-[#B91C1C]/25 flex items-center justify-between gap-2 text-[11px]"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                                    {dup.tx.description}
                                  </p>
                                  <p className="text-[10px] text-[#475569] dark:text-[#94A3B8] num-value">
                                    {formatISOToBR(dup.tx.purchaseDate)} ·{' '}
                                    {formatMoney(dup.tx.amount, hideValues)} · {dup.reason}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={
                                    isResolvingAction || isCycleLocked(db, dup.tx.competencia)
                                  }
                                  title={
                                    isCycleLocked(db, dup.tx.competencia)
                                      ? `Ciclo ${dup.tx.competencia} Travado — reabra formalmente com motivo no Fechamento antes de excluir.`
                                      : undefined
                                  }
                                  onClick={async () => {
                                    setIsResolvingAction(true);
                                    try {
                                      onTrashDuplicate(dup.tx.id);
                                      await handleRunCompare();
                                    } finally {
                                      setIsResolvingAction(false);
                                    }
                                  }}
                                  className="min-h-[32px] px-2.5 rounded-lg border border-[#B91C1C] dark:border-[#EF4444] text-[#B91C1C] dark:text-[#EF4444] text-[11px] font-semibold shrink-0 hover:bg-[#B91C1C]/10 disabled:opacity-40"
                                >
                                  {isCycleLocked(db, dup.tx.competencia)
                                    ? 'Travado'
                                    : 'Mover p/ Lixeira'}
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={() => setConfirmResetOpen(true)}
                    className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-[#B91C1C]/40 dark:border-[#EF4444]/40 bg-white dark:bg-[#141B29] text-[#B91C1C] dark:text-[#EF4444] text-xs font-semibold hover:bg-[#B91C1C]/10 transition-colors disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Zerar Aplicativo (Cache Local)</span>
                  </button>
                </div>
              </div>

              {/* 7b. Log de Auditoria (Exclusivo Master) */}
              <div className="p-4 rounded-2xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-[#6D28D9] dark:text-[#A78BFA]" />
                    <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Log de Auditoria ({db.auditLog?.length || 0})
                    </h3>
                  </div>
                  <span className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Quem · Data/Hora · Ação
                  </span>
                </div>

                {!db.auditLog || db.auditLog.length === 0 ? (
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                    Nenhuma ação registrada ainda. As próximas alterações serão gravadas aqui.
                  </p>
                ) : (
                  <ul className="max-h-48 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#E2E8F0] dark:border-[#243044] rounded-xl bg-white dark:bg-[#141B29]">
                    {db.auditLog.slice(0, 40).map((entry) => (
                      <li key={entry.id} className="px-3 py-2 text-xs space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                            {entry.action}
                          </span>
                          <span className="text-[10px] text-[#475569] dark:text-[#94A3B8] num-value shrink-0">
                            {new Date(entry.timestamp).toLocaleString('pt-BR', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        {entry.detail && (
                          <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate">
                            {entry.detail}
                          </p>
                        )}
                        <p className="text-[10px] text-[#64748B] dark:text-[#94A3B8] truncate">
                          por {entry.userEmail}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}

          {/* 8. Sair da conta */}
          <section className="pt-4 border-t border-[#E2E8F0] dark:border-[#243044] space-y-3">
            <button
              type="button"
              onClick={onLogout}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#B91C1C]/40 dark:border-[#EF4444]/40 text-[#B91C1C] dark:text-[#EF4444] text-sm font-semibold hover:bg-[#B91C1C]/10 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>Sair da conta</span>
            </button>
            <footer className="print:hidden pt-1 text-center text-[11px] text-[#64748B] dark:text-[#94A3B8] num-value">
              Gestão Minimercado InHouse · <strong className="font-semibold">{APP_VERSION}</strong>{' '}
              · Última atualização: {APP_BUILD_TIME_BR}
            </footer>
          </section>
        </div>
      </div>

      {/* Explicit Confirmation Modal for Reset Local Cache */}
      {confirmResetOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="reset-cache-title"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#B91C1C]/12 dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#EF4444] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3
                  id="reset-cache-title"
                  className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Zerar Aplicativo (Limpar Cache Local)?
                </h3>
                <p className="text-xs sm:text-sm text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                  Isso limpa apenas o navegador/celular e{' '}
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    NÃO apaga nada na sua planilha do Google Sheets
                  </strong>
                  .
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#475569] dark:text-[#94A3B8]">
              Sua conta Google permanecerá conectada e você verá um botão imediato para{' '}
              <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                Importar novamente da Planilha
              </strong>
              .
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs sm:text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmResetOpen(false);
                  onResetLocalCache();
                }}
                className="min-h-[42px] px-4 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] dark:bg-[#EF4444] text-white text-xs sm:text-sm font-semibold"
              >
                Confirmar limpeza local
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
