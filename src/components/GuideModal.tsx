import { Calculator, CreditCard, Receipt, ShieldCheck, Wallet, X } from 'lucide-react';

interface GuideModalProps {
  open: boolean;
  isFirstVisit: boolean;
  onClose: () => void;
}

export function GuideModal({ open, isFirstVisit, onClose }: GuideModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guide-modal-title"
    >
      <div className="w-full sm:max-w-lg max-h-[90vh] flex flex-col bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044]">
          <h2
            id="guide-modal-title"
            className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
          >
            Guia Rápido — Gestão Minimercado InHouse
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Fechar guia"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5 text-sm">
          {/* 1. Visão Geral */}
          <section className="space-y-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0057B8] dark:text-[#3B82F6]">
              1. Visão Geral
            </h3>
            <p className="text-[#475569] dark:text-[#94A3B8] leading-relaxed">
              Controle determinístico das faturas dos 3 cartões (Cartão Atacadão, Banco Inter e
              Cartão Evandro), Boletos e Pix, Teto de Compras de Reposição e fechamento do ciclo
              sincronizado com o Google Sheets.
            </p>
          </section>

          {/* 2. Uso de cada uma das 4 abas */}
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0057B8] dark:text-[#3B82F6]">
              2. Como usar as 4 abas
            </h3>

            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <Wallet className="w-5 h-5 text-[#0057B8] dark:text-[#3B82F6] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Fluxo de Caixa (Entradas e Teto)
                  </p>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                    Acompanhe o Teto de Compras de Reposição (ativo, consumido e disponível). No
                    perfil Master, registre checkpoints de saldo (Shoppbud + PagBank), acompanhe a
                    retenção efetiva e a cobertura do ciclo.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <CreditCard className="w-5 h-5 text-[#EA580C] dark:text-[#FB923C] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Faturas dos Cartões
                  </p>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                    Lance compras rapidamente no Cartão Atacadão, Banco Inter ou Cartão Evandro com
                    categorização automática, parcelamento e bloqueio contra duplicidades. No Master,
                    importe extratos e faturas.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Receipt className="w-5 h-5 text-[#059669] dark:text-[#34D399] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">Boletos e Pix</p>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                    Veja alertas de contas vencidas, vencendo hoje e nos próximos 3 dias, lance
                    boletos (com vencimento obrigatório) ou Pix recorrentes e dê baixa com 1 clique.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Calculator className="w-5 h-5 text-[#6D28D9] dark:text-[#A78BFA] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Fechamento (Exclusivo Master)
                  </p>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                    Consolide o ciclo com divisão 70/30, auditoria anti-duplicidade, trava do ciclo,
                    backup datado em 1 clique e gerenciamento seguro de categorias e subcategorias.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* 3. Modos Master/Usuário e Sincronização Google Sheets */}
          <section className="p-4 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-[#047857] dark:text-[#10B981] shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                3. Perfis de acesso e Google Sheets
              </p>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                O app salva tudo localmente e sincroniza com a planilha{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                  Controle Financeiro Minimercado InHouse
                </strong>{' '}
                no seu Google Drive. No modo{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">Usuário (Evandro)</strong>,
                faturamento bruto, margem, lucro líquido e divisão 70/30 permanecem totalmente
                ocultos.
              </p>
            </div>
          </section>
        </div>

        <div className="px-5 py-4 border-t border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17]">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[48px] rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors"
          >
            {isFirstVisit ? 'Entendi, começar' : 'Fechar orientações'}
          </button>
        </div>
      </div>
    </div>
  );
}
