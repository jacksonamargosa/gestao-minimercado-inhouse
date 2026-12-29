import {
  Calculator,
  Eye,
  EyeOff,
  FileSearch,
  HelpCircle,
  LogOut,
  Monitor,
  Moon,
  ReceiptText,
  RefreshCw,
  Settings,
  Shield,
  Smartphone,
  Sparkles,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import type { AuthUserSession, DisplayMode, MainTab, UserRole } from '../types/finance';
import type { ThemeMode } from '../hooks/useTheme';
import { PWAInstallButton } from './PWAInstallButton';

interface MobileMenuSheetProps {
  open: boolean;
  session: AuthUserSession;
  realRole: UserRole;
  effectiveRole: UserRole;
  previewAsSecundario: boolean;
  displayMode: DisplayMode;
  hideValues: boolean;
  theme: ThemeMode;
  isSyncing: boolean;
  onClose: () => void;
  onTogglePreviewSecundario: () => void;
  onChangeDisplayMode: (mode: DisplayMode) => void;
  onToggleHideValues: () => void;
  onToggleTheme: () => void;
  onOpenSync: () => void;
  onOpenAuditDrawer?: () => void;
  onOpenSettings: () => void;
  onOpenGuide: () => void;
  onNavigateTab: (tab: MainTab) => void;
  onLogout: () => void;
}

export function MobileMenuSheet({
  open,
  session,
  realRole,
  effectiveRole,
  previewAsSecundario,
  displayMode,
  hideValues,
  theme,
  isSyncing,
  onClose,
  onTogglePreviewSecundario,
  onChangeDisplayMode,
  onToggleHideValues,
  onToggleTheme,
  onOpenSync,
  onOpenAuditDrawer,
  onOpenSettings,
  onOpenGuide,
  onNavigateTab,
  onLogout,
}: MobileMenuSheetProps) {
  if (!open) return null;

  const isRealMaster = realRole === 'master';
  const isMasterView = effectiveRole === 'master';
  const initials = (session.displayName || session.email).slice(0, 2).toUpperCase();

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-menu-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-[#141B29] border-t border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl shadow-2xl pb-[env(safe-area-inset-bottom)] max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag affordance */}
        <div className="pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-[#CBD5E1] dark:bg-[#334155]" />
        </div>

        {/* Profile Header */}
        <div className="px-5 py-3 border-b border-[#E2E8F0] dark:border-[#243044] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {session.photoURL ? (
              <img
                src={session.photoURL}
                alt={session.displayName}
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-full object-cover border border-[#E2E8F0] dark:border-[#243044] shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-full bg-[#0057B8]/12 dark:bg-[#3B82F6]/20 text-[#0057B8] dark:text-[#3B82F6] font-bold text-sm flex items-center justify-center shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <h2
                id="mobile-menu-title"
                className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate"
              >
                {session.displayName}
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] truncate">{session.email}</p>
              <p className="text-[11px] font-semibold mt-0.5 text-[#0057B8] dark:text-[#3B82F6]">
                {isRealMaster
                  ? previewAsSecundario
                    ? 'Modo Simulação: Visão Sócio'
                    : 'Master (Administrador)'
                  : 'Sócio (Operacional)'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Fechar menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Sheet Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Quick jump to Projeção & Gráficos */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onNavigateTab('projecao');
            }}
            className="w-full min-h-[48px] px-4 py-2.5 rounded-2xl border border-[#047857]/30 dark:border-[#10B981]/35 bg-[#047857]/8 dark:bg-[#10B981]/12 text-[#047857] dark:text-[#34D399] font-semibold text-sm flex items-center justify-between gap-3 transition-colors"
          >
            <span className="inline-flex items-center gap-2.5">
              <Sparkles className="w-5 h-5 shrink-0" />
              <span>Projeção &amp; Gráficos (3M / 6M / 12M)</span>
            </span>
            <span className="text-xs opacity-90">Abrir</span>
          </button>

          {/* Quick jump to Extrato */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onNavigateTab('extrato');
            }}
            className="w-full min-h-[48px] px-4 py-2.5 rounded-2xl border border-[#0057B8]/30 dark:border-[#3B82F6]/35 bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 text-[#0057B8] dark:text-[#60A5FA] font-semibold text-sm flex items-center justify-between gap-3 transition-colors"
          >
            <span className="inline-flex items-center gap-2.5">
              <ReceiptText className="w-5 h-5 shrink-0" />
              <span>Extrato Mensal (Timeline Diária)</span>
            </span>
            <span className="text-xs opacity-90">Abrir</span>
          </button>

          {/* Master-ONLY: Quick jump to Fechamento & Categorias */}
          {isMasterView && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigateTab('fechamento');
              }}
              className="w-full min-h-[52px] px-4 py-3 rounded-2xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white font-semibold text-sm flex items-center justify-between gap-3 transition-colors"
            >
              <span className="inline-flex items-center gap-2.5">
                <Calculator className="w-5 h-5 shrink-0" />
                <span>Fechamento e Categorias (Master)</span>
              </span>
              <span className="text-xs opacity-90">Abrir</span>
            </button>
          )}

          {/* Real Master ONLY: Switch Master <-> Visão Sócio */}
          {isRealMaster && (
            <button
              type="button"
              onClick={() => {
                onTogglePreviewSecundario();
                onClose();
              }}
              className={`w-full min-h-[48px] px-4 py-2.5 rounded-xl border text-sm font-semibold flex items-center justify-between gap-2 transition-colors ${
                previewAsSecundario
                  ? 'bg-[#0284C7]/10 dark:bg-[#38BDF8]/15 border-[#0284C7]/40 dark:border-[#38BDF8]/40 text-[#0284C7] dark:text-[#38BDF8]'
                  : 'bg-[#F4F6F8] dark:bg-[#0B0F17] border-[#E2E8F0] dark:border-[#243044] text-[#0F172A] dark:text-[#F8FAFC]'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                {previewAsSecundario ? (
                  <Shield className="w-4 h-4 shrink-0" />
                ) : (
                  <UserCheck className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {previewAsSecundario ? 'Voltar para Master' : 'Simular Visão Sócio'}
                </span>
              </span>
            </button>
          )}

          {/* Display Mode Selector */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
              Modo de visualização
            </p>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
              {(
                [
                  { id: 'auto', label: 'Automático', icon: Sparkles },
                  { id: 'compact', label: 'Celular', icon: Smartphone },
                  { id: 'wide', label: 'PC Amplo', icon: Monitor },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = displayMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeDisplayMode(opt.id)}
                    className={`min-h-[44px] px-2 rounded-lg text-xs font-semibold flex flex-col items-center justify-center gap-1 transition-colors ${
                      active
                        ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                        : 'text-[#475569] dark:text-[#94A3B8]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Action Rows */}
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl overflow-hidden bg-[#F4F6F8]/50 dark:bg-[#0B0F17]/50">
            <button
              type="button"
              onClick={() => {
                onToggleHideValues();
                onClose();
              }}
              className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            >
              <span className="inline-flex items-center gap-3">
                {hideValues ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                <span>{hideValues ? 'Mostrar valores (R$)' : 'Ocultar valores (privacidade)'}</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onToggleTheme();
              }}
              className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            >
              <span className="inline-flex items-center gap-3">
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                <span>{theme === 'dark' ? 'Alternar para modo claro' : 'Alternar para modo escuro'}</span>
              </span>
            </button>

            {isMasterView && onOpenAuditDrawer && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAuditDrawer();
                }}
                className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
              >
                <span className="inline-flex items-center gap-3">
                  <FileSearch className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
                  <span>Detalhes / Auditoria (Checkpoint, OAuth e Logs)</span>
                </span>
              </button>
            )}

            {isMasterView && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSync();
                }}
                className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
              >
                <span className="inline-flex items-center gap-3">
                  <RefreshCw
                    className={`w-4 h-4 text-[#047857] dark:text-[#10B981] ${isSyncing ? 'animate-spin' : ''}`}
                  />
                  <span>Sincronizar com Google Sheets</span>
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            >
              <span className="inline-flex items-center gap-3">
                <Settings className="w-4 h-4" />
                <span>Configurações</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenGuide();
              }}
              className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            >
              <span className="inline-flex items-center gap-3">
                <HelpCircle className="w-4 h-4" />
                <span>Como usar / Ajuda</span>
              </span>
            </button>

            <PWAInstallButton variant="menu" onInstalled={onClose} />
          </div>

          {/* Sign Out */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="w-full min-h-[48px] px-4 rounded-xl border border-[#B91C1C]/40 dark:border-[#EF4444]/40 text-[#B91C1C] dark:text-[#EF4444] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-[#B91C1C]/10 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>Sair da conta</span>
          </button>
        </div>
      </div>
    </div>
  );
}
