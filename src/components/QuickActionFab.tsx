import { useState } from 'react';
import { Camera, CreditCard, FileSpreadsheet, Mic, Plus, X } from 'lucide-react';
import type { UserRole } from '../types/finance';

export type QuickCaptureMode = 'manual' | 'foto' | 'audio';

interface QuickActionFabProps {
  visible: boolean;
  hideOnMobile?: boolean;
  disabled?: boolean;
  effectiveRole?: UserRole;
  onSelectMode: (mode: QuickCaptureMode) => void;
  onImportInvoice?: () => void;
}

export function QuickActionFab({
  visible,
  hideOnMobile = false,
  disabled = false,
  effectiveRole = 'master',
  onSelectMode,
  onImportInvoice,
}: QuickActionFabProps) {
  const [open, setOpen] = useState(false);

  if (!visible) return null;

  const isOperationalUser = effectiveRole !== 'master';

  const choose = (mode: QuickCaptureMode) => {
    setOpen(false);
    onSelectMode(mode);
  };

  const handleImportInvoiceClick = () => {
    setOpen(false);
    onImportInvoice?.();
  };

  return (
    <div
      className={`print:hidden fixed bottom-[84px] md:bottom-6 right-4 md:right-6 z-40 ${
        hideOnMobile ? 'hidden md:flex' : 'flex'
      } flex-col items-end gap-2.5`}
    >
      {open && (
        <>
          {/* Click-outside backdrop */}
          <div
            className="fixed inset-0 z-30 bg-black/35 backdrop-blur-[1px]"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />

          {/* Quick Actions Menu */}
          <div
            role="menu"
            aria-label={
              isOperationalUser
                ? 'Ações operacionais de compra no cartão'
                : 'Opções de lançamento rápido'
            }
            className="relative z-40 flex flex-col items-end gap-2 mb-1"
          >
            {!isOperationalUser && onImportInvoice && (
              <button
                type="button"
                role="menuitem"
                disabled={disabled}
                onClick={handleImportInvoiceClick}
                className="min-h-[46px] pl-4 pr-3.5 rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] shadow-xl flex items-center gap-3 text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0057B8] dark:hover:border-[#3B82F6] disabled:opacity-50 transition-colors"
              >
                <span className="text-right">
                  <span className="block leading-tight">Importar fatura</span>
                  <span className="block text-[11px] font-medium text-[#475569] dark:text-[#94A3B8]">
                    CSV, Excel ou texto da fatura
                  </span>
                </span>
                <span className="w-9 h-9 rounded-xl bg-[#7C3AED]/12 dark:bg-[#A78BFA]/18 text-[#7C3AED] dark:text-[#A78BFA] flex items-center justify-center shrink-0">
                  <FileSpreadsheet className="w-4 h-4" />
                </span>
              </button>
            )}

            {!isOperationalUser && (
              <button
                type="button"
                role="menuitem"
                disabled={disabled}
                onClick={() => choose('audio')}
                className="min-h-[46px] pl-4 pr-3.5 rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] shadow-xl flex items-center gap-3 text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0057B8] dark:hover:border-[#3B82F6] disabled:opacity-50 transition-colors"
              >
                <span className="text-right">
                  <span className="block leading-tight">Por áudio</span>
                  <span className="block text-[11px] font-medium text-[#475569] dark:text-[#94A3B8]">
                    Ditar compra no cartão
                  </span>
                </span>
                <span className="w-9 h-9 rounded-xl bg-[#0284C7]/12 dark:bg-[#38BDF8]/18 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
                  <Mic className="w-4 h-4" />
                </span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => choose('foto')}
              className="min-h-[46px] pl-4 pr-3.5 rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] shadow-xl flex items-center gap-3 text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0057B8] dark:hover:border-[#3B82F6] disabled:opacity-50 transition-colors"
            >
              <span className="text-right">
                <span className="block leading-tight">
                  {isOperationalUser ? 'Comprovante / foto' : 'Por foto'}
                </span>
                <span className="block text-[11px] font-medium text-[#475569] dark:text-[#94A3B8]">
                  {isOperationalUser
                    ? 'Anexar cupom de compra no cartão'
                    : 'Ler cupom ou comprovante'}
                </span>
              </span>
              <span className="w-9 h-9 rounded-xl bg-[#047857]/12 dark:bg-[#10B981]/18 text-[#047857] dark:text-[#10B981] flex items-center justify-center shrink-0">
                <Camera className="w-4 h-4" />
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => choose('manual')}
              className="min-h-[46px] pl-4 pr-3.5 rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] shadow-xl flex items-center gap-3 text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0057B8] dark:hover:border-[#3B82F6] disabled:opacity-50 transition-colors"
            >
              <span className="text-right">
                <span className="block leading-tight">
                  {isOperationalUser ? 'Compra no cartão' : 'Compra manual'}
                </span>
                <span className="block text-[11px] font-medium text-[#475569] dark:text-[#94A3B8]">
                  {isOperationalUser
                    ? 'Atacadão, Inter ou Evandro (1/N)'
                    : 'Formulário padrão de cartão'}
                </span>
              </span>
              <span className="w-9 h-9 rounded-xl bg-[#0057B8]/12 dark:bg-[#3B82F6]/18 text-[#0057B8] dark:text-[#3B82F6] flex items-center justify-center shrink-0">
                <CreditCard className="w-4 h-4" />
              </span>
            </button>
          </div>
        </>
      )}

      {/* Floating "+" Button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? 'Fechar ações rápidas' : 'Lançar compra rápida'}
        title={
          isOperationalUser
            ? 'Lançar compra no cartão ou comprovante operacional'
            : 'Lançar compra rápida (Manual, Foto, Áudio ou Importar fatura)'
        }
        className={`relative z-40 w-14 h-14 rounded-2xl shadow-lg flex items-center justify-center transition-all active:scale-95 ${
          open
            ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A]'
            : 'bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white'
        }`}
      >
        {open ? <X className="w-6 h-6" /> : <Plus className="w-6 h-6" />}
      </button>
    </div>
  );
}
