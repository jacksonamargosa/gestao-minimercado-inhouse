import * as XLSX from 'xlsx';
import type {
  FinanceTransaction,
  LocalFinanceDB,
  ParsedInvoiceItem,
} from '../types/finance';
import {
  computeInterCashSummary,
  computeMonthTotals,
  computePartnership7030Split,
  computeZeuRecoverySplit,
  getAllCards,
  getCardCycle,
  getTransactionAntiDuplicateKey,
  getTransactionCategory,
  isCycleLocked,
} from '../storage/localDb';
import { clampDateInCompetencia, formatISOToBR } from './format';
import { APP_BUILD_TIME_BR, APP_VERSION } from './appVersion';

/**
 * 4 fixed structured tabs with Ciclo (AAAA-MM) for backup & historical audit:
 * 1. Historico_Fechamento
 * 2. Lancamentos_Saidas
 * 3. Lancamentos_Entradas
 * 4. Config_Cartoes_Backup
 */
export const STRUCTURED_BACKUP_TABS = {
  HISTORICO_FECHAMENTO: 'Historico_Fechamento',
  LANCAMENTOS_SAIDAS: 'Lancamentos_Saidas',
  LANCAMENTOS_ENTRADAS: 'Lancamentos_Entradas',
  CONFIG_CARTOES_BACKUP: 'Config_Cartoes_Backup',
} as const;

export const HISTORICO_FECHAMENTO_HEADERS = [
  'Ciclo',
  'Data_Fechamento',
  'Status',
  'Venda_Bruta_Ref_Mes_Ant',
  'Retencao_Shoppbud_Pct',
  'Entrada_Shoppbud_Inter',
  'Entrada_PagBank_Inter',
  'Entrada_Zeu_Confirmada',
  'Total_Entradas_Inter',
  'Total_Compromissos',
  'Pago_No_Ciclo',
  'Pendente_No_Ciclo',
  'Liquido_Total',
  'Retido_Loja_70',
  'Repasse_Evandro_30',
  'Adiantamentos_Evandro',
  'Sem_Distribuicao_Deficit',
  'Observacoes',
  'Retirada_Investimento_Crystian',
];

export const LANCAMENTOS_SAIDAS_HEADERS = [
  'ID_Unico',
  'Ciclo',
  'Data_Compra',
  'Vencimento_Fatura',
  'Forma_Pagamento',
  'Descricao',
  'Categoria',
  'Parcela',
  'ID_Serie',
  'Valor_RS',
  'Tipo',
  'Status',
  'Origem',
  'Chave_AntiDuplicidade',
  'Importado_Em',
];

export const LANCAMENTOS_ENTRADAS_HEADERS = [
  'ID_Unico',
  'Ciclo',
  'Data_Entrada',
  'Origem',
  'Descricao_Ref',
  'Valor_Bruto',
  'Rateio_Zeu_50',
  'Rateio_Zeu_20',
  'Rateio_Zeu_30',
  'Valor_Liquido_Inter',
  'Status',
  'Ajuste_Manual_Motivo',
];

export const CONFIG_CARTOES_BACKUP_HEADERS = [
  'Secao',
  'Chave',
  'Valor_1',
  'Valor_2',
  'Valor_3',
  'Valor_4',
  'Registrado_Em',
];

function mapTransferOriginLabel(origin: string): string {
  if (origin === 'PWA InHouse -> Inter') return 'PWA InHouse';
  if (origin === 'Shoppbud -> Inter') return 'Shoppbud';
  if (origin === 'PagBank -> Inter') return 'PagBank';
  if (origin === 'Zeu -> Inter') return 'Zeu';
  return origin;
}

function mapTxOrigemLabel(tx: FinanceTransaction): string {
  if (tx.importOrigin) return tx.importOrigin;
  if (tx.isRecurring || tx.source === 'recurring') return 'Recorrente';
  if (tx.source === 'import') return 'PDF';
  return 'Manual';
}

function mapTxTipoLabel(tx: FinanceTransaction): string {
  if (tx.statementType) return tx.statementType;
  if (tx.amount < 0) return 'Credito/Pagamento';
  return 'Debito';
}

export interface StructuredBackupTabsData {
  historicoFechamento: (string | number)[][];
  lancamentosSaidas: (string | number)[][];
  lancamentosEntradas: (string | number)[][];
  configCartoesBackup: (string | number)[][];
}

export function buildStructuredBackupTabsData(db: LocalFinanceDB): StructuredBackupTabsData {
  // Collect all known YYYY-MM cycles across historicoFechamento, closings, checkpoints, transfers, and transactions
  const cycleSet = new Set<string>();
  Object.keys(db.historicoFechamento || {}).forEach((c) => /^\d{4}-\d{2}$/.test(c) && cycleSet.add(c));
  Object.keys(db.monthlyClosings || {}).forEach((c) => /^\d{4}-\d{2}$/.test(c) && cycleSet.add(c));
  (db.checkpoints || []).forEach((cp) => /^\d{4}-\d{2}$/.test(cp.competencia) && cycleSet.add(cp.competencia));
  (db.interTransfers || []).forEach((t) => /^\d{4}-\d{2}$/.test(t.competencia) && cycleSet.add(t.competencia));
  (db.transactions || []).forEach((tx) => /^\d{4}-\d{2}$/.test(tx.competencia) && cycleSet.add(tx.competencia));

  const sortedCycles = Array.from(cycleSet).sort((a, b) => b.localeCompare(a));

  // 1. Historico_Fechamento
  const historicoRows: (string | number)[][] = [HISTORICO_FECHAMENTO_HEADERS];
  for (const ciclo of sortedCycles) {
    const histRec = db.historicoFechamento?.[ciclo];
    const hasDetailedSaidas = (db.transactions || []).some(
      (tx) => tx.competencia === ciclo && !tx.id.startsWith('REC_')
    );
    const hasDetailedEntradas = (db.interTransfers || []).some((t) => t.competencia === ciclo);
    const rec = db.monthlyClosings?.[ciclo];

    // Preserve historical consolidated record intact when no individual entries exist or manually edited in Full History
    if (
      histRec &&
      (histRec.source === 'manual_history_edit' || (!hasDetailedSaidas && !hasDetailedEntradas))
    ) {
      const split7030 = computePartnership7030Split(ciclo, histRec.liquidoTotal);
      const retido70 =
        split7030.isPartnership && histRec.liquidoTotal > 0
          ? histRec.source === 'manual_history_edit'
            ? split7030.retidoLoja70
            : histRec.retidoLoja70 > 0 || histRec.repasseEvandro30 > 0
              ? histRec.retidoLoja70
              : split7030.retidoLoja70
          : 0;
      const repasse30 =
        split7030.isPartnership && histRec.liquidoTotal > 0
          ? histRec.source === 'manual_history_edit'
            ? split7030.repasseEvandro30
            : histRec.retidoLoja70 > 0 || histRec.repasseEvandro30 > 0
              ? histRec.repasseEvandro30
              : split7030.repasseEvandro30
          : 0;
      historicoRows.push([
        ciclo,
        histRec.dataFechamento || (rec?.closedAt ? rec.closedAt.slice(0, 10) : ''),
        histRec.status || (isCycleLocked(db, ciclo) ? 'Travado' : 'Aberto'),
        Number(histRec.vendaBrutaRefMesAnt.toFixed(2)),
        Number(histRec.retencaoShoppbudPct.toFixed(2)),
        Number(histRec.entradaShoppbudInter.toFixed(2)),
        Number(histRec.entradaPagBankInter.toFixed(2)),
        Number(histRec.entradaZeuConfirmada.toFixed(2)),
        Number(histRec.totalEntradasInter.toFixed(2)),
        Number(histRec.totalCompromissos.toFixed(2)),
        Number(histRec.pagoNoCiclo.toFixed(2)),
        Number(histRec.pendenteNoCiclo.toFixed(2)),
        Number(histRec.liquidoTotal.toFixed(2)),
        Number(retido70.toFixed(2)),
        Number(repasse30.toFixed(2)),
        Number(histRec.adiantamentosEvandro.toFixed(2)),
        histRec.liquidoTotal <= 0 ? 'Sim' : 'Nao',
        histRec.observacoes || rec?.notes || '',
        Number(Math.max(0, histRec.retiradaInvestimentoCrystian || 0).toFixed(2)),
      ]);
      continue;
    }

    const inter = computeInterCashSummary(db, ciclo);
    const totals = computeMonthTotals(db, ciclo);
    const locked = isCycleLocked(db, ciclo);

    const grossSales = Number((rec?.grossSales ?? inter.grossSalesShoppbud ?? 0).toFixed(2));
    const retentionPct = Number((rec?.franchiseCostPct ?? inter.shoppbudRetentionPct ?? 0).toFixed(2));
    const shoppbudIn = Number(
      (rec?.interShoppbudTotal ?? rec?.shoppbudAvailable ?? inter.shoppbudToInter ?? 0).toFixed(2)
    );
    const pagbankIn = Number(
      (rec?.interPagBankTotal ?? rec?.pagbankBalance ?? inter.pagbankToInter ?? 0).toFixed(2)
    );
    const pwaIn = Number((rec?.interPwaInhouseTotal ?? inter.pwaInhouseToInter ?? 0).toFixed(2));
    const zeuConfirmed = Number((rec?.interZeuGrossTotal ?? inter.zeuGrossToInter ?? 0).toFixed(2));
    const zeuSplit = computeZeuRecoverySplit(rec?.totalRecoveredByZeu ?? zeuConfirmed);
    const totalEntradasInter = Number(
      (pwaIn + shoppbudIn + pagbankIn + zeuSplit.restock50 + zeuSplit.surplus30).toFixed(2)
    );
    const totalCompromissos = totals.totalContasPagar;
    const pagoNoCiclo = totals.totalPago;
    const pendenteNoCiclo = totals.faltaPagar;
    const liquidoTotal =
      rec?.netProfit !== undefined
        ? Number(rec.netProfit.toFixed(2))
        : Number((totalEntradasInter - totalCompromissos).toFixed(2));
    const isDeficit = liquidoTotal <= 0;
    const rule7030 = computePartnership7030Split(ciclo, liquidoTotal);
    const retido70 =
      !rule7030.isPartnership || isDeficit
        ? 0
        : Number((rec?.masterShare70 ?? rule7030.retidoLoja70).toFixed(2));
    const repasse30 =
      !rule7030.isPartnership || isDeficit
        ? 0
        : Number((rec?.evandroProLabore30 ?? rule7030.repasseEvandro30).toFixed(2));
    const adiantamentos = Number((rec?.evandroAdvances ?? 0).toFixed(2));

    const obsParts: string[] = [];
    if (pwaIn > 0) obsParts.push(`PWA InHouse: R$ ${pwaIn.toFixed(2)}`);
    if (rec?.zeuManualAdjustmentReason) obsParts.push(`Ajuste Zeu: ${rec.zeuManualAdjustmentReason}`);
    if (rec?.sheetDivergenceJustification) {
      obsParts.push(`Justif. divergência: ${rec.sheetDivergenceJustification}`);
    }
    if (rec?.notes) obsParts.push(rec.notes);

    historicoRows.push([
      ciclo,
      rec?.closedAt ? rec.closedAt.slice(0, 10) : '',
      locked ? 'Travado' : 'Aberto',
      grossSales,
      retentionPct,
      shoppbudIn,
      pagbankIn,
      zeuConfirmed,
      totalEntradasInter,
      totalCompromissos,
      pagoNoCiclo,
      pendenteNoCiclo,
      liquidoTotal,
      retido70,
      repasse30,
      adiantamentos,
      isDeficit ? 'Sim' : 'Nao',
      obsParts.join(' | '),
      Number(Math.max(0, histRec?.retiradaInvestimentoCrystian || 0).toFixed(2)),
    ]);
  }

  // 2. Lancamentos_Saidas
  const saidasRows: (string | number)[][] = [LANCAMENTOS_SAIDAS_HEADERS];
  const sortedTxs = [...(db.transactions || [])].sort(
    (a, b) => b.competencia.localeCompare(a.competencia) || b.purchaseDate.localeCompare(a.purchaseDate)
  );
  for (const tx of sortedTxs) {
    const formaPagamento =
      tx.kind === 'cartao' && tx.cardName
        ? tx.cardName
        : tx.paymentMethod === 'Débito'
          ? 'Débito Inter'
          : tx.paymentMethod;
    const cardCycle = tx.cardName ? getCardCycle(db, tx.cardName) : null;
    const vencimentoFatura =
      tx.invoiceDueDate ||
      tx.dueDate ||
      (cardCycle ? clampDateInCompetencia(tx.competencia, cardCycle.dueDay) : tx.purchaseDate);

    saidasRows.push([
      tx.id,
      tx.competencia,
      tx.purchaseDate,
      vencimentoFatura,
      formaPagamento,
      tx.description,
      getTransactionCategory(tx),
      `${tx.installmentNumber}/${tx.totalInstallments}`,
      tx.groupId,
      Number(tx.amount.toFixed(2)),
      mapTxTipoLabel(tx),
      tx.checked ? 'Pago' : 'Pendente',
      mapTxOrigemLabel(tx),
      getTransactionAntiDuplicateKey(tx),
      tx.importedAt || tx.checkedAt || '',
    ]);
  }

  // 3. Lancamentos_Entradas
  const entradasRows: (string | number)[][] = [LANCAMENTOS_ENTRADAS_HEADERS];
  const sortedTransfers = [...(db.interTransfers || [])].sort(
    (a, b) => b.competencia.localeCompare(a.competencia) || b.date.localeCompare(a.date)
  );
  for (const trf of sortedTransfers) {
    const isZeu = trf.origin === 'Zeu -> Inter';
    const isConfirmed = trf.status !== 'pendente';
    const split = isZeu && isConfirmed ? computeZeuRecoverySplit(trf.grossAmount) : null;
    const liquidoInter = isConfirmed
      ? isZeu && split
        ? Number((split.restock50 + split.surplus30).toFixed(2))
        : Number(trf.grossAmount.toFixed(2))
      : 0;
    const closingForCycle = db.monthlyClosings?.[trf.competencia];

    entradasRows.push([
      trf.id,
      trf.competencia,
      trf.date,
      mapTransferOriginLabel(trf.origin),
      trf.note || `${trf.origin} (${trf.competencia})`,
      Number(trf.grossAmount.toFixed(2)),
      split ? split.restock50 : 0,
      split ? split.zeuCommission20 : 0,
      split ? split.surplus30 : 0,
      liquidoInter,
      isConfirmed ? 'Confirmado' : 'Pendente',
      isZeu && closingForCycle?.zeuManualAdjustmentReason
        ? closingForCycle.zeuManualAdjustmentReason
        : '',
    ]);
  }

  // 4. Config_Cartoes_Backup
  const configRows: (string | number)[][] = [CONFIG_CARTOES_BACKUP_HEADERS];
  const nowIso = new Date().toISOString();
  configRows.push([
    'SISTEMA',
    'App_Versao',
    APP_VERSION,
    APP_BUILD_TIME_BR,
    db.masterEmail,
    `Tolerância R$ ${(db.reconciliationToleranceBRL ?? 0.05).toFixed(2)}`,
    nowIso,
  ]);
  for (const card of getAllCards(db)) {
    configRows.push([
      'CARTAO',
      card.name,
      `Fecha dia ${card.closingDay}`,
      `Vence dia ${card.dueDay}`,
      `Limite R$ ${card.limit.toFixed(2)}`,
      card.archived ? 'Arquivado' : card.mode,
      nowIso,
    ]);
  }
  for (const [comp, lock] of Object.entries(db.lockedCycles || {})) {
    configRows.push(['CICLO_TRAVADO', comp, 'Travado', lock.lockedBy, '', '', lock.lockedAt]);
  }
  for (const entry of (db.auditLog || []).slice(0, 80)) {
    configRows.push([
      'LOG_AUDITORIA',
      entry.id,
      entry.action,
      entry.detail,
      entry.userEmail,
      '',
      entry.timestamp,
    ]);
  }

  return {
    historicoFechamento: historicoRows,
    lancamentosSaidas: saidasRows,
    lancamentosEntradas: entradasRows,
    configCartoesBackup: configRows,
  };
}

/**
 * Generates and downloads a dated 1-click Excel (.xlsx) backup snapshot
 * containing the 4 fixed structured tabs with Ciclo (AAAA-MM).
 */
export function downloadDatedExcelBackup(db: LocalFinanceDB): { filename: string } {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  const filename = `backup-inhouse-${yyyy}-${mm}-${dd}-${hh}${min}.xlsx`;

  const data = buildStructuredBackupTabsData(db);
  const wb = XLSX.utils.book_new();

  const appendTab = (name: string, rows: (string | number)[][]) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = (rows[0] || []).map((header) => ({
      wch: Math.max(14, String(header).length + 4),
    }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };

  appendTab(STRUCTURED_BACKUP_TABS.HISTORICO_FECHAMENTO, data.historicoFechamento);
  appendTab(STRUCTURED_BACKUP_TABS.LANCAMENTOS_SAIDAS, data.lancamentosSaidas);
  appendTab(STRUCTURED_BACKUP_TABS.LANCAMENTOS_ENTRADAS, data.lancamentosEntradas);
  appendTab(STRUCTURED_BACKUP_TABS.CONFIG_CARTOES_BACKUP, data.configCartoesBackup);

  XLSX.writeFile(wb, filename);
  return { filename };
}

function escapeCsvField(value: string | number): string {
  const str = String(value ?? '');
  if (/[;"\n\r,]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exports a clean single-table CSV per card with exact Portuguese columns:
 * Cartao, Vencimento_Fatura, Data, Descricao, Parcela, Valor_RS, Tipo
 * (No extra tabs or summary noise; re-importable cleanly).
 */
export function exportCleanCardInvoiceCSV(
  cardName: string,
  items: ParsedInvoiceItem[],
  fallbackDueDate?: string
): { filename: string } {
  const headers = [
    'Cartao',
    'Vencimento_Fatura',
    'Data',
    'Descricao',
    'Parcela',
    'Valor_RS',
    'Tipo',
  ];

  const mapTipo = (cat: ParsedInvoiceItem['category']): string => {
    if (cat === 'credito_pagamento') return 'Credito/Pagamento';
    if (cat === 'desconto') return 'Desconto';
    if (cat === 'saldo_anterior') return 'Saldo_Anterior';
    if (cat === 'tarifa_anuidade' || cat === 'encargo') return 'Encargo';
    return 'Debito';
  };

  const rows = [
    headers.join(';'),
    ...items.map((item) =>
      [
        item.cardName || cardName,
        item.dueDate || fallbackDueDate || `${item.invoiceCompetencia}-20`,
        formatISOToBR(item.purchaseDate),
        item.description,
        `${item.currentInstallment}/${item.totalInstallments}`,
        item.installmentAmount.toFixed(2).replace('.', ','),
        mapTipo(item.category),
      ]
        .map(escapeCsvField)
        .join(';')
    ),
  ];

  const slug = cardName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const comp = items[0]?.invoiceCompetencia || new Date().toISOString().slice(0, 7);
  const filename = `fatura-${slug || 'cartao'}-${comp}.csv`;

  const blob = new Blob([`\uFEFF${rows.join('\n')}`], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return { filename };
}

export const SAFETY_SNAPSHOT_STORAGE_KEY = 'inhouse_safety_snapshot_v1';

export interface SafetySnapshotMeta {
  createdAt: string;
  reason: string;
  transactionsCount: number;
  transfersCount: number;
  historicoCount: number;
}

/**
 * Captures a local safety snapshot before structural migrations or batch invoice imports.
 */
export function savePreRefactorSnapshotLocal(
  db: LocalFinanceDB,
  reason: string
): SafetySnapshotMeta {
  const meta: SafetySnapshotMeta = {
    createdAt: new Date().toISOString(),
    reason,
    transactionsCount: db.transactions?.length || 0,
    transfersCount: db.interTransfers?.length || 0,
    historicoCount: Object.keys(db.historicoFechamento || {}).length,
  };
  try {
    const payload = JSON.stringify({ meta, db });
    window.localStorage.setItem(SAFETY_SNAPSHOT_STORAGE_KEY, payload);
  } catch {
    // Storage quota fallback: still return metadata so audit log records the event
  }
  return meta;
}

export function getLatestSafetySnapshotMeta(): SafetySnapshotMeta | null {
  try {
    const raw = window.localStorage.getItem(SAFETY_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { meta?: SafetySnapshotMeta };
    return parsed?.meta || null;
  } catch {
    return null;
  }
}

export function downloadSafetySnapshotJson(
  db: LocalFinanceDB,
  label = 'snapshot-seguranca'
): { filename: string } {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const filename = `inhouse-${label}-${stamp}.json`;
  const payload = JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      appVersion: APP_VERSION,
      buildTime: APP_BUILD_TIME_BR,
      reason: label,
      db,
    },
    null,
    2
  );
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return { filename };
}

export function downloadSafetySnapshotCsv(
  db: LocalFinanceDB,
  label = 'snapshot-lancamentos'
): { filename: string } {
  const structured = buildStructuredBackupTabsData(db);
  const rows = [
    ...structured.lancamentosSaidas.map((row) =>
      row.map((cell) => escapeCsvField(String(cell ?? ''))).join(';')
    ),
  ];
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const filename = `inhouse-${label}-${stamp}.csv`;
  const blob = new Blob([`\uFEFF${rows.join('\n')}`], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return { filename };
}

