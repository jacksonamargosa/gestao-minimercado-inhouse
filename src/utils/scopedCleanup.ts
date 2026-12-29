import type {
  FinanceTransaction,
  InterTransferEntry,
  LocalFinanceDB,
  RevenueEntry,
  TrashItem,
} from '../types/finance';
import {
  appendAuditLog,
  enqueuePendingSync,
  isAvulsoPixBill,
  isCycleLocked,
  isPartnerAdvanceTransaction,
  isPicoleSeasonalTransaction,
  isRecurringMonthlySeriesBill,
} from '../storage/localDb';
import { generateId } from './format';
import { buildAuditCanonicalKey, isZeuLinkedComponent } from './duplicityAudit';
import {
  appendTombstonesRespectingLock,
  createTombstonesForTransactions,
  createTombstonesForTransfers,
} from './syncTombstones';

export type CleanupScopeId =
  | 'cartao_atacadao'
  | 'banco_inter'
  | 'cartao_evandro'
  | 'recorrentes'
  | 'avulsos_boleto_pix'
  | 'saidas'
  | 'entradas'
  | 'tudo_ciclo';

export interface CleanupScopeOption {
  id: CleanupScopeId;
  label: string;
  shortDescription: string;
  featuredCard: boolean;
}

export const CLEANUP_SCOPE_OPTIONS: CleanupScopeOption[] = [
  {
    id: 'cartao_atacadao',
    label: 'Cartão Atacadão',
    shortDescription: 'Somente compras/parcelas do Cartão Atacadão neste ciclo',
    featuredCard: true,
  },
  {
    id: 'banco_inter',
    label: 'Banco Inter',
    shortDescription: 'Somente compras/parcelas do Cartão Banco Inter neste ciclo',
    featuredCard: true,
  },
  {
    id: 'cartao_evandro',
    label: 'Cartão Evandro',
    shortDescription: 'Somente compras operacionais no Cartão Evandro (pró-labore preservado)',
    featuredCard: true,
  },
  {
    id: 'recorrentes',
    label: 'Recorrentes',
    shortDescription: 'Contas fixas/séries recorrentes do ciclo (exclui Picolé avulso e sócio)',
    featuredCard: false,
  },
  {
    id: 'avulsos_boleto_pix',
    label: 'Avulsos / Boleto / Pix',
    shortDescription: 'Compras avulsas/sazonais (ex.: Picolé), boletos e Pix operacionais',
    featuredCard: false,
  },
  {
    id: 'saidas',
    label: 'Saídas',
    shortDescription: 'Todos os lançamentos de saída do ciclo (cartões, fixos, avulsos)',
    featuredCard: false,
  },
  {
    id: 'entradas',
    label: 'Entradas',
    shortDescription: 'Transferências Inter e receitas manuais registradas neste ciclo',
    featuredCard: false,
  },
  {
    id: 'tudo_ciclo',
    label: 'Tudo do ciclo',
    shortDescription: 'Todas as Entradas e Saídas lançadas neste ciclo',
    featuredCard: false,
  },
];

export interface ScopedCleanupPreview {
  competencia: string;
  scope: CleanupScopeId;
  scopeLabel: string;
  cycleLocked: boolean;
  matchedTransactions: FinanceTransaction[];
  matchedTransfers: InterTransferEntry[];
  matchedRevenues: RevenueEntry[];
  totalItemsCount: number;
  totalAmountBRL: number;
  installmentProjectionCount: number;
  pixSettlementLinkCount: number;
  zeuLinkedCount: number;
  preservedEvandroProLaboreCount: number;
  preservedEvandroProLaboreBRL: number;
  warnings: string[];
}

function normalizeCardMatch(cardName?: string): string {
  return (cardName || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function isEvandroProLaboreOrAdvance(tx: FinanceTransaction): boolean {
  return (
    isPartnerAdvanceTransaction(tx) ||
    tx.evandroNatureza === 'pro_labore_evandro'
  );
}

function matchesCardScope(tx: FinanceTransaction, target: 'atacadao' | 'inter' | 'evandro'): boolean {
  const norm = normalizeCardMatch(tx.cardName);
  if (!norm) return false;
  if (target === 'atacadao') return norm.includes('atacadao');
  if (target === 'inter') return norm.includes('inter');
  // Cartão Evandro: ONLY operational card purchases — NEVER touch Evandro Pró-labore / Adiantamento Sócio
  if (isEvandroProLaboreOrAdvance(tx)) return false;
  return norm.includes('evandro');
}

export function computeScopedCleanupPreview(
  db: LocalFinanceDB,
  competencia: string,
  scope: CleanupScopeId
): ScopedCleanupPreview {
  const cycleLocked = isCycleLocked(db, competencia);
  const scopeMeta =
    CLEANUP_SCOPE_OPTIONS.find((opt) => opt.id === scope) || CLEANUP_SCOPE_OPTIONS[0];

  const cycleTxs = db.transactions.filter((tx) => tx.competencia === competencia);
  const cycleTransfers = db.interTransfers.filter((tr) => tr.competencia === competencia);
  const cycleRevenues = db.monthlyRevenues?.[competencia] || [];

  // Always compute Evandro Pró-labore / Adiantamento items in this cycle so we can confirm separation
  const evandroProLaboreTxs = cycleTxs.filter((tx) => isEvandroProLaboreOrAdvance(tx));

  let matchedTransactions: FinanceTransaction[] = [];
  let matchedTransfers: InterTransferEntry[] = [];
  let matchedRevenues: RevenueEntry[] = [];

  switch (scope) {
    case 'cartao_atacadao':
      matchedTransactions = cycleTxs.filter((tx) => matchesCardScope(tx, 'atacadao'));
      break;
    case 'banco_inter':
      matchedTransactions = cycleTxs.filter((tx) => matchesCardScope(tx, 'inter'));
      break;
    case 'cartao_evandro':
      matchedTransactions = cycleTxs.filter((tx) => matchesCardScope(tx, 'evandro'));
      break;
    case 'recorrentes':
      matchedTransactions = cycleTxs.filter(
        (tx) =>
          !isEvandroProLaboreOrAdvance(tx) &&
          !isPicoleSeasonalTransaction(tx) &&
          isRecurringMonthlySeriesBill(tx)
      );
      break;
    case 'avulsos_boleto_pix':
      matchedTransactions = cycleTxs.filter(
        (tx) =>
          !isEvandroProLaboreOrAdvance(tx) &&
          (isAvulsoPixBill(tx) || isPicoleSeasonalTransaction(tx))
      );
      break;
    case 'saidas':
      matchedTransactions = cycleTxs;
      break;
    case 'entradas':
      matchedTransfers = cycleTransfers;
      matchedRevenues = cycleRevenues;
      break;
    case 'tudo_ciclo':
      matchedTransactions = cycleTxs;
      matchedTransfers = cycleTransfers;
      matchedRevenues = cycleRevenues;
      break;
  }

  const matchedTxIds = new Set(matchedTransactions.map((t) => t.id));
  const preservedProLabore = evandroProLaboreTxs.filter((t) => !matchedTxIds.has(t.id));
  const preservedEvandroProLaboreCount = preservedProLabore.length;
  const preservedEvandroProLaboreBRL = Number(
    preservedProLabore.reduce((acc, t) => acc + Math.abs(Number(t.amount || 0)), 0).toFixed(2)
  );

  const txSum = matchedTransactions.reduce((acc, t) => acc + Number(t.amount || 0), 0);
  const trSum = matchedTransfers.reduce(
    (acc, tr) => acc + Number(tr.grossAmount ?? 0),
    0
  );
  const revSum = matchedRevenues.reduce((acc, r) => acc + Number(r.amount || 0), 0);
  const totalAmountBRL = Number((txSum + trSum + revSum).toFixed(2));
  const totalItemsCount =
    matchedTransactions.length + matchedTransfers.length + matchedRevenues.length;

  const installmentProjectionCount = matchedTransactions.filter(
    (tx) => (tx.totalInstallments || 1) > 1 || tx.projectedStatus === 'Previsto'
  ).length;

  const pixSettlementLinkCount = matchedTransactions.filter(
    (tx) =>
      Boolean(tx.linkedSettlementTxId) ||
      Boolean(tx.settledTransactionIds && tx.settledTransactionIds.length > 0) ||
      tx.evandroNatureza === 'liquidacao_pix_evandro' ||
      Boolean(tx.linkedInvoiceId) ||
      Boolean(tx.linkedToId)
  ).length;

  const zeuLinkedCount = matchedTransactions.filter((tx) => isZeuLinkedComponent(tx)).length;

  const warnings: string[] = [];
  if (installmentProjectionCount > 0) {
    warnings.push(
      `Contém ${installmentProjectionCount} parcela(s)/projeção(ões) k/N. Somente a fatia de ${competencia} será removida; parcelas em meses futuros permanecem intactas.`
    );
  }
  if (pixSettlementLinkCount > 0) {
    warnings.push(
      `Contém ${pixSettlementLinkCount} lançamento(s) com vínculo de liquidação Pix ou conciliação de fatura. Revise a conferência após a limpeza.`
    );
  }
  if (zeuLinkedCount > 0) {
    warnings.push(
      `Atenção: ${zeuLinkedCount} linha(s) vinculada(s) ao bloco Zeu (repasseZeuId — comissão 20% / fixo mensal) está(ão) neste escopo.`
    );
  }
  if (scope === 'cartao_evandro' && preservedEvandroProLaboreCount > 0) {
    warnings.push(
      `Proteção ativa: ${preservedEvandroProLaboreCount} registro(s) de Pró-labore / Adiantamento Evandro (R$ ${preservedEvandroProLaboreBRL
        .toFixed(2)
        .replace('.', ',')}) ficam intactos e separados.`
    );
  }

  return {
    competencia,
    scope,
    scopeLabel: scopeMeta.label,
    cycleLocked,
    matchedTransactions,
    matchedTransfers,
    matchedRevenues,
    totalItemsCount,
    totalAmountBRL,
    installmentProjectionCount,
    pixSettlementLinkCount,
    zeuLinkedCount,
    preservedEvandroProLaboreCount,
    preservedEvandroProLaboreBRL,
    warnings,
  };
}

export interface ExecuteScopedCleanupResult {
  ok: boolean;
  error?: string;
  nextDb: LocalFinanceDB;
  removedTransactionsCount: number;
  removedTransfersCount: number;
  removedRevenuesCount: number;
  tombstonesRecorded: number;
}

/**
 * Pure domain executor for scoped cleanup.
 * Enforces:
 * 1) Hard block when cycle is Travado (`isCycleLocked(db, competencia)`).
 * 2) Exact cycle code confirmation (`confirmCycleCode.trim() === competencia`).
 * 3) Optional Sheets deletion sync tombstones to prevent rehydration on next pull.
 */
export function applyScopedCleanupToDB(
  db: LocalFinanceDB,
  params: {
    competencia: string;
    scope: CleanupScopeId;
    confirmCycleCode: string;
    syncDeletionToSheets: boolean;
    actorEmail: string;
  }
): ExecuteScopedCleanupResult {
  const { competencia, scope, confirmCycleCode, syncDeletionToSheets, actorEmail } = params;

  if (isCycleLocked(db, competencia)) {
    return {
      ok: false,
      error: `Ciclo ${competencia} está Travado — limpeza seletiva bloqueada.`,
      nextDb: db,
      removedTransactionsCount: 0,
      removedTransfersCount: 0,
      removedRevenuesCount: 0,
      tombstonesRecorded: 0,
    };
  }

  if (confirmCycleCode.trim() !== competencia) {
    return {
      ok: false,
      error: `Confirmação inválida: digite exatamente "${competencia}" para liberar a limpeza.`,
      nextDb: db,
      removedTransactionsCount: 0,
      removedTransfersCount: 0,
      removedRevenuesCount: 0,
      tombstonesRecorded: 0,
    };
  }

  const preview = computeScopedCleanupPreview(db, competencia, scope);
  if (preview.totalItemsCount === 0) {
    return {
      ok: false,
      error: `Nenhum lançamento encontrado no escopo "${preview.scopeLabel}" em ${competencia}.`,
      nextDb: db,
      removedTransactionsCount: 0,
      removedTransfersCount: 0,
      removedRevenuesCount: 0,
      tombstonesRecorded: 0,
    };
  }

  const nowIso = new Date().toISOString();
  const removeTxIds = new Set(preview.matchedTransactions.map((t) => t.id));
  const removeTransferIds = new Set(preview.matchedTransfers.map((tr) => tr.id));
  const removeRevenueIds = new Set(preview.matchedRevenues.map((r) => r.id));

  const trashItems: TrashItem[] = preview.matchedTransactions.map((tx) => ({
    id: generateId('TRASH'),
    deletedAt: nowIso,
    deletedBy: actorEmail,
    original: tx,
  }));

  const nextMonthlyRevenues = { ...(db.monthlyRevenues || {}) };
  if (removeRevenueIds.size > 0 && nextMonthlyRevenues[competencia]) {
    nextMonthlyRevenues[competencia] = nextMonthlyRevenues[competencia].filter(
      (r) => !removeRevenueIds.has(r.id)
    );
  }

  let nextPendingDeletedTxIds = db.pendingDeletedTransactionIds || [];
  let nextPendingDeletedCanon = db.pendingDeletedCanonicalKeys || [];
  let nextPendingDeletedTrfIds = db.pendingDeletedTransferIds || [];
  let nextTombstones = db.tombstones || [];
  let tombstonesRecorded = 0;

  if (syncDeletionToSheets) {
    const txIdSet = new Set(nextPendingDeletedTxIds);
    const canonSet = new Set(nextPendingDeletedCanon);
    const trfIdSet = new Set(nextPendingDeletedTrfIds);

    for (const tx of preview.matchedTransactions) {
      txIdSet.add(tx.id);
      canonSet.add(buildAuditCanonicalKey(tx));
      tombstonesRecorded += 1;
    }
    for (const tr of preview.matchedTransfers) {
      trfIdSet.add(tr.id);
      tombstonesRecorded += 1;
    }

    nextPendingDeletedTxIds = Array.from(txIdSet).slice(-1500);
    nextPendingDeletedCanon = Array.from(canonSet).slice(-1500);
    nextPendingDeletedTrfIds = Array.from(trfIdSet).slice(-500);

    const createdTombstones = [
      ...createTombstonesForTransactions(preview.matchedTransactions, { deletedAt: nowIso }),
      ...createTombstonesForTransfers(preview.matchedTransfers, { deletedAt: nowIso }),
    ];
    nextTombstones = appendTombstonesRespectingLock(db, createdTombstones);
  }

  let nextDb: LocalFinanceDB = {
    ...db,
    transactions: db.transactions.filter((tx) => !removeTxIds.has(tx.id)),
    interTransfers: db.interTransfers.filter((tr) => !removeTransferIds.has(tr.id)),
    monthlyRevenues: nextMonthlyRevenues,
    trash: [...trashItems, ...db.trash].slice(0, 500),
    tombstones: nextTombstones,
    pendingDeletedTransactionIds: nextPendingDeletedTxIds,
    pendingDeletedCanonicalKeys: nextPendingDeletedCanon,
    pendingDeletedTransferIds: nextPendingDeletedTrfIds,
  };

  const syncModeLabel = syncDeletionToSheets
    ? 'Deleção registrada p/ sync Google Sheets (anti-reidratação)'
    : 'Apenas local (planilha preservada)';

  nextDb = appendAuditLog(
    nextDb,
    actorEmail,
    `Limpeza seletiva por escopo (${preview.scopeLabel})`,
    `Ciclo ${competencia} · ${preview.matchedTransactions.length} saída(s), ${preview.matchedTransfers.length} entrada(s) Inter, ${preview.matchedRevenues.length} receita(s) · Total R$ ${preview.totalAmountBRL.toFixed(2)} · ${syncModeLabel}`
  );

  if (syncDeletionToSheets) {
    nextDb = enqueuePendingSync(
      nextDb,
      'tx',
      `Limpeza seletiva ${competencia} (${preview.scopeLabel}): ${preview.totalItemsCount} item(ns) removido(s)`
    );
  }

  return {
    ok: true,
    nextDb,
    removedTransactionsCount: preview.matchedTransactions.length,
    removedTransfersCount: preview.matchedTransfers.length,
    removedRevenuesCount: preview.matchedRevenues.length,
    tombstonesRecorded,
  };
}
