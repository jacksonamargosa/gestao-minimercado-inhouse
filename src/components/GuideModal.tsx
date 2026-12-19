import { BarChart3, CheckSquare, PlusCircle, ShieldCheck, Wallet, X } from 'lucide-react';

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
              Controle determinístico das faturas dos 3 cartões (Atacadão, Banco Inter e Cartão
              Evandro), combustível, contas mensais e fechamento financeiro integrado ao Google
              Sheets.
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
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">Resumo</p>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                    Acompanhe a expectativa do que falta pagar, os subtotais separados de cada
                    cartão (incluindo Cartão Evandro) e os próximos 3 meses. No Modo Master, acesse
                    também o Fechamento Bruto × Líquido (custo franquia, rateio Zeu e pró-labore
                    Evandro).
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <BarChart3 className="w-5 h-5 text-[#EA580C] dark:text-[#FB923C] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Gráficos & Histórico
                  </p>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                    Compare a fatura do mês anterior × mês atual separando Parcelas Antigas de
                    Gastos Novos, visualize a evolução dos 3 cartões e fixos e toque nos dias do
                    calendário.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <PlusCircle className="w-5 h-5 text-[#059669] dark:text-[#34D399] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">Lançar</p>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                    Lance compras nos cartões (com parcelamento automático), combustível e
                    boletos/Pix. No Modo Master, registre recuperações da Zeu e importe faturas
                    (CSV, Excel ou PDF) projetando parcelas futuras.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <CheckSquare className="w-5 h-5 text-[#6D28D9] dark:text-[#A78BFA] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">Conferência</p>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                    Confira os Pagamentos do Mês (Previsto × Pago) e dê baixa nos lançamentos. Itens
                    excluídos vão para a Lixeira nas Configurações para auditoria e restauração.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* 3. Modos Master/Secundário e Sincronização Google Sheets */}
          <section className="p-4 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-[#047857] dark:text-[#10B981] shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                3. Modos de acesso e Google Sheets
              </p>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                O app salva tudo localmente e sincroniza com a planilha{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                  Controle Financeiro Minimercado InHouse
                </strong>{' '}
                no seu Google Drive (abas Fechamento_Mensal, Lancamentos_Contas, Config_Usuarios e
                Lixeira). O Master também conta com o botão no topo para alternar entre{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">Ver como Master</strong> e{' '}
                <strong className="text-[#0F172A] dark:text-[#F8FAFC]">Ver como Secundário</strong>
                .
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
