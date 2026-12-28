import type { FinanceTransaction, LocalFinanceDB } from '../types/finance';
import {
  classifyTransactionFlow,
  getEffectiveTransactionsForCompetencia,
  isCycleLocked,
  isPicoleSeasonalTransaction,
} from '../storage/localDb';
import { normalizeMerchantNameForDuplicity } from './invoiceParser';
import { recognizeWholesaleMerchant } from './quickEntryEngine';
import { APP_BUILD_TIME_BR, APP_VERSION } from './appVersion';

export const CURRENT_SW_CACHE_NAME = 'inhouse-pwa-v3';

export interface SuspectDuplicateItem {
  id: string;
  description: string;
  normalizedStore: string;
  date: string;
  amount: number;
  installmentLabel: string;
  installmentNumber: number;
  totalInstallments: number;
  channel: string;
  originLabel: string;
  checked: boolean;
  isRecommendedKeep: boolean;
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

function formatOriginLabel(tx: FinanceTransaction): string {
  if (tx.origem === 'importado_fatura' || tx.origemLancamento === 'fatura_importada') {
    return 'Fatura Importada';
  }
  if (tx.origem === 'voz') return 'Voz';
  if (tx.origem === 'sms') return 'SMS';
  if (tx.origem === 'foto') return 'Foto/Cupom';
  if (tx.origem === 'planilha') return 'Planilha';
  if (tx.origem === 'operador_evandro') return 'Manual (Evandro)';
  if (tx.source === 'import') return 'Importado';
  if (tx.isRecurring || tx.source === 'recurring') return 'Recorrente';
  return 'Manual';
}

function formatChannelLabel(tx: FinanceTransaction): string {
  if (tx.cardName) return tx.cardName;
  if (tx.boletoPixType) return tx.boletoPixType;
  return tx.paymentMethod || 'Pix';
}

function isZeuLinkedComponent(tx: FinanceTransaction): boolean {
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

/**
 * Deterministic 8-char FNV-1a fingerprint of a cycle's active transactions
 * so Desktop vs. Mobile parity can be checked at a glance.
 */
export function computeCycleSnapshotHash(
  db: LocalFinanceDB,
  competencia: string
): { hash: string; count: number; totalBRL: number } {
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

  let h = 0x811c9dc5;
  const raw = `${competencia}#${sortedSignatures.join(';')}`;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const hash = (h >>> 0).toString(16).padStart(8, '0').toUpperCase();
  const totalBRL = Number(
    effective.reduce((acc, tx) => acc + Number(tx.amount || 0), 0).toFixed(2)
  );
  return { hash, count: effective.length, totalBRL };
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
      date: txEffectiveDate(tx),
      amount: tx.amount,
      installmentLabel,
      installmentNumber: tx.installmentNumber || 1,
      totalInstallments: tx.totalInstallments || 1,
      channel: formatChannelLabel(tx),
      originLabel: formatOriginLabel(tx),
      checked: tx.checked,
      isRecommendedKeep: tx.id === keepTx.id,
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
      removeCandidateIds: removeCandidates.map((t) => t.id),
      potentialExcessBRL,
      isPicoleGroup,
      isCardGroup,
      reasons,
    });
  }

  groups.sort((a, b) => b.potentialExcessBRL - a.potentialExcessBRL);

  const report: DuplicityDryRunReport = {
    competencia,
    cycleLocked,
    generatedAt: new Date().toISOString(),
    scannedCount: candidates.length,
    suspectGroupsCount: groups.length,
    candidateDuplicateRowsCount: groups.reduce((acc, g) => acc + g.removeCandidateIds.length, 0),
    potentialExcessBRL: Number(
      groups.reduce((acc, g) => acc + g.potentialExcessBRL, 0).toFixed(2)
    ),
    picoleGroupsCount: groups.filter((g) => g.isPicoleGroup).length,
    cardGroupsCount: groups.filter((g) => g.isCardGroup).length,
    snapshotHash,
    groups,
  };

  if (options?.logToConsole && typeof console !== 'undefined') {
    const title = `[InHouse Dry-Run Duplicidade] Ciclo ${competencia} · Snapshot #${snapshotHash} · ${report.suspectGroupsCount} grupo(s) suspeito(s) · ${report.candidateDuplicateRowsCount} cópia(s) · Excesso potencial R$ ${report.potentialExcessBRL.toFixed(2)} (ZERO exclusões)`;
    if (typeof console.groupCollapsed === 'function') {
      console.groupCollapsed(title);
      console.info('Status do ciclo:', cycleLocked ? 'TRAVADO (somente leitura)' : 'ABERTO');
      console.info('Lançamentos analisados:', report.scannedCount);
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

export function getSnapshotOriginInfo(params: {
  db: LocalFinanceDB;
  competencia: string;
  isOnline: boolean;
  hasGoogleToken: boolean;
  pendingSyncCount: number;
}): SnapshotOriginInfo {
  const { db, competencia, isOnline, hasGoogleToken, pendingSyncCount } = params;
  const { hash, count, totalBRL } = computeCycleSnapshotHash(db, competencia);
  const lastSyncedAt = db.sheetsMeta?.lastSyncedAt || null;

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
