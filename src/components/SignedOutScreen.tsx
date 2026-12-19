import { Loader2, Lock, LogOut, Moon, Store, Sun } from 'lucide-react';
import type { AuthUserSession } from '../types/finance';
import type { ThemeMode } from '../hooks/useTheme';

interface SignedOutScreenProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
  unauthorizedSession: AuthUserSession | null;
  onSignOutUnauthorized: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export function SignedOutScreen({
  onSignIn,
  isSigningIn,
  notice,
  unauthorizedSession,
  onSignOutUnauthorized,
  theme,
  onToggleTheme,
}: SignedOutScreenProps) {
  return (
    <div className="min-h-screen bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#0F172A] dark:text-[#F8FAFC] flex flex-col">
      {/* Top Bar */}
      <header className="w-full border-b border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29]">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white flex items-center justify-center shrink-0">
              <Store className="w-4 h-4" />
            </div>
            <span className="text-sm sm:text-base font-bold tracking-tight truncate">
              Gestão Minimercado InHouse
            </span>
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors"
            aria-label={theme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
          >
            {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        {unauthorizedSession ? (
          <section className="w-full max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-3xl p-6 sm:p-8 text-center space-y-5">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#B91C1C]/10 text-[#B91C1C] dark:text-[#EF4444] flex items-center justify-center">
              <Lock className="w-7 h-7" />
            </div>
            <div className="space-y-2">
              <h1 className="text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Acesso não autorizado
              </h1>
              <p className="text-sm text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                O e-mail{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC] break-all">
                  {unauthorizedSession.email}
                </strong>{' '}
                não está ativo na aba <strong>Config_Usuarios</strong> da planilha oficial.
                Solicite liberação ao Administrador (Master) para acessar o aplicativo.
              </p>
            </div>
            <button
              type="button"
              onClick={onSignOutUnauthorized}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>Sair / Trocar conta Google</span>
            </button>
          </section>
        ) : (
          <section className="w-full max-w-md bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-3xl p-6 sm:p-8 space-y-6">
            <div className="space-y-3 text-center">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#0057B8] dark:bg-[#3B82F6] text-white flex items-center justify-center">
                <Store className="w-7 h-7" />
              </div>
              <h1
                className="text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]"
                style={{ textWrap: 'balance' }}
              >
                Gestão Minimercado InHouse
              </h1>
              <p className="text-sm text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                Controle faturas dos cartões, combustível, pagamentos do mês e fechamento
                financeiro em um só lugar.
              </p>
            </div>

            {notice && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-[#B91C1C]/10 border border-[#B91C1C]/30 text-xs text-[#B91C1C] dark:text-[#EF4444] text-center font-medium"
              >
                {notice}
              </div>
            )}

            <button
              type="button"
              onClick={onSignIn}
              disabled={isSigningIn}
              className="gsi-material-button w-full"
            >
              <div className="gsi-material-button-content-wrapper">
                {isSigningIn ? (
                  <Loader2 className="w-5 h-5 animate-spin text-[#0057B8] dark:text-[#3B82F6]" />
                ) : (
                  <div className="gsi-material-button-icon">
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      style={{ display: 'block' }}
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  </div>
                )}
                <span>{isSigningIn ? 'Entrando...' : 'Entrar com Google (Gmail)'}</span>
              </div>
            </button>

            <p className="text-xs text-center text-[#475569] dark:text-[#94A3B8]">
              Acesso liberado para o administrador e Gmails autorizados. Dados salvos localmente no
              dispositivo com opção de backup.
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
