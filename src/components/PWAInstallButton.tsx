import { useState } from 'react';
import { CheckCircle2, Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header-mobile' | 'header-desktop' | 'menu';
  onInstalled?: () => void;
}

export function PWAInstallButton({
  variant = 'header-desktop',
  onInstalled,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    if (variant === 'menu') {
      return (
        <div className="w-full min-h-[44px] px-4 flex items-center gap-3 text-xs font-medium text-[#047857] dark:text-[#10B981]">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>App instalado neste dispositivo</span>
        </div>
      );
    }
    return null;
  }

  const handleInstallClick = async () => {
    const accepted = await install();
    if (accepted) {
      onInstalled?.();
    }
  };

  // Header variants: appear ONLY when the native beforeinstallprompt event is available
  if (variant === 'header-mobile') {
    if (!isInstallable) return null;
    return (
      <button
        type="button"
        onClick={() => void handleInstallClick()}
        title="Instalar App InHouse"
        aria-label="Instalar App"
        className="min-h-[34px] px-2 sm:px-2.5 py-1 rounded-lg border border-[#0057B8]/35 dark:border-[#3B82F6]/45 bg-[#EFF6FF] dark:bg-[#1E3A5F]/75 text-[#0057B8] dark:text-[#93C5FD] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:bg-[#DBEAFE] dark:hover:bg-[#1E3A5F] transition-colors"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden min-[410px]:inline">Instalar</span>
      </button>
    );
  }

  if (variant === 'header-desktop') {
    if (!isInstallable) return null;
    return (
      <button
        type="button"
        onClick={() => void handleInstallClick()}
        title="Instalar Gestão Minimercado InHouse neste dispositivo"
        aria-label="Instalar App"
        className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-[#0057B8]/35 dark:border-[#3B82F6]/45 bg-[#EFF6FF] dark:bg-[#1E3A5F]/75 text-[#0057B8] dark:text-[#93C5FD] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-[#DBEAFE] dark:hover:bg-[#1E3A5F] transition-colors"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden xl:inline">Instalar App</span>
        <span className="xl:hidden">Instalar</span>
      </button>
    );
  }

  // Menu variant: native install prompt on Android/Desktop OR guided iOS Safari instructions
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void handleInstallClick()}
        className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 text-sm font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
      >
        <span className="inline-flex items-center gap-3">
          <Download className="w-4 h-4 shrink-0" />
          <span>Instalar App no dispositivo</span>
        </span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
        >
          <span className="inline-flex items-center gap-3">
            <Share className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
            <span>Instalar no iPhone / iPad</span>
          </span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-guide-title"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-5 shadow-2xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <h3
                  id="ios-install-guide-title"
                  className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  Instalar no iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8]"
                  aria-label="Fechar instruções"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-sm text-[#475569] dark:text-[#94A3B8] space-y-2 list-decimal pl-5">
                <li>
                  Toque no botão <strong className="text-[#0F172A] dark:text-[#F8FAFC]">Compartilhar</strong> na barra do Safari.
                </li>
                <li>
                  Role para baixo e toque em{' '}
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">Adicionar à Tela de Início</strong>.
                </li>
                <li>
                  Toque em <strong className="text-[#0F172A] dark:text-[#F8FAFC]">Adicionar</strong> para usar como aplicativo.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[44px] rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-sm font-semibold"
              >
                Entendi
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowIOSGuide(true)}
        className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
      >
        <span className="inline-flex items-center gap-3">
          <Download className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6] shrink-0" />
          <span>Criar atalho / Instalar App</span>
        </span>
      </button>

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="browser-install-guide-title"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-5 shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3
                id="browser-install-guide-title"
                className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
              >
                Instalar App / Criar Atalho
              </h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8]"
                aria-label="Fechar instruções"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ol className="text-sm text-[#475569] dark:text-[#94A3B8] space-y-2 list-decimal pl-5">
              <li>
                Abra o menu do navegador (<strong className="text-[#0F172A] dark:text-[#F8FAFC]">⋮</strong> no Chrome/Edge ou ícone de instalação na barra de endereço).
              </li>
              <li>
                Selecione <strong className="text-[#0F172A] dark:text-[#F8FAFC]">Instalar aplicativo</strong> ou{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">Adicionar à tela inicial</strong>.
              </li>
              <li>
                Confirme para abrir o <strong className="text-[#0F172A] dark:text-[#F8FAFC]">InHouse</strong> em tela cheia como aplicativo.
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full min-h-[44px] rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-sm font-semibold"
            >
              Entendi
            </button>
          </div>
        </div>
      )}
    </>
  );
}
