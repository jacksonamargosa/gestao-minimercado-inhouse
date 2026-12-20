import { useState } from 'react';
import {
  AlertTriangle,
  CloudUpload,
  Download,
  HardDriveDownload,
  KeyRound,
  Loader2,
  RefreshCw,
  Scale,
  X,
} from 'lucide-react';
import type { LocalFinanceDB, SheetComparisonReport } from '../types/finance';
import { SPREADSHEET_NAME } from '../services/googleSheetsSync';
import { formatMoney } from '../utils/format';

interface SyncConfirmModalProps {
  open: boolean;
  db: LocalFinanceDB;
  hideValues: boolean;
  isSyncing: boolean;
  isGoogleTokenValid?: boolean;
  isRefreshingToken?: boolean;
  onClose: () => void;
  onReauthorizeGoogle?: () => void;
  onOneClickBackup?: () => void;
  onConfirmPull: () => void;
  onConfirmBidirectionalPush: () => void;
  onCompareWithSheets: () => Promise<{ report?: SheetComparisonReport; error?: string }>;
}

export function SyncConfirmModal({
  open,
  db,
  hideValues,
  isSyncing,
  isGoogleTokenValid = true,
  isRefreshingToken = false,
  onClose,
  onReauthorizeGoogle,
  onOneClickBackup,
  onConfirmPull,
  onConfirmBidirectionalPush,
  onCompareWithSheets,
}: SyncConfirmModalProps) {
  const [isComparing, setIsComparing] = useState(false);
  const [compareReport, setCompareReport] = useState<SheetComparisonReport | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);

  if (!open) return null;

  const closingCount = Object.keys(db.monthlyClosings).length;
  const txCount = db.transactions.length;
  const trashCount = db.trash.length;
  const pendingCount = db.pendingSyncQueue?.length || 0;

  const handleCompare = async () => {
    setIsComparing(true);
    setCompareError(null);
    try {
      const { report, error } = await onCompareWithSheets();
      if (error) setCompareError(error);
      else if (report) setCompareReport(report);
    } finally {
      setIsComparing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-modal-title"
    >
      <div className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#3B82F6] flex items-center justify-center shrink-0">
              <RefreshCw className="w-5 h-5" />
            </div>
            <div>
              <h3
                id="sync-modal-title"
                className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
              >
                Sincronizar Google Sheets
              </h3>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                {db.sheetsMeta.spreadsheetName || SPREADSHEET_NAME}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSyncing}
            className="p-2 rounded-xl text-[#475569] dark:text-[#94A3B8]"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Silent background token renewal notice */}
        {isRefreshingToken && (
          <div className="p-3 rounded-xl bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 border border-[#0057B8]/25 dark:border-[#3B82F6]/30 flex items-center gap-2.5 text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6]">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>Renovando sessão Google em segundo plano...</span>
          </div>
        )}

        {/* Expired session 1-click reauth + safe local backup */}
        {!isRefreshingToken && !isGoogleTokenValid && (
          <div className="p-3.5 rounded-xl bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/12 border border-[#B45309]/35 dark:border-[#F59E0B]/35 space-y-2.5 text-xs">
            <div className="flex items-start gap-2 text-[#92400E] dark:text-[#FCD34D]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-bold">Sessão Google precisa ser reautorizada</p>
                <p className="opacity-90">
                  Seus lançamentos locais{pendingCount > 0 ? ` (${pendingCount} na fila)` : ''}{' '}
                  continuam salvos no dispositivo. Reautorize em 1 clique ou baixe o backup JSON.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onReauthorizeGoogle && (
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={onReauthorizeGoogle}
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#B45309] hover:bg-[#92400E] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Reautorizar em 1 clique</span>
                </button>
              )}
              {onOneClickBackup && (
                <button
                  type="button"
                  onClick={onOneClickBackup}
                  className="min-h-[38px] px-3 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />
                  <span>Backup em 1 clique</span>
                </button>
              )}
            </div>
          </div>
        )}

        <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-2 text-xs text-[#475569] dark:text-[#94A3B8]">
          <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            Confirme a atualização das 4 abas da planilha:
          </p>
          <ul className="space-y-1 num-value">
            <li>• Lancamentos_Contas: {txCount} registro(s)</li>
            <li>• Fechamento_Mensal: {closingCount} fechamento(s)</li>
            <li>• Config_Usuarios: {db.authorizedUsers.length} usuário(s) + cartões, fixos e Zeu</li>
            <li>• Lixeira: {trashCount} item(ns) excluído(s)</li>
          </ul>
        </div>

        {compareError && (
          <div className="p-3 rounded-xl bg-[#B91C1C]/10 border border-[#B91C1C]/30 text-xs font-medium text-[#B91C1C] dark:text-[#EF4444]">
            {compareError}
          </div>
        )}

        {compareReport && (
          <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#047857]/35 dark:border-[#10B981]/35 space-y-2 text-xs num-value">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Confronto App × Planilha
              </span>
              <span className="text-[11px] font-semibold text-[#047857] dark:text-[#10B981]">
                Somente leitura
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                  App ({compareReport.appTxCount} lanç.)
                </p>
                <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(compareReport.appTxTotal, hideValues)}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                  Planilha ({compareReport.sheetTxCount} lanç.)
                </p>
                <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatMoney(compareReport.sheetTxTotal, hideValues)}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
              Só no App: <strong>{compareReport.onlyInAppCount}</strong> · Só na Planilha:{' '}
              <strong>{compareReport.onlyInSheetCount}</strong>
              {compareReport.duplicateInAppCount > 0 && (
                <span className="text-[#B91C1C] dark:text-[#EF4444]">
                  {' '}
                  · Duplicidades: {compareReport.duplicateInAppCount}
                </span>
              )}
            </p>
            <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
              Tolerância ativa:{' '}
              <strong>±{formatMoney(compareReport.toleranceBRL ?? 0.05, hideValues)}</strong>
              {(compareReport.absorbedRoundingCount ?? 0) > 0 && (
                <span className="text-[#047857] dark:text-[#10B981] font-semibold">
                  {' '}
                  · {compareReport.absorbedRoundingCount} arredondamento(s) absorvido(s)
                </span>
              )}
            </p>
          </div>
        )}

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={isSyncing || isRefreshingToken}
            onClick={onConfirmBidirectionalPush}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors disabled:opacity-60"
          >
            {isSyncing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CloudUpload className="w-4 h-4" />
            )}
            <span>Confirmar envio e sincronização bidirecional</span>
          </button>

          <button
            type="button"
            disabled={isSyncing || isRefreshingToken}
            onClick={onConfirmPull}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#047857] dark:border-[#10B981] text-[#047857] dark:text-[#10B981] text-sm font-semibold hover:bg-[#047857]/8 transition-colors disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            <span>Importar da Planilha (puxar dados)</span>
          </button>

          <button
            type="button"
            disabled={isSyncing || isComparing || isRefreshingToken}
            onClick={() => void handleCompare()}
            className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-[#0F172A] dark:text-[#F8FAFC] text-xs sm:text-sm font-semibold hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors disabled:opacity-60"
          >
            {isComparing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Scale className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
            )}
            <span>{isComparing ? 'Confrontando...' : 'Confrontar App × Planilha'}</span>
          </button>

          {onOneClickBackup && isGoogleTokenValid && (
            <button
              type="button"
              onClick={onOneClickBackup}
              className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-[#047857]/35 dark:border-[#10B981]/35 text-[#047857] dark:text-[#10B981] text-xs font-semibold hover:bg-[#047857]/8 transition-colors"
            >
              <HardDriveDownload className="w-4 h-4" />
              <span>Backup em 1 clique (JSON)</span>
            </button>
          )}

          <button
            type="button"
            disabled={isSyncing}
            onClick={onClose}
            className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
