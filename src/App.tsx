import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  BarChart3,
  Calculator,
  CheckSquare,
  CloudDownload,
  Eye,
  EyeOff,
  HelpCircle,
  Loader2,
  Menu,
  Moon,
  PlusCircle,
  RefreshCw,
  Settings,
  Shield,
  Store,
  Sun,
  UserCheck,
  Wallet,
} from 'lucide-react';
import type {
  AuthUserSession,
  ConferenceFilter,
  CreditCardConfig,
  CustomerRecoveryEntry,
  DisplayMode,
  ExpenseCategory,
  FinanceTransaction,
  LocalFinanceDB,
  MainTab,
  MonthlyClosingRecord,
  MonthlyPaymentOverride,
  MonthlyPaymentTemplateItem,
  RecurringExpenseRule,
  SheetComparisonReport,
  SheetConflictItem,
  ShoppbudTracker,
  TrashItem,
  UserRole,
} from './types/finance';
import { useTheme } from './hooks/useTheme';
import { generateId, getCurrentCompetencia, getTodayISO } from './utils/format';
import {
  clearCachedAccessToken,
  getCachedAccessToken,
  initGoogleSession,
  signInWithGoogleGmail,
  signOutGoogleGmail,
} from './services/googleAuth';
import {
  compareAppWithGoogleSheets,
  connectExistingSpreadsheet,
  ensureDriveSpreadsheet,
  fetchAuthorizedUsersFromSheets,
  listDriveSpreadsheets,
  pullFromGoogleSheets,
  pushToGoogleSheets,
  syncConfigUsuariosBackground,
  syncFechamentoMensalBackground,
  verifySpreadsheetLink,
  WorkspaceAuthError,
  type DriveSpreadsheetCandidate,
  type SpreadsheetVerificationResult,
} from './services/googleSheetsSync';
import {
  appendAuditLog,
  buildCardCyclesFromCards,
  createInitialDB,
  DB_STORAGE_KEY,
  enqueuePendingSync,
  loadLocalDB,
  normalizeQuickSuggestionsList,
  saveLocalDB,
} from './storage/localDb';
import { SignedOutScreen } from './components/SignedOutScreen';
import { ResumoTab } from './components/ResumoTab';
import { GraficosHistoricoTab } from './components/GraficosHistoricoTab';
import { LancarTab } from './components/LancarTab';
import { ConferenciaTab } from './components/ConferenciaTab';
import {
  ReceitasFechamentoTab,
  type ClosingSyncState,
} from './components/ReceitasFechamentoTab';
import { GuideModal } from './components/GuideModal';
import { SettingsModal } from './components/SettingsModal';
import { SyncConfirmModal } from './components/SyncConfirmModal';
import { MobileMenuSheet } from './components/MobileMenuSheet';

const HIDE_VALUES_STORAGE_KEY = 'inhouse_hide_values_v2';
const DISPLAY_MODE_STORAGE_KEY = 'inhouse_display_mode_v1';

const BASE_TABS: Array<{
  id: MainTab;
  label: string;
  shortLabel: string;
  icon: ComponentType<{ className?: string }>;
  masterOnly?: boolean;
}> = [
  { id: 'resumo', label: 'Resumo', shortLabel: 'Resumo', icon: Wallet },
  { id: 'graficos', label: 'Extrato', shortLabel: 'Extrato', icon: BarChart3 },
  { id: 'lancar', label: 'Lançar', shortLabel: 'Lançar', icon: PlusCircle },
  { id: 'conferencia', label: 'Conferência', shortLabel: 'Conferência', icon: CheckSquare },
  {
    id: 'fechamento',
    label: 'Fechamento',
    shortLabel: 'Fechamento',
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

  // Google Sheets sync state & network status
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [closingSyncState, setClosingSyncState] = useState<ClosingSyncState>('idle');
  const [isCheckingLink, setIsCheckingLink] = useState(false);
  const initialSyncDoneRef = useRef<string | null>(null);
  const verifiedOnOpenRef = useRef(false);
  const autoFlushInFlightRef = useRef(false);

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

  // Navigation & UI state (4 base tabs + 1 Master-only Receitas & Fechamento tab)
  const [activeTab, setActiveTab] = useState<MainTab>('resumo');
  const [selectedCompetencia, setSelectedCompetencia] = useState<string>(getCurrentCompetencia);
  const [conferenceFilter, setConferenceFilter] = useState<ConferenceFilter>('Todos');
  const [guideOpen, setGuideOpen] = useState(false);
  const [isFirstGuideVisit, setIsFirstGuideVisit] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [justResetCache, setJustResetCache] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'success' | 'warning'>('success');

  const notify = useCallback((msg: string, tone: 'success' | 'warning' = 'success') => {
    setToastTone(tone);
    setToast(msg);
  }, []);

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

  // Immediately bounce away from Master-only tab if Master toggles Secundário preview
  useEffect(() => {
    if (effectiveRole !== 'master' && activeTab === 'fechamento') {
      setActiveTab('resumo');
    }
  }, [effectiveRole, activeTab]);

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
        const { mergedDb, importedCounts } = await pullFromGoogleSheets(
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
          notify('Planilha "Controle Financeiro Minimercado InHouse" criada no Google Drive.');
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
      autoFlushInFlightRef.current
    ) {
      return;
    }

    autoFlushInFlightRef.current = true;
    void (async () => {
      try {
        await pushToGoogleSheets(accessToken, sheetId, dbRef.current);
        const nowIso = new Date().toISOString();
        setDb((prev) => ({
          ...prev,
          pendingSyncQueue: [],
          sheetsMeta: {
            ...prev.sheetsMeta,
            linkStatus: 'linked',
            lastSyncedAt: nowIso,
            lastCheckedAt: nowIso,
          },
        }));
        notify(`${pendingCount} pendência(s) offline sincronizada(s) com a planilha.`);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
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
    setActiveTab('resumo');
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
      const token = await resolveTokenForSync();
      if (!token) {
        notify('Autorize o acesso ao Google Drive/Sheets para puxar os dados.', 'warning');
        return;
      }
      const info = await ensureDriveSpreadsheet(token, dbRef.current.sheetsMeta.spreadsheetId);
      const nowIso = new Date().toISOString();
      const { mergedDb, importedCounts } = await pullFromGoogleSheets(
        token,
        info.spreadsheetId,
        dbRef.current
      );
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
        `Leitura concluída: ${importedCounts.lancamentos} lançamento(s) e ${importedCounts.fechamentos} fechamento(s) conferidos.`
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
    setIsSyncing(true);
    try {
      const token = await resolveTokenForSync();
      if (!token) {
        notify('Autorize o acesso ao Google Drive/Sheets para sincronizar.', 'warning');
        return;
      }
      const info = await ensureDriveSpreadsheet(token, dbRef.current.sheetsMeta.spreadsheetId);
      const nowIso = new Date().toISOString();
      // Merge remote rows first (non-destructive), then push unified snapshot after explicit user confirmation
      const { mergedDb } = await pullFromGoogleSheets(token, info.spreadsheetId, dbRef.current);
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
          updatedDb,
          session?.email || 'usuario',
          'Sincronização bidirecional concluída',
          `${updatedDb.transactions.length} lançamentos sincronizados`
        )
      );
      setSyncModalOpen(false);
      notify('Sincronização bidirecional concluída nas 4 abas do Google Sheets.');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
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
    setIsSyncing(true);
    try {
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
      notify('Dados enviados para o Google Sheets com sucesso.');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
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
      const token = await resolveTokenForSync();
      if (!token) {
        notify('Autorize o acesso ao Google Drive/Sheets para puxar os dados da planilha.', 'warning');
        return;
      }
      const info = await ensureDriveSpreadsheet(token, dbRef.current.sheetsMeta.spreadsheetId);
      const nowIso = new Date().toISOString();
      const { mergedDb, importedCounts } = await pullFromGoogleSheets(
        token,
        info.spreadsheetId,
        dbRef.current,
        { overwriteLocal: true }
      );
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
          `${importedCounts.lancamentos} lançamentos`
        )
      );
      setJustResetCache(false);
      setSettingsOpen(false);
      notify(
        `App atualizado com a planilha: ${importedCounts.lancamentos} lançamento(s) e ${importedCounts.fechamentos} fechamento(s) importados.`
      );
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

  // Master Maintenance: Read-only audit comparing local App cache vs Google Sheets
  const handleCompareWithSheets = async (): Promise<{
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
        info.spreadsheetName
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
    notify(`Duplicidade "${target.description}" movida para a Lixeira.`);
  };

  // --- Deterministic Local DB Handlers ---
  const handleAddRevenueEntry = (competencia: string, amount: number, label: string) => {
    const actor = session?.email || 'usuario';
    setDb((prev) => {
      const existing = prev.monthlyRevenues[competencia] || [];
      const next: LocalFinanceDB = {
        ...prev,
        monthlyRevenues: {
          ...prev.monthlyRevenues,
          [competencia]: [
            ...existing,
            {
              id: generateId('REV'),
              label,
              amount: Number(amount.toFixed(2)),
              date: getTodayISO(),
            },
          ],
        },
      };
      return enqueuePendingSync(
        appendAuditLog(next, actor, 'Entrada somada', `${competencia} · ${label}`),
        'closing',
        `Entrada ${competencia}`
      );
    });
    notify('Entrada somada ao mês.');
  };

  const handleDeleteRevenueEntry = (competencia: string, entryId: string) => {
    setDb((prev) => {
      const existing = prev.monthlyRevenues[competencia] || [];
      return {
        ...prev,
        monthlyRevenues: {
          ...prev.monthlyRevenues,
          [competencia]: existing.filter((e) => e.id !== entryId),
        },
      };
    });
  };

  const handleSaveClosing = (record: MonthlyClosingRecord) => {
    if (accessStatus.role !== 'master') return;
    const actor = session?.email || 'master';

    const nextClosings = {
      ...dbRef.current.monthlyClosings,
      [record.competencia]: record,
    };

    // 1. Instant local cache update (non-blocking)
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
          record.competencia
        ),
        'closing',
        `Fechamento ${record.competencia}`
      )
    );

    // 2. Non-blocking background sync strictly to `Fechamento_Mensal` (never opens popups or blocks UI)
    const spreadsheetId = dbRef.current.sheetsMeta.spreadsheetId?.trim();
    if (!spreadsheetId || !isOnline) {
      setClosingSyncState('offline');
      notify(
        !isOnline
          ? 'Sem internet: fechamento salvo localmente e colocado na fila de sincronização.'
          : 'Receitas & fechamento salvos localmente. Vincule ou sincronize a planilha quando quiser.'
      );
      return;
    }

    setClosingSyncState('syncing');
    notify('Receitas & fechamento salvos. Atualizando Fechamento_Mensal em segundo plano...');

    void (async () => {
      try {
        const token = accessToken || getCachedAccessToken();
        if (!token) {
          setClosingSyncState('offline');
          return;
        }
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
        setClosingSyncState('synced');
        notify('Fechamento_Mensal atualizado automaticamente na planilha Google Sheets.');
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          clearCachedAccessToken();
          setAccessToken(null);
        }
        setClosingSyncState('offline');
      }
    })();
  };

  const handleAddTransactions = (
    txs: FinanceTransaction[],
    recurringRule?: RecurringExpenseRule
  ) => {
    const actor = session?.email || 'usuario';
    setDb((prev) => {
      const next: LocalFinanceDB = {
        ...prev,
        transactions: [...prev.transactions, ...txs],
        recurringRules: recurringRule
          ? [...prev.recurringRules, recurringRule]
          : prev.recurringRules,
      };
      const detail =
        txs.length === 1
          ? `${txs[0].description} (${txs[0].competencia})`
          : `${txs.length} lançamentos (${txs[0]?.description || 'Lote'})`;
      return enqueuePendingSync(
        appendAuditLog(next, actor, 'Novo lançamento', detail),
        'tx',
        detail
      );
    });
  };

  const handleAddZeuRecovery = (entry: CustomerRecoveryEntry) => {
    if (accessStatus.role !== 'master') return;
    setDb((prev) => ({
      ...prev,
      zeuRecoveries: [...prev.zeuRecoveries, entry],
    }));
  };

  const handleDeleteZeuRecovery = (id: string) => {
    if (accessStatus.role !== 'master') return;
    setDb((prev) => ({
      ...prev,
      zeuRecoveries: prev.zeuRecoveries.filter((r) => r.id !== id),
    }));
    notify('Registro de recuperação removido.');
  };

  const handleToggleZeuRecoveryStatus = (id: string, targetCompetencia?: string) => {
    if (accessStatus.role !== 'master') return;
    const today = getTodayISO();
    setDb((prev) => ({
      ...prev,
      zeuRecoveries: prev.zeuRecoveries.map((r) => {
        if (r.id !== id) return r;
        const nextStatus = r.status === 'pendente' ? 'recuperado' : 'pendente';
        return {
          ...r,
          status: nextStatus,
          competencia:
            nextStatus === 'recuperado' && targetCompetencia ? targetCompetencia : r.competencia,
          recoveredAt: nextStatus === 'recuperado' ? today : undefined,
        };
      }),
    }));
    notify('Status da carteira do Zeu atualizado.');
  };

  const pushConfigToSheetsBackground = useCallback(
    async (nextDb: LocalFinanceDB) => {
      const sheetId = nextDb.sheetsMeta.spreadsheetId?.trim();
      if (!sheetId) return;
      const token = accessToken || getCachedAccessToken();
      if (!token) return;
      try {
        await syncConfigUsuariosBackground(token, sheetId, nextDb);
        setDb((prev) => ({
          ...prev,
          sheetsMeta: {
            ...prev.sheetsMeta,
            lastSyncedAt: new Date().toISOString(),
          },
        }));
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          clearCachedAccessToken();
          setAccessToken(null);
        }
      }
    },
    [accessToken, session?.email]
  );

  const handleUpdateSuggestions = (quickSuggestions: string[]) => {
    const normalized = normalizeQuickSuggestionsList(quickSuggestions);
    const nextDb: LocalFinanceDB = { ...dbRef.current, quickSuggestions: normalized };
    setDb(nextDb);
    void pushConfigToSheetsBackground(nextDb);
  };

  const handleUpdateMonthlyPayment = (competencia: string, override: MonthlyPaymentOverride) => {
    const actor = session?.email || 'usuario';
    setDb((prev) => {
      const next: LocalFinanceDB = {
        ...prev,
        monthlyPaymentStates: {
          ...prev.monthlyPaymentStates,
          [competencia]: {
            ...(prev.monthlyPaymentStates[competencia] || {}),
            [override.templateId]: override,
          },
        },
      };
      return enqueuePendingSync(
        appendAuditLog(
          next,
          actor,
          override.paid ? 'Pagamento mensal marcado Pago' : 'Pagamento mensal atualizado',
          `${competencia} · ${override.templateId}`
        ),
        'payment',
        `Pagamento ${competencia}`
      );
    });
  };

  const handleToggleChecked = (tx: FinanceTransaction) => {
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
          appendAuditLog(next, actor, 'Fixo marcado Pago', tx.description),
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
          nextChecked ? 'Lançamento conferido/pago' : 'Lançamento reaberto',
          tx.description
        ),
        'tx',
        tx.description
      );
    });
  };

  const handleEditTransaction = (
    tx: FinanceTransaction,
    updates: {
      description: string;
      amount: number;
      purchaseDate: string;
      competencia: string;
      category: ExpenseCategory;
    }
  ) => {
    const actor = session?.email || 'usuario';
    setDb((prev) => {
      let next: LocalFinanceDB;
      if (tx.id.startsWith('VIRTUAL-')) {
        const materialized: FinanceTransaction = {
          ...tx,
          id: generateId('FIX'),
          description: updates.description,
          amount: Number(updates.amount.toFixed(2)),
          totalPurchaseAmount: Number(updates.amount.toFixed(2)),
          purchaseDate: updates.purchaseDate,
          competencia: updates.competencia,
          category: updates.category,
          createdBy: session?.email,
        };
        next = {
          ...prev,
          transactions: [...prev.transactions, materialized],
        };
      } else {
        next = {
          ...prev,
          transactions: prev.transactions.map((item) =>
            item.id === tx.id
              ? {
                  ...item,
                  description: updates.description,
                  amount: Number(updates.amount.toFixed(2)),
                  purchaseDate: updates.purchaseDate,
                  competencia: updates.competencia,
                  category: updates.category,
                }
              : item
          ),
        };
      }
      return enqueuePendingSync(
        appendAuditLog(next, actor, 'Lançamento editado', updates.description),
        'tx',
        updates.description
      );
    });
    notify('Lançamento atualizado.');
  };

  const handleDeleteTransaction = (tx: FinanceTransaction, scope: 'single' | 'future') => {
    const deletedBy = session?.email || 'usuario';
    const deletedAt = new Date().toISOString();

    setDb((prev) => {
      let removed: FinanceTransaction[] = [];
      let nextTransactions = prev.transactions;
      let nextRules = prev.recurringRules;

      if (tx.isRecurring && tx.recurringRuleId) {
        if (scope === 'future') {
          removed = prev.transactions.filter(
            (item) =>
              item.recurringRuleId === tx.recurringRuleId && item.competencia >= tx.competencia
          );
          nextTransactions = prev.transactions.filter(
            (item) =>
              !(item.recurringRuleId === tx.recurringRuleId && item.competencia >= tx.competencia)
          );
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
          (item) => item.groupId === tx.groupId && item.competencia >= tx.competencia
        );
        nextTransactions = prev.transactions.filter(
          (item) => !(item.groupId === tx.groupId && item.competencia >= tx.competencia)
        );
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

      const next: LocalFinanceDB = {
        ...prev,
        transactions: nextTransactions,
        recurringRules: nextRules,
        trash: [...newTrashItems, ...prev.trash].slice(0, 300),
      };
      return enqueuePendingSync(
        appendAuditLog(
          next,
          deletedBy,
          scope === 'future' ? 'Excluiu item e futuros' : 'Movido para Lixeira',
          tx.description
        ),
        'tx',
        tx.description
      );
    });

    notify(
      scope === 'future'
        ? 'Lançamento atual e futuros movidos para a Lixeira.'
        : 'Lançamento movido para a Lixeira.'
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
  const handleAddAuthorizedUser = (name: string, email: string) => {
    if (accessStatus.role !== 'master') return;
    const cleanEmail = email.trim().toLowerCase();
    const nextDb: LocalFinanceDB = {
      ...dbRef.current,
      authorizedUsers: [
        ...dbRef.current.authorizedUsers,
        {
          id: generateId('USR'),
          name: name.trim(),
          email: cleanEmail,
          role: 'secundario',
          active: true,
          addedAt: new Date().toISOString(),
        },
      ],
    };
    setDb(nextDb);
    notify(`Acesso Secundário liberado para ${cleanEmail}.`);
    void pushConfigToSheetsBackground(nextDb);
  };

  const handleToggleAuthorizedUserActive = (userId: string) => {
    if (accessStatus.role !== 'master') return;
    let toggledUserName = '';
    let nextActive = true;
    const nextUsers = dbRef.current.authorizedUsers.map((u) => {
      if (u.role === 'master' || u.id !== userId) return u;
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
    const nextDb: LocalFinanceDB = {
      ...dbRef.current,
      authorizedUsers: dbRef.current.authorizedUsers.filter(
        (u) => u.role === 'master' || u.id !== userId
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
      {/* FIXED Top Header — Never has overflow-hidden ancestors */}
      <header className="fixed top-0 inset-x-0 z-40 bg-white/95 dark:bg-[#141B29]/95 backdrop-blur-md border-b border-[#E2E8F0] dark:border-[#243044]">
        {/* Mobile Compact Header (< md, or forced when displayMode === 'compact'): ONLY "InHouse" + Sync dot (+ discreet pending count) + ? + Gear */}
        <div
          className={`${
            isCompactMode ? 'flex' : 'flex md:hidden'
          } h-14 ${isCompactMode ? 'max-w-md mx-auto' : 'w-full'} px-3 items-center justify-between gap-2`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white flex items-center justify-center shrink-0">
              <Store className="w-4 h-4" />
            </div>
            <span className="text-base font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
              InHouse
            </span>
            <button
              type="button"
              onClick={() => setSyncModalOpen(true)}
              title={syncStatusTitle}
              aria-label={syncStatusTitle}
              className="min-h-[44px] px-1.5 flex items-center gap-1"
            >
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${syncDotClass}`} />
              {pendingSyncCount > 0 && (
                <span className="text-[10px] font-bold num-value px-1.5 py-0.5 rounded-md bg-[#B45309]/15 dark:bg-[#F59E0B]/20 text-[#B45309] dark:text-[#F59E0B]">
                  {pendingSyncCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setIsFirstGuideVisit(false);
                setGuideOpen(true);
              }}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors"
              title="Como usar / Orientações"
              aria-label="Como usar e orientações"
            >
              <HelpCircle className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors"
              title="Configurações"
              aria-label="Abrir configurações"
            >
              <Settings className="w-5 h-5" />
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

          {/* Desktop Navigation Tabs — horizontal scroll only on this strip if viewport is tight */}
          <nav
            aria-label="Navegação desktop"
            className="flex items-center gap-1 min-w-0 overflow-x-auto scroll-strip py-1"
          >
            {visibleTabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-[40px] px-2.5 lg:px-3 py-2 rounded-xl text-xs lg:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#3B82F6]'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Desktop Right Controls: shrink-0 so buttons never wrap or overlap */}
          <div className="flex items-center gap-1 shrink-0">
            {accessStatus.role === 'master' && (
              <button
                type="button"
                onClick={() => setPreviewAsSecundario((prev) => !prev)}
                className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  previewAsSecundario
                    ? 'bg-[#0284C7]/12 dark:bg-[#38BDF8]/15 border-[#0284C7]/40 dark:border-[#38BDF8]/40 text-[#0284C7] dark:text-[#38BDF8]'
                    : 'bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 border-[#0057B8]/35 dark:border-[#3B82F6]/35 text-[#0057B8] dark:text-[#3B82F6]'
                }`}
                title="Alternar entre visão Master e visão Secundário"
              >
                {previewAsSecundario ? (
                  <UserCheck className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Shield className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{previewAsSecundario ? 'Secundário' : 'Master'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setSyncModalOpen(true)}
              className="relative min-h-[40px] min-w-[40px] px-2 flex items-center justify-center gap-1 rounded-xl text-[#047857] dark:text-[#10B981] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors shrink-0"
              title={syncStatusTitle}
              aria-label="Sincronizar com Google Sheets"
            >
              <RefreshCw className={`w-[18px] h-[18px] ${isSyncing ? 'animate-spin' : ''}`} />
              {pendingSyncCount > 0 ? (
                <span className="text-[10px] font-bold num-value px-1.5 py-0.5 rounded-md bg-[#B45309]/15 dark:bg-[#F59E0B]/20 text-[#B45309] dark:text-[#F59E0B]">
                  {pendingSyncCount}
                </span>
              ) : (
                <span
                  className={`absolute top-2 right-2 w-2 h-2 rounded-full ring-2 ring-white dark:ring-[#141B29] ${syncDotClass}`}
                />
              )}
            </button>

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

      {/* Main Content — Safe top & bottom padding so fixed header and bottom nav never overlap content */}
      <main
        className={`flex-1 w-full ${containerMaxWidth} mx-auto px-3.5 sm:px-6 ${
          isCompactMode ? 'pt-16 pb-24' : 'pt-16 md:pt-20 pb-24 md:pb-10'
        }`}
      >
        {/* Subtle Banner when Master is actively previewing Secundário mode */}
        {accessStatus.role === 'master' && previewAsSecundario && (
          <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-[#0284C7]/10 dark:bg-[#38BDF8]/12 border border-[#0284C7]/25 dark:border-[#38BDF8]/25 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-[#0284C7] dark:text-[#38BDF8]">
              Visualizando como Secundário (visão operacional limitada)
            </span>
            <button
              type="button"
              onClick={() => setPreviewAsSecundario(false)}
              className="min-h-[34px] px-2.5 rounded-lg font-bold text-[#0057B8] dark:text-[#3B82F6] hover:underline shrink-0"
            >
              Voltar para Master
            </button>
          </div>
        )}

        {justResetCache && (
          <div className="mb-4 p-4 rounded-2xl bg-white dark:bg-[#141B29] border-2 border-[#0057B8]/40 dark:border-[#3B82F6]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
            className={`mb-4 px-4 py-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 ${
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

        {activeTab === 'resumo' && (
          <ResumoTab
            db={db}
            effectiveRole={effectiveRole}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={setSelectedCompetencia}
            hideValues={hideValues}
            onAddRevenueEntry={handleAddRevenueEntry}
            onDeleteRevenueEntry={handleDeleteRevenueEntry}
            onSaveClosing={handleSaveClosing}
            onOpenConferenceWithFilter={(f) => {
              setConferenceFilter(f);
              setActiveTab('conferencia');
            }}
            onNavigateTab={setActiveTab}
          />
        )}

        {activeTab === 'graficos' && (
          <GraficosHistoricoTab
            db={db}
            effectiveRole={effectiveRole}
            displayMode={displayMode}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={setSelectedCompetencia}
            theme={theme}
            hideValues={hideValues}
            onNavigateTab={setActiveTab}
          />
        )}

        {activeTab === 'lancar' && (
          <LancarTab
            db={db}
            effectiveRole={effectiveRole}
            currentUserEmail={session.email}
            selectedCompetencia={selectedCompetencia}
            hideValues={hideValues}
            onAddTransactions={handleAddTransactions}
            onAddZeuRecovery={handleAddZeuRecovery}
            onDeleteZeuRecovery={handleDeleteZeuRecovery}
            onToggleZeuRecoveryStatus={handleToggleZeuRecoveryStatus}
            onUpdateSuggestions={handleUpdateSuggestions}
            onNotify={notify}
          />
        )}

        {activeTab === 'conferencia' && (
          <ConferenciaTab
            db={db}
            effectiveRole={effectiveRole}
            displayMode={displayMode}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={setSelectedCompetencia}
            filter={conferenceFilter}
            onChangeFilter={setConferenceFilter}
            theme={theme}
            hideValues={hideValues}
            onUpdateMonthlyPayment={handleUpdateMonthlyPayment}
            onToggleChecked={handleToggleChecked}
            onEditTransaction={handleEditTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            onNavigateTab={setActiveTab}
          />
        )}

        {activeTab === 'fechamento' && effectiveRole === 'master' && (
          <ReceitasFechamentoTab
            db={db}
            displayMode={displayMode}
            selectedCompetencia={selectedCompetencia}
            onChangeCompetencia={setSelectedCompetencia}
            theme={theme}
            hideValues={hideValues}
            closingSyncState={closingSyncState}
            onSaveClosing={handleSaveClosing}
            onUpdateShoppbud={handleUpdateShoppbud}
            onAddRevenueEntry={handleAddRevenueEntry}
            onOpenSyncModal={() => setSyncModalOpen(true)}
          />
        )}
      </main>

      {/* FIXED Mobile Bottom Bar — 5 Large Thumb Buttons: Resumo, Extrato, Lançar (destaque), Conferência, Menu */}
      <nav
        aria-label="Navegação inferior"
        className={`${
          isCompactMode ? 'block' : 'md:hidden'
        } fixed bottom-0 inset-x-0 z-50 bg-white dark:bg-[#141B29] border-t border-[#E2E8F0] dark:border-[#243044] pb-[env(safe-area-inset-bottom)]`}
      >
        <div
          className={`grid grid-cols-5 h-[64px] ${
            isCompactMode ? 'max-w-md' : 'max-w-xl'
          } mx-auto px-1`}
        >
          <button
            type="button"
            onClick={() => setActiveTab('resumo')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'resumo'
                ? 'text-[#0057B8] dark:text-[#3B82F6]'
                : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
          >
            <Wallet className="w-5 h-5" />
            <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">
              Resumo
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('graficos')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'graficos'
                ? 'text-[#0057B8] dark:text-[#3B82F6]'
                : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
          >
            <BarChart3 className="w-5 h-5" />
            <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">
              Extrato
            </span>
          </button>

          {/* Center CTA: Lançar (destaque azul) */}
          <button
            type="button"
            onClick={() => setActiveTab('lancar')}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5"
            aria-label="Lançar compra ou gasto"
          >
            <span
              className={`w-10 h-8 rounded-xl flex items-center justify-center shadow-xs transition-colors ${
                activeTab === 'lancar'
                  ? 'bg-[#004694] dark:bg-[#2563EB] text-white'
                  : 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
              }`}
            >
              <PlusCircle className="w-5 h-5" />
            </span>
            <span
              className={`text-[11px] font-bold tracking-tight whitespace-nowrap ${
                activeTab === 'lancar'
                  ? 'text-[#0057B8] dark:text-[#3B82F6]'
                  : 'text-[#0057B8] dark:text-[#3B82F6]'
              }`}
            >
              Lançar
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('conferencia')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'conferencia'
                ? 'text-[#0057B8] dark:text-[#3B82F6]'
                : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
          >
            <CheckSquare className="w-5 h-5" />
            <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">
              Conferência
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
              mobileMenuOpen || activeTab === 'fechamento'
                ? 'text-[#0057B8] dark:text-[#3B82F6]'
                : 'text-[#475569] dark:text-[#94A3B8]'
            }`}
            aria-label="Abrir menu da conta e opções"
          >
            <Menu className="w-5 h-5" />
            <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">Menu</span>
          </button>
        </div>
      </nav>

      {/* Mobile Menu Sheet (5th bottom bar button) */}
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
        onOpenSync={() => setSyncModalOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenGuide={() => {
          setIsFirstGuideVisit(false);
          setGuideOpen(true);
        }}
        onNavigateTab={setActiveTab}
        onLogout={handleLogout}
      />

      {/* Quick Guide Modal */}
      <GuideModal
        open={guideOpen}
        isFirstVisit={isFirstGuideVisit}
        onClose={handleCloseGuide}
      />

      {/* Explicit Confirmation Modal for Google Sheets Sync */}
      <SyncConfirmModal
        open={syncModalOpen}
        db={db}
        hideValues={hideValues}
        isSyncing={isSyncing}
        onClose={() => setSyncModalOpen(false)}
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
          onOpenSyncModal={() => setSyncModalOpen(true)}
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
          onSaveMonthlyTemplates={handleSaveMonthlyTemplates}
          onImportBackupJSON={handleImportBackupJSON}
          onLogout={handleLogout}
          onNotify={notify}
        />
      )}
    </div>
  );
}
