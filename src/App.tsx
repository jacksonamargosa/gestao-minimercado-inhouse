import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  BarChart3,
  Calculator,
  Clock,
  CloudDownload,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FileSearch,
  HelpCircle,
  Loader2,
  Menu,
  Moon,
  ReceiptText,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Store,
  Sun,
  UserCheck,
  Wallet,
  Zap,
} from 'lucide-react';
import type {
  AuthUserSession,
  BillEditScope,
  BillOrPixEditPayload,
  BulkTransactionEditPayload,
  CardOrProjectionEditPayload,
  CashflowCheckpoint,
  CategoryConfig,
  CreditCardConfig,
  CycleSimulationState,
  DisplayMode,
  CloudWriteQueueStatus,
  DuplicateConflictPair,
  DuplicateResolutionDecision,
  EvandroConferenciaStatus,
  EvandroReportSnapshot,
  FinanceTransaction,
  HistoricalClosingSummary,
  InterTransferDuplicatePair,
  InterTransferEntry,
  InvoiceReconciliationRecord,
  LocalFinanceDB,
  LockedCycleImportConflict,
  MainTab,
  MonthlyClosingRecord,
  MonthlyPaymentTemplateItem,
  OfficialPaymentFilter,
  RecurringExpenseRule,
  RemoteSyncVersionMeta,
  SheetComparisonReport,
  SheetConflictItem,
  ShoppbudTracker,
  SimulationCloudSettings,
  TrashItem,
  UserRole,
} from './types/finance';
import { useTheme } from './hooks/useTheme';
import {
  clampDateInCompetencia,
  formatCompetenciaLong,
  formatMoney,
  generateId,
  getCurrentCompetencia,
  getTodayISO,
} from './utils/format';
import {
  clearCachedAccessToken,
  getCachedAccessToken,
  initGoogleSession,
  signInWithGoogleGmail,
  signOutGoogleGmail,
  trySilentTokenRefresh,
} from './services/googleAuth';
import {
  compareAppWithGoogleSheets,
  connectExistingSpreadsheet,
  deleteHistoricoFechamentoRowBackground,
  ensureDriveSpreadsheet,
  fetchAuthorizedUsersFromSheets,
  fetchRemoteSyncVersionMeta,
  listDriveSpreadsheets,
  pullFromGoogleSheets,
  pushToGoogleSheets,
  syncConfigUsuariosBackground,
  syncFechamentoMensalBackground,
  upsertHistoricoFechamentoRowBackground,
  verifySpreadsheetLink,
  WorkspaceAuthError,
  type DriveSpreadsheetCandidate,
  type SpreadsheetVerificationResult,
} from './services/googleSheetsSync';
import {
  appendAuditLog,
  applyBillOrPixEdit,
  applyCardOrProjectionEdit,
  buildCardCyclesFromCards,
  buildClonedFixedExpensesFromPreviousMonth,
  cleanupStaleCompletedInstallmentProjections,
  computePartnership7030Split,
  createEvandroPixSettlementTransaction,
  createInitialDB,
  DB_STORAGE_KEY,
  enqueuePendingSync,
  findPotentialDuplicates,
  findPotentialTransferDuplicates,
  getReconciliationToleranceBRL,
  getTransactionGrupoParcelamentoId,
  isCycleLocked,
  loadLocalDB,
  looksLikeConsolidatedInvoiceTx,
  migrateCategoryRecords,
  normalizeLeneToZeuText,
  normalizeReconciliationToleranceBRL,
  reconcileInvoiceWithInstallments,
  saveLocalDB,
  upsertTransactionsWithCanonicalMerge,
  type ManualInvoiceLinkPatch,
} from './storage/localDb';
import { SignedOutScreen } from './components/SignedOutScreen';
import { FluxoCaixaTab } from './components/FluxoCaixaTab';
import { ComprasCustosTab } from './components/ComprasCustosTab';
import { ExtratoTab } from './components/ExtratoTab';
import { FechamentoConfigTab } from './components/FechamentoConfigTab';
import { LancamentoRapidoTab } from './components/LancamentoRapidoTab';
import { ProjecaoGraficosTab } from './components/ProjecaoGraficosTab';
import { InvoiceConferenceDrawer } from './components/InvoiceConferenceDrawer';
import type { RecurringBatchItemPayload } from './components/RecurringBatchLauncher';
import { AuditDetailsDrawer, type AuditDrawerSection } from './components/AuditDetailsDrawer';
import { DuplicateConflictModal, TransferDuplicateModal } from './components/DuplicateConflictModal';
import { GlobalFinanceSearch } from './components/GlobalFinanceSearch';
import { MonthlyPendingInbox } from './components/MonthlyPendingInbox';
import { GuideModal } from './components/GuideModal';
import { SettingsModal } from './components/SettingsModal';
import { SyncConfirmModal } from './components/SyncConfirmModal';
import { MobileMenuSheet } from './components/MobileMenuSheet';
import { PWAInstallButton } from './components/PWAInstallButton';
import { QuickActionFab, type QuickCaptureMode } from './components/QuickActionFab';
import { QuickCaptureModal, type QuickCapturePreset } from './components/QuickCaptureModal';
import {
  ImportConflictDiffModal,
  type CycleRowResolutionPayload,
} from './components/ImportConflictDiffModal';
import {
  APP_BUILD_TIME_BR,
  APP_VERSION,
  SCHEMA_VERSION,
  isRemoteVersionNewer,
} from './utils/appVersion';
import {
  forceReloadToLatestBundle,
  forceServiceWorkerUpdate,
  OutdatedAppVersionError,
} from './utils/pwaVersionGuard';
import {
  appendTombstonesRespectingLock,
  createTombstonesForTransactions,
} from './utils/syncTombstones';
import { loadDBFromIndexedDB } from './storage/indexedDbMirror';
import {
  downloadDatedExcelBackup,
  downloadSafetySnapshotCsv,
  downloadSafetySnapshotJson,
  savePreRefactorSnapshotLocal,
} from './utils/backupWorkbook';
import {
  getSnapshotOriginInfo,
  invalidateStalePwaCache,
} from './utils/duplicityAudit';
import {
  applyScopedCleanupToDB,
  type CleanupScopeId,
} from './utils/scopedCleanup';
import {
  canUserMutateTransaction,
  normalizeUserRoleInput,
} from './utils/rolePermissions';

const HIDE_VALUES_STORAGE_KEY = 'inhouse_hide_values_v2';
const DISPLAY_MODE_STORAGE_KEY = 'inhouse_display_mode_v1';

interface PendingDuplicateBatch {
  allIncoming: FinanceTransaction[];
  conflicts: DuplicateConflictPair[];
  recurringRule?: RecurringExpenseRule;
  successMessage?: string;
  replaceTransactionIds?: string[];
}

const BASE_TABS: Array<{
  id: MainTab;
  label: string;
  userLabel: string;
  shortLabel: string;
  icon: ComponentType<{ className?: string }>;
  masterOnly?: boolean;
}> = [
  {
    id: 'projecao',
    label: 'Projeção & Gráficos',
    userLabel: 'Projeção & Gráficos',
    shortLabel: 'Projeção',
    icon: BarChart3,
  },
  {
    id: 'balanco',
    label: 'Balanço',
    userLabel: 'Teto de Compras',
    shortLabel: 'Balanço',
    icon: Wallet,
  },
  {
    id: 'lancamento_rapido',
    label: 'Lançamento Rápido',
    userLabel: 'Lançar Rápido',
    shortLabel: 'Rápido',
    icon: Zap,
  },
  {
    id: 'entradas',
    label: 'Entradas',
    userLabel: 'Entradas',
    shortLabel: 'Entradas',
    icon: ArrowDownLeft,
    masterOnly: true,
  },
  {
    id: 'compras_custos',
    label: 'Saídas',
    userLabel: 'Saídas',
    shortLabel: 'Saídas',
    icon: CreditCard,
  },
  {
    id: 'extrato',
    label: 'Extrato',
    userLabel: 'Extrato',
    shortLabel: 'Extrato',
    icon: ReceiptText,
  },
  {
    id: 'fechamento',
    label: 'Fechamento',
    userLabel: 'Fechamento',
    shortLabel: 'Fechar',
    icon: Calculator,
    masterOnly: true,
  },
];

export default function App() {
  const { theme, toggleTheme } = useTheme();

  // Local deterministic database
  const [db, setDb] = useState<LocalFinanceDB>(() => loadLocalDB());
  const dbRef = useRef(db);
  dbRef.current = db;

  useEffect(() => {
    saveLocalDB(db);
  }, [db]);

  // Recover mirrored DB from IndexedDB if localStorage was cleared
  useEffect(() => {
    let active = true;
    try {
      const hasLocal = Boolean(window.localStorage.getItem(DB_STORAGE_KEY));
      if (!hasLocal) {
        void loadDBFromIndexedDB().then((mirrored) => {
          if (active && mirrored && mirrored.transactions) {
            setDb(mirrored);
          }
        });
      }
    } catch {
      // Ignore storage access errors
    }
    return () => {
      active = false;
    };
  }, []);

  // Privacy eye toggle
  const [hideValues, setHideValues] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(HIDE_VALUES_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(HIDE_VALUES_STORAGE_KEY, hideValues ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, [hideValues]);

  // Display mode selector ('auto' | 'compact' | 'wide')
  const [displayMode, setDisplayMode] = useState<DisplayMode>(() => {
    try {
      const saved = window.localStorage.getItem(DISPLAY_MODE_STORAGE_KEY);
      if (saved === 'compact' || saved === 'wide' || saved === 'auto') return saved;
    } catch {
      // Ignore storage errors
    }
    return 'auto';
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(DISPLAY_MODE_STORAGE_KEY, displayMode);
    } catch {
      // Ignore storage errors
    }
  }, [displayMode]);

  // Auth & Workspace token (in-memory only!)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isVerifyingAccess, setIsVerifyingAccess] = useState(false);
  const [session, setSession] = useState<AuthUserSession | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const verifiedRemoteAccessRef = useRef<string | null>(null);

  // Exclusive Master view-mode toggle ("Ver como Master" / "Ver como Secundário")
  const [previewAsSecundario, setPreviewAsSecundario] = useState(false);

  // Explicit write-queue status for grossSales, Zeu deposits, and imports ("Pendente" -> "Sincronizado na nuvem" -> "Erro")
  const [cloudWriteStatus, setCloudWriteStatus] = useState<CloudWriteQueueStatus>({
    status: 'idle',
    label: '',
    updatedAt: '',
  });

  // Google Sheets sync state & network status
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [importLockedConflicts, setImportLockedConflicts] = useState<LockedCycleImportConflict[]>(
    []
  );
  const [outdatedRemoteVersion, setOutdatedRemoteVersion] =
    useState<RemoteSyncVersionMeta | null>(() => {
      const meta = db.sheetsMeta?.remoteSyncVersion;
      return meta && isRemoteVersionNewer(meta) ? meta : null;
    });
  const [isSyncing, setIsSyncing] = useState(false);
  const [isRefreshingToken, setIsRefreshingToken] = useState(false);
  const [isCheckingLink, setIsCheckingLink] = useState(false);
  const initialSyncDoneRef = useRef<string | null>(null);
  const verifiedOnOpenRef = useRef(false);
  const autoFlushInFlightRef = useRef(false);
  const silentRefreshAttemptedRef = useRef(false);

  useEffect(() => {
    if (accessToken) {
      silentRefreshAttemptedRef.current = false;
    }
  }, [accessToken]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Force Service Worker update check and remote version gate verification when returning from background
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      void forceServiceWorkerUpdate('app_visibilitychange');
      const sheetId = dbRef.current.sheetsMeta?.spreadsheetId?.trim();
      if (isOnline && accessToken && sheetId) {
        void fetchRemoteSyncVersionMeta(accessToken, sheetId)
          .then((remoteMeta) => {
            if (remoteMeta && isRemoteVersionNewer(remoteMeta)) {
              setOutdatedRemoteVersion(remoteMeta);
            }
          })
          .catch(() => undefined);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [isOnline, accessToken]);

  // Navigation & UI state (5 tabs: Balanço, Entradas, Saídas, Extrato, Fechamento)
  const [activeTab, setActiveTab] = useState<MainTab>('balanco');
  const [selectedCompetencia, setSelectedCompetencia] = useState<string>(() =>
    db.activeCycleId && /^\d{4}-\d{2}$/.test(db.activeCycleId)
      ? db.activeCycleId
      : getCurrentCompetencia()
  );
  const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);
  const [auditClockTick, setAuditClockTick] = useState<number>(() => Date.now());

  useEffect(() => {
    const handleSwUpdate = () => setSwUpdateAvailable(true);
    window.addEventListener('inhouse:sw-update-available', handleSwUpdate);
    return () => window.removeEventListener('inhouse:sw-update-available', handleSwUpdate);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setAuditClockTick(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [selectedPaymentFilter, setSelectedPaymentFilter] = useState<OfficialPaymentFilter>('Todos');
  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [auditDrawerSection, setAuditDrawerSection] = useState<AuditDrawerSection>('checkpoint');
  const [pendingDuplicateBatch, setPendingDuplicateBatch] = useState<PendingDuplicateBatch | null>(
    null
  );
  const [pendingTransferConflict, setPendingTransferConflict] =
    useState<InterTransferDuplicatePair | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [isFirstGuideVisit, setIsFirstGuideVisit] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [quickCaptureMode, setQuickCaptureMode] = useState<QuickCaptureMode>('manual');
  const [quickCapturePreset, setQuickCapturePreset] = useState<QuickCapturePreset>('default');
  const [invoiceImportSignal, setInvoiceImportSignal] = useState(0);
  const [fechamentoProjectionSignal, setFechamentoProjectionSignal] = useState(0);
  const [dueAlertsFilterSignal, setDueAlertsFilterSignal] = useState(0);
  const [invoiceConferenceOpen, setInvoiceConferenceOpen] = useState(false);
  const [invoiceConferenceCard, setInvoiceConferenceCard] = useState<string | null>(null);
  const [justResetCache, setJustResetCache] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'success' | 'warning'>('success');

  const openAuditDrawer = useCallback((section: AuditDrawerSection = 'checkpoint') => {
    setAuditDrawerSection(section);
    setAuditDrawerOpen(true);
  }, []);

  const notify = useCallback((msg: string, tone: 'success' | 'warning' = 'success') => {
    setToastTone(tone);
    setToast(msg);
  }, []);

  const guardVersionWrite = useCallback(
    (actionLabel: string): boolean => {
      if (outdatedRemoteVersion && isRemoteVersionNewer(outdatedRemoteVersion)) {
        notify(
          `Escrita bloqueada (${actionLabel}): versão local ${APP_VERSION} (schema v${SCHEMA_VERSION}) é inferior à planilha (${outdatedRemoteVersion.appVersion} / schema v${outdatedRemoteVersion.schemaVersion}). Recarregue o app para atualizar.`,
          'warning'
        );
        return false;
      }
      return true;
    },
    [outdatedRemoteVersion, notify]
  );

  const pushConfigToSheetsBackground = useCallback(
    async (nextDb: LocalFinanceDB, contextLabel?: string) => {
      const nowIso = new Date().toISOString();
      const sheetId = nextDb.sheetsMeta.spreadsheetId?.trim();
      const token = accessToken || getCachedAccessToken();
      if (!sheetId || !token || !isOnline) {
        setCloudWriteStatus({
          status: 'pending',
          label: 'Pendente',
          context: contextLabel || 'Salvo localmente aguardando envio à nuvem',
          updatedAt: nowIso,
          pendingCount: nextDb.pendingSyncQueue?.length || 1,
        });
        return;
      }
      setCloudWriteStatus({
        status: 'syncing',
        label: 'Pendente · Sincronizando...',
        context: contextLabel,
        updatedAt: nowIso,
      });
      try {
        await syncConfigUsuariosBackground(token, sheetId, nextDb);
        const syncedAt = new Date().toISOString();
        setDb((prev) => ({
          ...prev,
          sheetsMeta: {
            ...prev.sheetsMeta,
            lastSyncedAt: syncedAt,
          },
        }));
        setCloudWriteStatus({
          status: 'synced',
          label: 'Sincronizado na nuvem',
          context: contextLabel,
          updatedAt: syncedAt,
          pendingCount: 0,
        });
      } catch (err) {
        const errMsg =
          err instanceof Error ? err.message : 'Falha ao gravar configuração na nuvem.';
        if (err instanceof WorkspaceAuthError) {
          clearCachedAccessToken();
          setAccessToken(null);
        }
        setDb((prev) =>
          enqueuePendingSync(prev, 'other', contextLabel || 'Simulação pendente de reenvio')
        );
        setCloudWriteStatus({
          status: 'error',
          label: 'Erro',
          context: contextLabel,
          errorMessage: errMsg,
          updatedAt: new Date().toISOString(),
        });
      }
    },
    [accessToken, isOnline]
  );

  const handleChangeCompetencia = useCallback(
    (nextComp: string) => {
      if (!/^\d{4}-\d{2}$/.test(nextComp)) return;
      setSelectedCompetencia(nextComp);
      if (dbRef.current.activeCycleId === nextComp) return;
      const nowIso = new Date().toISOString();
      const prevSettings = dbRef.current.simulationSettings;
      const nextDb: LocalFinanceDB = {
        ...dbRef.current,
        activeCycleId: nextComp,
        simulationSettings: {
          allowSocioEdit: prevSettings?.allowSocioEdit ?? true,
          manualPassThroughPctOverride: prevSettings?.manualPassThroughPctOverride ?? null,
          activeSource: prevSettings?.activeSource ?? 'manual',
          includeZeuInProjection: prevSettings?.includeZeuInProjection ?? true,
          includeZeuFixedBase: prevSettings?.includeZeuFixedBase ?? true,
          updatedAt: nowIso,
          updatedBy: session?.email || prevSettings?.updatedBy || 'master',
        },
      };
      dbRef.current = nextDb;
      saveLocalDB(nextDb);
      setDb(nextDb);
      if (isOnline && (accessToken || getCachedAccessToken())) {
        void pushConfigToSheetsBackground(nextDb);
      }
    },
    [isOnline, accessToken, session?.email, pushConfigToSheetsBackground]
  );

  const handleUpdateCycleSimulation = useCallback(
    (
      competencia: string,
      updater: (prev: CycleSimulationState) => CycleSimulationState,
      summary: string
    ) => {
      if (!guardVersionWrite('Simulação do ciclo')) return;
      const nowIso = new Date().toISOString();
      const actor = session?.email || 'master';
      const defaultIncludeZeu =
        dbRef.current.simulationSettings?.includeZeuInProjection ?? true;
      const defaultIncludeZeuFixedBase =
        dbRef.current.simulationSettings?.includeZeuFixedBase ?? true;
      const prevSim: CycleSimulationState = dbRef.current.simulationByCycle?.[competencia] || {
        cycleId: competencia,
        grossSalesRecords: [],
        zeuReceipts: [],
        includeZeuInProjection: defaultIncludeZeu,
        includeZeuFixedBase: defaultIncludeZeuFixedBase,
        updatedAt: nowIso,
        updatedBy: actor,
      };
      const updatedSim: CycleSimulationState = {
        ...updater(prevSim),
        cycleId: competencia,
        updatedAt: nowIso,
        updatedBy: actor,
      };
      const baseDb: LocalFinanceDB = {
        ...dbRef.current,
        activeCycleId: competencia,
        simulationByCycle: {
          ...(dbRef.current.simulationByCycle || {}),
          [competencia]: updatedSim,
        },
      };
      const loggedDb = appendAuditLog(baseDb, actor, 'Simulação na nuvem', summary);
      const hasCloudToken = isOnline && Boolean(accessToken || getCachedAccessToken());
      const nextDb = hasCloudToken ? loggedDb : enqueuePendingSync(loggedDb, 'other', summary);
      dbRef.current = nextDb;
      saveLocalDB(nextDb);
      setDb(nextDb);
      setCloudWriteStatus({
        status: 'pending',
        label: 'Pendente',
        context: summary,
        updatedAt: nowIso,
        pendingCount: nextDb.pendingSyncQueue?.length || 1,
      });
      if (hasCloudToken) {
        void pushConfigToSheetsBackground(nextDb, summary);
      }
    },
    [guardVersionWrite, session?.email, isOnline, accessToken, pushConfigToSheetsBackground]
  );

  const handleUpdateSimulationSettings = useCallback(
    (patch: Partial<SimulationCloudSettings>, summary: string) => {
      if (!guardVersionWrite('Configuração de simulação')) return;
      const nowIso = new Date().toISOString();
      const actor = session?.email || 'master';
      const prevSettings: SimulationCloudSettings = dbRef.current.simulationSettings || {
        allowSocioEdit: true,
        manualPassThroughPctOverride: null,
        activeSource: 'manual',
        includeZeuInProjection: true,
        includeZeuFixedBase: true,
        updatedAt: nowIso,
        updatedBy: actor,
      };
      const nextSettings: SimulationCloudSettings = {
        ...prevSettings,
        ...patch,
        updatedAt: nowIso,
        updatedBy: actor,
      };
      const baseDb: LocalFinanceDB = {
        ...dbRef.current,
        simulationSettings: nextSettings,
      };
      const loggedDb = appendAuditLog(baseDb, actor, 'Configuração simulação', summary);
      const hasCloudToken = isOnline && Boolean(accessToken || getCachedAccessToken());
      const nextDb = hasCloudToken ? loggedDb : enqueuePendingSync(loggedDb, 'other', summary);
      dbRef.current = nextDb;
      saveLocalDB(nextDb);
      setDb(nextDb);
      setCloudWriteStatus({
        status: 'pending',
        label: 'Pendente',
        context: summary,
        updatedAt: nowIso,
        pendingCount: nextDb.pendingSyncQueue?.length || 1,
      });
      if (hasCloudToken) {
        void pushConfigToSheetsBackground(nextDb, summary);
      }
    },
    [guardVersionWrite, session?.email, isOnline, accessToken, pushConfigToSheetsBackground]
  );

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Auto-restore saved Google session on reopen
  useEffect(() => {
    const unsubscribe = initGoogleSession(
      (restored, token) => {
        setSession(restored);
        if (token) setAccessToken(token);
        setIsCheckingAuth(false);
        setAuthNotice(null);
      },
      () => {
        setSession(null);
        setAccessToken(null);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  // Real access control resolution ('master' | 'secundario') — checks active flag too
  const accessStatus = useMemo<{ authorized: boolean; role: UserRole }>(() => {
    if (!session) return { authorized: false, role: 'secundario' };
    const email = session.email.trim().toLowerCase();
    if (email === db.masterEmail.trim().toLowerCase()) {
      return { authorized: true, role: 'master' };
    }
    const found = db.authorizedUsers.find((u) => u.email.trim().toLowerCase() === email);
    if (!found || found.active === false) {
      return { authorized: false, role: 'secundario' };
    }
    return { authorized: true, role: found.role };
  }, [session, db.masterEmail, db.authorizedUsers]);

  // Remote verification against Config_Usuarios in Google Sheets for non-Master accounts
  // so any Gmail newly added or reactivated by Master in the spreadsheet works immediately
  useEffect(() => {
    if (!session || !accessToken || accessStatus.authorized) return;
    const checkKey = `${session.email.toLowerCase()}|${accessToken.slice(0, 12)}`;
    if (verifiedRemoteAccessRef.current === checkKey) return;
    verifiedRemoteAccessRef.current = checkKey;

    let cancelled = false;
    setIsVerifyingAccess(true);
    (async () => {
      try {
        const res = await fetchAuthorizedUsersFromSheets(
          accessToken,
          dbRef.current.sheetsMeta.spreadsheetId
        );
        if (cancelled) return;
        if (res && res.users.length > 0) {
          setDb((prev) => ({
            ...prev,
            authorizedUsers: res.users,
            sheetsMeta: {
              ...prev.sheetsMeta,
              spreadsheetId: res.spreadsheetId || prev.sheetsMeta.spreadsheetId,
            },
          }));
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          clearCachedAccessToken();
          if (!cancelled) setAccessToken(null);
        }
      } finally {
        if (!cancelled) setIsVerifyingAccess(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [session, accessToken, accessStatus.authorized]);

  // Effective role for rendering: ONLY a real Master can switch into Secundário preview mode
  const effectiveRole: UserRole =
    accessStatus.role === 'master' && previewAsSecundario ? 'secundario' : accessStatus.role;

  // Reset preview toggle if account changes to non-master
  useEffect(() => {
    if (accessStatus.role !== 'master' && previewAsSecundario) {
      setPreviewAsSecundario(false);
    }
  }, [accessStatus.role, previewAsSecundario]);

  // Visible tabs strictly enforce zero leakage of Receitas & Fechamento in Secundário mode
  const visibleTabs = useMemo(
    () => BASE_TABS.filter((tab) => !tab.masterOnly || effectiveRole === 'master'),
    [effectiveRole]
  );

  // Auto-open operational home ('projecao') whenever entering Sócio mode (real Sócio login OR Master simulation)
  const prevEffectiveRoleRef = useRef<UserRole | null>(null);
  useEffect(() => {
    if (prevEffectiveRoleRef.current !== effectiveRole) {
      if (effectiveRole !== 'master') {
        setActiveTab('projecao');
      }
      prevEffectiveRoleRef.current = effectiveRole;
    }
  }, [effectiveRole]);

  // Immediately bounce away from Master-only tabs (Entradas, Fechamento) and close Audit Drawer in Sócio mode
  useEffect(() => {
    if (effectiveRole !== 'master') {
      if (activeTab === 'fechamento' || activeTab === 'entradas') {
        setActiveTab('projecao');
      }
      if (selectedPaymentFilter === 'Boletos e Pix') {
        setSelectedPaymentFilter('Todos');
      }
      if (auditDrawerOpen) {
        setAuditDrawerOpen(false);
      }
    }
  }, [effectiveRole, activeTab, selectedPaymentFilter, auditDrawerOpen]);

  // Global Ctrl+K / Cmd+K shortcut for Instant Global Search (Master)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (effectiveRole !== 'master') return;
        e.preventDefault();
        setGlobalSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [effectiveRole]);

  // Non-destructive auto-provision + initial read from Google Sheets when token is ready
  useEffect(() => {
    if (!session || !accessStatus.authorized || !accessToken) return;
    const syncKey = `${session.email}|${accessToken.slice(0, 12)}`;
    if (initialSyncDoneRef.current === syncKey) return;
    initialSyncDoneRef.current = syncKey;

    let cancelled = false;
    (async () => {
      try {
        const info = await ensureDriveSpreadsheet(
          accessToken,
          dbRef.current.sheetsMeta.spreadsheetId
        );
        const nowIso = new Date().toISOString();
        void forceServiceWorkerUpdate('initial_pull');
        const { mergedDb, importedCounts, remoteSyncVersion } = await pullFromGoogleSheets(
          accessToken,
          info.spreadsheetId,
          {
            ...dbRef.current,
            sheetsMeta: {
              ...dbRef.current.sheetsMeta,
              folderId: info.folderId,
              spreadsheetId: info.spreadsheetId,
              spreadsheetName: info.spreadsheetName,
              spreadsheetUrl: info.spreadsheetUrl,
              linkStatus: 'linked',
              lastCheckedAt: nowIso,
              lastCheckMessage: 'Planilha vinculada e acessível.',
            },
          }
        );
        if (cancelled) return;
        if (remoteSyncVersion && isRemoteVersionNewer(remoteSyncVersion)) {
          setOutdatedRemoteVersion(remoteSyncVersion);
        }
        if (mergedDb.activeCycleId && /^\d{4}-\d{2}$/.test(mergedDb.activeCycleId)) {
          setSelectedCompetencia(mergedDb.activeCycleId);
        }
        setDb({
          ...mergedDb,
          sheetsMeta: {
            ...mergedDb.sheetsMeta,
            folderId: info.folderId,
            spreadsheetId: info.spreadsheetId,
            spreadsheetName: info.spreadsheetName,
            spreadsheetUrl: info.spreadsheetUrl,
            linkStatus: 'linked',
            lastCheckedAt: nowIso,
            lastCheckMessage: 'Planilha vinculada e acessível.',
            lastSyncedAt: nowIso,
          },
        });
        if (info.createdNew) {
          notify(`Planilha "${info.spreadsheetName}" criada no Google Drive.`);
        } else if (importedCounts.lancamentos > 0 || importedCounts.fechamentos > 0) {
          notify('Dados sincronizados com a planilha do Google Drive.');
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof WorkspaceAuthError) {
          clearCachedAccessToken();
          setAccessToken(null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [session, accessStatus.authorized, accessToken, notify]);

  // Automatic background flush of offline pending queue when connectivity returns
  useEffect(() => {
    const pendingCount = db.pendingSyncQueue?.length || 0;
    const sheetId = db.sheetsMeta.spreadsheetId?.trim();
    if (
      !isOnline ||
      !session ||
      !accessStatus.authorized ||
      !accessToken ||
      !sheetId ||
      pendingCount === 0 ||
      isSyncing ||
      autoFlushInFlightRef.current ||
      (outdatedRemoteVersion && isRemoteVersionNewer(outdatedRemoteVersion))
    ) {
      return;
    }

    autoFlushInFlightRef.current = true;
    setCloudWriteStatus({
      status: 'syncing',
      label: 'Pendente · Sincronizando...',
      context: `Enviando ${pendingCount} alteração(ões)`,
      updatedAt: new Date().toISOString(),
      pendingCount,
    });
    void (async () => {
      try {
        await forceServiceWorkerUpdate('auto_flush');
        await pushToGoogleSheets(accessToken, sheetId, dbRef.current);
        const nowIso = new Date().toISOString();
        setDb((prev) => ({
          ...prev,
          pendingSyncQueue: [],
          pendingDeletedTransactionIds: [],
          pendingDeletedCanonicalKeys: [],
          pendingDeletedTransferIds: [],
          sheetsMeta: {
            ...prev.sheetsMeta,
            linkStatus: 'linked',
            lastSyncedAt: nowIso,
            lastCheckedAt: nowIso,
          },
        }));
        setCloudWriteStatus({
          status: 'synced',
          label: 'Sincronizado na nuvem',
          context: `${pendingCount} pendência(s) enviada(s)`,
          updatedAt: nowIso,
          pendingCount: 0,
        });
        notify(`${pendingCount} pendência(s) offline sincronizada(s) com a planilha.`);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Erro ao sincronizar pendências.';
        setCloudWriteStatus({
          status: 'error',
          label: 'Erro',
          errorMessage: errMsg,
          updatedAt: new Date().toISOString(),
          pendingCount,
        });
        if (err instanceof OutdatedAppVersionError) {
          setOutdatedRemoteVersion(err.remoteMeta);
          notify(err.message, 'warning');
        } else if (err instanceof WorkspaceAuthError) {
          clearCachedAccessToken();
          setAccessToken(null);
        }
      } finally {
        autoFlushInFlightRef.current = false;
      }
    })();
  }, [
    isOnline,
    session,
    accessStatus.authorized,
    accessToken,
    db.pendingSyncQueue,
    db.sheetsMeta.spreadsheetId,
    isSyncing,
    notify,
  ]);

  // Auto-display Quick Guide once on first authenticated access per Gmail
  useEffect(() => {
    if (!session || !accessStatus.authorized) return;
    const emailKey = session.email.trim().toLowerCase();
    if (!db.hasSeenGuideByEmail[emailKey]) {
      setIsFirstGuideVisit(true);
      setGuideOpen(true);
    }
  }, [session, accessStatus.authorized, db.hasSeenGuideByEmail]);

  const handleCloseGuide = () => {
    setGuideOpen(false);
    setIsFirstGuideVisit(false);
    if (session) {
      const emailKey = session.email.trim().toLowerCase();
      if (!db.hasSeenGuideByEmail[emailKey]) {
        setDb((prev) => ({
          ...prev,
          hasSeenGuideByEmail: {
            ...prev.hasSeenGuideByEmail,
            [emailKey]: true,
          },
        }));
      }
    }
  };

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const { session: loggedIn, accessToken: token } = await signInWithGoogleGmail();
      setSession(loggedIn);
      if (token) setAccessToken(token);
    } catch (err) {
      console.error('Google sign-in error:', err);
      setAuthNotice(
        err instanceof Error
          ? err.message
          : 'Não foi possível entrar com sua conta Google. Permita pop-ups e tente novamente.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await signOutGoogleGmail();
    setSession(null);
    setAccessToken(null);
    verifiedRemoteAccessRef.current = null;
    initialSyncDoneRef.current = null;
    setPreviewAsSecundario(false);
    setSettingsOpen(false);
    setMobileMenuOpen(false);
    setSyncModalOpen(false);
    setPendingDuplicateBatch(null);
    setPendingTransferConflict(null);
    setActiveTab('balanco');
    setAuditDrawerOpen(false);
    silentRefreshAttemptedRef.current = false;
  };

  // Helper to obtain a live Google Drive/Sheets token on explicit user click
  // Checks in-memory cache synchronously so signInWithPopup runs inside the click gesture
  const resolveTokenForSync = async (): Promise<string | null> => {
    const cached = accessToken || getCachedAccessToken();
    if (cached) {
      if (!accessToken) setAccessToken(cached);
      return cached;
    }
    try {
      const { session: nextSession, accessToken: freshToken } = await signInWithGoogleGmail();
      setSession(nextSession);
      if (freshToken) {
        setAccessToken(freshToken);
        return freshToken;
      }
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Autorização Google cancelada ou bloqueada pelo navegador.',
        'warning'
      );
    }
    return null;
  };

  const handleOpenSyncModal = () => {
    if (effectiveRole !== 'master') return;
    setSyncModalOpen(true);
    const liveToken = accessToken || getCachedAccessToken();
    if (liveToken) {
      if (!accessToken) setAccessToken(liveToken);
      return;
    }
    if (!isOnline || silentRefreshAttemptedRef.current) return;
    silentRefreshAttemptedRef.current = true;
    setIsRefreshingToken(true);
    void trySilentTokenRefresh(session?.email)
      .then((renewed) => {
        if (renewed) {
          setAccessToken(renewed);
          silentRefreshAttemptedRef.current = false;
          notify('Sessão Google renovada automaticamente.');
        }
      })
      .finally(() => {
        setIsRefreshingToken(false);
      });
  };

  const handleReauthorizeOneClick = async () => {
    const token = await resolveTokenForSync();
    if (token) {
      notify('Sessão Google reautorizada! Agora você pode sincronizar.');
    }
  };

  const handleOneClickBackup = () => {
    const { filename } = downloadDatedExcelBackup(dbRef.current);
    notify(`Backup Excel 4 abas "${filename}" salvo no dispositivo.`);
  };

  const handleVerifySpreadsheetLink = useCallback(
    async (silent = false) => {
      if (accessStatus.role !== 'master') return;
      const currentId = dbRef.current.sheetsMeta.spreadsheetId?.trim();
      const nowIso = new Date().toISOString();

      if (!currentId) {
        setDb((prev) => ({
          ...prev,
          sheetsMeta: {
            ...prev.sheetsMeta,
            linkStatus: 'unverified',
            lastCheckedAt: nowIso,
            lastCheckMessage:
              'Nenhuma planilha vinculada ainda. Use "Sincronizar agora" ou "Reconectar / Trocar Planilha".',
          },
        }));
        return;
      }

      setIsCheckingLink(true);
      try {
        const token = silent ? accessToken : await resolveTokenForSync();
        if (!token) {
          if (!silent) {
            setDb((prev) => ({
              ...prev,
              sheetsMeta: {
                ...prev.sheetsMeta,
                linkStatus: 'unverified',
                lastCheckedAt: new Date().toISOString(),
                lastCheckMessage:
                  'Autorize o acesso Google para verificar o vínculo ou use "Sincronizar agora".',
              },
            }));
          }
          return;
        }

        const result = await verifySpreadsheetLink(token, currentId);
        setDb((prev) => ({
          ...prev,
          sheetsMeta: {
            ...prev.sheetsMeta,
            spreadsheetId: result.spreadsheetId,
            spreadsheetName: result.spreadsheetName || prev.sheetsMeta.spreadsheetName,
            folderId: result.folderId || prev.sheetsMeta.folderId,
            spreadsheetUrl: result.spreadsheetUrl || prev.sheetsMeta.spreadsheetUrl,
            linkStatus: result.status,
            lastCheckedAt: new Date().toISOString(),
            lastCheckMessage: result.message,
          },
        }));
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          clearCachedAccessToken();
          setAccessToken(null);
          setDb((prev) => ({
            ...prev,
            sheetsMeta: {
              ...prev.sheetsMeta,
              linkStatus: 'unverified',
              lastCheckedAt: new Date().toISOString(),
              lastCheckMessage:
                'Sessão Google expirada. Clique em "Sincronizar agora" para reautorizar sem perder dados.',
            },
          }));
        } else {
          setDb((prev) => ({
            ...prev,
            sheetsMeta: {
              ...prev.sheetsMeta,
              linkStatus: 'unverified',
              lastCheckedAt: new Date().toISOString(),
              lastCheckMessage:
                err instanceof Error
                  ? err.message
                  : 'Não foi possível verificar o vínculo agora. Use "Sincronizar agora".',
            },
          }));
        }
      } finally {
        setIsCheckingLink(false);
      }
    },
    [accessStatus.role, accessToken]
  );

  // Automatically check link status once (non-blocking) when Master opens Settings with an active token
  useEffect(() => {
    if (!settingsOpen) {
      verifiedOnOpenRef.current = false;
      return;
    }
    if (
      verifiedOnOpenRef.current ||
      accessStatus.role !== 'master' ||
      !accessToken ||
      !dbRef.current.sheetsMeta.spreadsheetId
    ) {
      return;
    }
    verifiedOnOpenRef.current = true;
    void handleVerifySpreadsheetLink(true);
  }, [settingsOpen, accessStatus.role, accessToken, handleVerifySpreadsheetLink]);

  const handleListDriveSpreadsheets = async (
    searchQuery?: string
  ): Promise<{ files: DriveSpreadsheetCandidate[]; error?: string }> => {
    if (accessStatus.role !== 'master') {
      return { files: [], error: 'Apenas o perfil Master pode listar planilhas do Google Drive.' };
    }
    try {
      const token = await resolveTokenForSync();
      if (!token) {
        return {
          files: [],
          error:
            'Autorize o acesso ao Google Drive para buscar planilhas ou clique em "Sincronizar agora".',
        };
      }
      const files = await listDriveSpreadsheets(token, searchQuery);
      return { files };
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
        return {
          files: [],
          error: 'Sessão Google expirada. Clique novamente em buscar ou em "Sincronizar agora".',
        };
      }
      return {
        files: [],
        error:
          err instanceof Error
            ? err.message
            : 'Não foi possível buscar planilhas no Google Drive.',
      };
    }
  };

  const handleConnectSpreadsheet = async (
    idOrUrl: string
  ): Promise<SpreadsheetVerificationResult> => {
    if (accessStatus.role !== 'master') {
      return {
        status: 'no_permission',
        spreadsheetId: '',
        spreadsheetUrl: '',
        message: 'Apenas o perfil Master pode alterar a planilha vinculada.',
      };
    }
    try {
      const token = await resolveTokenForSync();
      if (!token) {
        return {
          status: 'unverified',
          spreadsheetId: '',
          spreadsheetUrl: '',
          message:
            'Autorize o acesso ao Google Drive/Sheets para reconectar ou use "Sincronizar agora".',
        };
      }
      const result = await connectExistingSpreadsheet(token, idOrUrl);
      const nowIso = new Date().toISOString();

      if (result.status === 'linked') {
        setDb((prev) => ({
          ...prev,
          sheetsMeta: {
            ...prev.sheetsMeta,
            spreadsheetId: result.spreadsheetId,
            spreadsheetName: result.spreadsheetName || prev.sheetsMeta.spreadsheetName,
            folderId: result.folderId || '',
            spreadsheetUrl: result.spreadsheetUrl,
            linkStatus: 'linked',
            lastCheckedAt: nowIso,
            lastCheckMessage: result.message,
          },
        }));
        notify(
          `Planilha "${result.spreadsheetName || 'Google Sheets'}" vinculada com sucesso.`
        );
      } else if (
        result.spreadsheetId &&
        result.spreadsheetId === dbRef.current.sheetsMeta.spreadsheetId
      ) {
        setDb((prev) => ({
          ...prev,
          sheetsMeta: {
            ...prev.sheetsMeta,
            linkStatus: result.status,
            lastCheckedAt: nowIso,
            lastCheckMessage: result.message,
          },
        }));
      }
      return result;
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
        return {
          status: 'unverified',
          spreadsheetId: '',
          spreadsheetUrl: '',
          message: 'Sessão Google expirada. Tente novamente ou clique em "Sincronizar agora".',
        };
      }
      return {
        status: 'unverified',
        spreadsheetId: '',
        spreadsheetUrl: '',
        message:
          err instanceof Error
            ? err.message
            : 'Erro ao reconectar a planilha. Use "Sincronizar agora" como alternativa.',
      };
    }
  };

  const handleConfirmPullFromSheets = async () => {
    setIsSyncing(true);
    try {
      await forceServiceWorkerUpdate('pull_from_sheets');
      const token = await resolveTokenForSync();
      if (!token) {
        notify('Autorize o acesso ao Google Drive/Sheets para puxar os dados.', 'warning');
        return;
      }
      const info = await ensureDriveSpreadsheet(token, dbRef.current.sheetsMeta.spreadsheetId);
      const nowIso = new Date().toISOString();
      const { mergedDb, importedCounts, remoteSyncVersion, tombstonedSkippedCount } =
        await pullFromGoogleSheets(token, info.spreadsheetId, dbRef.current);
      if (remoteSyncVersion && isRemoteVersionNewer(remoteSyncVersion)) {
        setOutdatedRemoteVersion(remoteSyncVersion);
      }
      if (mergedDb.activeCycleId && /^\d{4}-\d{2}$/.test(mergedDb.activeCycleId)) {
        setSelectedCompetencia(mergedDb.activeCycleId);
      }
      setDb({
        ...mergedDb,
        sheetsMeta: {
          ...mergedDb.sheetsMeta,
          folderId: info.folderId,
          spreadsheetId: info.spreadsheetId,
          spreadsheetName: info.spreadsheetName,
          spreadsheetUrl: info.spreadsheetUrl,
          linkStatus: 'linked',
          lastCheckedAt: nowIso,
          lastCheckMessage: 'Planilha vinculada e acessível.',
          lastSyncedAt: nowIso,
        },
      });
      setSyncModalOpen(false);
      notify(
        `Leitura concluída: ${importedCounts.lancamentos} lançamento(s), ${importedCounts.fechamentos} fechamento(s)${
          tombstonedSkippedCount > 0
            ? ` · ${tombstonedSkippedCount} exclusão(ões) preservada(s) via Tombstones`
            : ''
        }.`
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
        notify('Sessão Google expirada. Clique em Sincronizar novamente para reautorizar.', 'warning');
      } else {
        notify(
          err instanceof Error ? err.message : 'Erro ao puxar dados do Google Sheets.',
          'warning'
        );
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleConfirmBidirectionalSync = async () => {
    if (!guardVersionWrite('Sincronização bidirecional')) return;
    setIsSyncing(true);
    try {
      await forceServiceWorkerUpdate('bidirectional_sync');
      const token = await resolveTokenForSync();
      if (!token) {
        notify('Autorize o acesso ao Google Drive/Sheets para sincronizar.', 'warning');
        return;
      }
      const info = await ensureDriveSpreadsheet(token, dbRef.current.sheetsMeta.spreadsheetId);
      const nowIso = new Date().toISOString();
      // Merge remote rows first (non-destructive, honoring Tombstones & canonical Upsert), then push unified snapshot
      const { mergedDb, remoteSyncVersion } = await pullFromGoogleSheets(
        token,
        info.spreadsheetId,
        dbRef.current
      );
      if (remoteSyncVersion && isRemoteVersionNewer(remoteSyncVersion)) {
        setOutdatedRemoteVersion(remoteSyncVersion);
        notify(
          `Sincronização de escrita bloqueada: a planilha foi atualizada por ${remoteSyncVersion.appVersion} (schema v${remoteSyncVersion.schemaVersion}). Recarregue o app antes de enviar dados.`,
          'warning'
        );
        return;
      }
      const updatedDb: LocalFinanceDB = {
        ...mergedDb,
        pendingSyncQueue: [],
        sheetsMeta: {
          ...mergedDb.sheetsMeta,
          folderId: info.folderId,
          spreadsheetId: info.spreadsheetId,
          spreadsheetName: info.spreadsheetName,
          spreadsheetUrl: info.spreadsheetUrl,
          linkStatus: 'linked',
          lastCheckedAt: nowIso,
          lastCheckMessage: 'Planilha vinculada e acessível.',
          lastSyncedAt: nowIso,
        },
      };
      await pushToGoogleSheets(token, info.spreadsheetId, updatedDb);
      setDb(
        appendAuditLog(
          {
            ...updatedDb,
            pendingDeletedTransactionIds: [],
            pendingDeletedCanonicalKeys: [],
            pendingDeletedTransferIds: [],
          },
          session?.email || 'usuario',
          'Sincronização bidirecional concluída',
          `${updatedDb.transactions.length} lançamentos sincronizados`
        )
      );
      setSyncModalOpen(false);
      notify('Sincronização bidirecional concluída no Google Sheets (incluindo aba Tombstones).');
    } catch (err) {
      if (err instanceof OutdatedAppVersionError) {
        setOutdatedRemoteVersion(err.remoteMeta);
        notify(err.message, 'warning');
      } else if (err instanceof WorkspaceAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
        notify('Sessão Google expirada. Clique em Sincronizar novamente para reautorizar.', 'warning');
      } else {
        notify(
          err instanceof Error ? err.message : 'Erro ao enviar dados para o Google Sheets.',
          'warning'
        );
      }
    } finally {
      setIsSyncing(false);
    }
  };

  // Direct push of current App state to Google Sheets (used by Pending Queue & Divergence resolver)
  const handlePushToSheetsNow = async () => {
    if (!guardVersionWrite('Envio para Planilha')) return;
    setIsSyncing(true);
    try {
      await forceServiceWorkerUpdate('push_to_sheets');
      const token = await resolveTokenForSync();
      if (!token) {
        notify('Autorize o acesso ao Google Drive/Sheets para enviar os dados.', 'warning');
        return;
      }
      const info = await ensureDriveSpreadsheet(token, dbRef.current.sheetsMeta.spreadsheetId);
      const nowIso = new Date().toISOString();
      await pushToGoogleSheets(token, info.spreadsheetId, dbRef.current);
      setDb((prev) =>
        appendAuditLog(
          {
            ...prev,
            pendingSyncQueue: [],
            pendingDeletedTransactionIds: [],
            pendingDeletedCanonicalKeys: [],
            pendingDeletedTransferIds: [],
            sheetsMeta: {
              ...prev.sheetsMeta,
              folderId: info.folderId,
              spreadsheetId: info.spreadsheetId,
              spreadsheetName: info.spreadsheetName,
              spreadsheetUrl: info.spreadsheetUrl,
              linkStatus: 'linked',
              lastCheckedAt: nowIso,
              lastCheckMessage: 'Planilha vinculada e acessível.',
              lastSyncedAt: nowIso,
            },
          },
          session?.email || 'usuario',
          'Dados enviados para a Planilha',
          `${dbRef.current.transactions.length} lançamentos enviados`
        )
      );
      setCloudWriteStatus({
        status: 'synced',
        label: 'Sincronizado na nuvem',
        context: `${dbRef.current.transactions.length} lançamentos enviados`,
        updatedAt: nowIso,
        pendingCount: 0,
      });
      notify('Dados enviados para o Google Sheets com sucesso.');
    } catch (err) {
      if (err instanceof OutdatedAppVersionError) {
        setOutdatedRemoteVersion(err.remoteMeta);
        notify(err.message, 'warning');
      } else if (err instanceof WorkspaceAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
        notify('Sessão Google expirada. Clique novamente para reautorizar.', 'warning');
      } else {
        notify(
          err instanceof Error ? err.message : 'Erro ao enviar dados para o Google Sheets.',
          'warning'
        );
      }
    } finally {
      setIsSyncing(false);
    }
  };

  // Master Maintenance: Pull from Google Sheets overwriting local app cache completely
  const handleOverwriteFromSheets = async () => {
    setIsSyncing(true);
    try {
      await forceServiceWorkerUpdate('overwrite_from_sheets');
      const token = await resolveTokenForSync();
      if (!token) {
        notify('Autorize o acesso ao Google Drive/Sheets para puxar os dados da planilha.', 'warning');
        return;
      }
      const info = await ensureDriveSpreadsheet(token, dbRef.current.sheetsMeta.spreadsheetId);
      const nowIso = new Date().toISOString();
      // Safety snapshot before batch overwrite import
      savePreRefactorSnapshotLocal(
        dbRef.current,
        'Pré-importação Google Sheets (Sobrescrever App)'
      );
      const { mergedDb, importedCounts, preservedLockedConflicts, remoteSyncVersion } =
        await pullFromGoogleSheets(token, info.spreadsheetId, dbRef.current, {
          overwriteLocal: true,
          preserveLockedLocalCycles: true,
        });
      if (remoteSyncVersion && isRemoteVersionNewer(remoteSyncVersion)) {
        setOutdatedRemoteVersion(remoteSyncVersion);
      }
      if (mergedDb.activeCycleId && /^\d{4}-\d{2}$/.test(mergedDb.activeCycleId)) {
        setSelectedCompetencia(mergedDb.activeCycleId);
      }
      setDb(
        appendAuditLog(
          {
            ...mergedDb,
            pendingSyncQueue: [],
            sheetsMeta: {
              ...mergedDb.sheetsMeta,
              folderId: info.folderId,
              spreadsheetId: info.spreadsheetId,
              spreadsheetName: info.spreadsheetName,
              spreadsheetUrl: info.spreadsheetUrl,
              linkStatus: 'linked',
              lastCheckedAt: nowIso,
              lastCheckMessage: 'Planilha vinculada e acessível.',
              lastSyncedAt: nowIso,
            },
          },
          session?.email || 'usuario',
          'Importou tudo da Planilha (sobrescrever)',
          `${importedCounts.lancamentos} lançamentos · ${importedCounts.historicoFechamento} ciclos históricos${
            preservedLockedConflicts.length > 0
              ? ` · ${preservedLockedConflicts.length} ciclo(s) travado(s) preservado(s)`
              : ''
          }`
        )
      );
      setJustResetCache(false);
      setSettingsOpen(false);
      if (preservedLockedConflicts.length > 0) {
        setImportLockedConflicts(preservedLockedConflicts);
        notify(
          `Importação concluída (${importedCounts.historicoFechamento} ciclos em Historico_Fechamento), mas ${preservedLockedConflicts.length} ciclo(s) divergente(s) aguardam resolução no Diff.`,
          'warning'
        );
      } else {
        notify(
          `App atualizado com a planilha: ${importedCounts.lancamentos} lançamento(s), ${importedCounts.fechamentos} fechamento(s) e ${importedCounts.historicoFechamento} ciclo(s) em Historico_Fechamento.`
        );
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
        notify('Sessão Google expirada. Clique novamente para reautorizar.', 'warning');
      } else {
        notify(
          err instanceof Error ? err.message : 'Erro ao importar dados do Google Sheets.',
          'warning'
        );
      }
    } finally {
      setIsSyncing(false);
    }
  };

  // Diff-oriented Conflict Resolution: Per-row choices ("Manter App" | "Manter Planilha")
  const handleApplyConflictRowChoices = (resolutions: CycleRowResolutionPayload[]) => {
    if (!guardVersionWrite('Resolução de conflito por linha')) return;
    if (resolutions.length === 0) {
      setImportLockedConflicts([]);
      return;
    }

    // Automatic safety snapshot in Backups BEFORE applying any resolution
    handleCaptureSafetySnapshot(
      `Backup pré-resolução de conflito por linha (${resolutions.map((r) => r.competencia).join(', ')})`
    );
    try {
      downloadSafetySnapshotJson(
        dbRef.current,
        `Backups-pre-resolucao-diff-${resolutions[0]?.competencia || selectedCompetencia}`
      );
    } catch {
      // Non-blocking inside sandboxed iframes
    }

    const actor = session?.email || 'master';
    const nowIso = new Date().toISOString();
    const conflictByComp = new Map(importLockedConflicts.map((c) => [c.competencia, c]));

    setDb((prev) => {
      let nextTxs = [...prev.transactions];
      let nextTrash = [...prev.trash];
      let nextTombstones = prev.tombstones || [];

      for (const res of resolutions) {
        const conflict = conflictByComp.get(res.competencia);
        if (!conflict) continue;

        const dropSet = new Set(res.dropAppIds);
        const acceptSheetSet = new Set(res.acceptSheetIds);
        const rejectSheetSet = new Set(res.rejectSheetIds);

        // 1) Drop App-only rows where user picked "Manter Planilha"
        if (dropSet.size > 0) {
          const dropped = nextTxs.filter(
            (tx) => tx.competencia === res.competencia && dropSet.has(tx.id)
          );
          nextTxs = nextTxs.filter(
            (tx) => !(tx.competencia === res.competencia && dropSet.has(tx.id))
          );
          const trashBatch: TrashItem[] = dropped.map((original) => ({
            id: generateId('TRASH'),
            deletedAt: nowIso,
            deletedBy: actor,
            original,
          }));
          nextTrash = [...trashBatch, ...nextTrash].slice(0, 500);
          if (!isCycleLocked(prev, res.competencia)) {
            nextTombstones = appendTombstonesRespectingLock(
              prev,
              createTombstonesForTransactions(dropped, { deletedAt: nowIso })
            );
          }
        }

        // 2) Accept Sheet-only rows where user picked "Manter Planilha"
        if (acceptSheetSet.size > 0 && conflict.sheetCycleTransactions) {
          const toAdd = conflict.sheetCycleTransactions.filter((tx) => acceptSheetSet.has(tx.id));
          if (toAdd.length > 0) {
            const upserted = upsertTransactionsWithCanonicalMerge(nextTxs, toAdd);
            nextTxs = upserted.transactions;
          }
        }

        // 3) Reject Sheet-only rows where user picked "Manter App" (record tombstone if cycle is open)
        if (rejectSheetSet.size > 0 && conflict.sheetCycleTransactions && !isCycleLocked(prev, res.competencia)) {
          const rejected = conflict.sheetCycleTransactions.filter((tx) =>
            rejectSheetSet.has(tx.id)
          );
          if (rejected.length > 0) {
            nextTombstones = appendTombstonesRespectingLock(
              prev,
              createTombstonesForTransactions(rejected, { deletedAt: nowIso })
            );
          }
        }

        // 4) Apply modified-row choices ("Manter App" vs "Manter Planilha")
        if (conflict.modifiedRows && conflict.modifiedRows.length > 0) {
          for (const mod of conflict.modifiedRows) {
            const picked = res.modifiedChoices[mod.local.id];
            if (picked === 'sheet') {
              nextTxs = nextTxs.map((tx) =>
                tx.id === mod.local.id
                  ? { ...mod.remote, id: mod.local.id, updatedAt: nowIso }
                  : tx
              );
            }
          }
        }
      }

      const nextDb: LocalFinanceDB = {
        ...prev,
        transactions: nextTxs,
        trash: nextTrash,
        tombstones: nextTombstones,
      };
      return enqueuePendingSync(
        appendAuditLog(
          nextDb,
          actor,
          'Conflito de importação resolvido linha a linha',
          `Ciclo(s): ${resolutions.map((r) => r.competencia).join(', ')}`
        ),
        'tx',
        `Resolução de conflito Diff (${resolutions.map((r) => r.competencia).join(', ')})`
      );
    });

    setImportLockedConflicts([]);
    notify('Backup salvo e escolhas por linha aplicadas com sucesso.');
  };

  // Global Footer Action 1: "Usar Planilha como Fonte da Verdade" (with automatic Backups snapshot)
  const handleUseSheetAsSourceOfTruth = () => {
    if (importLockedConflicts.length === 0) return;
    const comps = importLockedConflicts.map((c) => c.competencia);
    handleCaptureSafetySnapshot(
      `Backup pré-Fonte da Verdade Planilha (${comps.join(', ')})`
    );
    try {
      downloadSafetySnapshotJson(
        dbRef.current,
        `Backups-pre-planilha-verdade-${comps[0] || selectedCompetencia}`
      );
    } catch {
      // Non-blocking
    }

    const actor = session?.email || 'master';
    const compSet = new Set(comps);
    setDb((prev) => {
      let nextTxs = prev.transactions.filter((tx) => !compSet.has(tx.competencia));
      let nextTrfs = prev.interTransfers.filter((tr) => !compSet.has(tr.competencia));
      const nextClosings = { ...prev.monthlyClosings };
      const nextHist = { ...(prev.historicoFechamento || {}) };

      for (const conflict of importLockedConflicts) {
        if (conflict.sheetCycleTransactions) {
          const upserted = upsertTransactionsWithCanonicalMerge(
            nextTxs,
            conflict.sheetCycleTransactions
          );
          nextTxs = upserted.transactions;
        }
        if (conflict.sheetCycleTransfers) {
          nextTrfs = [...nextTrfs, ...conflict.sheetCycleTransfers];
        }
        if (conflict.sheetCycleClosing) {
          nextClosings[conflict.competencia] = conflict.sheetCycleClosing;
        }
        if (conflict.sheetCycleHistorico) {
          nextHist[conflict.competencia] = conflict.sheetCycleHistorico;
        }
      }

      return appendAuditLog(
        {
          ...prev,
          transactions: nextTxs,
          interTransfers: nextTrfs,
          monthlyClosings: nextClosings,
          historicoFechamento: nextHist,
          pendingSyncQueue: [],
        },
        actor,
        'Usou Planilha como Fonte da Verdade',
        `Ciclo(s) alinhado(s) pela planilha: ${comps.join(', ')}`
      );
    });

    setImportLockedConflicts([]);
    notify(
      `Backup salvo em Backups. Planilha aplicada como fonte da verdade para ${comps.join(', ')}.`
    );
  };

  // Global Footer Action 2: "Forçar Estado Local para Planilha" (with automatic Backups snapshot)
  const handleForceLocalToSheet = async () => {
    if (!guardVersionWrite('Forçar Estado Local para Planilha')) return;
    const comps = importLockedConflicts.map((c) => c.competencia);
    handleCaptureSafetySnapshot(
      `Backup pré-Forçar Estado Local para Planilha (${comps.join(', ')})`
    );
    try {
      downloadSafetySnapshotJson(
        dbRef.current,
        `Backups-pre-forcar-local-${comps[0] || selectedCompetencia}`
      );
    } catch {
      // Non-blocking
    }
    await handlePushToSheetsNow();
    setImportLockedConflicts([]);
  };

  // Master Maintenance: Wipe 100% of local app cache without touching Google Sheets or Google session
  const handleResetLocalCache = () => {
    if (accessStatus.role !== 'master') return;
    try {
      window.localStorage.removeItem(DB_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    const fresh = createInitialDB();
    const preservedMaster = dbRef.current.masterEmail;
    const preservedGuide = dbRef.current.hasSeenGuideByEmail;
    const preservedSheetsMeta = dbRef.current.sheetsMeta;

    setDb({
      ...fresh,
      masterEmail: preservedMaster,
      authorizedUsers: fresh.authorizedUsers.map((u) =>
        u.role === 'master' ? { ...u, email: preservedMaster } : u
      ),
      hasSeenGuideByEmail: preservedGuide,
      sheetsMeta: {
        folderId: preservedSheetsMeta.folderId,
        spreadsheetId: preservedSheetsMeta.spreadsheetId,
        spreadsheetName: preservedSheetsMeta.spreadsheetName,
        spreadsheetUrl: preservedSheetsMeta.spreadsheetUrl,
        linkStatus: preservedSheetsMeta.linkStatus,
        lastCheckedAt: preservedSheetsMeta.lastCheckedAt,
        lastCheckMessage: preservedSheetsMeta.lastCheckMessage,
      },
    });
    setSettingsOpen(false);
    setJustResetCache(true);
    notify(
      'Cache local zerado com sucesso. Sua planilha do Google Sheets não foi alterada.'
    );
  };

  // Master Maintenance: Read-only audit comparing local App cache vs Google Sheets (incl. Historico_Fechamento)
  const handleCompareWithSheets = async (targetCompetencia?: string): Promise<{
    report?: SheetComparisonReport;
    error?: string;
  }> => {
    try {
      const token = await resolveTokenForSync();
      if (!token) {
        return { error: 'Autorize o acesso ao Google Drive/Sheets para confrontar os dados.' };
      }
      const info = await ensureDriveSpreadsheet(token, dbRef.current.sheetsMeta.spreadsheetId);
      const report = await compareAppWithGoogleSheets(
        token,
        info.spreadsheetId,
        dbRef.current,
        info.spreadsheetName,
        targetCompetencia || selectedCompetencia
      );
      return { report };
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
        return { error: 'Sessão Google expirada. Clique novamente para reautorizar.' };
      }
      return {
        error:
          err instanceof Error
            ? err.message
            : 'Não foi possível confrontar o App com a Planilha agora.',
      };
    }
  };

  // Divergence Resolution Handlers (Master only)
  const handlePullSheetItems = (items: FinanceTransaction[]) => {
    if (accessStatus.role !== 'master' || items.length === 0) return;
    const actor = session?.email || 'master';
    setDb((prev) => {
      const existingIds = new Set(prev.transactions.map((t) => t.id));
      const fresh = items.filter((item) => !existingIds.has(item.id));
      if (fresh.length === 0) return prev;
      const next: LocalFinanceDB = {
        ...prev,
        transactions: [...prev.transactions, ...fresh],
      };
      return appendAuditLog(
        next,
        actor,
        'Puxou lançamentos da Planilha',
        `${fresh.length} item(ns) importado(s)`
      );
    });
    notify(`${items.length} lançamento(s) puxado(s) da planilha para o App.`);
  };

  const handleResolveConflict = async (
    conflict: SheetConflictItem,
    winner: 'app' | 'sheet'
  ) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';
    if (winner === 'sheet') {
      setDb((prev) => {
        const next: LocalFinanceDB = {
          ...prev,
          transactions: prev.transactions.map((tx) =>
            tx.id === conflict.appTx.id ? { ...conflict.sheetTx, id: tx.id } : tx
          ),
        };
        return appendAuditLog(
          next,
          actor,
          'Conflito resolvido (Planilha)',
          `${conflict.appTx.description} (${conflict.differences.join(', ')})`
        );
      });
      notify(`Conflito resolvido mantendo os dados da Planilha em "${conflict.appTx.description}".`);
    } else {
      setDb((prev) =>
        appendAuditLog(
          prev,
          actor,
          'Conflito resolvido (App)',
          `${conflict.appTx.description} enviado à Planilha`
        )
      );
      await handlePushToSheetsNow();
    }
  };

  const handleTrashDuplicate = (txId: string) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';
    const target = dbRef.current.transactions.find((t) => t.id === txId);
    if (!target) return;
    if (isCycleLocked(dbRef.current, target.competencia)) {
      notify(
        `Ciclo ${formatCompetenciaLong(target.competencia)} está fechado. Reabra o ciclo com motivo antes de remover cópias.`,
        'warning'
      );
      return;
    }
    setDb((prev) => {
      const trashItem: TrashItem = {
        id: generateId('TRASH'),
        deletedAt: new Date().toISOString(),
        deletedBy: actor,
        original: target,
      };
      const next: LocalFinanceDB = {
        ...prev,
        transactions: prev.transactions.filter((t) => t.id !== txId),
        trash: [trashItem, ...prev.trash].slice(0, 300),
      };
      return enqueuePendingSync(
        appendAuditLog(next, actor, 'Duplicidade movida p/ Lixeira', target.description),
        'tx',
        `Duplicata removida: ${target.description}`
      );
    });
    notify(`Cópia "${target.description}" movida para a Lixeira.`);
  };

  const handleBulkTrashDuplicates = (txIds: string[], competencia: string) => {
    if (!guardVersionWrite('Remoção de duplicidades')) return;
    if (accessStatus.role !== 'master' || txIds.length === 0) return;
    if (isCycleLocked(dbRef.current, competencia)) {
      notify(
        `Ciclo ${formatCompetenciaLong(competencia)} está fechado. Reabra o ciclo com motivo antes de remover cópias.`,
        'warning'
      );
      return;
    }
    void forceServiceWorkerUpdate('bulk_trash_duplicates');
    const actor = session?.email || 'master';
    const idSet = new Set(txIds);
    const targets = dbRef.current.transactions.filter(
      (t) => idSet.has(t.id) && !isCycleLocked(dbRef.current, t.competencia)
    );
    if (targets.length === 0) return;
    const removedSet = new Set(targets.map((t) => t.id));
    const nowIso = new Date().toISOString();
    setDb((prev) => {
      const trashItems: TrashItem[] = targets.map((t) => ({
        id: generateId('TRASH'),
        deletedAt: nowIso,
        deletedBy: actor,
        original: t,
      }));
      const nextTombstones = appendTombstonesRespectingLock(
        prev,
        createTombstonesForTransactions(targets, { deletedAt: nowIso })
      );
      const next: LocalFinanceDB = {
        ...prev,
        transactions: prev.transactions.filter((t) => !removedSet.has(t.id)),
        trash: [...trashItems, ...prev.trash].slice(0, 300),
        tombstones: nextTombstones,
      };
      return enqueuePendingSync(
        appendAuditLog(
          next,
          actor,
          'Duplicidades removidas em lote',
          `${targets.length} cópia(s) movida(s) para a Lixeira (${competencia}) com Tombstones registrados`
        ),
        'tx',
        `Lote anti-duplicidade: ${targets.length} cópia(s) removida(s)`
      );
    });
    notify(`${targets.length} cópia(s) duplicada(s) movida(s) para a Lixeira (Tombstones registrados).`);
  };

  const handleIgnoreDuplicatePairs = (pairIds: string[], competencia: string) => {
    if (accessStatus.role !== 'master' || pairIds.length === 0) return;
    if (isCycleLocked(dbRef.current, competencia)) {
      notify(
        `Ciclo ${formatCompetenciaLong(competencia)} está fechado. Reabra o ciclo com motivo antes de alterar a conferência anti-duplicidade.`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    setDb((prev) => {
      const merged = Array.from(new Set([...(prev.ignoredDuplicatePairs || []), ...pairIds]));
      return appendAuditLog(
        {
          ...prev,
          ignoredDuplicatePairs: merged,
        },
        actor,
        'Duplicidade ignorada',
        `${pairIds.length} suspeita(s) marcada(s) como não duplicada(s) em ${competencia}`
      );
    });
    notify(
      pairIds.length === 1
        ? 'Suspeita ignorada (marcada como não duplicada).'
        : `${pairIds.length} suspeitas ignoradas (marcadas como não duplicadas).`
    );
  };

  const handleSaveClosing = (record: MonthlyClosingRecord) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';

    const nextClosings = {
      ...dbRef.current.monthlyClosings,
      [record.competencia]: record,
    };

    // 1. Instant local cache update (non-blocking)
    const closingAuditDetail = record.zeuManualAdjustmentReason
      ? `${record.competencia} · Ajuste manual Zeu: ${record.zeuManualAdjustmentReason}`
      : record.competencia;
    setDb((prev) =>
      enqueuePendingSync(
        appendAuditLog(
          {
            ...prev,
            monthlyClosings: {
              ...prev.monthlyClosings,
              [record.competencia]: record,
            },
          },
          actor,
          'Fechamento mensal salvo',
          closingAuditDetail
        ),
        'closing',
        `Fechamento ${record.competencia}`
      )
    );

    // 2. Non-blocking background sync strictly to `Fechamento_Mensal`
    const spreadsheetId = dbRef.current.sheetsMeta.spreadsheetId?.trim();
    if (!spreadsheetId || !isOnline) {
      notify(
        !isOnline
          ? 'Sem internet: fechamento salvo localmente e colocado na fila de sincronização.'
          : 'Fechamento salvo localmente. Vincule ou sincronize a planilha quando quiser.'
      );
      return;
    }

    notify('Fechamento salvo. Atualizando Fechamento_Mensal em segundo plano...');

    void (async () => {
      try {
        const token = accessToken || getCachedAccessToken();
        if (!token) return;
        if (!accessToken) {
          setAccessToken(token);
        }
        await syncFechamentoMensalBackground(token, spreadsheetId, nextClosings);
        const nowIso = new Date().toISOString();
        setDb((prev) => ({
          ...prev,
          sheetsMeta: {
            ...prev.sheetsMeta,
            linkStatus: 'linked',
            lastSyncedAt: nowIso,
            lastCheckedAt: nowIso,
          },
        }));
        notify('Fechamento_Mensal atualizado na planilha Google Sheets.');
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          clearCachedAccessToken();
          setAccessToken(null);
        }
      }
    })();
  };

  const handleSaveHistoricalCycle = async (summary: HistoricalClosingSummary) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';
    const nowIso = new Date().toISOString();
    const split = computePartnership7030Split(summary.ciclo, summary.liquidoTotal);
    const normalizedSummary: HistoricalClosingSummary = {
      ...summary,
      retidoLoja70: split.retidoLoja70,
      repasseEvandro30: split.repasseEvandro30,
      semDistribuicaoDeficit: summary.liquidoTotal <= 0,
      dataFechamento: summary.dataFechamento || nowIso.slice(0, 10),
    };

    setDb((prev) => {
      const nextHistorico = {
        ...(prev.historicoFechamento || {}),
        [normalizedSummary.ciclo]: normalizedSummary,
      };
      const nextLockedCycles = { ...(prev.lockedCycles || {}) };
      if (normalizedSummary.status === 'Travado') {
        nextLockedCycles[normalizedSummary.ciclo] = nextLockedCycles[normalizedSummary.ciclo] || {
          competencia: normalizedSummary.ciclo,
          locked: true,
          lockedAt: nowIso,
          lockedBy: actor,
          reason: normalizedSummary.observacoes || 'Travado via Histórico Consolidado',
        };
      } else {
        delete nextLockedCycles[normalizedSummary.ciclo];
      }

      const nextMonthlyClosings = { ...(prev.monthlyClosings || {}) };
      const existingClosing = nextMonthlyClosings[normalizedSummary.ciclo];
      if (existingClosing) {
        nextMonthlyClosings[normalizedSummary.ciclo] = {
          ...existingClosing,
          grossSales: normalizedSummary.vendaBrutaRefMesAnt,
          netReceived: normalizedSummary.totalEntradasInter,
          netProfit: normalizedSummary.liquidoTotal,
          masterShare70: normalizedSummary.retidoLoja70,
          evandroProLabore30: normalizedSummary.repasseEvandro30,
          semDistribuicaoDeficit: normalizedSummary.semDistribuicaoDeficit,
          closedAt: nowIso,
        };
      }

      return appendAuditLog(
        {
          ...prev,
          historicoFechamento: nextHistorico,
          lockedCycles: nextLockedCycles,
          monthlyClosings: nextMonthlyClosings,
        },
        actor,
        `Ciclo histórico editado: ${normalizedSummary.ciclo}`,
        `Status ${normalizedSummary.status} · Entradas R$ ${normalizedSummary.totalEntradasInter.toFixed(2)} · Compromissos R$ ${normalizedSummary.totalCompromissos.toFixed(2)} · Líquido R$ ${normalizedSummary.liquidoTotal.toFixed(2)}`
      );
    });

    const spreadsheetId = dbRef.current.sheetsMeta.spreadsheetId?.trim();
    const token = accessToken || getCachedAccessToken();
    if (!spreadsheetId || !isOnline || !token) {
      setDb((prev) =>
        enqueuePendingSync(prev, 'closing', `Histórico editado ${normalizedSummary.ciclo}`)
      );
      notify(
        !isOnline
          ? `Ciclo ${normalizedSummary.ciclo} editado localmente e colocado na fila de sincronização.`
          : `Ciclo ${normalizedSummary.ciclo} editado localmente. Sincronize com o Google Sheets para atualizar a planilha.`
      );
      return;
    }

    if (!accessToken) {
      setAccessToken(token);
    }

    try {
      await upsertHistoricoFechamentoRowBackground(token, spreadsheetId, normalizedSummary);
      const syncedIso = new Date().toISOString();
      setDb((prev) => ({
        ...prev,
        sheetsMeta: {
          ...prev.sheetsMeta,
          linkStatus: 'linked',
          lastSyncedAt: syncedIso,
          lastCheckedAt: syncedIso,
        },
      }));
      notify(`Ciclo ${normalizedSummary.ciclo} salvo no app e atualizado em Historico_Fechamento.`);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
      }
      setDb((prev) =>
        enqueuePendingSync(prev, 'closing', `Histórico editado ${normalizedSummary.ciclo}`)
      );
      notify(
        `Ciclo ${normalizedSummary.ciclo} salvo localmente, mas não foi possível atualizar o Google Sheets agora (adicionado à fila).`,
        'warning'
      );
    }
  };

  const handleDeleteHistoricalCycle = async (ciclo: string) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';

    setDb((prev) => {
      const nextHistorico = { ...(prev.historicoFechamento || {}) };
      delete nextHistorico[ciclo];
      const nextLockedCycles = { ...(prev.lockedCycles || {}) };
      delete nextLockedCycles[ciclo];
      const nextMonthlyClosings = { ...(prev.monthlyClosings || {}) };
      delete nextMonthlyClosings[ciclo];

      return appendAuditLog(
        {
          ...prev,
          historicoFechamento: nextHistorico,
          lockedCycles: nextLockedCycles,
          monthlyClosings: nextMonthlyClosings,
        },
        actor,
        `Ciclo histórico removido: ${ciclo}`,
        'Linha removida do Histórico Consolidado'
      );
    });

    const spreadsheetId = dbRef.current.sheetsMeta.spreadsheetId?.trim();
    const token = accessToken || getCachedAccessToken();
    if (!spreadsheetId || !isOnline || !token) {
      setDb((prev) => enqueuePendingSync(prev, 'closing', `Histórico removido ${ciclo}`));
      notify(
        !isOnline
          ? `Ciclo ${ciclo} removido localmente e enfileirado para sincronização.`
          : `Ciclo ${ciclo} removido localmente. Sincronize com o Google Sheets para refletir na planilha.`
      );
      return;
    }

    if (!accessToken) {
      setAccessToken(token);
    }

    try {
      await deleteHistoricoFechamentoRowBackground(token, spreadsheetId, ciclo);
      const syncedIso = new Date().toISOString();
      setDb((prev) => ({
        ...prev,
        sheetsMeta: {
          ...prev.sheetsMeta,
          linkStatus: 'linked',
          lastSyncedAt: syncedIso,
          lastCheckedAt: syncedIso,
        },
      }));
      notify(`Ciclo ${ciclo} removido do app e apagado da aba Historico_Fechamento.`);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearCachedAccessToken();
        setAccessToken(null);
      }
      setDb((prev) => enqueuePendingSync(prev, 'closing', `Histórico removido ${ciclo}`));
      notify(
        `Ciclo ${ciclo} removido localmente, mas não foi possível apagar a linha no Google Sheets agora (adicionado à fila).`,
        'warning'
      );
    }
  };

  const handleAddTransactions = (
    txs: FinanceTransaction[],
    recurringRule?: RecurringExpenseRule,
    replaceTransactionIds?: string[]
  ) => {
    if (!guardVersionWrite('Novo lançamento / importação')) return;
    const hasReplacements = Boolean(replaceTransactionIds && replaceTransactionIds.length > 0);
    if (txs.length === 0 && !recurringRule && !hasReplacements) return;
    void forceServiceWorkerUpdate('pre_write_tx');
    const actor = session?.email || 'usuario';
    const nowIso = new Date().toISOString();
    const replaceSet = new Set(replaceTransactionIds || []);
    const normalizedTxs = txs.map((tx) => {
      const norm = normalizeLeneToZeuText(tx.description);
      return {
        ...tx,
        description: norm.normalized || tx.description,
        originalDescriptionAudit: tx.originalDescriptionAudit || norm.originalAudit,
        updatedAt: tx.updatedAt || nowIso,
      };
    });
    setDb((prev) => {
      const baseTransactions =
        replaceSet.size > 0
          ? prev.transactions.filter(
              (item) => !(replaceSet.has(item.id) && !isCycleLocked(prev, item.competencia))
            )
          : prev.transactions;
      const candidateCompetencias = new Set<string>([
        ...Object.keys(prev.lockedCycles || {}),
        ...Object.keys(prev.monthlyClosings || {}),
        ...Object.keys(prev.historicoFechamento || {}),
        ...normalizedTxs.map((tx) => tx.competencia),
      ]);
      const lockedSet = new Set(
        Array.from(candidateCompetencias).filter((comp) => isCycleLocked(prev, comp))
      );
      const upserted = upsertTransactionsWithCanonicalMerge(baseTransactions, normalizedTxs, {
        lockedCompetencias: lockedSet,
      });
      const draftNext: LocalFinanceDB = {
        ...prev,
        transactions: upserted.transactions,
        recurringRules: recurringRule
          ? [...prev.recurringRules, recurringRule]
          : prev.recurringRules,
      };
      const cleaned = cleanupStaleCompletedInstallmentProjections(draftNext);
      const next = cleaned.nextDb;
      const originTag =
        normalizedTxs[0]?.captureOrigin === 'foto'
          ? '[Foto] '
          : normalizedTxs[0]?.captureOrigin === 'audio'
            ? '[Áudio] '
            : '';
      const totalReplaced = replaceSet.size + cleaned.removedCount + upserted.mergedCount;
      const replaceSuffix =
        totalReplaced > 0
          ? ` (${upserted.mergedCount > 0 ? `${upserted.mergedCount} mesclado(s) via Upsert` : `${totalReplaced} projeção(ões) reconciliada(s)`})`
          : '';
      const detail =
        normalizedTxs.length === 0
          ? `Limpeza automática de ${totalReplaced} projeção(ões) obsoleta(s)`
          : normalizedTxs.length === 1
            ? `${originTag}${normalizedTxs[0].description} (${normalizedTxs[0].competencia})${replaceSuffix}`
            : `${originTag}${normalizedTxs.length} lançamentos (${normalizedTxs[0]?.description || 'Lote'})${replaceSuffix}`;
      return enqueuePendingSync(
        appendAuditLog(next, actor, 'Novo lançamento', detail),
        'tx',
        detail
      );
    });
    setCloudWriteStatus({
      status: 'pending',
      label: 'Pendente',
      context:
        normalizedTxs.length > 1
          ? `Importação/lote (${normalizedTxs.length} itens)`
          : normalizedTxs[0]?.description || 'Novo lançamento',
      updatedAt: nowIso,
    });
  };

  // Global Anti-Duplicity Gate:
  // - Hard-blocks identical grupoParcelamentoId + k/N in same cycle
  // - Flags Fatura vs. Itens Avulsos overlap (Diferenca = Valor_Fatura - Soma_Itens_Vinculados)
  // - Flags Cartão/Meio + Data + Valor similarity
  // - Supports atomic replaceTransactionIds so idempotent invoice imports cleanly replace Previsto projections
  const handleRequestAddTransactions = (
    txs: FinanceTransaction[],
    recurringRule?: RecurringExpenseRule,
    successMessage?: string,
    replaceTransactionIds?: string[]
  ) => {
    const safeReplaceIds = (replaceTransactionIds || []).filter((id) => {
      const target = dbRef.current.transactions.find((t) => t.id === id);
      return target ? !isCycleLocked(dbRef.current, target.competencia) : false;
    });

    if (txs.length === 0 && safeReplaceIds.length === 0) return;

    if (txs.length === 0 && safeReplaceIds.length > 0) {
      handleAddTransactions([], recurringRule, safeReplaceIds);
      notify(
        successMessage ||
          `${safeReplaceIds.length} projeção(ões) futura(s) obsoleta(s) removida(s) automaticamente.`
      );
      return;
    }

    const unlockedTxs = txs.filter((t) => !isCycleLocked(dbRef.current, t.competencia));
    const skippedLockedCount = txs.length - unlockedTxs.length;

    if (unlockedTxs.length === 0) {
      const lockedTarget = txs[0];
      notify(
        `O ciclo ${lockedTarget.competencia} está fechado. Use "Reabrir para editar" no Fechamento (com motivo) antes de alterar.`,
        'warning'
      );
      return;
    }

    const effectiveTxs = unlockedTxs;
    const effectiveSuccessMessage =
      skippedLockedCount > 0
        ? `${effectiveTxs.length} parcela(s) futura(s) projetada(s) em previsão (${skippedLockedCount} ciclo(s) fechado(s) preservado(s) sem duplicidade).`
        : successMessage;

    const tol = getReconciliationToleranceBRL(dbRef.current);
    const replaceSet = new Set(safeReplaceIds);
    const existingForCheck =
      replaceSet.size > 0
        ? dbRef.current.transactions.filter((t) => !replaceSet.has(t.id))
        : dbRef.current.transactions;
    const conflicts = findPotentialDuplicates(existingForCheck, effectiveTxs, tol);
    if (conflicts.length > 0) {
      setPendingDuplicateBatch({
        allIncoming: effectiveTxs,
        conflicts,
        recurringRule,
        successMessage: effectiveSuccessMessage,
        replaceTransactionIds: safeReplaceIds.length > 0 ? safeReplaceIds : undefined,
      });
      return;
    }
    handleAddTransactions(effectiveTxs, recurringRule, safeReplaceIds);
    notify(
      effectiveSuccessMessage ||
        (effectiveTxs.length === 1
          ? `Lançamento "${effectiveTxs[0].description}" salvo.`
          : `${effectiveTxs.length} lançamentos salvos.`)
    );
  };

  const handleRecordInvoiceReconciliation = (rec: InvoiceReconciliationRecord) => {
    const actor = session?.email || 'master';
    const prev = dbRef.current;
    const existingList = prev.invoiceReconciliationByCycle?.[rec.competencia] || [];
    const filtered = existingList.filter(
      (item) => item.cardName.toLowerCase() !== rec.cardName.toLowerCase()
    );
    const nextByCycle = {
      ...(prev.invoiceReconciliationByCycle || {}),
      [rec.competencia]: [...filtered, rec],
    };
    const detail = `Conferência Resumo vs. Lançamentos (${rec.cardName} · ${rec.competencia}): diferença ${formatMoney(
      rec.diffBRL,
      false
    )}${rec.adjustmentLineAdded ? ' (Ajuste/Encargos adicionado)' : ''}`;
    const loggedDb = appendAuditLog(
      { ...prev, invoiceReconciliationByCycle: nextByCycle },
      actor,
      'Conferência de fatura',
      detail
    );
    const hasCloudToken = isOnline && Boolean(accessToken || getCachedAccessToken());
    const nextDb = hasCloudToken ? loggedDb : enqueuePendingSync(loggedDb, 'tx', detail);
    dbRef.current = nextDb;
    saveLocalDB(nextDb);
    setDb(nextDb);
    if (hasCloudToken) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleConfirmInvoiceAdjustment = (competencia: string, cardName: string) => {
    const actor = session?.email || 'master';
    const nowIso = new Date().toISOString();
    const prev = dbRef.current;
    const existingList = prev.invoiceReconciliationByCycle?.[competencia] || [];
    const exists = existingList.some(
      (item) => item.cardName.toLowerCase() === cardName.toLowerCase()
    );
    let updated: InvoiceReconciliationRecord[];
    if (exists) {
      updated = existingList.map((item) =>
        item.cardName.toLowerCase() === cardName.toLowerCase()
          ? { ...item, adjustmentConfirmed: true, updatedAt: nowIso }
          : item
      );
    } else {
      const cardNetTotal = Number(
        prev.transactions
          .filter(
            (tx) =>
              tx.competencia === competencia &&
              (tx.cardName || '').toLowerCase() === cardName.toLowerCase() &&
              !tx.linkedInvoiceId &&
              tx.flowClassification !== 'nao_saida' &&
              !tx.isPartnerAdvance
          )
          .reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0)
          .toFixed(2)
      );
      updated = [
        ...existingList,
        {
          competencia,
          cardName,
          resumoTotalBRL: cardNetTotal,
          lancamentosTotalBRL: cardNetTotal,
          diffBRL: 0,
          adjustmentLineAdded: false,
          adjustmentConfirmed: true,
          updatedAt: nowIso,
        },
      ];
    }
    const detail = `Fatura ${cardName} (${competencia}) marcada como conferida sem alterar valores líquidos.`;
    const loggedDb = appendAuditLog(
      {
        ...prev,
        invoiceReconciliationByCycle: {
          ...(prev.invoiceReconciliationByCycle || {}),
          [competencia]: updated,
        },
      },
      actor,
      'Fatura marcada como conferida',
      detail
    );
    const hasCloudToken = isOnline && Boolean(accessToken || getCachedAccessToken());
    const nextDb = hasCloudToken ? loggedDb : enqueuePendingSync(loggedDb, 'closing', detail);
    dbRef.current = nextDb;
    saveLocalDB(nextDb);
    setDb(nextDb);
    if (hasCloudToken) {
      void pushConfigToSheetsBackground(nextDb);
    }
    notify(`Fatura ${cardName} (${competencia}) marcada como conferida.`);
  };

  // Complete atomic Anti-Duplicity Conflict Resolver:
  // - ignore_duplicate: keeps existing AND adds incoming
  // - save_with_reason: validates reason (>= 5 chars) and saves with antiDupOverride = true
  // - link: persists incoming with linkedToId + flowClassification='nao_saida' and links existing without duplicating totals
  // - Persists state + localStorage + IndexedDB + sync queue BEFORE closing the modal!
  const handleResolveDuplicateBatch = async (
    decisions: DuplicateResolutionDecision[]
  ): Promise<void> => {
    const batch = pendingDuplicateBatch;
    if (!batch) return;

    const decisionByIncoming = new Map(decisions.map((d) => [d.incomingId, d]));
    const conflictByIncoming = new Map(batch.conflicts.map((c) => [c.incomingTx.id, c]));
    const actor = session?.email || 'master';

    // Validate mandatory reasons before persisting or closing the modal
    for (const tx of batch.allIncoming) {
      const conflict = conflictByIncoming.get(tx.id);
      if (!conflict || conflict.hardBlock) continue;
      const decision = decisionByIncoming.get(tx.id);
      const resolvedAction = decision?.resolvedAction || decision?.action;
      if (resolvedAction === 'save_with_reason' && (decision?.reason || '').trim().length < 5) {
        notify(
          `Informe um motivo (mínimo 5 caracteres) para salvar "${tx.description}" com antiDupOverride.`,
          'warning'
        );
        return;
      }
    }

    const approvedTxs: FinanceTransaction[] = [];
    const linkedIncomingTxs: FinanceTransaction[] = [];
    const linkPairs: Array<{ existingId: string; incoming: FinanceTransaction }> = [];
    const auditNotes: string[] = [];
    let discardedCount = 0;

    for (const rawTx of batch.allIncoming) {
      const norm = normalizeLeneToZeuText(rawTx.description);
      const tx: FinanceTransaction = {
        ...rawTx,
        description: norm.normalized || rawTx.description,
        originalDescriptionAudit: rawTx.originalDescriptionAudit || norm.originalAudit,
      };
      const conflict = conflictByIncoming.get(rawTx.id);
      if (!conflict) {
        approvedTxs.push(tx);
        continue;
      }
      if (conflict.hardBlock) {
        discardedCount += 1;
        continue;
      }
      const decision = decisionByIncoming.get(rawTx.id);
      const resolvedAction = decision?.resolvedAction || decision?.action;
      if (!decision || resolvedAction === 'discard') {
        discardedCount += 1;
        continue;
      }
      if (resolvedAction === 'ignore_duplicate') {
        approvedTxs.push({
          ...tx,
          antiDupOverride: false,
        });
        auditNotes.push(`Mantido ambos (ignorar duplicata): "${tx.description}"`);
        continue;
      }
      if (resolvedAction === 'link') {
        const existingTarget = dbRef.current.transactions.find((e) => e.id === decision.existingId);
        const targetIsInvoice = existingTarget
          ? looksLikeConsolidatedInvoiceTx(existingTarget)
          : false;
        const linkedTx: FinanceTransaction = {
          ...tx,
          linkedToId: decision.existingId,
          linkedInvoiceId: targetIsInvoice ? decision.existingId : tx.linkedInvoiceId,
          flowClassification: 'nao_saida',
          note: tx.note
            ? `${tx.note} · [Vinculado a ${decision.existingId} sem duplicar total]`
            : `[Vinculado a ${decision.existingId} sem duplicar total]`,
        };
        linkPairs.push({
          existingId: decision.existingId,
          incoming: linkedTx,
        });
        linkedIncomingTxs.push(linkedTx);
        auditNotes.push(`Vinculado "${tx.description}" ao item ${decision.existingId} (sem duplicar total)`);
        continue;
      }
      if (resolvedAction === 'save_with_reason') {
        const cleanReason = (decision.reason || '').trim();
        const reasonTag = `[Anti-duplicidade: ${cleanReason}]`;
        approvedTxs.push({
          ...tx,
          antiDupOverride: true,
          note: tx.note ? `${tx.note} · ${reasonTag}` : reasonTag,
        });
        auditNotes.push(`Salvo com motivo (antiDupOverride) "${tx.description}": ${cleanReason}`);
      }
    }

    const replaceSet = new Set(
      (batch.replaceTransactionIds || []).filter((id) => {
        const target = dbRef.current.transactions.find((t) => t.id === id);
        return target ? !isCycleLocked(dbRef.current, target.competencia) : false;
      })
    );

    const hasPersistedChanges =
      approvedTxs.length > 0 ||
      linkedIncomingTxs.length > 0 ||
      replaceSet.size > 0 ||
      Boolean(batch.recurringRule);

    if (hasPersistedChanges) {
      const prev = dbRef.current;
      let nextTransactions =
        replaceSet.size > 0
          ? prev.transactions.filter(
              (item) => !(replaceSet.has(item.id) && !isCycleLocked(prev, item.competencia))
            )
          : [...prev.transactions];

      if (linkPairs.length > 0) {
        nextTransactions = nextTransactions.map((existing) => {
          const matchedLinks = linkPairs.filter((lp) => lp.existingId === existing.id);
          if (matchedLinks.length === 0) return existing;
          const nextLinkedIds = Array.from(
            new Set([
              ...(existing.linkedTransactionIds || []),
              ...matchedLinks.map((lp) => lp.incoming.id),
            ])
          );
          const linkNote = matchedLinks
            .map(
              (lp) =>
                `Vinculado: ${lp.incoming.description} (${formatMoney(lp.incoming.amount, false)})`
            )
            .join(' · ');
          return {
            ...existing,
            linkedTransactionIds: nextLinkedIds,
            note: existing.note ? `${existing.note} · ${linkNote}` : linkNote,
          };
        });
      }

      const draftDb: LocalFinanceDB = {
        ...prev,
        transactions: [...nextTransactions, ...approvedTxs, ...linkedIncomingTxs],
        recurringRules: batch.recurringRule
          ? [...prev.recurringRules, batch.recurringRule]
          : prev.recurringRules,
      };
      const cleaned = cleanupStaleCompletedInstallmentProjections(draftDb);
      const summaryParts: string[] = [];
      if (approvedTxs.length > 0) summaryParts.push(`${approvedTxs.length} adicionado(s)`);
      if (linkedIncomingTxs.length > 0) {
        summaryParts.push(`${linkedIncomingTxs.length} vinculado(s) sem duplicar total`);
      }
      if (discardedCount > 0) summaryParts.push(`${discardedCount} descartado(s)`);
      if (replaceSet.size + cleaned.removedCount > 0) {
        summaryParts.push(`${replaceSet.size + cleaned.removedCount} projeção(ões) reconciliada(s)`);
      }
      const auditDetail =
        auditNotes.length > 0
          ? `${summaryParts.join(', ')} — ${auditNotes.slice(0, 4).join(' | ')}`
          : summaryParts.join(', ');

      const committedDb = enqueuePendingSync(
        appendAuditLog(cleaned.nextDb, actor, 'Resolução anti-duplicidade', auditDetail),
        'tx',
        `Anti-duplicidade: ${summaryParts.join(', ')}`
      );

      // Persist state + localStorage/IndexedDB + sync queue BEFORE closing the modal
      dbRef.current = committedDb;
      saveLocalDB(committedDb);
      setDb(committedDb);
      await Promise.resolve();
    }

    // Close modal ONLY after state and persistence are committed
    setPendingDuplicateBatch(null);

    if (approvedTxs.length === 0 && linkPairs.length === 0 && replaceSet.size === 0) {
      notify(
        discardedCount === 1
          ? 'Duplicado descartado. Nenhum lançamento gravado.'
          : `${discardedCount} duplicados descartados. Nenhum lançamento gravado.`,
        'warning'
      );
      return;
    }

    const parts: string[] = [];
    if (approvedTxs.length > 0) parts.push(`${approvedTxs.length} adicionado(s) ao ciclo`);
    if (linkPairs.length > 0) parts.push(`${linkPairs.length} vinculado(s) sem duplicar total`);
    if (discardedCount > 0) parts.push(`${discardedCount} descartado(s)`);
    notify(`Decisões aplicadas e salvas: ${parts.join(', ')}.`);
  };

  const handlePullRecurringFixedExpenses = (competencia: string) => {
    if (accessStatus.role !== 'master') return;
    if (isCycleLocked(dbRef.current, competencia)) {
      notify(
        `O ciclo ${competencia} está travado. Reabra para editar antes de puxar contas fixas.`,
        'warning'
      );
      return;
    }
    const { cloned, skippedAlreadyPresent, prevCompetencia } =
      buildClonedFixedExpensesFromPreviousMonth(dbRef.current, competencia, session?.email);
    if (cloned.length === 0) {
      notify(
        skippedAlreadyPresent > 0
          ? `Todas as ${skippedAlreadyPresent} conta(s) fixa(s) de ${prevCompetencia} já constam neste ciclo.`
          : `Nenhuma conta fixa recorrente encontrada no ciclo anterior (${prevCompetencia}).`,
        'warning'
      );
      return;
    }
    handleAddTransactions(cloned);
    notify(
      `${cloned.length} conta(s) fixa(s) puxada(s) de ${prevCompetencia} como "Em aberto"${
        skippedAlreadyPresent > 0 ? ` (${skippedAlreadyPresent} já existente(s))` : ''
      }.`
    );
  };


  const handleAddCheckpoint = (checkpoint: CashflowCheckpoint) => {
    if (accessStatus.role !== 'master') return;
    if (isCycleLocked(dbRef.current, checkpoint.competencia)) {
      notify(
        `O ciclo ${checkpoint.competencia} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo).`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        {
          ...dbRef.current,
          checkpoints: [checkpoint, ...(dbRef.current.checkpoints || [])],
        },
        actor,
        'Checkpoint de caixa registrado',
        `${checkpoint.competencia} · Líquido R$ ${checkpoint.totalNetCycle.toFixed(2)}`
      ),
      'checkpoint',
      `Checkpoint ${checkpoint.competencia}`
    );
    setDb(nextDb);
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleDeleteCheckpoint = (checkpointId: string) => {
    if (accessStatus.role !== 'master') return;
    const existingCp = (dbRef.current.checkpoints || []).find((c) => c.id === checkpointId);
    if (existingCp && isCycleLocked(dbRef.current, existingCp.competencia)) {
      notify(
        `O ciclo ${existingCp.competencia} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo).`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        {
          ...dbRef.current,
          checkpoints: (dbRef.current.checkpoints || []).filter((c) => c.id !== checkpointId),
        },
        actor,
        'Checkpoint de caixa removido',
        checkpointId
      ),
      'checkpoint',
      'Checkpoint removido'
    );
    setDb(nextDb);
    notify('Checkpoint removido do histórico.');
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const commitAddInterTransfer = (entry: InterTransferEntry) => {
    if (accessStatus.role !== 'master') return;
    if (isCycleLocked(dbRef.current, entry.competencia)) {
      notify(
        `O ciclo ${entry.competencia} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo).`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        {
          ...dbRef.current,
          interTransfers: [entry, ...(dbRef.current.interTransfers || [])],
        },
        actor,
        'Entrada no Banco Inter registrada',
        `${entry.origin} · R$ ${entry.grossAmount.toFixed(2)} (${entry.competencia})`
      ),
      'transfer',
      `${entry.origin} ${entry.competencia}`
    );
    setDb(nextDb);
    notify(
      entry.status === 'pendente'
        ? `Entrada "${entry.origin}" registrada como pendente de conferência em ${formatCompetenciaLong(entry.competencia)}.`
        : `Entrada "${entry.origin}" confirmada no caixa do Banco Inter em ${formatCompetenciaLong(entry.competencia)}.`
    );
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleConfirmInterTransfer = (transferId: string) => {
    if (accessStatus.role !== 'master') return;
    const existing = (dbRef.current.interTransfers || []).find((t) => t.id === transferId);
    if (!existing) return;
    if (existing.status !== 'pendente') {
      notify(
        'Esta transferência já foi confirmada/conciliada anteriormente. Operação bloqueada para evitar duplicidade.',
        'warning'
      );
      return;
    }
    if (isCycleLocked(dbRef.current, existing.competencia)) {
      notify(
        `O ciclo ${formatCompetenciaLong(existing.competencia)} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo).`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    const nowISO = new Date().toISOString();
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        {
          ...dbRef.current,
          interTransfers: (dbRef.current.interTransfers || []).map((t) =>
            t.id === transferId
              ? {
                  ...t,
                  status: 'confirmada' as const,
                  confirmedAt: nowISO,
                  confirmedBy: actor,
                  updatedAt: nowISO,
                }
              : t
          ),
        },
        actor,
        'Transferência Inter confirmada',
        `${existing.origin} · R$ ${existing.grossAmount.toFixed(2)} (${existing.competencia})`
      ),
      'transfer',
      `Confirmação ${existing.origin} ${existing.competencia}`
    );
    setDb(nextDb);
    notify(
      `Transferência "${existing.origin}" confirmada no caixa de ${formatCompetenciaLong(existing.competencia)}.`
    );
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleRevertInterTransferToPending = (transferId: string) => {
    if (accessStatus.role !== 'master') return;
    const existing = (dbRef.current.interTransfers || []).find((t) => t.id === transferId);
    if (!existing || existing.status === 'pendente') return;
    if (isCycleLocked(dbRef.current, existing.competencia)) {
      notify(
        `O ciclo ${formatCompetenciaLong(existing.competencia)} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo) antes de desfazer.`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    const nowISO = new Date().toISOString();
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        {
          ...dbRef.current,
          interTransfers: (dbRef.current.interTransfers || []).map((t) =>
            t.id === transferId
              ? {
                  ...t,
                  status: 'pendente' as const,
                  confirmedAt: undefined,
                  confirmedBy: undefined,
                  updatedAt: nowISO,
                }
              : t
          ),
        },
        actor,
        'Confirmação Inter desfeita (voltou para pendente)',
        `${existing.origin} · R$ ${existing.grossAmount.toFixed(2)} (${existing.competencia})`
      ),
      'transfer',
      `Desfazer ${existing.origin} ${existing.competencia}`
    );
    setDb(nextDb);
    notify(
      `Transferência "${existing.origin}" voltou para pendente de conferência e foi revertida do saldo do Inter.`
    );
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleRequestAddInterTransfer = (entry: InterTransferEntry) => {
    if (accessStatus.role !== 'master') return;
    if (isCycleLocked(dbRef.current, entry.competencia)) {
      notify(
        `O ciclo ${entry.competencia} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo).`,
        'warning'
      );
      return;
    }
    const tol = getReconciliationToleranceBRL(dbRef.current);
    const conflicts = findPotentialTransferDuplicates(
      dbRef.current.interTransfers || [],
      entry,
      tol
    );
    if (conflicts.length > 0) {
      setPendingTransferConflict(conflicts[0]);
      return;
    }
    commitAddInterTransfer(entry);
  };

  const handleResolveTransferDuplicate = (keepBoth: boolean) => {
    const conflict = pendingTransferConflict;
    setPendingTransferConflict(null);
    if (!conflict) return;
    if (!keepBoth) {
      notify('Entrada duplicada ignorada. Nenhum registro gravado.', 'warning');
      return;
    }
    commitAddInterTransfer(conflict.incoming);
  };

  const handleUpdateInterTransfer = (entry: InterTransferEntry) => {
    if (accessStatus.role !== 'master') return;
    const prevEntry = (dbRef.current.interTransfers || []).find((t) => t.id === entry.id);
    if (
      isCycleLocked(dbRef.current, entry.competencia) ||
      (prevEntry && isCycleLocked(dbRef.current, prevEntry.competencia))
    ) {
      notify(
        'Não é possível editar transferências de um ciclo fechado. Use "Reabrir para ajuste" no Fechamento.',
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        {
          ...dbRef.current,
          interTransfers: (dbRef.current.interTransfers || []).map((t) =>
            t.id === entry.id ? entry : t
          ),
        },
        actor,
        'Entrada no Banco Inter atualizada',
        `${entry.origin} · R$ ${entry.grossAmount.toFixed(2)} (${entry.competencia})`
      ),
      'transfer',
      `Edição ${entry.origin}`
    );
    setDb(nextDb);
    notify('Entrada no Banco Inter atualizada.');
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleDeleteInterTransfer = (transferId: string) => {
    if (accessStatus.role !== 'master') return;
    const existingTrf = (dbRef.current.interTransfers || []).find((t) => t.id === transferId);
    if (existingTrf && isCycleLocked(dbRef.current, existingTrf.competencia)) {
      notify(
        `O ciclo ${existingTrf.competencia} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo).`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        {
          ...dbRef.current,
          interTransfers: (dbRef.current.interTransfers || []).filter((t) => t.id !== transferId),
        },
        actor,
        'Entrada no Banco Inter removida',
        transferId
      ),
      'transfer',
      'Entrada removida'
    );
    setDb(nextDb);
    notify('Entrada removida do extrato do Inter.');
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleSaveReportSnapshot = (snapshot: EvandroReportSnapshot) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        {
          ...dbRef.current,
          reportSnapshots: {
            ...(dbRef.current.reportSnapshots || {}),
            [snapshot.competencia]: snapshot,
          },
        },
        actor,
        'Snapshot Prestação de Contas Evandro salvo',
        `${snapshot.competencia} (${snapshot.status})`
      ),
      'report',
      `Relatório Evandro ${snapshot.competencia}`
    );
    setDb(nextDb);
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleToggleCycleLock = (competencia: string, lock: boolean, reason?: string) => {
    if (accessStatus.role !== 'master') return;
    const cleanReason = (reason || '').trim();
    if (!lock && cleanReason.length < 5) {
      notify('Informe o motivo para reabrir o ciclo fechado.', 'warning');
      return;
    }
    const actor = session?.email || 'master';
    const nowIso = new Date().toISOString();
    const existingClosing = dbRef.current.monthlyClosings[competencia];
    const nextReopenHistory =
      !lock && cleanReason
        ? [
            { reopenedAt: nowIso, reopenedBy: actor, reason: cleanReason },
            ...(existingClosing?.reopenHistory || []),
          ].slice(0, 20)
        : existingClosing?.reopenHistory;

    const nextClosings = existingClosing
      ? {
          ...dbRef.current.monthlyClosings,
          [competencia]: {
            ...existingClosing,
            cycleLocked: lock,
            lockedAt: lock ? nowIso : undefined,
            lockedBy: lock ? actor : undefined,
            status: lock ? ('Fechado' as const) : ('Conferido' as const),
            reopenHistory: nextReopenHistory,
          },
        }
      : dbRef.current.monthlyClosings;

    const nextLockedCycles = { ...(dbRef.current.lockedCycles || {}) };
    if (lock) {
      nextLockedCycles[competencia] = { lockedAt: nowIso, lockedBy: actor };
    } else {
      delete nextLockedCycles[competencia];
    }

    const existingHist = dbRef.current.historicoFechamento?.[competencia];
    const updatedHist: HistoricalClosingSummary | null = existingHist
      ? {
          ...existingHist,
          status: lock ? 'Travado' : 'Aberto',
        }
      : null;
    const nextHistoricoFechamento = updatedHist
      ? {
          ...(dbRef.current.historicoFechamento || {}),
          [competencia]: updatedHist,
        }
      : dbRef.current.historicoFechamento;

    const nextDb = enqueuePendingSync(
      appendAuditLog(
        {
          ...dbRef.current,
          monthlyClosings: nextClosings,
          lockedCycles: nextLockedCycles,
          historicoFechamento: nextHistoricoFechamento,
        },
        actor,
        lock ? 'Ciclo travado (fechado)' : 'Ciclo reaberto para ajuste',
        lock ? competencia : `${competencia} · Motivo: ${cleanReason}`
      ),
      'closing',
      lock ? `Trava ${competencia}` : `Reabertura ${competencia} (${cleanReason.slice(0, 32)})`
    );
    setDb(nextDb);
    notify(
      lock
        ? `Ciclo ${competencia} fechado e travado. Edições diretas neste mês foram bloqueadas.`
        : `Ciclo ${competencia} reaberto para ajuste (motivo registrado na auditoria).`
    );
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
      const spreadsheetId = nextDb.sheetsMeta.spreadsheetId?.trim();
      const token = accessToken || getCachedAccessToken();
      if (updatedHist && token && spreadsheetId) {
        void upsertHistoricoFechamentoRowBackground(
          token,
          spreadsheetId,
          updatedHist
        ).catch(() => {
          // Keep local status update in pending queue if background Sheets write fails
        });
      }
    }
  };

  const handleUpdateReconciliationTolerance = (toleranceBRL: number) => {
    if (accessStatus.role !== 'master') return;
    const normalized = normalizeReconciliationToleranceBRL(toleranceBRL);
    const actor = session?.email || 'master';
    const nextDb = appendAuditLog(
      {
        ...dbRef.current,
        reconciliationToleranceBRL: normalized,
      },
      actor,
      'Tolerância de centavos atualizada',
      `±R$ ${normalized.toFixed(2).replace('.', ',')}`
    );
    setDb(nextDb);
    notify(`Tolerância de conciliação atualizada para ±R$ ${normalized.toFixed(2).replace('.', ',')}.`);
  };

  const handleSaveCategories = (categories: CategoryConfig[]) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        {
          ...dbRef.current,
          categories,
        },
        actor,
        'Categorias atualizadas',
        `${categories.length} categoria(s)`
      ),
      'categories',
      'Categorias atualizadas'
    );
    setDb(nextDb);
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleMigrateAndSaveCategories = (params: {
    sourceCategory: string;
    sourceSubcategory?: string;
    targetCategory: string;
    targetSubcategory: string;
    nextCategories: CategoryConfig[];
  }) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';
    const { nextDb: migratedDb, migratedTxCount, migratedRuleCount } = migrateCategoryRecords(
      dbRef.current,
      params
    );
    const totalMigrated = migratedTxCount + migratedRuleCount;
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        migratedDb,
        actor,
        'Migração segura de categoria',
        `${params.sourceCategory}${params.sourceSubcategory ? ` > ${params.sourceSubcategory}` : ''} -> ${params.targetCategory} > ${params.targetSubcategory} (${totalMigrated} registro(s))`
      ),
      'categories',
      `Migração (${totalMigrated} reg.)`
    );
    setDb(nextDb);
    notify(
      `Migração concluída: ${migratedTxCount} lançamento(s) e ${migratedRuleCount} recorrência(s) atualizados. Sincronize com a planilha para gravar as linhas migradas.`
    );
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleToggleChecked = (tx: FinanceTransaction) => {
    if (isCycleLocked(dbRef.current, tx.competencia)) {
      notify(
        `O ciclo ${tx.competencia} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo).`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'usuario';
    setDb((prev) => {
      if (tx.id.startsWith('VIRTUAL-')) {
        const materialized: FinanceTransaction = {
          ...tx,
          id: generateId('FIX'),
          checked: true,
          paidAmount: tx.amount,
          checkedAt: new Date().toISOString(),
          createdBy: session?.email,
        };
        const next: LocalFinanceDB = {
          ...prev,
          transactions: [...prev.transactions, materialized],
        };
        return enqueuePendingSync(
          appendAuditLog(next, actor, 'Boleto/Pix marcado Pago', tx.description),
          'tx',
          tx.description
        );
      }

      const nextChecked = !tx.checked;
      const next: LocalFinanceDB = {
        ...prev,
        transactions: prev.transactions.map((item) =>
          item.id === tx.id
            ? {
                ...item,
                checked: nextChecked,
                paidAmount: nextChecked ? item.amount : 0,
                checkedAt: nextChecked ? new Date().toISOString() : undefined,
              }
            : item
        ),
      };
      return enqueuePendingSync(
        appendAuditLog(
          next,
          actor,
          nextChecked ? 'Lançamento marcado Pago' : 'Lançamento reaberto',
          tx.description
        ),
        'tx',
        tx.description
      );
    });
  };

  const handleEditBillOrPix = (
    tx: FinanceTransaction,
    updates: BillOrPixEditPayload,
    scope: BillEditScope
  ) => {
    const actor = session?.email || 'usuario';
    const perm = canUserMutateTransaction({
      tx,
      currentUserEmail: actor,
      cycleLocked: isCycleLocked(dbRef.current, tx.competencia),
      effectiveRole,
      realRole: accessStatus.role,
      masterEmail: dbRef.current.masterEmail,
    });
    if (!perm.allowed) {
      notify(perm.reason || 'Sem permissão para editar este lançamento.', 'warning');
      return;
    }
    const effectiveScope: BillEditScope = effectiveRole === 'master' ? scope : 'single';
    const result = applyBillOrPixEdit(dbRef.current, tx, updates, effectiveScope, actor);
    if (result.blockedCycles.length > 0) {
      const lockedNames = result.blockedCycles.map((c) => formatCompetenciaLong(c)).join(', ');
      notify(
        `Ciclo(s) fechado(s): ${lockedNames}. Use "Reabrir para ajuste" no Fechamento (com motivo) antes de alterar.`,
        'warning'
      );
      return;
    }

    const scopeLabel =
      scope === 'future'
        ? 'Este e os próximos meses'
        : scope === 'all'
          ? 'Todas as ocorrências'
          : 'Apenas este mês';
    const preservedNote =
      result.preservedLockedCycles.length > 0
        ? ` · ${result.preservedLockedCycles.length} ciclo(s) travado(s) preservado(s): ${result.preservedLockedCycles.join(', ')}`
        : '';

    let nextDb = appendAuditLog(
      result.nextDb,
      actor,
      `Editou Boleto/Pix (${scopeLabel})`,
      `${updates.description} — R$ ${updates.amount.toFixed(2)}${preservedNote}`
    );
    nextDb = enqueuePendingSync(nextDb, 'tx', `${updates.description} (${scopeLabel})`);
    if (result.ruleChanged) {
      nextDb = enqueuePendingSync(nextDb, 'other', `Recorrência: ${updates.description}`);
    }

    setDb(nextDb);
    if (isOnline && result.ruleChanged) {
      void pushConfigToSheetsBackground(nextDb);
    }

    notify(
      scope === 'single'
        ? `"${updates.description}" atualizado apenas neste mês (ajustado manualmente).`
        : scope === 'future'
          ? `"${updates.description}" atualizado deste mês em diante (${result.updatedCount} registro(s))${
              result.preservedLockedCycles.length > 0
                ? ` · ${result.preservedLockedCycles.length} ciclo(s) travado(s) preservado(s)`
                : ''
            }.`
          : `"${updates.description}" atualizado em todas as ocorrências abertas (${result.updatedCount} registro(s))${
              result.preservedLockedCycles.length > 0
                ? ` · ${result.preservedLockedCycles.length} ciclo(s) travado(s) preservado(s)`
                : ''
            }.`
    );
  };

  const handleCaptureSafetySnapshot = useCallback(
    (reason: string) => {
      const actor = session?.email || 'master';
      const meta = savePreRefactorSnapshotLocal(dbRef.current, reason);
      setDb((prev) =>
        appendAuditLog(
          prev,
          actor,
          'Snapshot local de segurança salvo',
          `${reason} · ${meta.transactionsCount} saídas, ${meta.transfersCount} entradas, ${meta.historicoCount} ciclos`
        )
      );
    },
    [session?.email]
  );

  // Invalidate stale PWA/SW caches whenever the active cycle changes
  useEffect(() => {
    void invalidateStalePwaCache(`cycle_switch:${selectedCompetencia}`);
  }, [selectedCompetencia]);

  const snapshotOriginInfo = useMemo(
    () =>
      getSnapshotOriginInfo({
        db,
        competencia: selectedCompetencia,
        isOnline,
        hasGoogleToken: Boolean(accessToken),
        pendingSyncCount: db.pendingSyncQueue?.length || 0,
        now: new Date(auditClockTick),
      }),
    [db, selectedCompetencia, isOnline, accessToken, auditClockTick]
  );

  const handleForceRefreshSnapshot = async () => {
    await invalidateStalePwaCache(`manual_refresh:${selectedCompetencia}`);
    if (isOnline && accessToken && dbRef.current.sheetsMeta?.spreadsheetId && !isSyncing) {
      await handleOverwriteFromSheets();
      return;
    }
    notify(
      `Cache PWA verificado (${snapshotOriginInfo.appVersion} · Snapshot #${snapshotOriginInfo.snapshotHash}).`
    );
  };

  const handleExecuteSafeDeduplication = (params: {
    competencia: string;
    txIds: string[];
    downloadBackup: boolean;
  }) => {
    const { competencia, txIds, downloadBackup } = params;
    if (effectiveRole !== 'master' || txIds.length === 0) return;
    if (isCycleLocked(dbRef.current, competencia)) {
      notify(
        `Ciclo ${formatCompetenciaLong(competencia)} está Travado — reabra formalmente com motivo antes de executar deduplicação.`,
        'warning'
      );
      return;
    }
    // Mandatory safety snapshot + Backups artifact BEFORE removing confirmed duplicate copies
    handleCaptureSafetySnapshot(
      `Backup pré-deduplicação segura (${competencia}) · ${txIds.length} cópia(s)`
    );
    if (downloadBackup) {
      try {
        downloadSafetySnapshotJson(dbRef.current, `Backups-pre-dedup-${competencia}`);
      } catch {
        // Non-blocking fallback when download is blocked by iframe sandbox
      }
    }
    handleBulkTrashDuplicates(txIds, competencia);
  };

  const handleExecuteScopedCleanup = (params: {
    competencia: string;
    scope: CleanupScopeId;
    confirmCycleCode: string;
    syncDeletionToSheets: boolean;
  }) => {
    if (!guardVersionWrite('Limpeza seletiva')) return;
    const { competencia, scope, confirmCycleCode, syncDeletionToSheets } = params;
    if (effectiveRole !== 'master') return;
    if (isCycleLocked(dbRef.current, competencia)) {
      notify(
        `Ciclo ${formatCompetenciaLong(competencia)} está Travado — reabra formalmente com motivo antes de executar limpeza seletiva.`,
        'warning'
      );
      return;
    }
    void forceServiceWorkerUpdate('scoped_cleanup');

    // Mandatory automatic safety snapshot in Backups BEFORE removing any item
    handleCaptureSafetySnapshot(
      `Backup pré-limpeza seletiva (${competencia} · ${scope})`
    );
    try {
      downloadSafetySnapshotJson(dbRef.current, `Backups-pre-limpeza-${competencia}-${scope}`);
    } catch {
      // Non-blocking fallback inside sandboxed iframes
    }

    const result = applyScopedCleanupToDB(dbRef.current, {
      competencia,
      scope,
      confirmCycleCode,
      syncDeletionToSheets,
      actorEmail: session?.email || 'master',
    });
    if (!result.ok) {
      notify(result.error || 'Não foi possível executar a limpeza seletiva.', 'warning');
      return;
    }

    dbRef.current = result.nextDb;
    saveLocalDB(result.nextDb);
    setDb(result.nextDb);

    const totalRemoved =
      result.removedTransactionsCount +
      result.removedTransfersCount +
      result.removedRevenuesCount;
    notify(
      syncDeletionToSheets
        ? `Backup salvo e ${totalRemoved} item(ns) removido(s) (${competencia}) com deleção registrada p/ sync Sheets (${result.tombstonesRecorded} tombstone(s)).`
        : `Backup salvo e ${totalRemoved} item(ns) removido(s) apenas localmente em ${competencia}.`
    );
  };

  const handleUpdateEvandroConferenceStatus = (
    tx: FinanceTransaction,
    nextStatus: EvandroConferenciaStatus,
    note?: string
  ) => {
    if (effectiveRole !== 'master') return;
    if (isCycleLocked(dbRef.current, tx.competencia)) {
      notify(
        `Ciclo ${formatCompetenciaLong(tx.competencia)} está Travado — conferência bloqueada.`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    const nowIso = new Date().toISOString();
    handleCaptureSafetySnapshot(`Conferência Evandro (${nextStatus}) · ${tx.description}`);
    setDb((prev) => {
      const updatedTxs = prev.transactions.map((item) =>
        item.id === tx.id
          ? {
              ...item,
              evandroConferenciaStatus: nextStatus,
              evandroConferenciaNote:
                nextStatus === 'ajuste_solicitado'
                  ? note || item.evandroConferenciaNote || 'Ajuste solicitado pelo Master'
                  : undefined,
              evandroConferidoPor: actor,
              evandroConferidoEm: nowIso,
            }
          : item
      );
      const nextDb = appendAuditLog(
        enqueuePendingSync(
          { ...prev, transactions: updatedTxs },
          'other',
          `Conferência Evandro: ${nextStatus}`
        ),
        actor,
        nextStatus === 'aprovado_pix'
          ? 'Evandro aprovado p/ Pix'
          : 'Ajuste solicitado ao Evandro',
        `${tx.description} (${formatMoney(tx.amount, false)})${note ? ` · Nota: ${note}` : ''}`
      );
      dbRef.current = nextDb;
      saveLocalDB(nextDb);
      return nextDb;
    });
    notify(
      nextStatus === 'aprovado_pix'
        ? `Item "${tx.description}" aprovado para liquidação via Pix.`
        : `Solicitação de ajuste registrada em "${tx.description}".`
    );
  };

  const handleRegisterEvandroPixSettlement = (params: {
    competencia: string;
    reembolsoCartaoOperacional: number;
    proLaboreAmount: number;
    settledTransactionIds: string[];
  }) => {
    if (effectiveRole !== 'master') return;
    if (isCycleLocked(dbRef.current, params.competencia)) {
      notify(
        `Ciclo ${formatCompetenciaLong(params.competencia)} está Travado — liquidação Pix bloqueada.`,
        'warning'
      );
      return;
    }
    const totalPix = Number(
      (params.reembolsoCartaoOperacional + params.proLaboreAmount).toFixed(2)
    );
    if (totalPix <= 0) {
      notify('Nenhum valor pendente para liquidação Pix neste ciclo.', 'warning');
      return;
    }
    const actor = session?.email || 'master';
    const today = getTodayISO();
    const dateInCycle = today.startsWith(params.competencia)
      ? today
      : `${params.competencia}-28`;
    handleCaptureSafetySnapshot(`Liquidação Pix Evandro · ${params.competencia}`);

    const pixTx = createEvandroPixSettlementTransaction({
      competencia: params.competencia,
      date: dateInCycle,
      reembolsoCartaoOperacional: params.reembolsoCartaoOperacional,
      proLaboreAmount: params.proLaboreAmount,
      totalPixAmount: totalPix,
      settledTransactionIds: params.settledTransactionIds,
      createdBy: actor,
      origem: 'manual',
    });

    const settledSet = new Set(params.settledTransactionIds);
    setDb((prev) => {
      const updatedExisting = prev.transactions.map((tx) =>
        settledSet.has(tx.id)
          ? {
              ...tx,
              linkedSettlementTxId: pixTx.id,
              evandroConferenciaStatus:
                tx.cardName === 'Cartão Evandro' ? ('aprovado_pix' as const) : tx.evandroConferenciaStatus,
            }
          : tx
      );
      const nextDb = appendAuditLog(
        enqueuePendingSync(
          { ...prev, transactions: [pixTx, ...updatedExisting] },
          'other',
          `Liquidação Pix Evandro (${params.competencia})`
        ),
        actor,
        'Liquidação Pix Evandro registrada',
        `Reembolso ${formatMoney(params.reembolsoCartaoOperacional, false)} + Pró-labore ${formatMoney(params.proLaboreAmount, false)} = ${formatMoney(totalPix, false)} (sem duplicar compras)`
      );
      dbRef.current = nextDb;
      saveLocalDB(nextDb);
      return nextDb;
    });
    notify(
      `Liquidação Pix Evandro (${formatMoney(totalPix, hideValues)}) registrada e vinculada sem duplicar custos.`
    );
  };

  const handleSaveRecurringRules = (rules: RecurringExpenseRule[], logSummary?: string) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';
    let nextDb: LocalFinanceDB = {
      ...dbRef.current,
      recurringRules: rules,
    };
    if (logSummary) {
      nextDb = appendAuditLog(nextDb, actor, 'Catálogo de Recorrentes atualizado', logSummary);
    }
    nextDb = enqueuePendingSync(nextDb, 'other', logSummary || 'Recorrentes atualizados');
    setDb(nextDb);
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleBatchInsertRecurring = (items: RecurringBatchItemPayload[]) => {
    if (accessStatus.role !== 'master' || items.length === 0) return;
    if (isCycleLocked(dbRef.current, selectedCompetencia)) {
      notify(
        `Ciclo ${formatCompetenciaLong(selectedCompetencia)} está travado. Reabra no Fechamento antes de lançar recorrentes.`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    const nowIso = new Date().toISOString();
    const newTxs: FinanceTransaction[] = items.map((item) => {
      const norm = normalizeLeneToZeuText(item.description);
      const parsedDay = /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate)
        ? Number.parseInt(item.dueDate.slice(8, 10), 10) || 10
        : 10;
      const clampedDueDate = clampDateInCompetencia(selectedCompetencia, parsedDay);
      const isRec = item.isRecurring !== false;
      return {
        id: generateId('FIX'),
        groupId: generateId('GRP'),
        kind: 'fixo',
        description: norm.normalized || item.description,
        originalDescriptionAudit: norm.originalAudit,
        purchaseDate: clampedDueDate,
        dueDate: clampedDueDate,
        competencia: selectedCompetencia,
        paymentMethod: item.paymentMethod,
        boletoPixType: item.paymentMethod === 'Boleto' ? 'Boleto' : 'Pix',
        category: item.category,
        subcategory: item.subcategory,
        amount: Number(item.amount.toFixed(2)),
        totalPurchaseAmount: Number(item.amount.toFixed(2)),
        paidAmount: 0,
        installmentNumber: 1,
        totalInstallments: 1,
        isRecurring: isRec,
        recurringRuleId: isRec ? item.ruleId : undefined,
        serieRecorrenciaId: isRec ? item.ruleId : undefined,
        origemLancamento: isRec ? 'recorrente' : 'manual',
        isPartnerAdvance: item.isPartnerAdvance ? true : undefined,
        excludedFromMonthCost: item.excludedFromMonthCost || item.isPartnerAdvance,
        projectedStatus: 'Previsto',
        checked: false,
        source: isRec ? 'recurring' : 'manual',
        createdAt: nowIso,
        createdBy: actor,
      };
    });

    handleAddTransactions(newTxs);
    const totalCounted = newTxs
      .filter((t) => !t.excludedFromMonthCost && !t.isPartnerAdvance)
      .reduce((s, t) => s + t.amount, 0);
    notify(
      `${newTxs.length} conta(s) inserida(s) em ${formatCompetenciaLong(
        selectedCompetencia
      )} como "Em aberto" (${formatMoney(totalCounted, hideValues)} no custo do mês).`
    );
  };

  const handleToggleExcludedFromMonthCost = (tx: FinanceTransaction) => {
    if (isCycleLocked(dbRef.current, tx.competencia)) {
      notify(
        `Ciclo ${formatCompetenciaLong(tx.competencia)} está travado. Reabra no Fechamento para alterar.`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    const nextExcluded = !tx.excludedFromMonthCost;
    setDb((prev) => {
      if (tx.id.startsWith('VIRTUAL-')) {
        const materialized: FinanceTransaction = {
          ...tx,
          id: generateId('FIX'),
          excludedFromMonthCost: nextExcluded,
          excecaoManual: true,
          createdBy: actor,
        };
        return enqueuePendingSync(
          appendAuditLog(
            { ...prev, transactions: [...prev.transactions, materialized] },
            actor,
            nextExcluded ? 'Removido do custo do mês' : 'Incluído no custo do mês',
            tx.description
          ),
          'tx',
          tx.description
        );
      }
      return enqueuePendingSync(
        appendAuditLog(
          {
            ...prev,
            transactions: prev.transactions.map((item) =>
              item.id === tx.id ? { ...item, excludedFromMonthCost: nextExcluded } : item
            ),
          },
          actor,
          nextExcluded ? 'Removido do custo do mês' : 'Incluído no custo do mês',
          tx.description
        ),
        'tx',
        tx.description
      );
    });
    notify(
      nextExcluded
        ? `"${tx.description}" marcado como fora do custo do mês.`
        : `"${tx.description}" incluído novamente no custo do mês.`
    );
  };

  const handleLinkManualInvoiceMatches = (patches: ManualInvoiceLinkPatch[]) => {
    if (accessStatus.role !== 'master' || patches.length === 0) return;
    const actor = session?.email || 'master';
    const patchMap = new Map(patches.map((p) => [p.txId, p]));
    setDb((prev) => {
      const nextTransactions = prev.transactions.map((tx) => {
        const patch = patchMap.get(tx.id);
        if (!patch) return tx;
        return {
          ...tx,
          antiDuplicateKey: patch.antiDuplicateKey || tx.antiDuplicateKey,
          invoiceDueDate: patch.invoiceDueDate || tx.invoiceDueDate,
          importOrigin: patch.importOrigin || tx.importOrigin,
          origemLancamento: 'fatura_importada' as const,
          note: tx.note ? `${tx.note} · ${patch.noteAppend}` : patch.noteAppend,
        };
      });
      return enqueuePendingSync(
        appendAuditLog(
          { ...prev, transactions: nextTransactions },
          actor,
          'Lançamentos manuais vinculados à fatura importada',
          `${patches.length} lançamento(s) reconciliado(s) sem duplicidade`
        ),
        'tx',
        `Vínculo fatura (${patches.length} itens)`
      );
    });
  };

  const handleEditCardOrProjection = (
    tx: FinanceTransaction,
    updates: CardOrProjectionEditPayload,
    scope: 'single' | 'future'
  ) => {
    const actor = session?.email || 'usuario';
    const perm = canUserMutateTransaction({
      tx,
      currentUserEmail: actor,
      cycleLocked: isCycleLocked(dbRef.current, tx.competencia),
      effectiveRole,
      realRole: accessStatus.role,
      masterEmail: dbRef.current.masterEmail,
    });
    if (!perm.allowed) {
      notify(perm.reason || 'Sem permissão para editar este lançamento.', 'warning');
      return;
    }
    const safeScope: 'single' | 'future' = effectiveRole === 'master' ? scope : 'single';
    const safeUpdates: CardOrProjectionEditPayload =
      effectiveRole === 'master' ? updates : { ...updates, promoteToPaid: false };
    const result = applyCardOrProjectionEdit(dbRef.current, tx, safeUpdates, safeScope, actor);
    if (result.blockedCycles.length > 0) {
      const lockedNames = result.blockedCycles.map((c) => formatCompetenciaLong(c)).join(', ');
      notify(
        `Ciclo(s) fechado(s): ${lockedNames}. Edições em ciclos futuros não alteram meses travados.`,
        'warning'
      );
      return;
    }

    const scopeLabel = scope === 'future' ? 'Deste mês em diante (abertos)' : 'Apenas este ciclo';
    let nextDb = appendAuditLog(
      result.nextDb,
      actor,
      updates.promoteToPaid
        ? 'Promoveu Projeção para Pago/Confirmado'
        : `Editou Cartão/Projeção (${scopeLabel})`,
      `${updates.competencia} · ${updates.description} — R$ ${updates.amount.toFixed(2)}`
    );
    nextDb = enqueuePendingSync(nextDb, 'tx', `${updates.description} (${updates.competencia})`);
    setDb(nextDb);

    notify(
      updates.promoteToPaid
        ? `"${updates.description}" salvo e promovido para Pago / Confirmado em ${formatCompetenciaLong(updates.competencia)}.`
        : scope === 'future'
          ? `"${updates.description}" atualizado em ${result.updatedCount} ciclo(s) aberto(s) sem alterar meses travados.`
          : `"${updates.description}" atualizado em ${formatCompetenciaLong(updates.competencia)}.`
    );
  };

  const handleReconcileInvoice = (invoiceId: string, itemIds: string[]) => {
    if (accessStatus.role !== 'master') return;
    const invoiceTx = dbRef.current.transactions.find((t) => t.id === invoiceId);
    if (invoiceTx && isCycleLocked(dbRef.current, invoiceTx.competencia)) {
      notify(
        `O ciclo ${formatCompetenciaLong(invoiceTx.competencia)} está fechado. Reabra para conciliar.`,
        'warning'
      );
      return;
    }
    const actor = session?.email || 'master';
    const res = reconcileInvoiceWithInstallments(dbRef.current, invoiceId, itemIds, actor);
    if (res.linkedCount === 0) {
      notify('Nenhuma parcela pendente para conciliar nesta fatura.', 'warning');
      return;
    }
    setDb(res.nextDb);
    notify(
      `${res.linkedCount} parcela(s) (${formatMoney(res.linkedSum, false)}) vinculada(s) à fatura ${res.cardName} sem somar em duplicidade.`
    );
  };

  const handleNavigateFromGlobalSearch = (
    competencia: string,
    tab: MainTab,
    paymentFilter?: OfficialPaymentFilter
  ) => {
    setSelectedCompetencia(competencia);
    setActiveTab(tab);
    if (paymentFilter) {
      setSelectedPaymentFilter(paymentFilter);
    }
  };

  const handleDeleteTransaction = (tx: FinanceTransaction, scope: 'single' | 'future') => {
    if (!guardVersionWrite('Exclusão de lançamento')) return;
    if (isCycleLocked(dbRef.current, tx.competencia)) {
      notify(
        `O ciclo ${tx.competencia} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo).`,
        'warning'
      );
      return;
    }
    const deletedBy = session?.email || 'usuario';
    const perm = canUserMutateTransaction({
      tx,
      currentUserEmail: deletedBy,
      cycleLocked: isCycleLocked(dbRef.current, tx.competencia),
      effectiveRole,
      realRole: accessStatus.role,
      masterEmail: dbRef.current.masterEmail,
    });
    if (!perm.allowed) {
      notify(
        perm.reason || 'Você só pode excluir lançamentos criados por você em ciclos abertos.',
        'warning'
      );
      return;
    }
    void forceServiceWorkerUpdate('delete_transaction');
    const deletedAt = new Date().toISOString();

    setDb((prev) => {
      let removed: FinanceTransaction[] = [];
      let nextTransactions = prev.transactions;
      let nextRules = prev.recurringRules;

      if (tx.isRecurring && tx.recurringRuleId) {
        if (scope === 'future') {
          removed = prev.transactions.filter(
            (item) =>
              item.recurringRuleId === tx.recurringRuleId &&
              item.competencia >= tx.competencia &&
              !isCycleLocked(prev, item.competencia)
          );
          const remIds = new Set(removed.map((r) => r.id));
          nextTransactions = prev.transactions.filter((item) => !remIds.has(item.id));
          nextRules = prev.recurringRules.map((rule) =>
            rule.id === tx.recurringRuleId ? { ...rule, active: false } : rule
          );
        } else {
          removed = prev.transactions.filter((item) => item.id === tx.id);
          nextTransactions = prev.transactions.filter((item) => item.id !== tx.id);
          nextRules = prev.recurringRules.map((rule) =>
            rule.id === tx.recurringRuleId
              ? {
                  ...rule,
                  skippedCompetencias: Array.from(
                    new Set([...(rule.skippedCompetencias || []), tx.competencia])
                  ),
                }
              : rule
          );
        }
      } else if (scope === 'future') {
        removed = prev.transactions.filter(
          (item) =>
            item.groupId === tx.groupId &&
            item.competencia >= tx.competencia &&
            !isCycleLocked(prev, item.competencia)
        );
        const remIds = new Set(removed.map((r) => r.id));
        nextTransactions = prev.transactions.filter((item) => !remIds.has(item.id));
      } else {
        removed = prev.transactions.filter((item) => item.id === tx.id);
        nextTransactions = prev.transactions.filter((item) => item.id !== tx.id);
      }

      const newTrashItems: TrashItem[] = removed.map((original) => ({
        id: generateId('TRASH'),
        deletedAt,
        deletedBy,
        original,
      }));
      const nextTombstones = appendTombstonesRespectingLock(
        prev,
        createTombstonesForTransactions(removed, { deletedAt })
      );

      const next: LocalFinanceDB = {
        ...prev,
        transactions: nextTransactions,
        recurringRules: nextRules,
        trash: [...newTrashItems, ...prev.trash].slice(0, 300),
        tombstones: nextTombstones,
      };
      return enqueuePendingSync(
        appendAuditLog(
          next,
          deletedBy,
          scope === 'future' ? 'Excluiu item e futuros' : 'Movido para Lixeira',
          `${tx.description} (Tombstone registrado)`
        ),
        'tx',
        tx.description
      );
    });

    notify(
      scope === 'future'
        ? 'Lançamento atual e futuros movidos para a Lixeira (Tombstone registrado).'
        : 'Lançamento movido para a Lixeira (Tombstone registrado).'
    );
  };

  const handleQuickImportInvoice = useCallback(() => {
    if (effectiveRole !== 'master') return;
    if (isCycleLocked(dbRef.current, selectedCompetencia)) {
      notify(
        `O ciclo ${formatCompetenciaLong(selectedCompetencia)} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo) antes de importar fatura.`,
        'warning'
      );
      return;
    }
    setSelectedPaymentFilter((prev) => (prev === 'Boletos e Pix' ? 'Todos' : prev));
    setActiveTab('compras_custos');
    setInvoiceImportSignal((n) => n + 1);
  }, [effectiveRole, selectedCompetencia, notify]);

  const handleBulkMarkBillsPaid = (txs: FinanceTransaction[]) => {
    if (accessStatus.role !== 'master' || txs.length === 0) return;

    const lockedCycles = Array.from(
      new Set(txs.map((t) => t.competencia).filter((c) => isCycleLocked(dbRef.current, c)))
    );
    if (lockedCycles.length > 0) {
      notify(
        `Ciclo(s) fechado(s): ${lockedCycles.map((c) => formatCompetenciaLong(c)).join(', ')}. Use "Reabrir para ajuste" no Fechamento (com motivo) antes de alterar.`,
        'warning'
      );
      return;
    }

    const unpaidTxs = txs.filter((t) => !t.checked);
    if (unpaidTxs.length === 0) {
      notify('Todos os itens selecionados já estão marcados como Pagos.', 'warning');
      return;
    }

    const actor = session?.email || 'master';
    const nowIso = new Date().toISOString();
    const totalAmount = unpaidTxs.reduce((acc, item) => acc + item.amount, 0);

    setDb((prev) => {
      const realIdsToMark = new Set(
        unpaidTxs.filter((t) => !t.id.startsWith('VIRTUAL-')).map((t) => t.id)
      );
      const virtualTxs = unpaidTxs.filter((t) => t.id.startsWith('VIRTUAL-'));

      // Check if any virtual recurring item already has a materialized record in prev.transactions
      const toMaterialize: FinanceTransaction[] = [];
      for (const vtx of virtualTxs) {
        const existing = vtx.recurringRuleId
          ? prev.transactions.find(
              (item) =>
                item.recurringRuleId === vtx.recurringRuleId &&
                item.competencia === vtx.competencia
            )
          : undefined;
        if (existing) {
          realIdsToMark.add(existing.id);
        } else {
          toMaterialize.push({
            ...vtx,
            id: generateId('FIX'),
            checked: true,
            paidAmount: vtx.amount,
            checkedAt: nowIso,
            createdBy: actor,
          });
        }
      }

      const updatedTransactions = prev.transactions.map((item) =>
        realIdsToMark.has(item.id)
          ? {
              ...item,
              checked: true,
              paidAmount: item.amount,
              checkedAt: nowIso,
            }
          : item
      );

      const next: LocalFinanceDB = {
        ...prev,
        transactions:
          toMaterialize.length > 0
            ? [...updatedTransactions, ...toMaterialize]
            : updatedTransactions,
      };

      return enqueuePendingSync(
        appendAuditLog(
          next,
          actor,
          'Boletos/Pix marcados Pagos em bloco',
          `${unpaidTxs.length} item(ns) — R$ ${totalAmount.toFixed(2)}`
        ),
        'tx',
        `Lote pago (${unpaidTxs.length} itens)`
      );
    });

    notify(
      `${unpaidTxs.length} lançamento(s) marcado(s) como Pago(s) em um único lote (R$ ${totalAmount.toFixed(2).replace('.', ',')}).`
    );
  };

  const handleBulkEditTransactions = (
    txs: FinanceTransaction[],
    payload: BulkTransactionEditPayload,
    competencia: string
  ) => {
    if (accessStatus.role !== 'master' || txs.length === 0) return;

    const currentDb = dbRef.current;
    const lockedCycles = Array.from(
      new Set(
        [competencia, ...txs.map((t) => t.competencia)].filter((c) => isCycleLocked(currentDb, c))
      )
    );
    if (lockedCycles.length > 0) {
      notify(
        `Ciclo travado (${lockedCycles.map((c) => formatCompetenciaLong(c)).join(', ')}). Reabra o ciclo no perfil Master para alterar.`,
        'warning'
      );
      return;
    }

    const actor = session?.email || 'master';
    const nowIso = new Date().toISOString();
    const nowBr = new Date().toLocaleString('pt-BR');
    const totalAmount = Number(
      txs.reduce((acc, item) => acc + (Number(item.amount) || 0), 0).toFixed(2)
    );

    const applyPatch = (item: FinanceTransaction): FinanceTransaction => {
      const next: FinanceTransaction = { ...item };
      if (payload.category) {
        next.category = payload.category;
      }
      if (payload.subcategory) {
        next.subcategory = payload.subcategory;
      }
      if (payload.paymentTarget) {
        if (payload.paymentTarget.kind === 'cartao') {
          next.kind = 'cartao';
          next.sheetType = 'Cartão';
          next.cardName = payload.paymentTarget.cardName;
          next.paymentMethod = 'Crédito';
          next.boletoPixType = undefined;
        } else {
          next.kind = 'fixo';
          next.sheetType = payload.paymentTarget.boletoPixType === 'Boleto' ? 'Boleto' : 'Fixo';
          next.cardName = undefined;
          next.paymentMethod = payload.paymentTarget.boletoPixType;
          next.boletoPixType = payload.paymentTarget.boletoPixType;
        }
      }
      if (payload.status === 'pago') {
        next.checked = true;
        next.paidAmount = next.amount;
        next.checkedAt = nowIso;
        if (next.projectedStatus === 'Previsto') {
          next.projectedStatus = 'Realizado';
        }
      } else if (payload.status === 'aberto') {
        next.checked = false;
        next.paidAmount = 0;
        next.checkedAt = undefined;
      }
      if (payload.flowClassification === 'nao_saida') {
        next.flowClassification = 'nao_saida';
        next.excludedFromMonthCost = true;
        next.isPartnerAdvance = false;
      } else if (payload.flowClassification === 'adiantamento_socio') {
        next.flowClassification = 'saida';
        next.excludedFromMonthCost = false;
        next.isPartnerAdvance = true;
      } else if (payload.flowClassification === 'saida') {
        next.flowClassification = 'saida';
        next.excludedFromMonthCost = false;
        next.isPartnerAdvance = false;
      }
      return next;
    };

    const changedFields: string[] = [];
    if (payload.category) changedFields.push(`Categoria=${payload.category}`);
    if (payload.subcategory) changedFields.push(`Subcategoria=${payload.subcategory}`);
    if (payload.paymentTarget) {
      changedFields.push(
        `Meio=${
          payload.paymentTarget.kind === 'cartao'
            ? payload.paymentTarget.cardName
            : payload.paymentTarget.boletoPixType
        }`
      );
    }
    if (payload.status) {
      changedFields.push(`Status=${payload.status === 'pago' ? 'Pago' : 'Em aberto'}`);
    }
    if (payload.flowClassification) {
      changedFields.push(
        `Classificação=${
          payload.flowClassification === 'saida'
            ? 'Saídas'
            : payload.flowClassification === 'adiantamento_socio'
              ? 'Adiantamento Sócio'
              : 'Não saída'
        }`
      );
    }

    setDb((prev) => {
      const realIdsToEdit = new Set(
        txs.filter((t) => !t.id.startsWith('VIRTUAL-')).map((t) => t.id)
      );
      const virtualTxs = txs.filter((t) => t.id.startsWith('VIRTUAL-'));
      const toMaterialize: FinanceTransaction[] = [];

      for (const vtx of virtualTxs) {
        const existing = vtx.recurringRuleId
          ? prev.transactions.find(
              (item) =>
                item.recurringRuleId === vtx.recurringRuleId &&
                item.competencia === vtx.competencia
            )
          : undefined;
        if (existing) {
          realIdsToEdit.add(existing.id);
        } else {
          toMaterialize.push(
            applyPatch({
              ...vtx,
              id: generateId('FIX'),
              excecaoManual: true,
              createdBy: actor,
            })
          );
        }
      }

      const updatedTransactions = prev.transactions.map((item) =>
        realIdsToEdit.has(item.id) && !isCycleLocked(prev, item.competencia)
          ? applyPatch(item)
          : item
      );

      const auditDetail = `Usuário: ${actor} | Ciclo: ${competencia} | Itens: ${txs.length} | Valor afetado: R$ ${totalAmount.toFixed(2).replace('.', ',')} | Data/Hora: ${nowBr} | Campos: ${changedFields.join(', ')}`;

      return enqueuePendingSync(
        appendAuditLog(
          {
            ...prev,
            transactions:
              toMaterialize.length > 0
                ? [...updatedTransactions, ...toMaterialize]
                : updatedTransactions,
          },
          actor,
          'Edição em lote do mês',
          auditDetail
        ),
        'tx',
        `Edição em lote (${txs.length} itens · ${competencia})`
      );
    });

    notify(
      `${txs.length} lançamento(s) atualizado(s) em lote em ${formatCompetenciaLong(competencia)} (${changedFields.join(' · ')}).`
    );
  };

  const handleBulkDeleteTransactions = (
    txs: FinanceTransaction[],
    scope: 'single' | 'future',
    options?: {
      transfers?: InterTransferEntry[];
      downloadJson?: boolean;
      downloadCsv?: boolean;
      competencia?: string;
      filterLabel?: string;
    }
  ) => {
    const transfersToDelete = options?.transfers || [];
    if (accessStatus.role !== 'master' || (txs.length === 0 && transfersToDelete.length === 0)) {
      return;
    }

    const currentDb = dbRef.current;
    const primaryCycle =
      options?.competencia ||
      txs[0]?.competencia ||
      transfersToDelete[0]?.competencia ||
      selectedCompetencia;

    // Never allow deleting transactions/transfers from a locked cycle
    const directLockedCycles = Array.from(
      new Set(
        [
          primaryCycle,
          ...txs.map((t) => t.competencia),
          ...transfersToDelete.map((tr) => tr.competencia),
        ].filter((c) => isCycleLocked(currentDb, c))
      )
    );
    if (directLockedCycles.length > 0) {
      notify(
        `Ciclo travado (${directLockedCycles.map((c) => formatCompetenciaLong(c)).join(', ')}). Reabra o ciclo no perfil Master para alterar.`,
        'warning'
      );
      return;
    }

    // Safety backup before mass deletion (local snapshot + optional JSON/CSV download)
    savePreRefactorSnapshotLocal(
      currentDb,
      `Exclusão em lote (${primaryCycle} · ${txs.length + transfersToDelete.length} itens)`
    );
    if (options?.downloadJson) {
      downloadSafetySnapshotJson(currentDb, `backup-pre-exclusao-${primaryCycle}`);
    }
    if (options?.downloadCsv) {
      downloadSafetySnapshotCsv(currentDb, `backup-pre-exclusao-${primaryCycle}`);
    }

    const deletedBy = session?.email || 'master';
    const deletedAt = new Date().toISOString();
    const nowBr = new Date().toLocaleString('pt-BR');

    const removedMap = new Map<string, FinanceTransaction>();
    const deactivatedRuleIds = new Set<string>();
    const skippedByRuleId = new Map<string, Set<string>>();
    const preservedLockedFutureCycles = new Set<string>();

    for (const tx of txs) {
      if (tx.isRecurring && tx.recurringRuleId) {
        if (scope === 'future') {
          deactivatedRuleIds.add(tx.recurringRuleId);
          for (const item of currentDb.transactions) {
            if (
              item.recurringRuleId === tx.recurringRuleId &&
              item.competencia >= tx.competencia
            ) {
              if (isCycleLocked(currentDb, item.competencia)) {
                preservedLockedFutureCycles.add(item.competencia);
              } else {
                removedMap.set(item.id, item);
              }
            }
          }
        } else {
          if (!skippedByRuleId.has(tx.recurringRuleId)) {
            skippedByRuleId.set(tx.recurringRuleId, new Set<string>());
          }
          skippedByRuleId.get(tx.recurringRuleId)!.add(tx.competencia);
          if (!tx.id.startsWith('VIRTUAL-')) {
            const match = currentDb.transactions.find((item) => item.id === tx.id);
            if (match && !isCycleLocked(currentDb, match.competencia)) {
              removedMap.set(match.id, match);
            }
          }
        }
      } else if (scope === 'future') {
        const txDetGroup = getTransactionGrupoParcelamentoId(tx);
        for (const item of currentDb.transactions) {
          const sameSeries =
            (txDetGroup && getTransactionGrupoParcelamentoId(item) === txDetGroup) ||
            (Boolean(tx.groupId) && item.groupId === tx.groupId);
          if (sameSeries && item.competencia >= tx.competencia) {
            if (isCycleLocked(currentDb, item.competencia)) {
              preservedLockedFutureCycles.add(item.competencia);
            } else {
              removedMap.set(item.id, item);
            }
          }
        }
        if (!tx.id.startsWith('VIRTUAL-')) {
          const match = currentDb.transactions.find((item) => item.id === tx.id);
          if (match && !isCycleLocked(currentDb, match.competencia)) {
            removedMap.set(match.id, match);
          }
        }
      } else if (!tx.id.startsWith('VIRTUAL-')) {
        const match = currentDb.transactions.find((item) => item.id === tx.id);
        if (match && !isCycleLocked(currentDb, match.competencia)) {
          removedMap.set(match.id, match);
        }
      }
    }

    const transferIdsToRemove = new Set(
      transfersToDelete
        .filter((tr) => !isCycleLocked(currentDb, tr.competencia))
        .map((tr) => tr.id)
    );

    let rulesChanged = false;
    const nextRules = currentDb.recurringRules.map((rule) => {
      if (deactivatedRuleIds.has(rule.id)) {
        if (rule.active !== false) rulesChanged = true;
        return { ...rule, active: false };
      }
      const toSkip = skippedByRuleId.get(rule.id);
      if (toSkip && toSkip.size > 0) {
        const merged = Array.from(new Set([...(rule.skippedCompetencias || []), ...toSkip]));
        if (merged.length !== (rule.skippedCompetencias || []).length) {
          rulesChanged = true;
        }
        return { ...rule, skippedCompetencias: merged };
      }
      return rule;
    });

    const nextTransactions = currentDb.transactions.filter((item) => !removedMap.has(item.id));
    const nextTransfers =
      transferIdsToRemove.size > 0
        ? (currentDb.interTransfers || []).filter((tr) => !transferIdsToRemove.has(tr.id))
        : currentDb.interTransfers;
    const newTrashItems: TrashItem[] = Array.from(removedMap.values()).map((original) => ({
      id: generateId('TRASH'),
      deletedAt,
      deletedBy,
      original,
    }));

    const removedTxTotal = Array.from(removedMap.values()).reduce(
      (acc, item) => acc + (Number(item.amount) || 0),
      0
    );
    const virtualSkippedTotal = txs
      .filter((t) => t.id.startsWith('VIRTUAL-'))
      .reduce((acc, item) => acc + (Number(item.amount) || 0), 0);
    const removedTransferTotal = transfersToDelete
      .filter((tr) => transferIdsToRemove.has(tr.id))
      .reduce((acc, tr) => acc + (Number(tr.grossAmount) || 0), 0);
    const totalValueAffected = Number(
      (removedTxTotal + virtualSkippedTotal + removedTransferTotal).toFixed(2)
    );
    const totalAffectedCount =
      removedMap.size +
      txs.filter((t) => t.id.startsWith('VIRTUAL-')).length +
      transferIdsToRemove.size;

    // Historico_Fechamento is NEVER modified or deleted here
    let nextDb: LocalFinanceDB = {
      ...currentDb,
      transactions: nextTransactions,
      interTransfers: nextTransfers,
      recurringRules: nextRules,
      trash: [...newTrashItems, ...currentDb.trash].slice(0, 300),
    };

    const filterNote = options?.filterLabel ? ` | Filtro: ${options.filterLabel}` : '';
    const lockedPreservedNote =
      preservedLockedFutureCycles.size > 0
        ? ` | Ciclos travados preservados: ${Array.from(preservedLockedFutureCycles).join(', ')}`
        : '';
    const auditDetail = `Usuário: ${deletedBy} | Ciclo: ${primaryCycle} | Itens: ${totalAffectedCount} | Valor afetado: R$ ${totalValueAffected.toFixed(2).replace('.', ',')} | Data/Hora: ${nowBr}${filterNote}${lockedPreservedNote}`;

    nextDb = appendAuditLog(
      nextDb,
      deletedBy,
      scope === 'future'
        ? 'Exclusão em lote (este e projeções futuras)'
        : 'Exclusão em lote do mês',
      auditDetail
    );
    nextDb = enqueuePendingSync(
      nextDb,
      'tx',
      `Exclusão em lote (${totalAffectedCount} itens · ${primaryCycle})`
    );
    if (transferIdsToRemove.size > 0) {
      nextDb = enqueuePendingSync(
        nextDb,
        'transfer',
        `Entradas excluídas em lote (${transferIdsToRemove.size})`
      );
    }
    if (rulesChanged) {
      nextDb = enqueuePendingSync(nextDb, 'other', `Recorrências atualizadas em lote`);
    }

    setDb(nextDb);
    if (isOnline && rulesChanged) {
      void pushConfigToSheetsBackground(nextDb);
    }

    notify(
      scope === 'future'
        ? `${totalAffectedCount} lançamento(s) e projeções futuras abertas excluído(s) (R$ ${totalValueAffected.toFixed(2).replace('.', ',')}).`
        : `${totalAffectedCount} lançamento(s) excluído(s) em ${formatCompetenciaLong(primaryCycle)} (R$ ${totalValueAffected.toFixed(2).replace('.', ',')}).`
    );
  };

  const handleRestoreTrashItem = (trashId: string) => {
    setDb((prev) => {
      const target = prev.trash.find((t) => t.id === trashId);
      if (!target) return prev;
      const alreadyExists = prev.transactions.some((tx) => tx.id === target.original.id);
      return {
        ...prev,
        transactions: alreadyExists ? prev.transactions : [...prev.transactions, target.original],
        trash: prev.trash.filter((t) => t.id !== trashId),
      };
    });
    notify('Item restaurado da Lixeira.');
  };

  // --- Settings Handlers ---
  const handleAddAuthorizedUser = (name: string, email: string, role: UserRole = 'secundario') => {
    if (accessStatus.role !== 'master') return;
    const cleanEmail = email.trim().toLowerCase();
    const resolvedRole = normalizeUserRoleInput(role);
    const nextDb: LocalFinanceDB = {
      ...dbRef.current,
      authorizedUsers: [
        ...dbRef.current.authorizedUsers,
        {
          id: generateId('USR'),
          name: name.trim(),
          email: cleanEmail,
          role: resolvedRole,
          active: true,
          addedAt: new Date().toISOString(),
        },
      ],
    };
    setDb(nextDb);
    notify(
      resolvedRole === 'master'
        ? `Acesso Master liberado para ${cleanEmail}.`
        : `Acesso Sócio (Operacional) liberado para ${cleanEmail}.`
    );
    void pushConfigToSheetsBackground(nextDb);
  };

  const handleToggleAuthorizedUserActive = (userId: string) => {
    if (accessStatus.role !== 'master') return;
    const primaryMaster = (dbRef.current.masterEmail || '').trim().toLowerCase();
    let toggledUserName = '';
    let nextActive = true;
    const nextUsers = dbRef.current.authorizedUsers.map((u) => {
      if (u.email.trim().toLowerCase() === primaryMaster || u.id !== userId) return u;
      nextActive = u.active === false;
      toggledUserName = u.name || u.email;
      return { ...u, active: nextActive };
    });
    const nextDb: LocalFinanceDB = {
      ...dbRef.current,
      authorizedUsers: nextUsers,
    };
    setDb(nextDb);
    if (toggledUserName) {
      notify(
        nextActive
          ? `Acesso de ${toggledUserName} reativado.`
          : `Acesso de ${toggledUserName} desativado.`
      );
    }
    void pushConfigToSheetsBackground(nextDb);
  };

  const handleRemoveAuthorizedUser = (userId: string) => {
    if (accessStatus.role !== 'master') return;
    const primaryMaster = (dbRef.current.masterEmail || '').trim().toLowerCase();
    const nextDb: LocalFinanceDB = {
      ...dbRef.current,
      authorizedUsers: dbRef.current.authorizedUsers.filter(
        (u) => u.email.trim().toLowerCase() === primaryMaster || u.id !== userId
      ),
    };
    setDb(nextDb);
    notify('Acesso de usuário removido.');
    void pushConfigToSheetsBackground(nextDb);
  };

  const handleSaveCards = (cards: CreditCardConfig[]) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';
    const baseDb: LocalFinanceDB = {
      ...dbRef.current,
      cards,
      cardCycles: buildCardCyclesFromCards(cards),
    };
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        baseDb,
        actor,
        'Cartões atualizados',
        `${cards.filter((c) => !c.archived).length} ativo(s)`
      ),
      'cards',
      'Cartões atualizados'
    );
    setDb(nextDb);
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleUpdateShoppbud = (tracker: ShoppbudTracker) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';
    const baseDb: LocalFinanceDB = {
      ...dbRef.current,
      shoppbudByMonth: {
        ...dbRef.current.shoppbudByMonth,
        [tracker.competencia]: tracker,
      },
    };
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        baseDb,
        actor,
        'Shoppbud / Teto de compras atualizado',
        `${tracker.competencia} · Acumulado R$ ${tracker.accumulatedSales.toFixed(2)}`
      ),
      'shoppbud',
      `Teto ${tracker.competencia}`
    );
    setDb(nextDb);
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleSaveMonthlyTemplates = (monthlyPaymentTemplates: MonthlyPaymentTemplateItem[]) => {
    const actor = session?.email || 'usuario';
    const nextDb = enqueuePendingSync(
      appendAuditLog(
        { ...dbRef.current, monthlyPaymentTemplates },
        actor,
        'Itens padrão mensais atualizados'
      ),
      'other',
      'Lista mensal atualizada'
    );
    setDb(nextDb);
    if (isOnline) {
      void pushConfigToSheetsBackground(nextDb);
    }
  };

  const handleImportBackupJSON = (jsonText: string) => {
    try {
      const parsed = JSON.parse(jsonText) as Partial<LocalFinanceDB>;
      if (!Array.isArray(parsed.transactions)) {
        throw new Error('Arquivo JSON inválido.');
      }
      setDb((prev) => ({
        ...prev,
        cardCycles: parsed.cardCycles
          ? {
              'Cartão Atacadão':
                parsed.cardCycles['Cartão Atacadão'] || prev.cardCycles['Cartão Atacadão'],
              'Banco Inter': parsed.cardCycles['Banco Inter'] || prev.cardCycles['Banco Inter'],
              'Cartão Evandro':
                parsed.cardCycles['Cartão Evandro'] || prev.cardCycles['Cartão Evandro'],
            }
          : prev.cardCycles,
        transactions: parsed.transactions || [],
        trash: Array.isArray(parsed.trash) ? parsed.trash : prev.trash,
        recurringRules: Array.isArray(parsed.recurringRules) ? parsed.recurringRules : [],
        monthlyRevenues: parsed.monthlyRevenues || {},
        monthlyPaymentTemplates:
          Array.isArray(parsed.monthlyPaymentTemplates) &&
          parsed.monthlyPaymentTemplates.length > 0
            ? parsed.monthlyPaymentTemplates
            : prev.monthlyPaymentTemplates,
        monthlyPaymentStates: parsed.monthlyPaymentStates || prev.monthlyPaymentStates,
        zeuRecoveries: Array.isArray(parsed.zeuRecoveries)
          ? parsed.zeuRecoveries
          : prev.zeuRecoveries,
        monthlyClosings: parsed.monthlyClosings || prev.monthlyClosings,
        historicoFechamento:
          parsed.historicoFechamento && typeof parsed.historicoFechamento === 'object'
            ? parsed.historicoFechamento
            : prev.historicoFechamento,
        categories:
          Array.isArray(parsed.categories) && parsed.categories.length > 0
            ? parsed.categories
            : prev.categories,
        checkpoints: Array.isArray(parsed.checkpoints) ? parsed.checkpoints : prev.checkpoints,
        interTransfers: Array.isArray(parsed.interTransfers)
          ? parsed.interTransfers
          : prev.interTransfers,
        reportSnapshots:
          parsed.reportSnapshots && typeof parsed.reportSnapshots === 'object'
            ? parsed.reportSnapshots
            : prev.reportSnapshots,
        lockedCycles: parsed.lockedCycles || prev.lockedCycles,
        quickSuggestions:
          Array.isArray(parsed.quickSuggestions) && parsed.quickSuggestions.length > 0
            ? parsed.quickSuggestions
            : prev.quickSuggestions,
        authorizedUsers:
          accessStatus.role === 'master' && Array.isArray(parsed.authorizedUsers)
            ? parsed.authorizedUsers.map((u) => ({
                ...u,
                role: u.role === 'master' ? 'master' : 'secundario',
              }))
            : prev.authorizedUsers,
      }));
      notify('Backup importado com sucesso.');
    } catch {
      notify('Arquivo de backup inválido. Selecione um JSON exportado pelo app.', 'warning');
    }
  };

  // Loading auth or remote Config_Usuarios verification state
  if (isCheckingAuth || isVerifyingAccess) {
    return (
      <div className="min-h-screen w-full max-w-full bg-[#F4F6F8] dark:bg-[#0B0F17] flex flex-col items-center justify-center p-6">
        <div className="w-12 h-12 rounded-2xl bg-[#0057B8] dark:bg-[#3B82F6] text-white flex items-center justify-center mb-4">
          <Store className="w-6 h-6" />
        </div>
        <div className="flex items-center gap-2 text-sm font-semibold text-[#475569] dark:text-[#94A3B8]">
          <Loader2 className="w-4 h-4 animate-spin text-[#0057B8] dark:text-[#3B82F6]" />
          <span>
            {isVerifyingAccess
              ? 'Verificando permissões na planilha...'
              : 'Carregando...'}
          </span>
        </div>
      </div>
    );
  }

  // Signed-out OR Unauthorized Gmail screen
  if (!session || !accessStatus.authorized) {
    return (
      <SignedOutScreen
        onSignIn={handleLogin}
        isSigningIn={isLoggingIn}
        notice={authNotice}
        unauthorizedSession={session && !accessStatus.authorized ? session : null}
        onSignOutUnauthorized={handleLogout}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    );
  }

  const isCompactMode = displayMode === 'compact';
  const isWideMode = displayMode === 'wide';
  const pendingSyncCount = db.pendingSyncQueue?.length || 0;

  // Discreet sync status dot color
  const syncDotClass = !isOnline
    ? 'bg-[#B91C1C] dark:bg-[#EF4444]'
    : isSyncing
      ? 'bg-[#0057B8] dark:bg-[#3B82F6] animate-pulse'
      : pendingSyncCount > 0
        ? 'bg-[#B45309] dark:bg-[#F59E0B]'
        : db.sheetsMeta.linkStatus === 'linked' || Boolean(db.sheetsMeta.lastSyncedAt)
          ? 'bg-[#047857] dark:bg-[#10B981]'
          : 'bg-[#B45309] dark:bg-[#F59E0B]';

  const syncStatusTitle = !isOnline
    ? `Sem internet · ${pendingSyncCount} alteração(ões) salva(s) localmente`
    : isSyncing
      ? 'Sincronizando com Google Sheets...'
      : pendingSyncCount > 0
        ? `${pendingSyncCount} alteração(ões) pendente(s) — toque para sincronizar`
        : db.sheetsMeta.linkStatus === 'linked' || Boolean(db.sheetsMeta.lastSyncedAt)
          ? 'Planilha vinculada — toque para sincronizar'
          : 'Sincronização pendente — toque para sincronizar';

  const containerMaxWidth = isCompactMode
    ? 'max-w-md'
    : isWideMode
      ? 'max-w-7xl'
      : 'max-w-6xl';

  return (
    <div className="min-h-screen w-full max-w-full bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#0F172A] dark:text-[#F8FAFC] flex flex-col">
      {/* Mandatory Version / Schema Reload Banner when local PWA bundle is behind remote Sheets write */}
      {outdatedRemoteVersion && isRemoteVersionNewer(outdatedRemoteVersion) && (
        <div
          role="alert"
          className="print:hidden fixed top-14 inset-x-0 z-50 bg-[#B91C1C] text-white border-b border-[#7F1D1D] shadow-lg px-4 py-2.5"
        >
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <p className="leading-snug">
                <strong>Atualização obrigatória do App:</strong> sua versão local ({APP_VERSION} ·
                schema v{SCHEMA_VERSION}) está atrás da última escrita na planilha (
                {outdatedRemoteVersion.appVersion} · schema v{outdatedRemoteVersion.schemaVersion}).
                Escrita local bloqueada para evitar conflitos e duplicidades.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void forceReloadToLatestBundle()}
              className="min-h-[34px] px-3.5 rounded-lg bg-white text-[#B91C1C] hover:bg-[#FEE2E2] font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Atualizar e Recarregar agora
            </button>
          </div>
        </div>
      )}

      {/* FIXED Top Header — Never has overflow-hidden ancestors */}
      <header className="print:hidden fixed top-0 inset-x-0 z-40 bg-white/95 dark:bg-[#141B29]/95 backdrop-blur-md border-b border-[#E2E8F0] dark:border-[#243044]">
        {/* Mobile Compact Header (< md, or forced when displayMode === 'compact') — Zero overlap between InHouse, role badge and Instalar */}
        <div
          className={`${
            isCompactMode ? 'flex' : 'flex md:hidden'
          } h-14 ${isCompactMode ? 'max-w-md mx-auto' : 'w-full'} px-2.5 sm:px-3 items-center justify-between gap-2 overflow-hidden`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white flex items-center justify-center shrink-0">
              <Store className="w-4 h-4" />
            </div>
            <span className="text-sm sm:text-base font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] truncate">
              InHouse
            </span>
            {effectiveRole === 'master' ? (
              <button
                type="button"
                onClick={handleOpenSyncModal}
                title={syncStatusTitle}
                aria-label={syncStatusTitle}
                className="min-h-[36px] px-1 flex items-center gap-1 shrink-0"
              >
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${syncDotClass}`} />
                {pendingSyncCount > 0 && (
                  <span className="text-[10px] font-bold num-value px-1 py-0.5 rounded-md bg-[#B45309]/15 dark:bg-[#F59E0B]/20 text-[#B45309] dark:text-[#F59E0B]">
                    {pendingSyncCount}
                  </span>
                )}
              </button>
            ) : (
              (!isOnline || !accessToken || pendingSyncCount > 0) && (
                <span
                  title="Sincronização pendente com o Master"
                  className="hidden min-[380px]:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#F1F5F9] dark:bg-[#1E293B] text-[10px] font-semibold text-[#475569] dark:text-[#CBD5E1] shrink-0"
                >
                  <Clock className="w-3 h-3 shrink-0" />
                  <span className="truncate max-w-[78px]">Pendente</span>
                </span>
              )
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {accessStatus.role === 'master' && (
              <button
                type="button"
                onClick={() => setPreviewAsSecundario((prev) => !prev)}
                className={`min-h-[34px] px-2 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                  previewAsSecundario
                    ? 'bg-[#E0F2FE] dark:bg-[#38BDF8]/15 border-[#0284C7]/40 text-[#0369A1] dark:text-[#38BDF8]'
                    : 'bg-[#EFF6FF] dark:bg-[#3B82F6]/15 border-[#0057B8]/35 text-[#0057B8] dark:text-[#60A5FA]'
                }`}
                title="Alternar simulador Master ↔ Visão Sócio"
              >
                {previewAsSecundario ? (
                  <UserCheck className="w-3 h-3 shrink-0" />
                ) : (
                  <Shield className="w-3 h-3 shrink-0" />
                )}
                <span>{previewAsSecundario ? 'Sócio' : 'Master'}</span>
              </button>
            )}
            <PWAInstallButton
              variant="header-mobile"
              onInstalled={() => notify('App InHouse instalado com sucesso!')}
            />
            {effectiveRole === 'master' && (
              <button
                type="button"
                onClick={() => setGlobalSearchOpen(true)}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors shrink-0"
                title="Busca Global Instantânea (Ctrl+K)"
                aria-label="Abrir Busca Global Instantânea"
              >
                <Search className="w-[18px] h-[18px]" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setIsFirstGuideVisit(false);
                setGuideOpen(true);
              }}
              className="hidden sm:flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors shrink-0"
              title="Como usar / Orientações"
              aria-label="Como usar e orientações"
            >
              <HelpCircle className="w-[18px] h-[18px]" />
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="hidden sm:flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors shrink-0"
              title="Configurações"
              aria-label="Abrir configurações"
            >
              <Settings className="w-[18px] h-[18px]" />
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors shrink-0"
              title="Menu da conta"
              aria-label="Abrir menu da conta"
            >
              <Menu className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Desktop Fixed Header (md+, hidden when displayMode === 'compact') — Zero overlap, horizontal scroll ONLY on tabs */}
        <div
          className={`${
            isCompactMode ? 'hidden' : 'hidden md:flex'
          } h-16 ${containerMaxWidth} mx-auto px-4 lg:px-6 items-center justify-between gap-2`}
        >
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-8 h-8 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white flex items-center justify-center shrink-0">
              <Store className="w-4 h-4" />
            </div>
            <span className="text-sm lg:text-base font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
              <span className="hidden xl:inline">Minimercado </span>InHouse
            </span>
          </div>

          {/* Desktop Navigation Tabs — Compact labels below 2xl so "Lançamento Rápido" never clips before Master | Visão Sócio */}
          <nav
            aria-label="Navegação desktop"
            className="flex items-center gap-0.5 lg:gap-1 min-w-0 flex-1 justify-center overflow-x-auto scroll-strip py-1 px-1"
          >
            {visibleTabs.map((tab) => {
              const active = activeTab === tab.id;
              const fullLabel = effectiveRole === 'master' ? tab.label : tab.userLabel;
              const compactLabel =
                effectiveRole === 'master'
                  ? tab.shortLabel
                  : tab.id === 'balanco'
                    ? 'Teto'
                    : tab.shortLabel;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  title={fullLabel}
                  className={`min-h-[38px] px-2 lg:px-2.5 xl:px-3 py-1.5 rounded-xl text-xs lg:text-[13px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#3B82F6]'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  <span className="2xl:hidden">{compactLabel}</span>
                  <span className="hidden 2xl:inline">{fullLabel}</span>
                </button>
              );
            })}
          </nav>

          {/* Desktop Right Controls: shrink-0 so buttons never wrap or overlap */}
          <div className="flex items-center gap-1.5 shrink-0 pl-1">
            <PWAInstallButton
              variant="header-desktop"
              onInstalled={() => notify('App InHouse instalado com sucesso!')}
            />
            {accessStatus.role === 'master' && (
              <div
                className="inline-flex items-center rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0B0F17] p-0.5 shrink-0"
                role="group"
                aria-label="Simulador de perfil Master e Visão Sócio"
              >
                <button
                  type="button"
                  onClick={() => setPreviewAsSecundario(false)}
                  className={`min-h-[32px] px-2 lg:px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                    !previewAsSecundario
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white shadow-xs'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  <Shield className="w-3.5 h-3.5 shrink-0" />
                  <span>Master</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewAsSecundario(true)}
                  className={`min-h-[32px] px-2 lg:px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                    previewAsSecundario
                      ? 'bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0B0F17] shadow-xs'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                  }`}
                  title="Simular Visão Sócio"
                >
                  <UserCheck className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden lg:inline">Visão Sócio</span>
                  <span className="lg:hidden">Sócio</span>
                </button>
              </div>
            )}

            {effectiveRole === 'master' ? (
              <button
                type="button"
                onClick={() => openAuditDrawer(!accessToken || pendingSyncCount > 0 ? 'oauth' : 'checkpoint')}
                className="relative min-h-[38px] px-2.5 py-1.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                title={`Detalhes / Auditoria (Checkpoint, OAuth e Logs) · ${syncStatusTitle}`}
                aria-label="Abrir Detalhes e Auditoria"
              >
                <FileSearch className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
                <span className="hidden lg:inline">Auditoria</span>
                {pendingSyncCount > 0 ? (
                  <span className="text-[10px] font-bold num-value px-1.5 py-0.5 rounded-md bg-[#B45309]/15 dark:bg-[#F59E0B]/20 text-[#B45309] dark:text-[#F59E0B]">
                    {pendingSyncCount}
                  </span>
                ) : (
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${syncDotClass}`}
                    aria-hidden="true"
                  />
                )}
              </button>
            ) : (
              (!isOnline || !accessToken || pendingSyncCount > 0) && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F1F5F9] dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#334155] text-[11px] font-semibold text-[#475569] dark:text-[#CBD5E1] whitespace-nowrap shrink-0">
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  <span>Sincronização pendente com o Master</span>
                </span>
              )
            )}

            {effectiveRole === 'master' && (
              <button
                type="button"
                onClick={() => setGlobalSearchOpen(true)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] hover:text-[#0057B8] dark:hover:text-[#3B82F6] transition-colors shrink-0"
                title="Busca Global Instantânea (Ctrl+K)"
                aria-label="Abrir Busca Global Instantânea"
              >
                <Search className="w-[18px] h-[18px]" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setIsFirstGuideVisit(false);
                setGuideOpen(true);
              }}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors shrink-0"
              title="Como usar / Orientações"
              aria-label="Como usar e orientações"
            >
              <HelpCircle className="w-[18px] h-[18px]" />
            </button>

            <button
              type="button"
              onClick={() => setHideValues((v) => !v)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors shrink-0"
              title={hideValues ? 'Mostrar valores' : 'Ocultar valores'}
              aria-label={hideValues ? 'Mostrar valores' : 'Ocultar valores'}
            >
              {hideValues ? (
                <EyeOff className="w-[18px] h-[18px]" />
              ) : (
                <Eye className="w-[18px] h-[18px]" />
              )}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors shrink-0"
              title={theme === 'dark' ? 'Modo claro' : 'Modo escuro'}
              aria-label={theme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
            >
              {theme === 'dark' ? (
                <Sun className="w-[18px] h-[18px]" />
              ) : (
                <Moon className="w-[18px] h-[18px]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors shrink-0"
              title={`Configurações (${session.email})`}
              aria-label="Abrir configurações"
            >
              {session.photoURL ? (
                <img
                  src={session.photoURL}
                  alt={session.displayName}
                  className="w-7 h-7 rounded-full object-cover border border-[#E2E8F0] dark:border-[#243044]"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <Settings className="w-[18px] h-[18px]" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content — Safe top & generous mobile bottom padding so bottom nav / FAB never overlap content */}
      <main
        className={`flex-1 w-full ${containerMaxWidth} mx-auto px-3.5 sm:px-6 ${
          isCompactMode ? 'pt-16 pb-32' : 'pt-16 md:pt-20 pb-32 md:pb-14'
        }`}
      >
        {/* Discreet PWA New Version Banner (when a newer Service Worker bundle is waiting) */}
        {swUpdateAvailable &&
          !(outdatedRemoteVersion && isRemoteVersionNewer(outdatedRemoteVersion)) && (
            <div
              role="status"
              className="print:hidden mb-3 px-3 py-2 rounded-xl bg-[#EFF6FF] dark:bg-[#1E3A8A]/25 border border-[#0057B8]/30 dark:border-[#3B82F6]/35 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span className="font-semibold text-[#0057B8] dark:text-[#93C5FD]">
                Nova versão do InHouse disponível para atualizar este aparelho.
              </span>
              <button
                type="button"
                onClick={() => void forceReloadToLatestBundle()}
                className="min-h-[30px] px-2.5 rounded-lg bg-[#0057B8] dark:bg-[#3B82F6] text-white font-bold text-[11px] inline-flex items-center gap-1 shrink-0 hover:opacity-95"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Atualizar agora</span>
              </button>
            </div>
          )}

        {/* Discreet Cycle Audit Parity Seal — Exclusive to Master (Mobile & Desktop) */}
        {effectiveRole === 'master' && (
          <div className="print:hidden mb-3 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/80 dark:bg-[#141B29]/80 border border-[#E2E8F0]/80 dark:border-[#243044]/80 text-[11px] text-[#475569] dark:text-[#94A3B8] num-value">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  snapshotOriginInfo.originTone === 'sheets' ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
                }`}
                title={`Origem: ${snapshotOriginInfo.originLabel}`}
              />
              <span
                className="font-semibold text-[#0F172A] dark:text-[#E2E8F0] truncate"
                title={`Selo de auditoria ${snapshotOriginInfo.competencia} · Snapshot #${snapshotOriginInfo.snapshotHash} · Atualizado às ${snapshotOriginInfo.lastUpdatedTimeShort} (${snapshotOriginInfo.lastUpdatedRelativeLabel}) · ${snapshotOriginInfo.cycleTxCount} lanç. · ${snapshotOriginInfo.originLabel}`}
              >
                {snapshotOriginInfo.auditSealLabel}
              </span>
              <span className="hidden sm:inline text-[#94A3B8] dark:text-[#64748B]">·</span>
              <span className="hidden sm:inline truncate">
                {snapshotOriginInfo.originTone === 'sheets' ? 'Nuvem' : 'Cache local'}
              </span>
              {cloudWriteStatus.status !== 'idle' && (
                <>
                  <span className="text-[#94A3B8] dark:text-[#64748B]">·</span>
                  <span
                    title={cloudWriteStatus.errorMessage || cloudWriteStatus.context || cloudWriteStatus.label}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                      cloudWriteStatus.status === 'synced'
                        ? 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                        : cloudWriteStatus.status === 'error'
                          ? 'bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5]'
                          : cloudWriteStatus.status === 'syncing'
                            ? 'bg-[#EFF6FF] dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#93C5FD]'
                            : 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#92400E] dark:text-[#FCD34D]'
                    }`}
                  >
                    {cloudWriteStatus.label}
                  </span>
                </>
              )}
            </div>
            <button
              type="button"
              disabled={isSyncing}
              onClick={() => void handleForceRefreshSnapshot()}
              className="min-h-[26px] px-2 rounded-lg text-[11px] font-semibold text-[#0057B8] dark:text-[#60A5FA] hover:bg-[#EFF6FF] dark:hover:bg-[#1E293B] inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
              title="Sincronizar ciclo e atualizar snapshot"
            >
              <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>
          </div>
        )}

        {/* Discreet Banner when Master is actively simulating Visão Sócio */}
        {accessStatus.role === 'master' && previewAsSecundario && (
          <div className="print:hidden mb-4 px-3.5 py-2.5 rounded-xl bg-[#0284C7]/10 dark:bg-[#38BDF8]/12 border border-[#0284C7]/30 dark:border-[#38BDF8]/30 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[#0369A1] dark:text-[#38BDF8] inline-flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 shrink-0" />
              <span>
                Modo Simulação: Visão Sócio — exibindo exatamente a experiência operacional (sem
                telas administrativas, auditoria ou divisão fina).
              </span>
            </span>
            <button
              type="button"
              onClick={() => setPreviewAsSecundario(false)}
              className="min-h-[34px] px-3 rounded-lg bg-[#0057B8] dark:bg-[#3B82F6] text-white font-bold hover:opacity-95 shrink-0"
            >
              Voltar para Master
            </button>
          </div>
        )}

        {/* Single Unified Top Banner: Master gets OAuth reauth + 1-click backup; Evandro sees ONLY calm neutral badge */}
        {(!isOnline || !accessToken || pendingSyncCount > 0) &&
          (effectiveRole === 'master' ? (
            <div className="print:hidden mb-4 px-3.5 py-2.5 rounded-xl bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/15 border border-[#B45309]/35 dark:border-[#F59E0B]/35 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-[#B45309] dark:text-[#FCD34D] font-semibold min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="truncate sm:whitespace-normal">
                  {!isOnline
                    ? `Sem internet${pendingSyncCount > 0 ? ` · ${pendingSyncCount} alteração(ões) salva(s) localmente` : ' · modo cache local ativo'}`
                    : !accessToken
                      ? `Sessão Google expirada${pendingSyncCount > 0 ? ` · ${pendingSyncCount} pendência(s) salva(s) localmente` : ' · lançamentos continuam salvos localmente'}`
                      : `${pendingSyncCount} alteração(ões) pendente(s) de sincronização com a planilha`}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={handleOneClickBackup}
                  className="min-h-[34px] px-2.5 rounded-lg border border-[#047857]/40 dark:border-[#10B981]/40 bg-white/80 dark:bg-[#141B29] text-[#047857] dark:text-[#10B981] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Backup 1 clique</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAuditDrawer('oauth')}
                  className="min-h-[34px] px-3 rounded-lg bg-[#B45309] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>{!accessToken ? 'OAuth / Reautorizar' : 'Sincronizar'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="print:hidden mb-4 px-3.5 py-2 rounded-xl bg-[#F1F5F9] dark:bg-[#1E293B]/80 border border-[#CBD5E1] dark:border-[#334155] flex items-center justify-between gap-2 text-xs text-[#475569] dark:text-[#CBD5E1]">
              <span className="inline-flex items-center gap-2 font-semibold">
                <Clock className="w-3.5 h-3.5 shrink-0 text-[#64748B] dark:text-[#94A3B8]" />
                <span>Sincronização pendente com o Master</span>
              </span>
              {pendingSyncCount > 0 && (
                <span className="text-[11px] font-semibold num-value text-[#64748B] dark:text-[#94A3B8] shrink-0">
                  {pendingSyncCount} salvo(s) no aparelho
                </span>
              )}
            </div>
          ))}

        {effectiveRole === 'master' && (
          <MonthlyPendingInbox
            db={db}
            selectedCompetencia={selectedCompetencia}
            hideValues={hideValues}
            onConfirmInterTransfer={handleConfirmInterTransfer}
            onNavigate={(tab, paymentFilter) => {
              if (paymentFilter) setSelectedPaymentFilter(paymentFilter);
              setActiveTab(tab);
            }}
            onOpenInvoiceConference={() => {
              setActiveTab('compras_custos');
              setInvoiceConferenceCard(null);
              setInvoiceConferenceOpen(true);
            }}
            onFilterDueBoletos={() => {
              setSelectedPaymentFilter('Todos');
              setActiveTab('compras_custos');
              setDueAlertsFilterSignal((n) => n + 1);
            }}
          />
        )}

        {justResetCache && (
          <div className="print:hidden mb-4 p-4 rounded-2xl bg-white dark:bg-[#141B29] border-2 border-[#0057B8]/40 dark:border-[#3B82F6]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Cache local zerado com sucesso
              </p>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Seus dados na planilha do Google Sheets estão preservados. Clique ao lado para
                recarregar tudo agora.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isSyncing}
                onClick={handleOverwriteFromSheets}
                className="min-h-[44px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
              >
                {isSyncing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CloudDownload className="w-4 h-4" />
                )}
                <span>Importar novamente da Planilha</span>
              </button>
              <button
                type="button"
                onClick={() => setJustResetCache(false)}
                className="min-h-[44px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Fechar
              </button>
            </div>
          </div>
        )}

        {toast && (
          <div
            role="status"
            className={`print:hidden mb-4 px-4 py-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 ${
              toastTone === 'warning'
                ? 'bg-[#B45309] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17]'
                : 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17]'
            }`}
          >
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="min-h-[34px] px-2 text-xs underline shrink-0"
            >
              OK
            </button>
          </div>
        )}

        {/* Aba Projeção & Gráficos (Home padrão do Sócio + Aba dedicada no Master) */}
        {activeTab === 'projecao' && (
          <ProjecaoGraficosTab
            db={db}
            effectiveRole={effectiveRole}
            realRole={accessStatus.role}
            currentUserEmail={session.email}
            currentUserName={session.displayName || session.email}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={handleChangeCompetencia}
            snapshotOriginInfo={snapshotOriginInfo}
            cloudWriteStatus={cloudWriteStatus}
            onForceRefreshSnapshot={() => void handleForceRefreshSnapshot()}
            onUpdateCycleSimulation={handleUpdateCycleSimulation}
            onUpdateSimulationSettings={handleUpdateSimulationSettings}
            theme={theme}
            hideValues={hideValues}
            onNavigateTab={(tab, paymentFilter) => {
              if (paymentFilter) setSelectedPaymentFilter(paymentFilter);
              setActiveTab(tab);
            }}
            onNotify={notify}
          />
        )}

        {/* Aba 1 — Balanço (Master) / Teto de Compras (Evandro) */}
        {activeTab === 'balanco' && (
          <FluxoCaixaTab
            mode="balanco"
            db={db}
            effectiveRole={effectiveRole}
            currentUserEmail={session.email}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={handleChangeCompetencia}
            theme={theme}
            hideValues={hideValues}
            onAddCheckpoint={handleAddCheckpoint}
            onDeleteCheckpoint={handleDeleteCheckpoint}
            onRequestAddInterTransfer={handleRequestAddInterTransfer}
            onUpdateInterTransfer={handleUpdateInterTransfer}
            onConfirmInterTransfer={handleConfirmInterTransfer}
            onRevertInterTransferToPending={handleRevertInterTransferToPending}
            onDeleteInterTransfer={handleDeleteInterTransfer}
            onUpdateShoppbud={handleUpdateShoppbud}
            onNavigateTab={setActiveTab}
            onNavigateToSearchResult={
              effectiveRole === 'master' ? handleNavigateFromGlobalSearch : undefined
            }
            onOpenGlobalSearch={
              effectiveRole === 'master' ? () => setGlobalSearchOpen(true) : undefined
            }
            onOpenAuditDrawer={effectiveRole === 'master' ? openAuditDrawer : undefined}
            onSaveHistoricalCycle={effectiveRole === 'master' ? handleSaveHistoricalCycle : undefined}
            onDeleteHistoricalCycle={
              effectiveRole === 'master' ? handleDeleteHistoricalCycle : undefined
            }
            onNotify={notify}
          />
        )}

        {/* Aba Lançamento Rápido (Voz PT-BR, Manual, SMS, Foto, Planilha + Conferência Evandro) */}
        {activeTab === 'lancamento_rapido' && (
          <LancamentoRapidoTab
            db={db}
            effectiveRole={effectiveRole}
            currentUserEmail={session.email}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={handleChangeCompetencia}
            hideValues={hideValues}
            isOnline={isOnline}
            onRequestAddTransactions={handleRequestAddTransactions}
            onNavigateTab={setActiveTab}
            onNotify={notify}
          />
        )}

        {/* Aba 2 — Entradas (Exclusivo Master: PWA InHouse dia 01, Shoppbud, PagBank, Zeu 50/20/30) */}
        {activeTab === 'entradas' && effectiveRole === 'master' && (
          <FluxoCaixaTab
            mode="entradas"
            db={db}
            effectiveRole={effectiveRole}
            currentUserEmail={session.email}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={handleChangeCompetencia}
            theme={theme}
            hideValues={hideValues}
            onAddCheckpoint={handleAddCheckpoint}
            onDeleteCheckpoint={handleDeleteCheckpoint}
            onRequestAddInterTransfer={handleRequestAddInterTransfer}
            onUpdateInterTransfer={handleUpdateInterTransfer}
            onConfirmInterTransfer={handleConfirmInterTransfer}
            onRevertInterTransferToPending={handleRevertInterTransferToPending}
            onDeleteInterTransfer={handleDeleteInterTransfer}
            onUpdateShoppbud={handleUpdateShoppbud}
            onNavigateTab={setActiveTab}
            onNavigateToSearchResult={handleNavigateFromGlobalSearch}
            onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
            onOpenAuditDrawer={openAuditDrawer}
            onSaveHistoricalCycle={handleSaveHistoricalCycle}
            onDeleteHistoricalCycle={handleDeleteHistoricalCycle}
            onNotify={notify}
          />
        )}

        {/* Aba 3 — Saídas (Cartões 1/N + Contas Fixas/Pix em lote com cascata 3 escopos e importador PDF/XLSX/CSV) */}
        {activeTab === 'compras_custos' && (
          <ComprasCustosTab
            db={db}
            effectiveRole={effectiveRole}
            currentUserEmail={session.email}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={handleChangeCompetencia}
            selectedPaymentFilter={selectedPaymentFilter}
            onChangePaymentFilter={setSelectedPaymentFilter}
            theme={theme}
            hideValues={hideValues}
            openImportSignal={invoiceImportSignal}
            onTriggerImportInvoice={handleQuickImportInvoice}
            onRequestAddTransactions={handleRequestAddTransactions}
            onToggleChecked={handleToggleChecked}
            onEditBillTransaction={handleEditBillOrPix}
            onEditCardTransaction={handleEditCardOrProjection}
            onReconcileInvoice={effectiveRole === 'master' ? handleReconcileInvoice : undefined}
            onDeleteTransaction={handleDeleteTransaction}
            onBulkMarkPaid={handleBulkMarkBillsPaid}
            onBulkEditTransactions={handleBulkEditTransactions}
            onBulkDeleteTransactions={handleBulkDeleteTransactions}
            onPullRecurringFixedExpenses={handlePullRecurringFixedExpenses}
            onSaveRecurringRules={handleSaveRecurringRules}
            onBatchInsertRecurring={handleBatchInsertRecurring}
            onToggleExcludedFromMonthCost={handleToggleExcludedFromMonthCost}
            onLinkManualInvoiceMatches={handleLinkManualInvoiceMatches}
            onBeforeBatchImportSnapshot={handleCaptureSafetySnapshot}
            onRecordInvoiceReconciliation={handleRecordInvoiceReconciliation}
            onOpenAuditDrawer={
              effectiveRole === 'master' ? () => openAuditDrawer('logs') : undefined
            }
            onOpenProjectionInFechamento={
              effectiveRole === 'master'
                ? () => {
                    setActiveTab('fechamento');
                    setFechamentoProjectionSignal((n) => n + 1);
                  }
                : undefined
            }
            onOpenInvoiceConference={(cardName) => {
              setInvoiceConferenceCard(cardName || null);
              setInvoiceConferenceOpen(true);
            }}
            onConfirmInvoiceAdjustment={
              effectiveRole === 'master' ? handleConfirmInvoiceAdjustment : undefined
            }
            focusDueAlertsSignal={dueAlertsFilterSignal}
            onUpdateEvandroStatus={
              effectiveRole === 'master' ? handleUpdateEvandroConferenceStatus : undefined
            }
            onRegisterEvandroPixSettlement={
              effectiveRole === 'master' ? handleRegisterEvandroPixSettlement : undefined
            }
            onExecuteSafeDeduplication={
              effectiveRole === 'master' ? handleExecuteSafeDeduplication : undefined
            }
            onExecuteScopedCleanup={
              effectiveRole === 'master' ? handleExecuteScopedCleanup : undefined
            }
            onNavigateTab={setActiveTab}
            onNotify={notify}
          />
        )}

        {/* Aba 4 — Extrato (Timeline diária consolidada de Entradas + Saídas) */}
        {activeTab === 'extrato' && (
          <ExtratoTab
            db={db}
            effectiveRole={effectiveRole}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={handleChangeCompetencia}
            hideValues={hideValues}
            onToggleChecked={handleToggleChecked}
            onToggleExcludedFromMonthCost={handleToggleExcludedFromMonthCost}
            onDeleteTransaction={handleDeleteTransaction}
            onDeleteInterTransfer={effectiveRole === 'master' ? handleDeleteInterTransfer : undefined}
            onBulkEditTransactions={
              effectiveRole === 'master' ? handleBulkEditTransactions : undefined
            }
            onBulkDeleteTransactions={
              effectiveRole === 'master' ? handleBulkDeleteTransactions : undefined
            }
            onNavigateToEdit={(targetTab, paymentFilter) => {
              if (paymentFilter) setSelectedPaymentFilter(paymentFilter);
              setActiveTab(targetTab);
            }}
            onNotify={notify}
          />
        )}

        {/* Aba 5 — Fechamento (Exclusivo Master: Conferência App vs Planilha, Trava, Backup e WhatsApp Evandro) */}
        {activeTab === 'fechamento' && effectiveRole === 'master' && (
          <FechamentoConfigTab
            db={db}
            currentUserEmail={session.email}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={handleChangeCompetencia}
            theme={theme}
            hideValues={hideValues}
            isSyncing={isSyncing}
            pendingSyncCount={pendingSyncCount}
            isGoogleTokenValid={Boolean(accessToken)}
            isOnline={isOnline}
            onNavigateTab={setActiveTab}
            onOpenInterExtract={() => setActiveTab('entradas')}
            onOpenAuditDrawer={openAuditDrawer}
            focusProjectionSignal={fechamentoProjectionSignal}
            onSaveClosing={handleSaveClosing}
            onSaveReportSnapshot={handleSaveReportSnapshot}
            onToggleCycleLock={handleToggleCycleLock}
            onUpdateTolerance={handleUpdateReconciliationTolerance}
            onTrashDuplicate={handleTrashDuplicate}
            onBulkTrashDuplicates={handleBulkTrashDuplicates}
            onIgnoreDuplicatePairs={handleIgnoreDuplicatePairs}
            onSaveCategories={handleSaveCategories}
            onMigrateAndSaveCategories={handleMigrateAndSaveCategories}
            onOpenSyncModal={handleOpenSyncModal}
            onOpenSettings={() => setSettingsOpen(true)}
            onCompareWithSheets={handleCompareWithSheets}
            onSaveHistoricalCycle={handleSaveHistoricalCycle}
            onDeleteHistoricalCycle={handleDeleteHistoricalCycle}
            onRequestAddInterTransfer={handleRequestAddInterTransfer}
            onPullRecurringFixedExpenses={handlePullRecurringFixedExpenses}
            onConfirmInvoiceAdjustment={handleConfirmInvoiceAdjustment}
            onAddInvoiceAdjustmentLine={(competencia, cardName, diffBRL) => {
              if (isCycleLocked(dbRef.current, competencia)) {
                notify('Ciclo travado — reabra para adicionar Ajuste/Encargos.', 'warning');
                return;
              }
              const absDiff = Number(Math.abs(diffBRL).toFixed(2));
              if (absDiff <= 0.01) return;
              const nowIso = new Date().toISOString();
              const isCredit = diffBRL < 0;
              const adjId = generateId('ADJ');
              const adjTx: FinanceTransaction = {
                id: adjId,
                groupId: generateId('GRP-ADJ'),
                kind: 'cartao',
                sheetType: 'Cartão',
                category: 'Outros',
                subcategory: 'Ajuste/Encargos Fatura',
                cardName,
                paymentMethod: 'Crédito',
                description: `Ajuste/Encargos (${cardName} · Resumo × Lançamentos)`,
                purchaseDate: `${competencia}-01`,
                competencia,
                amount: isCredit ? -absDiff : absDiff,
                paidAmount: 0,
                totalPurchaseAmount: absDiff,
                installmentNumber: 1,
                totalInstallments: 1,
                isRecurring: false,
                checked: false,
                projectedStatus: 'Realizado',
                origemLancamento: 'fatura_importada',
                statementType: isCredit ? 'Credito/Pagamento' : 'Encargo',
                isInvoiceAdjustment: true,
                createdBy: session?.email || 'master',
                source: 'manual',
                note: `Conciliação automática Resumo × Lançamentos em ${competencia} (dif. ${formatMoney(diffBRL, false)})`,
                importedAt: nowIso,
              };
              setDb((prev) => {
                const list = prev.invoiceReconciliationByCycle?.[competencia] || [];
                const updatedList = list.map((item) =>
                  item.cardName.toLowerCase() === cardName.toLowerCase()
                    ? {
                        ...item,
                        lancamentosTotalBRL: item.resumoTotalBRL,
                        diffBRL: 0,
                        adjustmentLineAdded: true,
                        adjustmentConfirmed: true,
                        updatedAt: nowIso,
                      }
                    : item
                );
                const nextDb = appendAuditLog(
                  {
                    ...prev,
                    transactions: [adjTx, ...prev.transactions],
                    invoiceReconciliationByCycle: {
                      ...(prev.invoiceReconciliationByCycle || {}),
                      [competencia]: updatedList,
                    },
                  },
                  session?.email || 'master',
                  'Ajuste/Encargos de Fatura',
                  `Linha criada (${cardName}, ${competencia}): ${formatMoney(diffBRL, false)}`
                );
                dbRef.current = nextDb;
                saveLocalDB(nextDb);
                return nextDb;
              });
              notify(
                `Linha Ajuste/Encargos (${formatMoney(diffBRL, false)}) criada para ${cardName} e conciliação confirmada.`
              );
            }}
            onOpenQuickCapture={(preset) => {
              setQuickCapturePreset(preset);
              setQuickCaptureMode('manual');
              setQuickCaptureOpen(true);
            }}
            onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
            onUpdateEvandroStatus={handleUpdateEvandroConferenceStatus}
            onRegisterEvandroPixSettlement={handleRegisterEvandroPixSettlement}
            onExecuteSafeDeduplication={handleExecuteSafeDeduplication}
            onExecuteScopedCleanup={handleExecuteScopedCleanup}
            onNotify={notify}
          />
        )}

        {/* Discreet Footer (Audit Parity Seal & Origin shown exclusively to Master) */}
        <footer className="print:hidden mt-8 pt-3 border-t border-[#E2E8F0]/70 dark:border-[#243044]/70 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-[#64748B] dark:text-[#94A3B8] num-value">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1">
            <span>
              InHouse <strong className="font-semibold">{snapshotOriginInfo.appVersion}</strong>
            </span>
            {effectiveRole === 'master' ? (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className="font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
                  title={`Selo de auditoria ${snapshotOriginInfo.competencia} · #${snapshotOriginInfo.snapshotHash} · ${snapshotOriginInfo.lastUpdatedTimeShort} · ${snapshotOriginInfo.cycleTxCount} lançamento(s)`}
                >
                  {snapshotOriginInfo.auditSealLabel}
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={`font-semibold ${
                    snapshotOriginInfo.originTone === 'sheets'
                      ? 'text-[#047857] dark:text-[#34D399]'
                      : 'text-[#B45309] dark:text-[#FCD34D]'
                  }`}
                >
                  Origem: {snapshotOriginInfo.originLabel}
                </span>
                <span aria-hidden="true" className="hidden sm:inline">
                  ·
                </span>
                <span className="hidden sm:inline">
                  {snapshotOriginInfo.cycleTxCount} lanç. · Build {APP_BUILD_TIME_BR}
                </span>
              </>
            ) : (
              <>
                <span aria-hidden="true">·</span>
                <span>Minimercado InHouse (Palm Ville)</span>
              </>
            )}
          </div>
          {effectiveRole === 'master' && (
            <button
              type="button"
              disabled={isSyncing}
              onClick={() => void handleForceRefreshSnapshot()}
              className="min-h-[30px] px-2.5 rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-[11px] font-semibold text-[#475569] dark:text-[#CBD5E1] hover:border-[#0057B8] inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
              title="Invalidar cache PWA antigo e recarregar snapshot atualizado"
            >
              <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>Atualizar snapshot</span>
            </button>
          )}
        </footer>
      </main>

      {/* Floating "+" Quick Action FAB — Hidden on Projeção & Gráficos (uses header CTA) and hidden on mobile inside Saídas/Extrato */}
      <QuickActionFab
        visible={
          activeTab === 'balanco' ||
          activeTab === 'compras_custos' ||
          activeTab === 'extrato'
        }
        hideOnMobile={activeTab === 'compras_custos' || activeTab === 'extrato'}
        disabled={isCycleLocked(db, selectedCompetencia)}
        effectiveRole={effectiveRole}
        onImportInvoice={effectiveRole === 'master' ? handleQuickImportInvoice : undefined}
        onSelectMode={(mode) => {
          setQuickCapturePreset('default');
          setQuickCaptureMode(mode);
          setQuickCaptureOpen(true);
        }}
      />

      {/* Quick Capture Modal (Manual / Foto OCR / Áudio pt-BR with mandatory editable review & 1/N preview) */}
      <QuickCaptureModal
        open={quickCaptureOpen}
        initialMode={quickCaptureMode}
        initialPreset={quickCapturePreset}
        db={db}
        effectiveRole={effectiveRole}
        currentUserEmail={session.email}
        selectedCompetencia={selectedCompetencia}
        onClose={() => {
          setQuickCaptureOpen(false);
          setQuickCapturePreset('default');
        }}
        onRequestAddTransactions={handleRequestAddTransactions}
        onNotify={notify}
      />

      {/* FIXED Mobile Bottom Bar — Master: Projeção | Balanço | Saídas | Extrato | Fechar; Sócio: Projeção | Rápido | Saídas | Extrato */}
      <nav
        aria-label="Navegação inferior"
        className={`print:hidden ${
          isCompactMode ? 'block' : 'md:hidden'
        } fixed bottom-0 inset-x-0 z-50 bg-white dark:bg-[#141B29] border-t border-[#E2E8F0] dark:border-[#243044] pb-[env(safe-area-inset-bottom)]`}
      >
        <div
          className={`grid ${effectiveRole === 'master' ? 'grid-cols-5' : 'grid-cols-4'} h-[62px] ${
            isCompactMode ? 'max-w-md' : 'max-w-xl'
          } mx-auto px-0.5`}
        >
          <button
            type="button"
            onClick={() => setActiveTab('projecao')}
            className={`min-h-[44px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'projecao'
                ? 'text-[#0057B8] dark:text-[#3B82F6]'
                : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
          >
            <BarChart3 className="w-[18px] h-[18px] sm:w-5 sm:h-5 shrink-0" />
            <span className="text-[10px] sm:text-[11px] leading-tight font-semibold whitespace-nowrap">
              Projeção
            </span>
          </button>

          {effectiveRole === 'master' ? (
            <button
              type="button"
              onClick={() => setActiveTab('balanco')}
              className={`min-h-[44px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'balanco'
                  ? 'text-[#0057B8] dark:text-[#3B82F6]'
                  : 'text-[#475569] dark:text-[#94A3B8]'
              }`}
            >
              <Wallet className="w-[18px] h-[18px] sm:w-5 sm:h-5 shrink-0" />
              <span className="text-[10px] sm:text-[11px] leading-tight font-semibold whitespace-nowrap">
                Balanço
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab('lancamento_rapido')}
              className={`min-h-[44px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'lancamento_rapido'
                  ? 'text-[#0057B8] dark:text-[#3B82F6]'
                  : 'text-[#475569] dark:text-[#94A3B8]'
              }`}
            >
              <Zap className="w-[18px] h-[18px] sm:w-5 sm:h-5 shrink-0" />
              <span className="text-[10px] sm:text-[11px] leading-tight font-semibold whitespace-nowrap">
                Rápido
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveTab('compras_custos')}
            className={`min-h-[44px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'compras_custos'
                ? 'text-[#0057B8] dark:text-[#3B82F6]'
                : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
          >
            <CreditCard className="w-[18px] h-[18px] sm:w-5 sm:h-5 shrink-0" />
            <span className="text-[10px] sm:text-[11px] leading-tight font-semibold whitespace-nowrap">
              Saídas
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('extrato')}
            className={`min-h-[44px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'extrato'
                ? 'text-[#0057B8] dark:text-[#3B82F6]'
                : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
          >
            <ReceiptText className="w-[18px] h-[18px] sm:w-5 sm:h-5 shrink-0" />
            <span className="text-[10px] sm:text-[11px] leading-tight font-semibold whitespace-nowrap">
              Extrato
            </span>
          </button>

          {effectiveRole === 'master' && (
            <button
              type="button"
              onClick={() => setActiveTab('fechamento')}
              className={`min-h-[44px] min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'fechamento'
                  ? 'text-[#0057B8] dark:text-[#3B82F6]'
                  : 'text-[#475569] dark:text-[#94A3B8]'
              }`}
            >
              <Calculator className="w-[18px] h-[18px] sm:w-5 sm:h-5 shrink-0" />
              <span className="text-[10px] sm:text-[11px] leading-tight font-semibold whitespace-nowrap">
                Fechar
              </span>
            </button>
          )}
        </div>
      </nav>

      {/* Mobile Menu Sheet */}
      <MobileMenuSheet
        open={mobileMenuOpen}
        session={session}
        realRole={accessStatus.role}
        effectiveRole={effectiveRole}
        previewAsSecundario={previewAsSecundario}
        displayMode={displayMode}
        hideValues={hideValues}
        theme={theme}
        isSyncing={isSyncing}
        onClose={() => setMobileMenuOpen(false)}
        onTogglePreviewSecundario={() => setPreviewAsSecundario((prev) => !prev)}
        onChangeDisplayMode={setDisplayMode}
        onToggleHideValues={() => setHideValues((v) => !v)}
        onToggleTheme={toggleTheme}
        onOpenSync={handleOpenSyncModal}
        onOpenAuditDrawer={effectiveRole === 'master' ? () => openAuditDrawer('checkpoint') : undefined}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenGuide={() => {
          setIsFirstGuideVisit(false);
          setGuideOpen(true);
        }}
        onNavigateTab={setActiveTab}
        onLogout={handleLogout}
      />

      {/* Detalhes / Auditoria Slide-Over Drawer (Master-only: Checkpoint, OAuth/Sheets, Logs) */}
      {effectiveRole === 'master' && (
        <AuditDetailsDrawer
          open={auditDrawerOpen}
          initialSection={auditDrawerSection}
          db={db}
          session={session}
          selectedCompetencia={selectedCompetencia}
          hideValues={hideValues}
          isOnline={isOnline}
          isGoogleTokenValid={Boolean(accessToken)}
          isSyncing={isSyncing}
          pendingSyncCount={pendingSyncCount}
          onClose={() => setAuditDrawerOpen(false)}
          onAddCheckpoint={handleAddCheckpoint}
          onDeleteCheckpoint={handleDeleteCheckpoint}
          onReauthorizeGoogle={() => void handleReauthorizeOneClick()}
          onOpenSyncModal={handleOpenSyncModal}
          onOpenSettings={() => setSettingsOpen(true)}
          onOneClickBackup={handleOneClickBackup}
          onCompareWithSheets={handleCompareWithSheets}
          onNotify={notify}
        />
      )}

      {/* Global Anti-Duplicity Comparison Modals (Transactions + Inter Transfers) */}
      <DuplicateConflictModal
        open={Boolean(pendingDuplicateBatch && pendingDuplicateBatch.conflicts.length > 0)}
        conflicts={pendingDuplicateBatch?.conflicts || []}
        hideValues={hideValues}
        onClose={() => setPendingDuplicateBatch(null)}
        onResolveConflicts={handleResolveDuplicateBatch}
      />

      <TransferDuplicateModal
        open={Boolean(pendingTransferConflict)}
        conflict={pendingTransferConflict}
        hideValues={hideValues}
        onClose={() => setPendingTransferConflict(null)}
        onResolve={handleResolveTransferDuplicate}
      />

      {/* Global Finance Search Modal (header magnifying glass & FullHistoryModal shortcut) */}
      <GlobalFinanceSearch
        variant="modal"
        open={globalSearchOpen && effectiveRole === 'master'}
        onClose={() => setGlobalSearchOpen(false)}
        db={db}
        hideValues={hideValues}
        onNavigateToResult={handleNavigateFromGlobalSearch}
      />

      {/* Quick Guide Modal */}
      <GuideModal
        open={guideOpen}
        isFirstVisit={isFirstGuideVisit}
        onClose={handleCloseGuide}
      />

      {/* Explicit Confirmation Modal for Google Sheets Sync (Master-only) */}
      <SyncConfirmModal
        open={syncModalOpen && effectiveRole === 'master'}
        db={db}
        hideValues={hideValues}
        isSyncing={isSyncing}
        isGoogleTokenValid={Boolean(accessToken)}
        isRefreshingToken={isRefreshingToken}
        onClose={() => setSyncModalOpen(false)}
        onReauthorizeGoogle={() => void handleReauthorizeOneClick()}
        onOneClickBackup={handleOneClickBackup}
        onConfirmPull={handleConfirmPullFromSheets}
        onConfirmBidirectionalPush={handleConfirmBidirectionalSync}
        onCompareWithSheets={handleCompareWithSheets}
      />

      {/* Settings Modal */}
      {settingsOpen && (
        <SettingsModal
          open={settingsOpen}
          db={db}
          session={session}
          realRole={accessStatus.role}
          effectiveRole={effectiveRole}
          displayMode={displayMode}
          onChangeDisplayMode={setDisplayMode}
          hideValues={hideValues}
          isSyncing={isSyncing}
          isCheckingLink={isCheckingLink}
          isOnline={isOnline}
          onClose={() => setSettingsOpen(false)}
          onOpenSyncModal={handleOpenSyncModal}
          onPushToSheetsNow={handlePushToSheetsNow}
          onVerifySpreadsheetLink={handleVerifySpreadsheetLink}
          onListDriveSpreadsheets={handleListDriveSpreadsheets}
          onConnectSpreadsheet={handleConnectSpreadsheet}
          onCompareWithSheets={handleCompareWithSheets}
          onPullSheetItems={handlePullSheetItems}
          onResolveConflict={handleResolveConflict}
          onTrashDuplicate={handleTrashDuplicate}
          onOverwriteFromSheets={handleOverwriteFromSheets}
          onResetLocalCache={handleResetLocalCache}
          onAddAuthorizedUser={handleAddAuthorizedUser}
          onToggleAuthorizedUserActive={handleToggleAuthorizedUserActive}
          onRemoveAuthorizedUser={handleRemoveAuthorizedUser}
          onRestoreTrashItem={handleRestoreTrashItem}
          onSaveCards={handleSaveCards}
          onSaveCategories={handleSaveCategories}
          onMigrateAndSaveCategories={handleMigrateAndSaveCategories}
          onSaveMonthlyTemplates={handleSaveMonthlyTemplates}
          onImportBackupJSON={handleImportBackupJSON}
          onCaptureSafetySnapshot={handleCaptureSafetySnapshot}
          onLogout={handleLogout}
          onNotify={notify}
        />
      )}

      {/* Slide-over Conferência de Faturas (acessível via banner "Conferir Faturas ->" e faixa de cartões) */}
      <InvoiceConferenceDrawer
        open={invoiceConferenceOpen}
        onClose={() => setInvoiceConferenceOpen(false)}
        db={db}
        selectedCompetencia={selectedCompetencia}
        hideValues={hideValues}
        isMaster={effectiveRole === 'master'}
        initialCardFilter={invoiceConferenceCard}
        onToggleChecked={handleToggleChecked}
        onBulkMarkPaid={handleBulkMarkBillsPaid}
        onTriggerImportInvoice={() => {
          setActiveTab('compras_custos');
          handleQuickImportInvoice();
        }}
        onBeforeBatchSnapshot={handleCaptureSafetySnapshot}
      />

      {/* Diff-oriented Import Conflict Resolution Modal */}
      {importLockedConflicts.length > 0 && effectiveRole === 'master' && (
        <ImportConflictDiffModal
          conflicts={importLockedConflicts}
          hideValues={hideValues}
          isSyncing={isSyncing}
          onClose={() => setImportLockedConflicts([])}
          onApplyRowChoices={handleApplyConflictRowChoices}
          onUseSheetAsTruth={handleUseSheetAsSourceOfTruth}
          onForceLocalToSheet={handleForceLocalToSheet}
        />
      )}
    </div>
  );
}
