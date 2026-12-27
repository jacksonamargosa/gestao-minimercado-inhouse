import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Download,
  FileSpreadsheet,
  Lock,
  Pencil,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BulkTransactionEditPayload,
  CategoryConfig,
  CreditCardConfig,
  FinanceTransaction,
  InterTransferEntry,
  LocalFinanceDB,
} from '../types/finance';
import { formatCompetenciaLong, formatMoney } from '../utils/format';
import {
  downloadSafetySnapshotCsv,
  downloadSafetySnapshotJson,
} from '../utils/backupWorkbook';

interface BulkEditTransactionsModalProps {
  open: boolean;
  onClose: () => void;
  selectedTransactions: FinanceTransaction[];
  competencia: string;
  categories: CategoryConfig[];
  cards: CreditCardConfig[];
  hideValues: boolean;
  isCycleLocked: boolean;
  isMaster: boolean;
  onConfirm: (payload: BulkTransactionEditPayload) => void;
}

export function BulkEditTransactionsModal({
  open,
  onClose,
  selectedTransactions,
  competencia,
  categories,
  cards,
  hideValues,
  isCycleLocked,
  isMaster,
  onConfirm,
}: BulkEditTransactionsModalProps) {
  const [categoryValue, setCategoryValue] = useState<string>('__keep__');
  const [subcategoryValue, setSubcategoryValue] = useState<string>('__keep__');
  const [paymentValue, setPaymentValue] = useState<string>('__keep__');
  const [statusValue, setStatusValue] = useState<'__keep__' | 'aberto' | 'pago'>('__keep__');
  const [classificationValue, setClassificationValue] = useState<
    '__keep__' | 'saida' | 'nao_saida' | 'adiantamento_socio'
  >('__keep__');
  const [backupConfirmed, setBackupConfirmed] = useState(false);

  useEffect(() => {
    if (open) {
      setCategoryValue('__keep__');
      setSubcategoryValue('__keep__');
      setPaymentValue('__keep__');
      setStatusValue('__keep__');
      setClassificationValue('__keep__');
      setBackupConfirmed(false);
    }
  }, [open]);

  const activeCards = useMemo(() => cards.filter((c) => !c.archived), [cards]);

  const selectedCategoryObj = useMemo(
    () => categories.find((c) => c.name === categoryValue),
    [categories, categoryValue]
  );

  const availableSubcategories = useMemo(() => {
    if (selectedCategoryObj) return selectedCategoryObj.subcategories;
    const all = new Set<string>();
    for (const c of categories) {
      for (const s of c.subcategories) all.add(s);
    }
    return Array.from(all);
  }, [categories, selectedCategoryObj]);

  const totalAmount = useMemo(
    () =>
      Number(
        selectedTransactions.reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0).toFixed(2)
      ),
    [selectedTransactions]
  );

  if (!open) return null;

  const hasAnyChange =
    categoryValue !== '__keep__' ||
    subcategoryValue !== '__keep__' ||
    paymentValue !== '__keep__' ||
    statusValue !== '__keep__' ||
    classificationValue !== '__keep__';

  const canSubmit =
    isMaster &&
    !isCycleLocked &&
    selectedTransactions.length > 0 &&
    hasAnyChange &&
    backupConfirmed;

  const handleApply = () => {
    if (!canSubmit) return;
    const payload: BulkTransactionEditPayload = {};
    if (categoryValue !== '__keep__') {
      payload.category = categoryValue;
    }
    if (subcategoryValue !== '__keep__') {
      payload.subcategory = subcategoryValue;
    }
    if (paymentValue !== '__keep__') {
      if (paymentValue === 'FIXO::Boleto') {
        payload.paymentTarget = { kind: 'fixo', boletoPixType: 'Boleto' };
      } else if (paymentValue === 'FIXO::Pix') {
        payload.paymentTarget = { kind: 'fixo', boletoPixType: 'Pix' };
      } else if (paymentValue.startsWith('CARD::')) {
        payload.paymentTarget = {
          kind: 'cartao',
          cardName: paymentValue.slice('CARD::'.length),
        };
      }
    }
    if (statusValue !== '__keep__') {
      payload.status = statusValue;
    }
    if (classificationValue !== '__keep__') {
      payload.flowClassification = classificationValue;
    }
    onConfirm(payload);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Editar lançamentos em lote"
    >
      <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <Pencil className="w-4 h-4 text-[#0057B8] dark:text-[#60A5FA]" />
              <span>Editar em lote · {formatCompetenciaLong(competencia)}</span>
            </h3>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-1">
              <strong>{selectedTransactions.length}</strong> lançamento(s) selecionado(s) · Soma:{' '}
              <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                {formatMoney(totalAmount, hideValues)}
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isCycleLocked && (
          <div className="rounded-xl p-3 bg-[#FEF3C7] dark:bg-[#F59E0B]/15 border border-[#F59E0B]/40 flex items-start gap-2.5 text-xs text-[#92400E] dark:text-[#FCD34D]">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Ciclo com Status = Travado</p>
              <p className="mt-0.5">Reabra o ciclo no perfil Master para alterar.</p>
            </div>
          </div>
        )}

        {!isMaster && (
          <div className="rounded-xl p-3 bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#475569] dark:text-[#94A3B8]">
            Apenas o perfil <strong>Master</strong> pode executar edições em lote.
          </div>
        )}

        <div className="space-y-3">
          <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
            Altere apenas os campos desejados. Campos deixados em &quot;Manter atual&quot; não serão modificados.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] mb-1">
                Categoria
              </label>
              <select
                value={categoryValue}
                disabled={isCycleLocked || !isMaster}
                onChange={(e) => {
                  const next = e.target.value;
                  setCategoryValue(next);
                  if (next === '__keep__') {
                    setSubcategoryValue('__keep__');
                  } else {
                    const found = categories.find((c) => c.name === next);
                    if (found && found.subcategories.length > 0) {
                      setSubcategoryValue(found.subcategories[0]);
                    } else {
                      setSubcategoryValue('__keep__');
                    }
                  }
                }}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-50"
              >
                <option value="__keep__">— Manter atual —</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.name}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] mb-1">
                Subcategoria
              </label>
              <select
                value={subcategoryValue}
                disabled={isCycleLocked || !isMaster}
                onChange={(e) => setSubcategoryValue(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-50"
              >
                <option value="__keep__">— Manter atual —</option>
                {availableSubcategories.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] mb-1">
                Meio / Cartão
              </label>
              <select
                value={paymentValue}
                disabled={isCycleLocked || !isMaster}
                onChange={(e) => setPaymentValue(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-50"
              >
                <option value="__keep__">— Manter atual —</option>
                <optgroup label="Cartões de Crédito">
                  {activeCards.map((c) => (
                    <option key={c.id} value={`CARD::${c.name}`}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Boletos e Pix">
                  <option value="FIXO::Boleto">Boleto</option>
                  <option value="FIXO::Pix">Pix</option>
                </optgroup>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] mb-1">
                Status
              </label>
              <select
                value={statusValue}
                disabled={isCycleLocked || !isMaster}
                onChange={(e) =>
                  setStatusValue(e.target.value as '__keep__' | 'aberto' | 'pago')
                }
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-50"
              >
                <option value="__keep__">— Manter atual —</option>
                <option value="aberto">Em aberto</option>
                <option value="pago">Pago</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] mb-1">
              Classificação contábil
            </label>
            <select
              value={classificationValue}
              disabled={isCycleLocked || !isMaster}
              onChange={(e) =>
                setClassificationValue(
                  e.target.value as '__keep__' | 'saida' | 'nao_saida' | 'adiantamento_socio'
                )
              }
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-50"
            >
              <option value="__keep__">— Manter atual —</option>
              <option value="saida">Saídas (custo operacional do ciclo)</option>
              <option value="nao_saida">Não saída (informativo / fora do custo do mês)</option>
              <option value="adiantamento_socio">
                Adiantamento Sócio (desconta apenas dos 30% do Evandro, fora do custo operacional)
              </option>
            </select>
          </div>
        </div>

        <div className="rounded-xl p-3 bg-[#EFF6FF] dark:bg-[#1E3A5F]/35 border border-[#BFDBFE] dark:border-[#3B82F6]/35 space-y-2 text-[11px]">
          <div className="flex items-center gap-2 font-bold text-[#1E40AF] dark:text-[#93C5FD]">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Confirmação de snapshot na pasta Backups (obrigatório em lote)</span>
          </div>
          <label className="flex items-start gap-2 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer">
            <input
              type="checkbox"
              checked={backupConfirmed}
              onChange={(e) => setBackupConfirmed(e.target.checked)}
              className="mt-0.5 rounded accent-[#0057B8]"
            />
            <span>
              Confirmo o snapshot/backup na pasta <strong>Backups</strong> antes de aplicar esta edição em massa (registrada no Log de Auditoria).
            </span>
          </label>
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleApply}
            className="min-h-[42px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004696] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45"
          >
            <CheckSquare className="w-4 h-4" />
            <span>Aplicar em {selectedTransactions.length} item(ns)</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface BulkDeleteTransactionsModalProps {
  open: boolean;
  onClose: () => void;
  db: LocalFinanceDB;
  selectedTransactions: FinanceTransaction[];
  selectedTransfers?: InterTransferEntry[];
  competencia: string;
  filterLabel?: string;
  hideValues: boolean;
  isCycleLocked: boolean;
  isMaster: boolean;
  onConfirm: (
    scope: 'single' | 'future',
    options: { downloadJson: boolean; downloadCsv: boolean }
  ) => void;
}

export function BulkDeleteTransactionsModal({
  open,
  onClose,
  db,
  selectedTransactions,
  selectedTransfers = [],
  competencia,
  filterLabel,
  hideValues,
  isCycleLocked,
  isMaster,
  onConfirm,
}: BulkDeleteTransactionsModalProps) {
  const [scope, setScope] = useState<'single' | 'future'>('single');
  const [downloadJson, setDownloadJson] = useState<boolean>(true);
  const [downloadCsv, setDownloadCsv] = useState<boolean>(false);
  const [backupConfirmed, setBackupConfirmed] = useState<boolean>(false);

  const totalCount = selectedTransactions.length + selectedTransfers.length;

  useEffect(() => {
    if (open) {
      setScope('single');
      setDownloadJson(true);
      setDownloadCsv(false);
      setBackupConfirmed(false);
    }
  }, [open, totalCount, filterLabel]);

  const txSum = useMemo(
    () =>
      Number(
        selectedTransactions.reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0).toFixed(2)
      ),
    [selectedTransactions]
  );

  const transferSum = useMemo(
    () =>
      Number(
        selectedTransfers.reduce((acc, tr) => acc + (Number(tr.grossAmount) || 0), 0).toFixed(2)
      ),
    [selectedTransfers]
  );

  const totalValueAffected = Number((txSum + transferSum).toFixed(2));

  const hasLinkedFutureSeries = useMemo(
    () =>
      selectedTransactions.some(
        (tx) =>
          (tx.totalInstallments || 1) > 1 ||
          tx.isRecurring ||
          Boolean(tx.recurringRuleId)
      ),
    [selectedTransactions]
  );

  if (!open) return null;

  const canConfirm = isMaster && !isCycleLocked && totalCount > 0 && backupConfirmed;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Excluir lançamentos em lote"
    >
      <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#B91C1C]/12 dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#F87171] flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                Excluir em lote · {formatCompetenciaLong(competencia)}
              </h3>
              {filterLabel && (
                <p className="text-[11px] font-semibold text-[#B45309] dark:text-[#FCD34D] mt-0.5">
                  Escopo: {filterLabel}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isCycleLocked && (
          <div className="rounded-xl p-3 bg-[#FEF3C7] dark:bg-[#F59E0B]/15 border border-[#F59E0B]/40 flex items-start gap-2.5 text-xs text-[#92400E] dark:text-[#FCD34D]">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Ciclo com Status = Travado</p>
              <p className="mt-0.5">Reabra o ciclo no perfil Master para alterar.</p>
            </div>
          </div>
        )}

        {/* Exact count & total R$ summary */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl p-3 bg-[#FEF2F2] dark:bg-[#EF4444]/10 border border-[#FECACA] dark:border-[#EF4444]/30">
            <p className="text-[11px] font-bold text-[#991B1B] dark:text-[#FCA5A5]">
              Itens a excluir
            </p>
            <p className="text-lg font-extrabold num-value text-[#B91C1C] dark:text-[#F87171] mt-0.5">
              {totalCount} {totalCount === 1 ? 'item' : 'itens'}
            </p>
            {selectedTransfers.length > 0 && selectedTransactions.length > 0 && (
              <p className="text-[10px] text-[#991B1B] dark:text-[#FCA5A5] mt-0.5">
                {selectedTransactions.length} saída(s) + {selectedTransfers.length} entrada(s)
              </p>
            )}
          </div>
          <div className="rounded-xl p-3 bg-[#FEF2F2] dark:bg-[#EF4444]/10 border border-[#FECACA] dark:border-[#EF4444]/30">
            <p className="text-[11px] font-bold text-[#991B1B] dark:text-[#FCA5A5]">
              Soma total afetada
            </p>
            <p className="text-lg font-extrabold num-value text-[#B91C1C] dark:text-[#F87171] mt-0.5">
              {formatMoney(totalValueAffected, hideValues)}
            </p>
            <p className="text-[10px] text-[#991B1B] dark:text-[#FCA5A5] mt-0.5">
              Movidos para a Lixeira (recuperáveis)
            </p>
          </div>
        </div>

        {/* Scope option: Apenas este mês vs. Incluir projeções futuras */}
        <div className="rounded-xl p-3.5 bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-2">
          <p className="text-xs font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
            Escopo da exclusão em lote
            {hasLinkedFutureSeries ? ' (há parcelas k/N ou recorrentes na seleção)' : ''}
          </p>
          <label className="flex items-start gap-2.5 cursor-pointer text-xs text-[#0F172A] dark:text-[#F8FAFC]">
            <input
              type="radio"
              name="bulk-delete-scope"
              checked={scope === 'single'}
              disabled={isCycleLocked || !isMaster}
              onChange={() => setScope('single')}
              className="mt-0.5"
            />
            <span>
              <strong>Apenas este mês ({competencia})</strong>
              <span className="block text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Mantém parcelas e recorrências dos próximos meses intactas.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2.5 cursor-pointer text-xs text-[#0F172A] dark:text-[#F8FAFC]">
            <input
              type="radio"
              name="bulk-delete-scope"
              checked={scope === 'future'}
              disabled={isCycleLocked || !isMaster}
              onChange={() => setScope('future')}
              className="mt-0.5"
            />
            <span>
              <strong>Incluir projeções futuras</strong>
              <span className="block text-[11px] text-[#475569] dark:text-[#94A3B8]">
                Remove parcelas k/N futuras e recorrentes a partir de {competencia} apenas em ciclos abertos (nunca altera ciclos Travado).
              </span>
            </span>
          </label>
        </div>

        {/* Automatic backup JSON / CSV before mass delete */}
        <div className="rounded-xl p-3.5 bg-[#EFF6FF] dark:bg-[#1E3A8A]/15 border border-[#BFDBFE] dark:border-[#3B82F6]/30 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-extrabold text-[#1E3A8A] dark:text-[#93C5FD] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Backup automático de segurança antes da exclusão</span>
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer">
            <input
              type="checkbox"
              checked={downloadJson}
              onChange={(e) => setDownloadJson(e.target.checked)}
              className="rounded border-[#94A3B8]"
            />
            <span>Baixar snapshot completo em <strong>JSON</strong> ao confirmar</span>
          </label>
          <label className="flex items-center gap-2 text-xs text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer">
            <input
              type="checkbox"
              checked={downloadCsv}
              onChange={(e) => setDownloadCsv(e.target.checked)}
              className="rounded border-[#94A3B8]"
            />
            <span>Baixar planilha de saídas em <strong>CSV</strong> ao confirmar</span>
          </label>
          <label className="flex items-start gap-2 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer pt-1 border-t border-[#BFDBFE]/60 dark:border-[#3B82F6]/25">
            <input
              type="checkbox"
              checked={backupConfirmed}
              onChange={(e) => setBackupConfirmed(e.target.checked)}
              className="mt-0.5 rounded accent-[#0057B8]"
            />
            <span>
              Confirmo que gerei ou baixarei o snapshot/backup na pasta <strong>Backups</strong> antes de excluir em lote.
            </span>
          </label>
          <div className="flex flex-wrap gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => {
                downloadSafetySnapshotJson(db, `Backups-pre-exclusao-${competencia}`);
                setBackupConfirmed(true);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#BFDBFE] dark:border-[#3B82F6]/40 text-[11px] font-bold text-[#0057B8] dark:text-[#93C5FD] inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar JSON (Backups)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                downloadSafetySnapshotCsv(db, `Backups-pre-exclusao-${competencia}`);
                setBackupConfirmed(true);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#BFDBFE] dark:border-[#3B82F6]/40 text-[11px] font-bold text-[#0057B8] dark:text-[#93C5FD] inline-flex items-center gap-1"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Baixar CSV (Backups)</span>
            </button>
          </div>
        </div>

        {/* Protection & Audit notice */}
        <div className="rounded-xl p-2.5 bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] flex items-start gap-2 text-[11px] text-[#475569] dark:text-[#94A3B8]">
          <AlertTriangle className="w-4 h-4 text-[#B45309] dark:text-[#F59E0B] shrink-0 mt-0.5" />
          <span>
            <strong>Proteção ativa:</strong> ciclos com <strong>Status = Travado</strong> e o consolidado{' '}
            <strong>Historico_Fechamento</strong> nunca são apagados. Esta ação será registrada no{' '}
            <strong>Log de Auditoria</strong> (usuário, ciclo, quantidade, valor e data/hora).
          </span>
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => {
              onConfirm(scope, { downloadJson, downloadCsv });
              onClose();
            }}
            className="min-h-[42px] px-4 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45"
          >
            <Trash2 className="w-4 h-4" />
            <span>Excluir {totalCount} item(ns)</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface BulkMarkPaidConfirmModalProps {
  open: boolean;
  onClose: () => void;
  db: LocalFinanceDB;
  selectedTransactions: FinanceTransaction[];
  competencia: string;
  hideValues: boolean;
  isCycleLocked: boolean;
  isMaster: boolean;
  onConfirm: (options: { downloadJson: boolean; downloadCsv: boolean }) => void;
}

export function BulkMarkPaidConfirmModal({
  open,
  onClose,
  db,
  selectedTransactions,
  competencia,
  hideValues,
  isCycleLocked,
  isMaster,
  onConfirm,
}: BulkMarkPaidConfirmModalProps) {
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [downloadJson, setDownloadJson] = useState(true);
  const [downloadCsv, setDownloadCsv] = useState(false);

  const unpaidTxs = useMemo(
    () => selectedTransactions.filter((t) => !t.checked && !t.linkedInvoiceId),
    [selectedTransactions]
  );

  const unpaidSum = useMemo(
    () => Number(unpaidTxs.reduce((acc, t) => acc + (Number(t.amount) || 0), 0).toFixed(2)),
    [unpaidTxs]
  );

  useEffect(() => {
    if (open) {
      setBackupConfirmed(false);
      setDownloadJson(true);
      setDownloadCsv(false);
    }
  }, [open]);

  if (!open) return null;

  const canConfirm = isMaster && !isCycleLocked && unpaidTxs.length > 0 && backupConfirmed;

  return (
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Marcar selecionados como Pago"
    >
      <div className="bg-white dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#2A384C] rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#047857] dark:text-[#34D399]" />
              <span>Marcar selecionados como Pago · {formatCompetenciaLong(competencia)}</span>
            </h3>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-1">
              <strong>{unpaidTxs.length}</strong> item(ns) em aberto · Soma:{' '}
              <strong className="num-value text-[#047857] dark:text-[#34D399]">
                {formatMoney(unpaidSum, hideValues)}
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#2A384C]"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isCycleLocked && (
          <div className="rounded-xl p-3 bg-[#FEF3C7] dark:bg-[#F59E0B]/15 border border-[#F59E0B]/40 flex items-start gap-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Ciclo com Status = Travado — reabra no Fechamento para alterar.</span>
          </div>
        )}

        <div className="rounded-xl p-3.5 bg-[#EFF6FF] dark:bg-[#1E3A5F]/35 border border-[#BFDBFE] dark:border-[#3B82F6]/35 space-y-2.5">
          <p className="text-xs font-extrabold text-[#1E40AF] dark:text-[#93C5FD] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Snapshot obrigatório na pasta Backups antes da baixa em massa</span>
          </p>
          <label className="flex items-start gap-2 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer">
            <input
              type="checkbox"
              checked={backupConfirmed}
              onChange={(e) => setBackupConfirmed(e.target.checked)}
              className="mt-0.5 rounded accent-[#0057B8]"
            />
            <span>
              Confirmo o snapshot/backup na pasta <strong>Backups</strong> antes de marcar {unpaidTxs.length} item(ns) como Pago.
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#334155] dark:text-[#CBD5E1]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={downloadJson}
                onChange={(e) => setDownloadJson(e.target.checked)}
                className="rounded accent-[#0057B8]"
              />
              <span>Baixar JSON</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={downloadCsv}
                onChange={(e) => setDownloadCsv(e.target.checked)}
                className="rounded accent-[#0057B8]"
              />
              <span>Baixar CSV</span>
            </label>
            <button
              type="button"
              onClick={() => {
                downloadSafetySnapshotJson(db, `Backups-pre-baixa-${competencia}`);
                setBackupConfirmed(true);
              }}
              className="ml-auto px-2.5 py-1 rounded-lg bg-white dark:bg-[#1E293B] border border-[#BFDBFE] dark:border-[#3B82F6]/40 text-[11px] font-bold text-[#0057B8] dark:text-[#93C5FD] inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Salvar JSON agora</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#2A384C] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => {
              if (downloadJson) {
                downloadSafetySnapshotJson(db, `Backups-pre-baixa-${competencia}`);
              }
              if (downloadCsv) {
                downloadSafetySnapshotCsv(db, `Backups-pre-baixa-${competencia}`);
              }
              onConfirm({ downloadJson, downloadCsv });
              onClose();
            }}
            className="min-h-[40px] px-4 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Confirmar baixa ({unpaidTxs.length})</span>
          </button>
        </div>
      </div>
    </div>
  );
}

