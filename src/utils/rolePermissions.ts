import type { FinanceTransaction, UserRole } from '../types/finance';

export type OriginDisplayBadge = 'Manual' | 'Voz' | 'Foto' | 'Importado';

/**
 * Normaliza papel de usuário mantendo compatibilidade com registros existentes
 * ("master" | "socio" | "secundario").
 */
export function normalizeUserRoleInput(raw: unknown): UserRole {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (s === 'master' || s === 'admin' || s === 'administrador') return 'master';
  return 'secundario';
}

export function getRoleDisplayLabel(role: UserRole): string {
  return role === 'master' ? 'Master (Administrador)' : 'Sócio (Operacional)';
}

export function getRoleShortLabel(role: UserRole): string {
  return role === 'master' ? 'Master' : 'Sócio';
}

/**
 * Regra estrita de permissão para edição/exclusão de lançamentos:
 * - Ciclo Travado: NINGUÉM edita/exclui.
 * - Master (fora da simulação): pode editar/excluir normalmente em ciclos abertos.
 * - Sócio (Operacional): pode editar/excluir APENAS os lançamentos que ELE MESMO criou
 *   dentro de ciclos ABERTOS — nunca itens de ciclos travados, nunca itens criados pelo
 *   Master, nem faturas já importadas/conciliadas/aprovadas.
 */
export function canUserMutateTransaction(params: {
  tx: FinanceTransaction;
  currentUserEmail: string;
  cycleLocked: boolean;
  effectiveRole: UserRole;
  realRole?: UserRole;
  masterEmail?: string;
}): { allowed: boolean; reason?: string } {
  const { tx, currentUserEmail, cycleLocked, effectiveRole, realRole, masterEmail } = params;

  if (cycleLocked) {
    return { allowed: false, reason: 'Ciclo travado bloqueia edição e exclusão.' };
  }

  if (effectiveRole === 'master') {
    return { allowed: true };
  }

  // Regras do perfil Sócio (Operacional)
  if (
    tx.linkedInvoiceId ||
    tx.isClosedInvoice ||
    tx.checked ||
    tx.origem === 'importado_fatura' ||
    tx.origemLancamento === 'fatura_importada' ||
    tx.source === 'import' ||
    tx.evandroConferenciaStatus === 'aprovado_pix'
  ) {
    return {
      allowed: false,
      reason: 'Fatura ou item já conciliado/conferido não pode ser alterado pelo perfil Sócio.',
    };
  }

  const cleanActor = (currentUserEmail || '').trim().toLowerCase();
  const cleanOwner = (tx.createdBy || '').trim().toLowerCase();
  const cleanMaster = (masterEmail || '').trim().toLowerCase();

  if (!cleanActor || !cleanOwner || cleanOwner !== cleanActor) {
    return {
      allowed: false,
      reason: 'No perfil Sócio, você só pode editar ou excluir lançamentos criados pela sua própria conta.',
    };
  }

  // Se o usuário real for Sócio, nunca permitir alteração de itens cuja autoria seja do Master
  if (realRole !== 'master' && cleanMaster && cleanOwner === cleanMaster) {
    return {
      allowed: false,
      reason: 'Itens criados pelo Master não podem ser alterados pelo perfil Sócio.',
    };
  }

  // Em simulação Master -> Visão Sócio, bloquear itens criados fora da captura operacional
  if (realRole === 'master') {
    const isOperationalEntry =
      tx.origem === 'operador_evandro' ||
      tx.origem === 'voz' ||
      tx.origem === 'foto' ||
      tx.evandroConferenciaStatus === 'pendente_conferencia' ||
      tx.evandroConferenciaStatus === 'ajuste_solicitado';
    if (!isOperationalEntry) {
      return {
        allowed: false,
        reason: 'Modo Simulação Sócio: itens administrativos do Master permanecem protegidos.',
      };
    }
  }

  return { allowed: true };
}

/**
 * Padroniza o selo de origem exibido nos lançamentos:
 * "Manual" | "Voz" | "Foto" | "Importado".
 */
export function getTransactionOriginDisplayBadge(tx: FinanceTransaction): OriginDisplayBadge {
  if (tx.origem === 'voz' || tx.captureOrigin === 'audio') return 'Voz';
  if (tx.origem === 'foto' || tx.captureOrigin === 'foto') return 'Foto';
  if (
    tx.origem === 'importado_fatura' ||
    tx.origem === 'planilha' ||
    tx.origem === 'sms' ||
    tx.origemLancamento === 'fatura_importada' ||
    tx.source === 'import' ||
    tx.source === 'sheets'
  ) {
    return 'Importado';
  }
  return 'Manual';
}
