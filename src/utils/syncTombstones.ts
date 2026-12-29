import type {
  FinanceTransaction,
  InterTransferEntry,
  LocalFinanceDB,
  SyncTombstone,
} from '../types/finance';
import {
  canonicalKeysCollide,
  getTransactionCanonicalKey,
  isCycleLocked,
} from '../storage/localDb';
import { getOrCreateDeviceId } from './appVersion';

export const MAX_TOMBSTONES = 2500;

function parseIsoMs(iso?: string): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Resolves the effective modification timestamp of a transaction for tombstone comparison.
 * When a tombstone has `deletedAt >= recordTimestamp`, the record is treated as logically deleted.
 */
export function getTransactionTimestampMs(tx: FinanceTransaction): number {
  return Math.max(
    parseIsoMs(tx.updatedAt),
    parseIsoMs(tx.importedAt),
    parseIsoMs(tx.evandroConferidoEm),
    parseIsoMs(tx.checkedAt && tx.checkedAt.length > 10 ? tx.checkedAt : undefined)
  );
}

export function getTransferTimestampMs(tr: InterTransferEntry): number {
  return Math.max(parseIsoMs(tr.updatedAt), parseIsoMs(tr.confirmedAt));
}

export function createTombstonesForTransactions(
  transactions: FinanceTransaction[],
  options?: { deletedAt?: string; deviceId?: string }
): SyncTombstone[] {
  const deletedAt = options?.deletedAt || new Date().toISOString();
  const deviceId = options?.deviceId || getOrCreateDeviceId();

  return transactions.map((tx) => ({
    id: tx.id,
    canonicalKey: getTransactionCanonicalKey(tx),
    cycleKey: tx.competencia,
    deletedAt,
    deviceId,
    entityType: 'transaction' as const,
  }));
}

export function createTombstonesForTransfers(
  transfers: InterTransferEntry[],
  options?: { deletedAt?: string; deviceId?: string }
): SyncTombstone[] {
  const deletedAt = options?.deletedAt || new Date().toISOString();
  const deviceId = options?.deviceId || getOrCreateDeviceId();

  return transfers.map((tr) => ({
    id: tr.id,
    canonicalKey: `transfer|${tr.competencia}|${tr.origin.toLowerCase()}|${Math.round(tr.grossAmount * 100)}|${tr.date}`,
    cycleKey: tr.competencia,
    deletedAt,
    deviceId,
    entityType: 'transfer' as const,
  }));
}

/**
 * Merges local and remote tombstones keeping the latest `deletedAt` per unique `(entityType, id)` / `(entityType, canonicalKey)`.
 */
export function mergeTombstones(
  localList: SyncTombstone[] = [],
  remoteList: SyncTombstone[] = []
): SyncTombstone[] {
  const byId = new Map<string, SyncTombstone>();

  const ingest = (entry: SyncTombstone) => {
    const id = (entry.id || '').trim();
    const canonicalKey = (entry.canonicalKey || '').trim();
    const cycleKey = (entry.cycleKey || '').trim();
    const deletedAt = (entry.deletedAt || '').trim();
    if (!id && !canonicalKey) return;
    if (!deletedAt) return;

    const mapKey = `${entry.entityType || 'transaction'}::${id || canonicalKey}`;
    const existing = byId.get(mapKey);
    if (!existing || parseIsoMs(deletedAt) >= parseIsoMs(existing.deletedAt)) {
      byId.set(mapKey, {
        id: id || existing?.id || '',
        canonicalKey: canonicalKey || existing?.canonicalKey || '',
        cycleKey: cycleKey || existing?.cycleKey || '',
        deletedAt,
        deviceId: (entry.deviceId || existing?.deviceId || 'DEV-REMOTE').trim(),
        entityType: entry.entityType || existing?.entityType || 'transaction',
      });
    }
  };

  for (const t of localList) ingest(t);
  for (const t of remoteList) ingest(t);

  return Array.from(byId.values())
    .sort((a, b) => parseIsoMs(b.deletedAt) - parseIsoMs(a.deletedAt))
    .slice(0, MAX_TOMBSTONES);
}

/**
 * Checks whether a transaction is logically deleted by any tombstone whose `deletedAt`
 * is equal to or newer than the transaction's latest timestamp.
 *
 * Domain guard:
 * - Zeu's 2 linked lines (`comissao_20` vs `fixo_mensal`) carry distinct canonical slugs
 *   (`zeu_comissao20` vs `zeu_fixomensal`), so deleting one NEVER tombstones the sibling line.
 */
export function isTransactionTombstoned(
  tx: FinanceTransaction,
  tombstones: SyncTombstone[]
): boolean {
  if (!tombstones || tombstones.length === 0) return false;
  const txCanon = getTransactionCanonicalKey(tx);
  const txTs = getTransactionTimestampMs(tx);

  for (const tomb of tombstones) {
    if (tomb.entityType === 'transfer') continue;
    if (tomb.cycleKey && tomb.cycleKey !== tx.competencia) continue;

    const tombTs = parseIsoMs(tomb.deletedAt);
    // If the record was explicitly updated AFTER the tombstone, it is NOT tombstoned
    if (txTs > 0 && tombTs > 0 && tombTs < txTs) continue;

    if (tomb.id && tomb.id === tx.id) return true;
    if (tomb.canonicalKey && canonicalKeysCollide(tomb.canonicalKey, txCanon)) {
      return true;
    }
  }
  return false;
}

export function isTransferTombstoned(
  tr: InterTransferEntry,
  tombstones: SyncTombstone[]
): boolean {
  if (!tombstones || tombstones.length === 0) return false;
  const trTs = getTransferTimestampMs(tr);

  for (const tomb of tombstones) {
    if (tomb.entityType && tomb.entityType !== 'transfer') continue;
    if (tomb.cycleKey && tomb.cycleKey !== tr.competencia) continue;

    const tombTs = parseIsoMs(tomb.deletedAt);
    if (trTs > 0 && tombTs > 0 && tombTs < trTs) continue;

    if (tomb.id && tomb.id === tr.id) return true;
  }
  return false;
}

/**
 * Appends tombstones into `db.tombstones`, strictly filtering out any cycle with `Status = Travado`.
 */
export function appendTombstonesRespectingLock(
  db: LocalFinanceDB,
  incomingTombstones: SyncTombstone[]
): SyncTombstone[] {
  const allowed = incomingTombstones.filter(
    (t) => !t.cycleKey || !isCycleLocked(db, t.cycleKey)
  );
  if (allowed.length === 0) return db.tombstones || [];
  return mergeTombstones(db.tombstones || [], allowed);
}
