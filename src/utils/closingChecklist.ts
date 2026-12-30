import type { LocalFinanceDB } from '../types/finance';
import {
  computeInterCashSummary,
  getEffectiveTransactionsForCompetencia,
} from '../storage/localDb';
import {
  detectCrossCycleInvoicePixDuplicates,
  summarizeOutflowNature,
} from './duplicityAudit';
import { formatBRL } from './format';

export type ClosingChecklistItemId =
  | 'cloudSync'
  | 'atacadao'
  | 'inter'
  | 'recebiveis'
  | 'zeuNoDoubleCount';

export interface ClosingChecklistItemDef {
  id: ClosingChecklistItemId;
  label: string;
}

export const CLOSING_CHECKLIST_ITEMS: ClosingChecklistItemDef[] = [
  {
    id: 'cloudSync',
    label: 'Venda Bruta e Recebidos de Zeu sincronizados na nuvem (sem pendências)',
  },
  {
    id: 'atacadao',
    label: 'Fatura Atacadão importada e conciliada (parcelas k/N e encargos separados)',
  },
  {
    id: 'inter',
    label: 'Fatura Banco Inter importada e conciliada (sem duplicidade de PIX/crédito)',
  },
  {
    id: 'recebiveis',
    label: 'Recebíveis do ciclo confirmados (substituindo estimativa pela entrada real)',
  },
  {
    id: 'zeuNoDoubleCount',
    label: 'Sem dupla contagem do Acerto Zeu nas Saídas reais',
  },
];

export interface CycleClosingChecklistState {
  items: Record<ClosingChecklistItemId, boolean>;
  partialClosingConfirmed: boolean;
  updatedAt?: string;
}

export interface ClosingChecklistGateResult {
  checkedCount: number;
  totalCount: number;
  allChecked: boolean;
  partialClosingConfirmed: boolean;
  canLock: boolean;
  missingLabels: string[];
}

export const CLOSING_CHECKLIST_STORAGE_KEY = 'inhouse_closing_checklist_v1';
export const CLOSING_CHECKLIST_EVENT = 'inhouse-closing-checklist-changed';

export function createEmptyCycleChecklist(): CycleClosingChecklistState {
  return {
    items: {
      cloudSync: false,
      atacadao: false,
      inter: false,
      recebiveis: false,
      zeuNoDoubleCount: false,
    },
    partialClosingConfirmed: false,
  };
}

export function loadCycleClosingChecklist(competencia: string): CycleClosingChecklistState {
  if (typeof window === 'undefined' || !competencia) {
    return createEmptyCycleChecklist();
  }
  try {
    const raw = window.localStorage.getItem(CLOSING_CHECKLIST_STORAGE_KEY);
    if (!raw) return createEmptyCycleChecklist();
    const parsed = JSON.parse(raw) as Record<string, Partial<CycleClosingChecklistState>>;
    const entry = parsed?.[competencia];
    if (!entry) return createEmptyCycleChecklist();
    return {
      items: {
        cloudSync: Boolean(entry.items?.cloudSync),
        atacadao: Boolean(entry.items?.atacadao),
        inter: Boolean(entry.items?.inter),
        recebiveis: Boolean(entry.items?.recebiveis),
        zeuNoDoubleCount: Boolean(entry.items?.zeuNoDoubleCount),
      },
      partialClosingConfirmed: Boolean(entry.partialClosingConfirmed),
      updatedAt: entry.updatedAt,
    };
  } catch {
    return createEmptyCycleChecklist();
  }
}

export function saveCycleClosingChecklist(
  competencia: string,
  state: CycleClosingChecklistState
): CycleClosingChecklistState {
  const next: CycleClosingChecklistState = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined' && competencia) {
    try {
      const raw = window.localStorage.getItem(CLOSING_CHECKLIST_STORAGE_KEY);
      const map = raw ? (JSON.parse(raw) as Record<string, CycleClosingChecklistState>) : {};
      map[competencia] = next;
      window.localStorage.setItem(CLOSING_CHECKLIST_STORAGE_KEY, JSON.stringify(map));
      window.dispatchEvent(
        new CustomEvent(CLOSING_CHECKLIST_EVENT, { detail: { competencia } })
      );
    } catch {
      // Ignore storage quota issues
    }
  }
  return next;
}

export function evaluateClosingChecklistGate(
  state: CycleClosingChecklistState
): ClosingChecklistGateResult {
  const missingLabels = CLOSING_CHECKLIST_ITEMS.filter((item) => !state.items[item.id]).map(
    (item) => item.label
  );
  const totalCount = CLOSING_CHECKLIST_ITEMS.length;
  const checkedCount = totalCount - missingLabels.length;
  const allChecked = missingLabels.length === 0;
  const canLock = allChecked || Boolean(state.partialClosingConfirmed);
  return {
    checkedCount,
    totalCount,
    allChecked,
    partialClosingConfirmed: Boolean(state.partialClosingConfirmed),
    canLock,
    missingLabels,
  };
}

export interface ClosingChecklistDiagnosticHints {
  hints: Record<ClosingChecklistItemId, { text: string; tone: 'ok' | 'warn' | 'neutral' }>;
  natureSummary: ReturnType<typeof summarizeOutflowNature>;
  crossCyclePixAlertsCount: number;
}

export function computeClosingChecklistDiagnostics(
  db: LocalFinanceDB,
  competencia: string,
  pendingSyncCount = 0
): ClosingChecklistDiagnosticHints {
  const cycleTxs = getEffectiveTransactionsForCompetencia(db, competencia);
  const natureSummary = summarizeOutflowNature(cycleTxs, competencia);
  const crossCycleAlerts = detectCrossCycleInvoicePixDuplicates(db, competencia);
  const interSummary = computeInterCashSummary(db, competencia);
  const recs = db.invoiceReconciliationByCycle?.[competencia] || [];

  const atacadaoTxs = cycleTxs.filter((tx) => /atacad/i.test(tx.cardName || ''));
  const atacadaoRec = recs.find((r) => /atacad/i.test(r.cardName));
  const interCardTxs = cycleTxs.filter((tx) => /inter/i.test(tx.cardName || ''));
  const interCardRec = recs.find((r) => /inter/i.test(r.cardName));

  const simState = db.simulationByCycle?.[competencia];
  const latestGrossRec = (simState?.grossSalesRecords || [])
    .slice()
    .sort((a, b) => (b.updatedAt || b.referenceDate || '').localeCompare(a.updatedAt || a.referenceDate || ''))[0];
  const grossVal = Number(latestGrossRec?.amount || 0);
  const zeuTotal = Number(
    (simState?.zeuReceipts || []).reduce((acc, item) => acc + (Number(item.amount) || 0), 0).toFixed(2)
  );

  const zeuOutflowMatches = cycleTxs.filter(
    (tx) =>
      !tx.excludedFromMonthCost &&
      /\b(?:acerto\s+zeu|comiss[aã]o\s+zeu|reembolso\s+zeu|destina[cç][aã]o\s+zeu)\b/i.test(
        tx.description || ''
      )
  );

  const realRecebiveis =
    interSummary.pwaInhouseToInter +
    interSummary.shoppbudToInter +
    interSummary.pagbankToInter +
    interSummary.zeuGrossToInter;

  return {
    natureSummary,
    crossCyclePixAlertsCount: crossCycleAlerts.length,
    hints: {
      cloudSync:
        pendingSyncCount > 0
          ? {
              text: `${pendingSyncCount} pendência(s) na fila · Venda ${formatBRL(grossVal)} · Zeu ${formatBRL(zeuTotal)}`,
              tone: 'warn',
            }
          : {
              text: `Sem pendências na fila · Venda ${formatBRL(grossVal)} · Zeu ${formatBRL(zeuTotal)}`,
              tone: grossVal > 0 ? 'ok' : 'neutral',
            },
      atacadao:
        atacadaoTxs.length === 0
          ? { text: 'Nenhum lançamento no Cartão Atacadão neste ciclo.', tone: 'warn' }
          : atacadaoRec && Math.abs(atacadaoRec.diffBRL) > 0.01 && !atacadaoRec.adjustmentConfirmed
            ? {
                text: `${atacadaoTxs.length} item(ns) · divergência de ${formatBRL(Math.abs(atacadaoRec.diffBRL))} vs. resumo`,
                tone: 'warn',
              }
            : {
                text: `${atacadaoTxs.length} item(ns) · Parcelas k/N: ${natureSummary.parcelasHerdadas.count} · Encargos: ${natureSummary.encargos.count}`,
                tone: atacadaoRec?.adjustmentConfirmed ? 'ok' : 'neutral',
              },
      inter:
        crossCycleAlerts.length > 0
          ? {
              text: `${crossCycleAlerts.length} alerta(s) de possível duplicidade fatura × PIX no ciclo`,
              tone: 'warn',
            }
          : interCardTxs.length === 0
            ? { text: 'Nenhum lançamento no Cartão Banco Inter neste ciclo.', tone: 'warn' }
            : interCardRec && Math.abs(interCardRec.diffBRL) > 0.01 && !interCardRec.adjustmentConfirmed
              ? {
                  text: `${interCardTxs.length} item(ns) · divergência de ${formatBRL(Math.abs(interCardRec.diffBRL))}`,
                  tone: 'warn',
                }
              : {
                  text: `${interCardTxs.length} item(ns) no Cartão Inter · sem duplicidade fatura × PIX`,
                  tone: interCardRec?.adjustmentConfirmed ? 'ok' : 'neutral',
                },
      recebiveis:
        realRecebiveis > 0 && interSummary.pendingCount === 0
          ? {
              text: `Entradas reais confirmadas: ${formatBRL(realRecebiveis)}`,
              tone: 'ok',
            }
          : realRecebiveis > 0
            ? {
                text: `Real: ${formatBRL(realRecebiveis)} · ${interSummary.pendingCount} transferência(s) pendente(s)`,
                tone: 'warn',
              }
            : {
                text: 'Nenhuma entrada real confirmada no extrato Inter neste ciclo (ainda em estimativa).',
                tone: 'warn',
              },
      zeuNoDoubleCount:
        zeuOutflowMatches.length > 0
          ? {
              text: `${zeuOutflowMatches.length} lançamento(s) com menção "Acerto/Comissão Zeu" nas saídas — confira`,
              tone: 'warn',
            }
          : {
              text: 'Nenhuma saída manual duplicando Acerto Zeu detectada no ciclo.',
              tone: 'ok',
            },
    },
  };
}
