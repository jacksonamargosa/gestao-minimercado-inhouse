import type {
  CycleSideBySideDiff,
  CycleTxDiffEntry,
  FinanceTransaction,
  LocalFinanceDB,
} from '../types/finance';
import {
  classifyTransactionFlow,
  getEffectiveTransactionsForCompetencia,
  getTransactionCanonicalKey,
  isCycleLocked,
  isInternalTransferMirrorTransaction,
  isPartnerAdvanceTransaction,
  isPicoleSeasonalTransaction,
} from '../storage/localDb';
import { normalizeMerchantNameForDuplicity } from './invoiceParser';
import { recognizeWholesaleMerchant } from './quickEntryEngine';
import { APP_BUILD_TIME_BR, APP_VERSION, SW_CACHE_VERSION } from './appVersion';
import { addMonthsToCompetencia } from './format';

export const CURRENT_SW_CACHE_NAME = SW_CACHE_VERSION;

export interface SuspectDuplicateItem {
  id: string;
  description: string;
  normalizedStore: string;
  canonicalKey: string;
  date: string;
  amount: number;
  installmentLabel: string;
  installmentNumber: number;
  totalInstallments: number;
  channel: string;
  originLabel: string;
  checked: boolean;
  isRecommendedKeep: boolean;
  keepReason?: string;
  tx: FinanceTransaction;
}

export interface SuspectDuplicateGroup {
  groupKey: string;
  competencia: string;
  normalizedStore: string;
  displayLabel: string;
  installmentLabel: string;
  dateSpanLabel: string;
  amountBRL: number;
  items: SuspectDuplicateItem[];
  recommendedKeepId: string;
  recommendedKeepReason: string;
  removeCandidateIds: string[];
  potentialExcessBRL: number;
  isPicoleGroup: boolean;
  isCardGroup: boolean;
  reasons: string[];
}

export interface DuplicityDryRunReport {
  competencia: string;
  cycleLocked: boolean;
  generatedAt: string;
  scannedCount: number;
  scannedTotalBRL: number;
  projectedPostCleanCount: number;
  projectedPostCleanTotalBRL: number;
  suspectGroupsCount: number;
  candidateDuplicateRowsCount: number;
  potentialExcessBRL: number;
  picoleGroupsCount: number;
  cardGroupsCount: number;
  snapshotHash: string;
  groups: SuspectDuplicateGroup[];
}

export interface SnapshotOriginInfo {
  appVersion: string;
  buildTimeBr: string;
  cacheVersion: string;
  originLabel: string;
  originTone: 'sheets' | 'local_pending' | 'offline_cache';
  lastSyncedAt: string | null;
  lastUpdatedAt: string | null;
  lastUpdatedTimeShort: string;
  lastUpdatedRelativeLabel: string;
  auditSealLabel: string;
  competencia: string;
  cycleTxCount: number;
  cycleOperationalTotalBRL: number;
  snapshotHash: string;
  pendingSyncCount: number;
}

function parseIsoDayMs(iso?: string): number | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  return Date.UTC(y, m - 1, d);
}

function daysApart(dateA?: string, dateB?: string): number {
  const msA = parseIsoDayMs(dateA);
  const msB = parseIsoDayMs(dateB);
  if (msA === null || msB === null) return 999;
  return Math.abs(Math.round((msA - msB) / 86_400_000));
}

function txEffectiveDate(tx: FinanceTransaction): string {
  return (tx.purchaseDate || tx.dueDate || `${tx.competencia}-01`).slice(0, 10);
}

export function formatTxOriginLabel(tx: FinanceTransaction): string {
  if (tx.origem === 'importado_fatura' || tx.origemLancamento === 'fatura_importada') {
    return 'fatura_importada';
  }
  if (tx.origem === 'voz') return 'voz';
  if (tx.origem === 'sms') return 'sms';
  if (tx.origem === 'foto') return 'foto/cupom';
  if (tx.origem === 'planilha') return 'planilha';
  if (tx.origem === 'operador_evandro') return 'manual (Evandro)';
  if (tx.source === 'import') return 'importado';
  if (tx.source === 'sheets') return 'sheets';
  if (tx.isRecurring || tx.source === 'recurring') return 'recorrente';
  return 'manual';
}

export function formatTxChannelLabel(tx: FinanceTransaction): string {
  if (tx.cardName) return tx.cardName;
  if (tx.boletoPixType) return tx.boletoPixType;
  return tx.paymentMethod || 'Pix';
}

export function buildAuditCanonicalKey(tx: FinanceTransaction): string {
  return getTransactionCanonicalKey(tx);
}

export function isZeuLinkedComponent(tx: FinanceTransaction): boolean {
  if (tx.repasseZeuId || tx.tipoLinhaZeu) return true;
  const norm = (tx.description || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return /\bzeu\b/.test(norm) && /(comiss|20%|fixo|mensal)/.test(norm);
}

/**
 * Normalizes merchant/store name for dry-run duplicate detection.
 * Recognizes wholesale aliases (Atacadão, Assaí, Atakarejo, Lojas Americanas),
 * Picolé seasonal entries, and strips branch/city/UF suffixes.
 */
export function normalizeStoreForDryRun(tx: FinanceTransaction): string {
  if (isPicoleSeasonalTransaction(tx)) {
    return 'picole';
  }
  const recognized = recognizeWholesaleMerchant(tx.description || '');
  if (recognized.matchedAlias && recognized.canonicalSupplier) {
    return recognized.canonicalSupplier
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }
  const base = normalizeMerchantNameForDuplicity(tx.description || '');
  return base || (tx.description || '').toLowerCase().trim();
}

function areNormalizedStoresCompatible(storeA: string, storeB: string): boolean {
  if (!storeA || !storeB) return false;
  if (storeA === storeB) return true;
  if (storeA.length >= 4 && storeB.includes(storeA)) return true;
  if (storeB.length >= 4 && storeA.includes(storeB)) return true;

  const tokensA = storeA.split(/\s+/).filter((t) => t.length >= 4);
  const tokensB = new Set(storeB.split(/\s+/).filter((t) => t.length >= 4));
  if (tokensA.length === 0 || tokensB.size === 0) return false;
  let shared = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) shared += 1;
  }
  return shared > 0 && shared >= Math.min(tokensA.length, tokensB.size) * 0.6;
}

function scoreKeepPriority(tx: FinanceTransaction): number {
  let score = 0;
  if (
    tx.origem === 'importado_fatura' ||
    tx.origemLancamento === 'fatura_importada' ||
    tx.source === 'import'
  ) {
    score += 50;
  }
  if (tx.checked) score += 30;
  if (tx.evandroConferenciaStatus === 'aprovado_pix') score += 20;
  if (tx.chaveNormalizada) score += 10;
  if (tx.cardMask) score += 5;
  return score;
}

function describeKeepReason(tx: FinanceTransaction): string {
  const parts: string[] = [];
  if (tx.origem === 'importado_fatura' || tx.origemLancamento === 'fatura_importada') {
    parts.push('fatura_importada');
  } else if (tx.source === 'import') {
    parts.push('importado');
  }
  if (isPicoleSeasonalTransaction(tx) && tx.checked) {
    parts.push('Picolé pago');
  } else if (tx.checked) {
    parts.push('conferido/pago');
  }
  if (tx.evandroConferenciaStatus === 'aprovado_pix') {
    parts.push('aprovado Evandro');
  }
  return parts.length > 0 ? parts.join(' + ') : 'registro mais antigo';
}

/**
 * Deterministic 8-char FNV-1a fingerprint of a cycle's active transactions
 * so Desktop vs. Mobile parity can be checked at a glance.
 */
export function computeCycleSnapshotHash(
  db: LocalFinanceDB,
  competencia: string
): { hash: string; count: number; totalBRL: number; latestActivityAt: string | null } {
  const effective = getEffectiveTransactionsForCompetencia(db, competencia).filter(
    (tx) => !classifyTransactionFlow(tx, competencia).isNaoSaida
  );
  const sortedSignatures = effective
    .map((tx) => {
      const d = txEffectiveDate(tx);
      const amt = Math.round(Number(tx.amount || 0) * 100);
      const inst = `${tx.installmentNumber || 1}/${tx.totalInstallments || 1}`;
      return `${tx.id}|${d}|${amt}|${inst}|${tx.checked ? 1 : 0}`;
    })
    .sort();

  // Include cloud-synced cycle simulation state (Venda Bruta, Recebidos de Zeu, toggle COM/SEM Zeu, reserva)
  // and confirmed invoices in the deterministic parity hash so PC & Mobile match 100%.
  const sim = db.simulationByCycle?.[competencia];
  const simGrossSig = (sim?.grossSalesRecords || [])
    .map((r) => `${r.id}|${r.referenceDate}|${r.mode}|${Math.round(Number(r.amount || 0) * 100)}`)
    .sort()
    .join(',');
  const simZeuSig = (sim?.zeuReceipts || [])
    .map((z) => `${z.id}|${z.date}|${Math.round(Number(z.amount || 0) * 100)}`)
    .sort()
    .join(',');
  const includeZeuFlag =
    sim?.includeZeuInProjection ?? db.simulationSettings?.includeZeuInProjection ?? true;
  const includeZeuFixedBaseFlag =
    sim?.includeZeuFixedBase ?? db.simulationSettings?.includeZeuFixedBase ?? true;
  const reserveCents = Math.round(Number(sim?.reserveTargetBRL || 0) * 100);
  const invRecs = db.invoiceReconciliationByCycle?.[competencia] || [];
  const invSig = invRecs
    .map(
      (rec) =>
        `${rec.cardName.toLowerCase()}|${Math.round(Number(rec.resumoTotalBRL || 0) * 100)}|${
          rec.adjustmentConfirmed ? 1 : 0
        }`
    )
    .sort()
    .join(',');

  let h = 0x811c9dc5;
  const raw = `${competencia}#${sortedSignatures.join(';')}#GS:${simGrossSig}#ZEU:${simZeuSig}|INC:${
    includeZeuFlag ? 1 : 0
  }|ZFIX:${includeZeuFixedBaseFlag ? 1 : 0}|RES:${reserveCents}#INV:${invSig}`;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const hash = (h >>> 0).toString(16).padStart(8, '0').toUpperCase();
  const totalBRL = Number(
    effective.reduce((acc, tx) => acc + Number(tx.amount || 0), 0).toFixed(2)
  );

  // Determine latest activity timestamp across cycle txs, simulation, invoice reconciliation and last sheet sync
  const candidateTimestamps: string[] = [];
  if (db.sheetsMeta?.lastSyncedAt) candidateTimestamps.push(db.sheetsMeta.lastSyncedAt);
  if (sim?.updatedAt) candidateTimestamps.push(sim.updatedAt);
  if (db.simulationSettings?.updatedAt) candidateTimestamps.push(db.simulationSettings.updatedAt);
  for (const rec of invRecs) {
    if (rec.updatedAt) candidateTimestamps.push(rec.updatedAt);
  }
  for (const tx of effective) {
    if (tx.updatedAt) candidateTimestamps.push(tx.updatedAt);
  }
  const validDates = candidateTimestamps
    .map((iso) => ({ iso, ms: Date.parse(iso) }))
    .filter((entry) => Number.isFinite(entry.ms))
    .sort((a, b) => b.ms - a.ms);
  const latestActivityAt = validDates[0]?.iso || null;

  return { hash, count: effective.length, totalBRL, latestActivityAt };
}

/**
 * Strictly READ-ONLY dry-run duplicity detector for a given cycle (e.g. 2026-12).
 * Criteria:
 * - Date within ±1 day
 * - Amount within ±R$ 0.01
 * - Normalized store/merchant match (including wholesale aliases and Picolé)
 * - Same installment k/N
 *
 * Domain safeguards:
 * - NEVER mutates `db` or deletes transactions.
 * - NEVER flags Zeu's 2 linked payout lines (comissao_20 + fixo_mensal) as duplicates.
 * - Ignores items already reconciled/linked (`linkedInvoiceId` / `linkedToId`)
 *   or marked `nao_saida` / `excludedFromMonthCost`.
 */
export function runCycleDuplicityDryRun(
  db: LocalFinanceDB,
  competencia: string,
  options?: { logToConsole?: boolean }
): DuplicityDryRunReport {
  const cycleLocked = isCycleLocked(db, competencia);
  const { hash: snapshotHash } = computeCycleSnapshotHash(db, competencia);

  const candidates = getEffectiveTransactionsForCompetencia(db, competencia).filter((tx) => {
    if (classifyTransactionFlow(tx, competencia).isNaoSaida) return false;
    if (tx.excludedFromMonthCost) return false;
    if (tx.linkedInvoiceId || tx.linkedToId) return false;
    if (tx.isInvoiceAdjustment) return false;
    if (!Number.isFinite(tx.amount) || Math.abs(tx.amount) <= 0.005) return false;
    return true;
  });

  const scannedTotalBRL = Number(
    candidates.reduce((acc, tx) => acc + Number(tx.amount || 0), 0).toFixed(2)
  );

  const n = candidates.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const normalizedStores = candidates.map((tx) => normalizeStoreForDryRun(tx));
  const dates = candidates.map((tx) => txEffectiveDate(tx));

  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const a = candidates[i];
      const b = candidates[j];

      // Domain guard: never treat Zeu's 2 distinct lines (comissão 20% + fixo) as duplicates
      if (isZeuLinkedComponent(a) && isZeuLinkedComponent(b)) {
        const sameZeuPair =
          (a.repasseZeuId && b.repasseZeuId && a.repasseZeuId === b.repasseZeuId) ||
          (a.tipoLinhaZeu && b.tipoLinhaZeu && a.tipoLinhaZeu !== b.tipoLinhaZeu);
        if (sameZeuPair) continue;
      }

      // Same installment k/N
      const instA = a.installmentNumber || 1;
      const totA = a.totalInstallments || 1;
      const instB = b.installmentNumber || 1;
      const totB = b.totalInstallments || 1;
      if (instA !== instB || totA !== totB) continue;

      // Amount within ±R$ 0.01 (same sign)
      if (Math.abs(a.amount - b.amount) > 0.01) continue;

      // Date within ±1 day
      if (daysApart(dates[i], dates[j]) > 1) continue;

      // Normalized merchant/store compatibility
      if (!areNormalizedStoresCompatible(normalizedStores[i], normalizedStores[j])) continue;

      unite(i, j);
    }
  }

  const buckets = new Map<number, number[]>();
  for (let i = 0; i < n; i += 1) {
    const root = find(i);
    const list = buckets.get(root) || [];
    list.push(i);
    buckets.set(root, list);
  }

  const groups: SuspectDuplicateGroup[] = [];
  for (const indices of buckets.values()) {
    if (indices.length < 2) continue;

    const txs = indices.map((idx) => candidates[idx]);
    // Sort best canonical item first
    const ranked = [...txs].sort((a, b) => {
      const diff = scoreKeepPriority(b) - scoreKeepPriority(a);
      if (diff !== 0) return diff;
      const dateCmp = txEffectiveDate(a).localeCompare(txEffectiveDate(b));
      if (dateCmp !== 0) return dateCmp;
      return a.id.localeCompare(b.id);
    });

    const keepTx = ranked[0];
    const removeCandidates = ranked.slice(1);
    const normStore = normalizeStoreForDryRun(keepTx);
    const instNum = keepTx.installmentNumber || 1;
    const totInst = keepTx.totalInstallments || 1;
    const installmentLabel = totInst > 1 ? `${instNum}/${totInst}` : '1/1';
    const recommendedKeepReason = describeKeepReason(keepTx);

    const uniqueDates = Array.from(new Set(ranked.map((t) => txEffectiveDate(t)))).sort();
    const dateSpanLabel =
      uniqueDates.length === 1
        ? uniqueDates[0]
        : `${uniqueDates[0]} a ${uniqueDates[uniqueDates.length - 1]}`;

    const isPicoleGroup = ranked.some((t) => isPicoleSeasonalTransaction(t));
    const isCardGroup = ranked.some((t) => t.kind === 'cartao' || Boolean(t.cardName));

    const reasons: string[] = [
      uniqueDates.length === 1 ? 'Mesma data' : 'Data dentro de ±1 dia',
      'Valor dentro de ±R$ 0,01',
      `Loja normalizada (${normStore})`,
      `Parcela ${installmentLabel}`,
    ];

    const items: SuspectDuplicateItem[] = ranked.map((tx) => ({
      id: tx.id,
      description: tx.description,
      normalizedStore: normalizeStoreForDryRun(tx),
      canonicalKey: buildAuditCanonicalKey(tx),
      date: txEffectiveDate(tx),
      amount: tx.amount,
      installmentLabel,
      installmentNumber: tx.installmentNumber || 1,
      totalInstallments: tx.totalInstallments || 1,
      channel: formatTxChannelLabel(tx),
      originLabel: formatTxOriginLabel(tx),
      checked: tx.checked,
      isRecommendedKeep: tx.id === keepTx.id,
      keepReason: tx.id === keepTx.id ? recommendedKeepReason : undefined,
      tx,
    }));

    const potentialExcessBRL = Number(
      removeCandidates.reduce((acc, tx) => acc + Math.abs(tx.amount), 0).toFixed(2)
    );

    groups.push({
      groupKey: `${competencia}|${normStore}|${installmentLabel}|${Math.round(keepTx.amount * 100)}|${keepTx.id}`,
      competencia,
      normalizedStore: normStore,
      displayLabel: keepTx.description,
      installmentLabel,
      dateSpanLabel,
      amountBRL: Number(keepTx.amount.toFixed(2)),
      items,
      recommendedKeepId: keepTx.id,
      recommendedKeepReason,
      removeCandidateIds: removeCandidates.map((t) => t.id),
      potentialExcessBRL,
      isPicoleGroup,
      isCardGroup,
      reasons,
    });
  }

  groups.sort((a, b) => b.potentialExcessBRL - a.potentialExcessBRL);

  const candidateDuplicateRowsCount = groups.reduce(
    (acc, g) => acc + g.removeCandidateIds.length,
    0
  );
  const potentialExcessBRL = Number(
    groups.reduce((acc, g) => acc + g.potentialExcessBRL, 0).toFixed(2)
  );

  const report: DuplicityDryRunReport = {
    competencia,
    cycleLocked,
    generatedAt: new Date().toISOString(),
    scannedCount: candidates.length,
    scannedTotalBRL,
    projectedPostCleanCount: Math.max(0, candidates.length - candidateDuplicateRowsCount),
    projectedPostCleanTotalBRL: Number((scannedTotalBRL - potentialExcessBRL).toFixed(2)),
    suspectGroupsCount: groups.length,
    candidateDuplicateRowsCount,
    potentialExcessBRL,
    picoleGroupsCount: groups.filter((g) => g.isPicoleGroup).length,
    cardGroupsCount: groups.filter((g) => g.isCardGroup).length,
    snapshotHash,
    groups,
  };

  if (options?.logToConsole && typeof console !== 'undefined') {
    const title = `[InHouse Dry-Run Duplicidade] Ciclo ${competencia} · Snapshot #${snapshotHash} · ${report.scannedCount} saídas (R$ ${report.scannedTotalBRL.toFixed(2)}) · ${report.suspectGroupsCount} grupo(s) · ${report.candidateDuplicateRowsCount} cópia(s) · Excesso R$ ${report.potentialExcessBRL.toFixed(2)} (ZERO exclusões)`;
    if (typeof console.groupCollapsed === 'function') {
      console.groupCollapsed(title);
      console.info('Status do ciclo:', cycleLocked ? 'TRAVADO (somente leitura)' : 'ABERTO');
      console.info(
        'Projeção pós-limpeza:',
        `${report.projectedPostCleanCount} saídas · R$ ${report.projectedPostCleanTotalBRL.toFixed(2)}`
      );
      if (groups.length > 0 && typeof console.table === 'function') {
        console.table(
          groups.map((g) => ({
            loja: g.normalizedStore,
            descricao: g.displayLabel,
            data: g.dateSpanLabel,
            parcela: g.installmentLabel,
            valor: g.amountBRL,
            ocorrencias: g.items.length,
            excessoBRL: g.potentialExcessBRL,
            manterId: g.recommendedKeepId,
            motivoManter: g.recommendedKeepReason,
            candidatosRemover: g.removeCandidateIds.join(', '),
          }))
        );
      } else {
        console.info('Nenhum grupo suspeito de duplicidade encontrado neste ciclo.');
      }
      console.groupEnd();
    } else {
      console.info(title);
    }
  }

  return report;
}

/**
 * Isolates side-by-side the exact cycle-scoped divergence between Local App and Google Sheets
 * using strict 1-to-1 matching (so extra duplicate rows in the App are NEVER hidden by matching
 * the same Sheet row twice!).
 *
 * Strictly READ-ONLY — never mutates localDb or remoteTransactions.
 */
export function buildCycleComparisonDiff(params: {
  localDb: LocalFinanceDB;
  remoteTransactions: FinanceTransaction[];
  competencia: string;
}): CycleSideBySideDiff {
  const { localDb, remoteTransactions, competencia } = params;
  const cycleLocked = isCycleLocked(localDb, competencia);

  const appCycleTxs = localDb.transactions.filter(
    (tx) => tx.competencia === competencia && !classifyTransactionFlow(tx, competencia).isNaoSaida
  );
  const sheetCycleTxs = remoteTransactions.filter(
    (tx) => tx.competencia === competencia && !classifyTransactionFlow(tx, competencia).isNaoSaida
  );

  // Build 1-to-1 lookup queues for Sheet transactions
  const sheetById = new Map<string, FinanceTransaction>();
  const sheetByCanonical = new Map<string, FinanceTransaction[]>();
  const sheetByLooseKey = new Map<string, FinanceTransaction[]>();

  const buildLooseKey = (tx: FinanceTransaction) =>
    `${formatTxChannelLabel(tx).toLowerCase()}|${normalizeStoreForDryRun(tx)}|${tx.installmentNumber || 1}/${tx.totalInstallments || 1}|${Math.round(Number(tx.amount || 0) * 100)}`;

  for (const sTx of sheetCycleTxs) {
    sheetById.set(sTx.id, sTx);
    const canon = buildAuditCanonicalKey(sTx);
    const canonList = sheetByCanonical.get(canon) || [];
    canonList.push(sTx);
    sheetByCanonical.set(canon, canonList);

    const loose = buildLooseKey(sTx);
    const looseList = sheetByLooseKey.get(loose) || [];
    looseList.push(sTx);
    sheetByLooseKey.set(loose, looseList);
  }

  const matchedSheetIds = new Set<string>();
  const matchedAppIds = new Set<string>();
  const onlyInAppRaw: FinanceTransaction[] = [];

  // Pass 1: exact ID match
  for (const appTx of appCycleTxs) {
    const byId = sheetById.get(appTx.id);
    if (byId && !matchedSheetIds.has(byId.id)) {
      matchedSheetIds.add(byId.id);
      matchedAppIds.add(appTx.id);
    }
  }

  // Pass 2: exact canonicalKey 1-to-1 match
  for (const appTx of appCycleTxs) {
    if (matchedAppIds.has(appTx.id)) continue;
    const canon = buildAuditCanonicalKey(appTx);
    const bucket = sheetByCanonical.get(canon) || [];
    const hit = bucket.find((s) => !matchedSheetIds.has(s.id));
    if (hit) {
      matchedSheetIds.add(hit.id);
      matchedAppIds.add(appTx.id);
    }
  }

  // Pass 3: loose normalized key (±1d tolerance) 1-to-1 match
  for (const appTx of appCycleTxs) {
    if (matchedAppIds.has(appTx.id)) continue;
    const loose = buildLooseKey(appTx);
    const bucket = sheetByLooseKey.get(loose) || [];
    const hit = bucket.find(
      (s) => !matchedSheetIds.has(s.id) && daysApart(txEffectiveDate(appTx), txEffectiveDate(s)) <= 1
    );
    if (hit) {
      matchedSheetIds.add(hit.id);
      matchedAppIds.add(appTx.id);
    } else {
      onlyInAppRaw.push(appTx);
    }
  }

  const onlyInSheetRaw = sheetCycleTxs.filter((s) => !matchedSheetIds.has(s.id));

  // Cross-check dry-run duplicity inside localDb for this cycle so each only-in-app row
  // is explicitly classified as `duplicata_local` vs `ausente_na_planilha`.
  const dryRun = runCycleDuplicityDryRun(localDb, competencia, { logToConsole: false });
  const dupGroupByTxId = new Map<string, { keepId: string; reason: string }>();
  for (const group of dryRun.groups) {
    for (const item of group.items) {
      if (item.id !== group.recommendedKeepId) {
        dupGroupByTxId.set(item.id, {
          keepId: group.recommendedKeepId,
          reason: `Duplicata de ${group.recommendedKeepId} (${group.reasons.join(' · ')})`,
        });
      }
    }
  }

  const matchedAppTxs = appCycleTxs.filter((tx) => matchedAppIds.has(tx.id));

  const findLocalDuplicateCounterpart = (
    tx: FinanceTransaction
  ): { keepId: string; reason: string } | null => {
    const fromDryRun = dupGroupByTxId.get(tx.id);
    if (fromDryRun) return fromDryRun;

    const txStore = normalizeStoreForDryRun(tx);
    const txDate = txEffectiveDate(tx);
    const txCanon = buildAuditCanonicalKey(tx);
    for (const peer of matchedAppTxs) {
      if (peer.id === tx.id) continue;
      if (isZeuLinkedComponent(tx) && isZeuLinkedComponent(peer)) {
        if (
          (tx.repasseZeuId && peer.repasseZeuId && tx.repasseZeuId === peer.repasseZeuId) ||
          (tx.tipoLinhaZeu && peer.tipoLinhaZeu && tx.tipoLinhaZeu !== peer.tipoLinhaZeu)
        ) {
          continue;
        }
      }
      if (buildAuditCanonicalKey(peer) === txCanon) {
        return { keepId: peer.id, reason: `Mesma chave canônica de ${peer.id}` };
      }
      const sameInst =
        (tx.installmentNumber || 1) === (peer.installmentNumber || 1) &&
        (tx.totalInstallments || 1) === (peer.totalInstallments || 1);
      if (
        sameInst &&
        Math.abs(tx.amount - peer.amount) <= 0.01 &&
        daysApart(txDate, txEffectiveDate(peer)) <= 1 &&
        areNormalizedStoresCompatible(txStore, normalizeStoreForDryRun(peer))
      ) {
        return {
          keepId: peer.id,
          reason: `Duplicata de ${peer.id} (data ±1d, valor ±R$ 0,01, loja "${txStore}")`,
        };
      }
    }
    return null;
  };

  const lockPrefix = cycleLocked
    ? 'Após reabrir formalmente o ciclo com motivo e salvar snapshot em Backups: '
    : '';

  const onlyInAppEntries: CycleTxDiffEntry[] = onlyInAppRaw.map((tx) => {
    const dupMatch = findLocalDuplicateCounterpart(tx);
    const classification: CycleTxDiffEntry['classification'] = dupMatch
      ? 'duplicata_local'
      : 'ausente_na_planilha';
    const recommendedNextStep = dupMatch
      ? `${lockPrefix}remover esta cópia duplicada (mantendo ${dupMatch.keepId}) e sincronizar.`
      : `${lockPrefix}sincronizar/enviar para o Google Sheets (ou mover para Lixeira se indevido).`;

    return {
      id: tx.id,
      date: txEffectiveDate(tx),
      description: tx.description,
      amount: Number(tx.amount.toFixed(2)),
      channel: formatTxChannelLabel(tx),
      installmentLabel: `${tx.installmentNumber || 1}/${tx.totalInstallments || 1}`,
      originLabel: formatTxOriginLabel(tx),
      canonicalKey: buildAuditCanonicalKey(tx),
      checked: tx.checked,
      side: 'only_in_app',
      classification,
      duplicateOfId: dupMatch?.keepId,
      duplicateReason: dupMatch?.reason,
      recommendedNextStep,
      tx,
    };
  });

  const onlyInSheetEntries: CycleTxDiffEntry[] = onlyInSheetRaw.map((tx) => ({
    id: tx.id,
    date: txEffectiveDate(tx),
    description: tx.description,
    amount: Number(tx.amount.toFixed(2)),
    channel: formatTxChannelLabel(tx),
    installmentLabel: `${tx.installmentNumber || 1}/${tx.totalInstallments || 1}`,
    originLabel: formatTxOriginLabel(tx),
    canonicalKey: buildAuditCanonicalKey(tx),
    checked: tx.checked,
    side: 'only_in_sheet',
    classification: 'ausente_no_app',
    recommendedNextStep: `${lockPrefix}puxar da Planilha para o App (ou validar se foi removido intencionalmente).`,
    tx,
  }));

  const appTotalBRL = Number(
    appCycleTxs.reduce((acc, t) => acc + Number(t.amount || 0), 0).toFixed(2)
  );
  const sheetTotalBRL = Number(
    sheetCycleTxs.reduce((acc, t) => acc + Number(t.amount || 0), 0).toFixed(2)
  );
  const countDiff = appCycleTxs.length - sheetCycleTxs.length;
  const amountDiffBRL = Number((appTotalBRL - sheetTotalBRL).toFixed(2));
  const onlyInAppSumBRL = Number(
    onlyInAppEntries.reduce((acc, e) => acc + e.amount, 0).toFixed(2)
  );
  const onlyInSheetSumBRL = Number(
    onlyInSheetEntries.reduce((acc, e) => acc + e.amount, 0).toFixed(2)
  );
  const explainsDivergence =
    Math.abs(onlyInAppSumBRL - onlyInSheetSumBRL - amountDiffBRL) <= 0.02;

  const dupCount = onlyInAppEntries.filter((e) => e.classification === 'duplicata_local').length;
  const missingInSheetCount = onlyInAppEntries.filter(
    (e) => e.classification === 'ausente_na_planilha'
  ).length;

  let nextStepBanner: string;
  if (onlyInAppEntries.length === 0 && onlyInSheetEntries.length === 0) {
    nextStepBanner = `App Local e Planilha Google estão 100% alinhados no ciclo ${competencia}.`;
  } else if (cycleLocked) {
    const actionParts: string[] = [];
    if (dupCount > 0) actionParts.push(`remover ${dupCount} duplicata(s) local(is)`);
    if (missingInSheetCount > 0)
      actionParts.push(`sincronizar ${missingInSheetCount} lançamento(s) ausente(s) para o Google Sheets`);
    if (onlyInSheetEntries.length > 0)
      actionParts.push(`conferir ${onlyInSheetEntries.length} item(ns) exclusivo(s) da Planilha`);
    nextStepBanner = `Ciclo ${competencia} está Travado. Próximo passo seguro: 1) reabra formalmente o ciclo com motivo no Fechamento; 2) salve snapshot em Backups; 3) ${actionParts.join(' e ')}.`;
  } else {
    const actionParts: string[] = [];
    if (dupCount > 0) actionParts.push(`remover ${dupCount} duplicata(s) via auditoria linha a linha`);
    if (missingInSheetCount > 0)
      actionParts.push(`enviar ${missingInSheetCount} item(ns) ausente(s) ao Google Sheets`);
    if (onlyInSheetEntries.length > 0)
      actionParts.push(`puxar ${onlyInSheetEntries.length} item(ns) da Planilha`);
    nextStepBanner = `Ciclo ${competencia} aberto. Salve snapshot em Backups e execute: ${actionParts.join(' · ')}.`;
  }

  return {
    competencia,
    cycleLocked,
    appCount: appCycleTxs.length,
    sheetCount: sheetCycleTxs.length,
    appTotalBRL,
    sheetTotalBRL,
    countDiff,
    amountDiffBRL,
    onlyInAppEntries,
    onlyInSheetEntries,
    onlyInAppSumBRL,
    onlyInSheetSumBRL,
    explainsDivergence,
    nextStepBanner,
  };
}

function formatShortCompetenciaSeal(competencia: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec((competencia || '').trim());
  if (!m) return competencia;
  const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const idx = Number.parseInt(m[2], 10) - 1;
  return `${months[idx] || m[2]}/${m[1].slice(2)}`;
}

function formatTimeHHMMBR(iso: string | null): string {
  if (!iso) return '--:--';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '--:--';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
  } catch {
    return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  }
}

export function formatRelativeAuditAge(iso: string | null, now: Date = new Date()): string {
  if (!iso) return 'sem atualização';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'sem atualização';
  const diffMs = Math.max(0, now.getTime() - ts);
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) return 'agora';
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 1) {
    return `há ${totalMinutes} min`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (days < 1) {
    if (remMinutes === 0) {
      return `há ${totalHours} ${totalHours === 1 ? 'hora' : 'horas'}`;
    }
    return `há ${totalHours}h ${remMinutes}min`;
  }
  const dayWord = days === 1 ? 'dia' : 'dias';
  const hourWord = remHours === 1 ? 'hora' : 'horas';
  return `há ${days} ${dayWord} e ${remHours} ${hourWord}`;
}

export function getSnapshotOriginInfo(params: {
  db: LocalFinanceDB;
  competencia: string;
  isOnline: boolean;
  hasGoogleToken: boolean;
  pendingSyncCount: number;
  now?: Date;
}): SnapshotOriginInfo {
  const { db, competencia, isOnline, hasGoogleToken, pendingSyncCount, now = new Date() } = params;
  const { hash, count, totalBRL, latestActivityAt } = computeCycleSnapshotHash(db, competencia);
  const lastSyncedAt = db.sheetsMeta?.lastSyncedAt || null;
  const lastUpdatedAt = latestActivityAt || lastSyncedAt;
  const lastUpdatedTimeShort = formatTimeHHMMBR(lastUpdatedAt);
  const lastUpdatedRelativeLabel = formatRelativeAuditAge(lastUpdatedAt, now);
  const shortHash = hash.slice(0, 6);
  const auditSealLabel = `${competencia} (${formatShortCompetenciaSeal(competencia)}) · #${shortHash} · ${lastUpdatedRelativeLabel}`;

  let originLabel = 'Cache Local (Offline)';
  let originTone: SnapshotOriginInfo['originTone'] = 'offline_cache';

  if (isOnline && hasGoogleToken && lastSyncedAt && pendingSyncCount === 0) {
    originLabel = 'Planilha Google';
    originTone = 'sheets';
  } else if (pendingSyncCount > 0) {
    originLabel = `Cache Local (${pendingSyncCount} pend.)`;
    originTone = 'local_pending';
  } else if (lastSyncedAt) {
    originLabel = 'Cache Local (últ. Planilha)';
    originTone = 'local_pending';
  }

  return {
    appVersion: APP_VERSION,
    buildTimeBr: APP_BUILD_TIME_BR,
    cacheVersion: CURRENT_SW_CACHE_NAME,
    originLabel,
    originTone,
    lastSyncedAt,
    lastUpdatedAt,
    lastUpdatedTimeShort,
    lastUpdatedRelativeLabel,
    auditSealLabel,
    competencia,
    cycleTxCount: count,
    cycleOperationalTotalBRL: totalBRL,
    snapshotHash: hash,
    pendingSyncCount,
  };
}

/**
 * Invalidates stale PWA/Service Worker caches on cycle switch or forced refresh.
 * Never throws in SSR / Node / restricted browser contexts.
 */
export async function invalidateStalePwaCache(
  reason: string
): Promise<{ clearedCaches: number; swUpdated: boolean }> {
  let clearedCaches = 0;
  let swUpdated = false;

  if (typeof window === 'undefined') {
    return { clearedCaches, swUpdated };
  }

  try {
    if ('caches' in window) {
      const keys = await window.caches.keys();
      for (const key of keys) {
        if (key !== CURRENT_SW_CACHE_NAME && key.startsWith('inhouse-pwa-')) {
          const deleted = await window.caches.delete(key);
          if (deleted) clearedCaches += 1;
        }
      }
    }
  } catch {
    // Non-fatal in private browsing or restricted iframe
  }

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        if (reg.active) {
          reg.active.postMessage({ type: 'CLEAR_STALE_CACHE', reason });
        }
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        await reg.update();
        swUpdated = true;
      }
    }
  } catch {
    // Non-fatal when SW is absent or offline
  }

  return { clearedCaches, swUpdated };
}

export type OutflowNatureKind = 'reposicao' | 'parcelas_herdadas' | 'encargos';

const ENCARGO_PATTERN =
  /\b(multa|rotativo|juros|iof|anuidade|encargo|encargos|tarifa\s+banc|mora|atraso|financ(?:iamento)?\s+fatura)\b/i;

/**
 * Classifies an operational outflow into:
 * - `encargos`: interest, late fees, IOF, annual fees, invoice adjustments (isolated so they never inflate restock cost)
 * - `parcelas_herdadas`: multi-installment k/N commitments (`totalInstallments > 1`)
 * - `reposicao`: regular restock & operational 1/1 purchases
 */
export function classifyOutflowNature(tx: FinanceTransaction): OutflowNatureKind {
  if (
    tx.statementType === 'Encargo' ||
    tx.isInvoiceAdjustment ||
    ENCARGO_PATTERN.test(`${tx.description || ''} ${tx.category || ''} ${tx.subcategory || ''}`)
  ) {
    return 'encargos';
  }
  if ((tx.totalInstallments || 1) > 1) {
    return 'parcelas_herdadas';
  }
  return 'reposicao';
}

export interface OutflowNatureSummary {
  reposicao: { count: number; totalBRL: number };
  parcelasHerdadas: { count: number; totalBRL: number };
  encargos: { count: number; totalBRL: number };
}

export function summarizeOutflowNature(
  txs: FinanceTransaction[],
  competencia: string
): OutflowNatureSummary {
  const summary: OutflowNatureSummary = {
    reposicao: { count: 0, totalBRL: 0 },
    parcelasHerdadas: { count: 0, totalBRL: 0 },
    encargos: { count: 0, totalBRL: 0 },
  };
  for (const tx of txs) {
    if (
      tx.linkedInvoiceId ||
      tx.excludedFromMonthCost ||
      isInternalTransferMirrorTransaction(tx) ||
      isPartnerAdvanceTransaction(tx) ||
      classifyTransactionFlow(tx, competencia).isNaoSaida
    ) {
      continue;
    }
    const amt = Number(tx.amount) || 0;
    const nature = classifyOutflowNature(tx);
    if (nature === 'encargos') {
      summary.encargos.count += 1;
      summary.encargos.totalBRL = Number((summary.encargos.totalBRL + amt).toFixed(2));
    } else if (nature === 'parcelas_herdadas') {
      summary.parcelasHerdadas.count += 1;
      summary.parcelasHerdadas.totalBRL = Number(
        (summary.parcelasHerdadas.totalBRL + amt).toFixed(2)
      );
    } else {
      summary.reposicao.count += 1;
      summary.reposicao.totalBRL = Number((summary.reposicao.totalBRL + amt).toFixed(2));
    }
  }
  return summary;
}

export interface CrossCycleInvoicePixAlert {
  id: string;
  sourceCycle: string;
  targetCycle: string;
  cardName: string;
  invoiceNetBRL: number;
  matchedTxId: string;
  matchedTxDescription: string;
  matchedTxDate: string;
  matchedTxAmountBRL: number;
  diffBRL: number;
  message: string;
}

/**
 * Detects when the same amount (within ±R$ 0.05) appears as a card invoice net total in cycle M
 * AND as a non-card payment/PIX/Boleto outflow in cycle M+1 (preventing cross-cycle double counting).
 */
export function detectCrossCycleInvoicePixDuplicates(
  db: LocalFinanceDB,
  competencia: string,
  toleranceBRL: number = 0.05
): CrossCycleInvoicePixAlert[] {
  const prevCycle = addMonthsToCompetencia(competencia, -1);
  const nextCycle = addMonthsToCompetencia(competencia, 1);
  const pairs: Array<{ sourceCycle: string; targetCycle: string }> = [
    { sourceCycle: prevCycle, targetCycle: competencia },
    { sourceCycle: competencia, targetCycle: nextCycle },
  ];

  const alerts: CrossCycleInvoicePixAlert[] = [];
  const seen = new Set<string>();

  for (const { sourceCycle, targetCycle } of pairs) {
    const sourceTxs = getEffectiveTransactionsForCompetencia(db, sourceCycle);
    const targetTxs = getEffectiveTransactionsForCompetencia(db, targetCycle);

    // Aggregate net invoice total per card in sourceCycle
    const cardTotals = new Map<string, number>();
    for (const tx of sourceTxs) {
      const isCard = tx.kind === 'cartao' || Boolean(tx.cardName);
      if (!isCard) continue;
      if (
        tx.linkedInvoiceId ||
        tx.excludedFromMonthCost ||
        isInternalTransferMirrorTransaction(tx) ||
        isPartnerAdvanceTransaction(tx) ||
        classifyTransactionFlow(tx, sourceCycle).isNaoSaida
      ) {
        continue;
      }
      const cardName = tx.cardName || 'Cartão';
      cardTotals.set(
        cardName,
        Number(((cardTotals.get(cardName) || 0) + (Number(tx.amount) || 0)).toFixed(2))
      );
    }

    // Check against non-card operational outflows (Pix / Boleto / Avulso) in targetCycle
    for (const tx of targetTxs) {
      const isCard = tx.kind === 'cartao' || Boolean(tx.cardName);
      if (isCard) continue;
      if (
        tx.excludedFromMonthCost ||
        isInternalTransferMirrorTransaction(tx) ||
        isPartnerAdvanceTransaction(tx) ||
        classifyTransactionFlow(tx, targetCycle).isNaoSaida
      ) {
        continue;
      }
      const txAmt = Number(tx.amount) || 0;
      if (txAmt <= 1) continue;

      for (const [cardName, invoiceNetBRL] of cardTotals.entries()) {
        if (invoiceNetBRL <= 1) continue;
        const diff = Number(Math.abs(invoiceNetBRL - txAmt).toFixed(2));
        if (diff <= toleranceBRL) {
          const alertId = `${sourceCycle}|${targetCycle}|${cardName}|${tx.id}`;
          if (seen.has(alertId)) continue;
          seen.add(alertId);
          alerts.push({
            id: alertId,
            sourceCycle,
            targetCycle,
            cardName,
            invoiceNetBRL,
            matchedTxId: tx.id,
            matchedTxDescription: tx.description,
            matchedTxDate: tx.dueDate || tx.purchaseDate,
            matchedTxAmountBRL: txAmt,
            diffBRL: diff,
            message: `Possível dupla contagem entre ciclos: fatura ${cardName} em ${sourceCycle} (R$ ${invoiceNetBRL.toFixed(2).replace('.', ',')}) possui o mesmo valor de "${tx.description}" em ${targetCycle} (R$ ${txAmt.toFixed(2).replace('.', ',')}).`,
          });
        }
      }
    }
  }

  return alerts;
}

