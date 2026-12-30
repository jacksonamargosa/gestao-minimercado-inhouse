import { APP_BRAND_NAME, DEFAULT_SPREADSHEET_NAME } from '../config/appDefaults';
import {
  classifyTransactionFlow,
  computeCyclePayableBreakdown,
  computeInterCashSummary,
  computeMonthTotals,
  findCycleDuplicatePairs,
  getActiveCards,
  getCycleHistoricalFallback,
  getEffectiveTransactionsForCompetencia,
  getLatestCheckpointForCompetencia,
  getUnresolvedInvoiceReconciliationsForCycle,
  isCycleLocked,
  isInternalTransferMirrorTransaction,
  isPartnerAdvanceTransaction,
} from '../storage/localDb';
import type { LocalFinanceDB, SheetComparisonReport } from '../types/finance';
import {
  addMonthsToCompetencia,
  formatBRL,
  formatCompetenciaLong,
  formatCompetenciaMMYYYY,
  getTodayISO,
} from './format';

export interface PartnerReportCardRow {
  cardName: string;
  grossDebits: number;
  discountsCredits: number;
  netTotal: number;
  itemCount: number;
  inCostUnpaidCount: number;
  inCostUnpaidTotal: number;
  resumoTotalBRL: number | null;
  resumoDiffBRL: number | null;
  conferenceStatus: 'conferido' | 'pendente' | 'divergente' | 'sem_lancamentos';
  conferenceLabel: string;
}

export interface PartnerReportOtherSlice {
  label: string;
  count: number;
  total: number;
  paidTotal: number;
  pendingCount: number;
}

export interface PartnerClosingReportOverrides {
  totalEntradas?: number;
  totalSaidas?: number;
  saldo?: number;
  notes?: string;
  compareReport?: SheetComparisonReport | null;
  emittedAt?: Date;
}

export interface PartnerReportPillarStatus {
  key: 'atacadao' | 'inter' | 'recebiveis';
  label: string;
  status: 'ok' | 'pendente' | 'divergente' | 'estimativa';
  statusLabel: string;
  detail: string;
  valueBRL: number;
}

export interface PartnerClosingReportData {
  appName: string;
  unitName: string;
  competencia: string;
  competenciaMMYYYY: string;
  competenciaLong: string;
  statusLabel: 'Travado' | 'Aberto';
  isLocked: boolean;
  isHistoricalConsolidated: boolean;
  spreadsheetName: string;
  emittedAtISO: string;
  emittedAtBR: string;
  suggestedFilename: string;
  entradas: number;
  saidas: number;
  saldo: number;
  cards: PartnerReportCardRow[];
  cardsActiveCount: number;
  cardsWithActivityCount: number;
  cardsTotalGross: number;
  cardsTotalDiscounts: number;
  cardsTotalNet: number;
  cardsTotalItems: number;
  cardsTotalUnpaidItems: number;
  cardsTotalUnpaidAmount: number;
  cardsDivergentCount: number;
  recorrentes: PartnerReportOtherSlice;
  avulsosPix: PartnerReportOtherSlice;
  demaisSaidasTotal: number;
  demaisSaidasCount: number;
  sheetReferencePaidBRL: number | null;
  sheetReferenceSource: string | null;
  diffVsSheetBRL: number;
  hasSheetDivergence: boolean;
  evandroPendingCount: number;
  evandroFlaggedCount: number;
  pendingInterTransfersCount: number;
  suspectedDuplicatesCount: number;
  pillarsStatus: PartnerReportPillarStatus[];
  transitionDelta: {
    nextCompetencia: string;
    nextCompetenciaMMYYYY: string;
    pendingCurrentCount: number;
    pendingCurrentBRL: number;
    nextCycleCardsCount: number;
    nextCycleCardsBRL: number;
    nextCycleOtherCount: number;
    nextCycleOtherBRL: number;
    nextCycleLoadedCount: number;
    nextCycleLoadedTotalBRL: number;
    deltaNextMinusPendingBRL: number;
  };
  pendencias: string[];
  observacoes: string;
  whatsappText: string;
  whatsappUrl: string;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const rounded = Number(n.toFixed(2));
  return Math.abs(rounded) < 0.005 ? 0 : rounded;
}

export function formatSuggestedClosingFilename(
  competencia: string,
  referenceDate: Date = new Date()
): string {
  const yyyy = referenceDate.getFullYear();
  const mm = String(referenceDate.getMonth() + 1).padStart(2, '0');
  const dd = String(referenceDate.getDate()).padStart(2, '0');
  const safeComp = /^\d{4}-\d{2}$/.test(competencia) ? competencia : getTodayISO().slice(0, 7);
  return `${yyyy}${mm}${dd}_Fechamento_InHouse_${safeComp}`;
}

function formatDateTimeBR(dt: Date): string {
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} às ${hh}:${min}`;
}

function buildShortCardLabel(cardName: string): string {
  if (/atacad/i.test(cardName)) return 'Atacadão';
  if (/inter/i.test(cardName)) return 'Inter';
  if (/evandro/i.test(cardName)) return 'Evandro';
  return cardName;
}

export function buildPartnerClosingWhatsAppText(
  data: Omit<PartnerClosingReportData, 'whatsappText' | 'whatsappUrl'>
): string {
  const lines: string[] = [];

  lines.push(
    `*Fechamento Minimercado InHouse (Palm Ville) — ${data.competenciaMMYYYY} (${data.statusLabel})*`
  );
  lines.push('');
  lines.push('*Resumo do Mês*');
  lines.push(`• Entradas: ${formatBRL(data.entradas)}`);
  lines.push(`• Saídas: ${formatBRL(data.saidas)}`);
  lines.push(`• Saldo: ${formatBRL(data.saldo)}`);
  lines.push('');

  const discountSuffix =
    data.cardsTotalDiscounts > 0.005
      ? ` · desc. −${formatBRL(data.cardsTotalDiscounts)}`
      : '';
  lines.push(
    `*Cartões (Líquido):* ${formatBRL(data.cardsTotalNet)} (${data.cardsTotalItems} itens${discountSuffix})`
  );

  const visibleCards = data.cards.filter((c) => c.itemCount > 0 || Math.abs(c.netTotal) > 0.005);
  if (visibleCards.length > 0) {
    for (const card of visibleCards) {
      const shortName = buildShortCardLabel(card.cardName);
      const cardDisc =
        card.discountsCredits > 0.005
          ? ` (bruto ${formatBRL(card.grossDebits)}, desc. −${formatBRL(card.discountsCredits)})`
          : '';
      lines.push(`• ${shortName}: ${formatBRL(card.netTotal)}${cardDisc}`);
    }
  } else {
    lines.push('• Sem lançamentos detalhados de cartão no ciclo');
  }

  lines.push(
    `*Demais saídas (Recorrentes/Avulsos/Pix):* ${formatBRL(data.demaisSaidasTotal)} (${data.demaisSaidasCount} itens)`
  );

  if (data.pillarsStatus && data.pillarsStatus.length > 0) {
    lines.push('');
    lines.push('*Status dos 3 Pilares (Atacadão · Inter · Recebíveis):*');
    for (const pillar of data.pillarsStatus) {
      lines.push(
        `• ${pillar.label}: ${pillar.statusLabel} · ${formatBRL(pillar.valueBRL)} (${pillar.detail})`
      );
    }
  }

  if (data.pendencias.length > 0) {
    lines.push('');
    lines.push(`*Conferência pendente:* ${data.pendencias.join(' · ')}`);
  }

  if (data.hasSheetDivergence && data.sheetReferencePaidBRL !== null) {
    const sign = data.diffVsSheetBRL > 0 ? '+' : '−';
    lines.push(
      `*Divergência vs. planilha:* ${sign}${formatBRL(Math.abs(data.diffVsSheetBRL))} (App ${formatBRL(data.saidas)} × Planilha ${formatBRL(data.sheetReferencePaidBRL)})`
    );
  }

  const td = data.transitionDelta;
  const deltaSign =
    td.deltaNextMinusPendingBRL > 0.005
      ? '+'
      : td.deltaNextMinusPendingBRL < -0.005
        ? '−'
        : '';
  lines.push('');
  lines.push(`*Transição (${data.competenciaMMYYYY} → ${td.nextCompetenciaMMYYYY}):*`);
  lines.push(
    `• Pendências conferência ${data.competenciaMMYYYY}: ${formatBRL(td.pendingCurrentBRL)} (${td.pendingCurrentCount} itens)`
  );
  lines.push(
    `• Compromissos já lançados em ${td.nextCompetenciaMMYYYY}: ${formatBRL(td.nextCycleLoadedTotalBRL)} (${td.nextCycleLoadedCount} itens · Cartões ${formatBRL(td.nextCycleCardsBRL)} + Fixos/Outros ${formatBRL(td.nextCycleOtherBRL)})`
  );
  lines.push(
    `• Delta de transição (${td.nextCompetenciaMMYYYY} − pendentes ${data.competenciaMMYYYY}): ${deltaSign}${formatBRL(Math.abs(td.deltaNextMinusPendingBRL))}`
  );

  lines.push('');
  lines.push(`Base: ${data.spreadsheetName}`);

  return lines.join('\n');
}

export function buildPartnerClosingReport(
  db: LocalFinanceDB,
  competencia: string,
  overrides: PartnerClosingReportOverrides = {}
): PartnerClosingReportData {
  const now = overrides.emittedAt || new Date();
  const totals = computeMonthTotals(db, competencia);
  const interSummary = computeInterCashSummary(db, competencia);
  const latestCheckpoint = getLatestCheckpointForCompetencia(db, competencia);
  const payableBreakdown = computeCyclePayableBreakdown(db, competencia);
  const historicalFallback = getCycleHistoricalFallback(db, competencia);
  const savedClosing = db.monthlyClosings?.[competencia];
  const histRec = db.historicoFechamento?.[competencia] || null;
  const isHistoricalConsolidated = Boolean(
    historicalFallback.isHistoricalConsolidatedFallback && historicalFallback.record
  );
  const locked = isCycleLocked(db, competencia) || historicalFallback.isTravado;
  const statusLabel: 'Travado' | 'Aberto' = locked ? 'Travado' : 'Aberto';

  const spreadsheetName = (
    db.sheetsMeta?.spreadsheetName ||
    DEFAULT_SPREADSHEET_NAME
  ).trim();

  // Compute canonical Entradas, Saídas, Saldo without modifying any financial rule
  const pwaVal =
    interSummary.pwaInhouseToInter > 0
      ? interSummary.pwaInhouseToInter
      : savedClosing?.interPwaInhouseTotal ?? 0;
  const shoppbudVal =
    interSummary.shoppbudToInter > 0
      ? interSummary.shoppbudToInter
      : latestCheckpoint?.availableShoppbud ??
        savedClosing?.shoppbudAvailable ??
        savedClosing?.netReceived ??
        totals.faturamento ??
        0;
  const pagbankVal =
    interSummary.pagbankToInter > 0
      ? interSummary.pagbankToInter
      : latestCheckpoint?.pagbankBalance ?? savedClosing?.pagbankBalance ?? 0;
  const zeuVal =
    interSummary.zeuGrossToInter > 0
      ? interSummary.zeuGrossToInter
      : savedClosing?.interZeuGrossTotal ?? savedClosing?.totalRecoveredByZeu ?? 0;

  const computedEntradas =
    histRec && locked && !historicalFallback.hasDetailedData
      ? histRec.totalEntradasInter
      : round2(pwaVal + shoppbudVal + pagbankVal + zeuVal);
  const computedSaidas =
    histRec && locked && !historicalFallback.hasDetailedData
      ? histRec.totalCompromissos
      : totals.custoOperacionalSaidas;
  const computedSaldo =
    histRec && locked && !historicalFallback.hasDetailedData
      ? histRec.liquidoTotal
      : round2(computedEntradas - computedSaidas);

  const entradas = round2(overrides.totalEntradas ?? computedEntradas);
  const saidas = round2(overrides.totalSaidas ?? computedSaidas);
  const saldo = round2(overrides.saldo ?? round2(entradas - saidas));

  // Cards breakdown matching CycleCardsStrip & computeCyclePayableBreakdown 1-to-1
  const activeCards = getActiveCards(db);
  const cycleTxs = getEffectiveTransactionsForCompetencia(db, competencia);
  const recs = db.invoiceReconciliationByCycle?.[competencia] || [];
  const recMap = new Map<
    string,
    { diffBRL: number; resumoTotalBRL: number; adjustmentConfirmed: boolean }
  >();
  for (const r of recs) {
    recMap.set(r.cardName, {
      diffBRL: r.diffBRL,
      resumoTotalBRL: r.resumoTotalBRL,
      adjustmentConfirmed: Boolean(r.adjustmentConfirmed),
    });
  }

  const cardStatMap = new Map<
    string,
    {
      grossDebits: number;
      discountsCredits: number;
      netTotal: number;
      itemCount: number;
      inCostUnpaidCount: number;
      inCostUnpaidTotal: number;
    }
  >();

  for (const card of activeCards) {
    cardStatMap.set(card.name, {
      grossDebits: 0,
      discountsCredits: 0,
      netTotal: 0,
      itemCount: 0,
      inCostUnpaidCount: 0,
      inCostUnpaidTotal: 0,
    });
  }

  let evandroPendingCount = 0;
  let evandroFlaggedCount = 0;

  for (const tx of cycleTxs) {
    if (isInternalTransferMirrorTransaction(tx)) continue;
    if (tx.evandroConferenciaStatus === 'pendente_conferencia') evandroPendingCount += 1;
    if (tx.evandroConferenciaStatus === 'ajuste_solicitado') {
      evandroFlaggedCount += 1;
    }

    const isCard = tx.kind === 'cartao' || Boolean(tx.cardName);
    if (!isCard) continue;
    if (tx.linkedInvoiceId) continue;
    if (isPartnerAdvanceTransaction(tx)) continue;

    const flow = classifyTransactionFlow(tx, competencia);
    if (flow.isNaoSaida) continue;

    const cardKey = tx.cardName || 'Cartão Atacadão';
    const stat = cardStatMap.get(cardKey) || {
      grossDebits: 0,
      discountsCredits: 0,
      netTotal: 0,
      itemCount: 0,
      inCostUnpaidCount: 0,
      inCostUnpaidTotal: 0,
    };

    const amt = Number(tx.amount) || 0;
    if (amt >= 0) {
      stat.grossDebits = round2(stat.grossDebits + amt);
    } else {
      stat.discountsCredits = round2(stat.discountsCredits + Math.abs(amt));
    }
    stat.netTotal = round2(stat.netTotal + amt);
    stat.itemCount += 1;

    if (!tx.checked && !tx.excludedFromMonthCost) {
      stat.inCostUnpaidCount += 1;
      stat.inCostUnpaidTotal = round2(stat.inCostUnpaidTotal + amt);
    }
    cardStatMap.set(cardKey, stat);
  }

  const cards: PartnerReportCardRow[] = [];
  let cardsTotalGross = 0;
  let cardsTotalDiscounts = 0;
  let cardsTotalNet = 0;
  let cardsTotalItems = 0;
  let cardsTotalUnpaidItems = 0;
  let cardsTotalUnpaidAmount = 0;
  let cardsDivergentCount = 0;
  let cardsWithActivityCount = 0;

  for (const [cardName, stat] of cardStatMap.entries()) {
    const rec = recMap.get(cardName);
    const isManuallyConfirmed = Boolean(rec?.adjustmentConfirmed);
    const hasRecDiff = Boolean(rec && Math.abs(rec.diffBRL) > 0.01 && !isManuallyConfirmed);
    let conferenceStatus: PartnerReportCardRow['conferenceStatus'] = 'conferido';
    let conferenceLabel = 'Conferido';

    if (stat.itemCount === 0) {
      conferenceStatus = 'sem_lancamentos';
      conferenceLabel = 'Sem lançamentos';
    } else if (isManuallyConfirmed) {
      conferenceStatus = 'conferido';
      conferenceLabel = 'Fatura conferida';
    } else if (hasRecDiff && rec) {
      conferenceStatus = 'divergente';
      const sign = rec.diffBRL > 0 ? '+' : '−';
      conferenceLabel = `Divergência ${sign}${formatBRL(Math.abs(rec.diffBRL))}`;
      cardsDivergentCount += 1;
    } else if (stat.inCostUnpaidCount > 0) {
      conferenceStatus = 'pendente';
      conferenceLabel = `${stat.inCostUnpaidCount} em aberto`;
    } else {
      conferenceStatus = 'conferido';
      conferenceLabel = rec ? 'Conferido (Resumo OK)' : 'Conferido (Pago)';
    }

    if (stat.itemCount > 0 || Math.abs(stat.netTotal) > 0.005) {
      cardsWithActivityCount += 1;
    }

    cardsTotalGross = round2(cardsTotalGross + stat.grossDebits);
    cardsTotalDiscounts = round2(cardsTotalDiscounts + stat.discountsCredits);
    cardsTotalNet = round2(cardsTotalNet + stat.netTotal);
    cardsTotalItems += stat.itemCount;
    if (!isManuallyConfirmed) {
      cardsTotalUnpaidItems += stat.inCostUnpaidCount;
      cardsTotalUnpaidAmount = round2(cardsTotalUnpaidAmount + stat.inCostUnpaidTotal);
    }

    cards.push({
      cardName,
      grossDebits: stat.grossDebits,
      discountsCredits: stat.discountsCredits,
      netTotal: stat.netTotal,
      itemCount: stat.itemCount,
      inCostUnpaidCount: isManuallyConfirmed ? 0 : stat.inCostUnpaidCount,
      inCostUnpaidTotal: isManuallyConfirmed ? 0 : stat.inCostUnpaidTotal,
      resumoTotalBRL: rec ? rec.resumoTotalBRL : null,
      resumoDiffBRL: rec ? rec.diffBRL : null,
      conferenceStatus,
      conferenceLabel,
    });
  }

  // Recorrentes & Avulsos/Pix from official payable breakdown + paid/pending stats
  const countOtherStatus = (items: { id: string }[]) => {
    const idSet = new Set(items.map((i) => i.id));
    let paidTotal = 0;
    let pendingCount = 0;
    let pendingTotal = 0;
    for (const tx of cycleTxs) {
      if (!idSet.has(tx.id)) continue;
      if (tx.checked) {
        paidTotal = round2(paidTotal + (tx.paidAmount || tx.amount));
      } else {
        pendingCount += 1;
        pendingTotal = round2(pendingTotal + (Number(tx.amount) || 0));
      }
    }
    return { paidTotal, pendingCount, pendingTotal };
  };

  const recStatus = countOtherStatus(payableBreakdown.recorrentes.items);
  const avulsosStatus = countOtherStatus(payableBreakdown.avulsosPix.items);

  const recorrentes: PartnerReportOtherSlice = {
    label: 'Fixos & Recorrentes (Boletos/Pix)',
    count: payableBreakdown.recorrentes.count,
    total: payableBreakdown.recorrentes.total,
    paidTotal: recStatus.paidTotal,
    pendingCount: recStatus.pendingCount,
  };

  const avulsosPix: PartnerReportOtherSlice = {
    label: 'Avulsos / Pix / Dinheiro',
    count: payableBreakdown.avulsosPix.count,
    total: payableBreakdown.avulsosPix.total,
    paidTotal: avulsosStatus.paidTotal,
    pendingCount: avulsosStatus.pendingCount,
  };

  const demaisSaidasTotal = round2(recorrentes.total + avulsosPix.total);
  const demaisSaidasCount = recorrentes.count + avulsosPix.count;

  // Sheet comparison: Saídas do App vs. Pago / Saídas na Planilha
  const cmp = overrides.compareReport;
  let sheetReferencePaidBRL: number | null = null;
  let sheetReferenceSource: string | null = null;

  if (cmp?.cycleDiffDetails && cmp.cycleDiffDetails.competencia === competencia) {
    sheetReferencePaidBRL = round2(cmp.cycleDiffDetails.sheetTotalBRL);
    sheetReferenceSource = 'Comparativo App × Planilha';
  } else if (
    cmp?.cycleComparison?.hasHistoricoRow &&
    cmp.cycleComparison.competencia === competencia
  ) {
    sheetReferencePaidBRL = round2(cmp.cycleComparison.sheetHistoricoSaidas);
    sheetReferenceSource = 'Historico_Fechamento (Planilha)';
  } else if (histRec) {
    if (histRec.pagoNoCiclo > 0) {
      sheetReferencePaidBRL = round2(histRec.pagoNoCiclo);
      sheetReferenceSource = 'Pago na planilha (Historico_Fechamento)';
    } else if (histRec.totalCompromissos > 0) {
      sheetReferencePaidBRL = round2(histRec.totalCompromissos);
      sheetReferenceSource = 'Saídas na planilha (Historico_Fechamento)';
    }
  }

  const diffVsSheetBRL =
    sheetReferencePaidBRL !== null ? round2(saidas - sheetReferencePaidBRL) : 0;
  const hasSheetDivergence =
    sheetReferencePaidBRL !== null && Math.abs(diffVsSheetBRL) > 0.01;

  // Pending checks summary
  const unresolvedInvoices = getUnresolvedInvoiceReconciliationsForCycle(db, competencia);
  const suspectedDuplicates = findCycleDuplicatePairs(cycleTxs, db.ignoredDuplicatePairs);
  const pendencias: string[] = [];

  if (cardsTotalUnpaidItems > 0) {
    pendencias.push(
      `${cardsTotalUnpaidItems} item(ns) de cartão em aberto (${formatBRL(cardsTotalUnpaidAmount)})`
    );
  }
  if (unresolvedInvoices.length > 0) {
    pendencias.push(
      `${unresolvedInvoices.length} fatura(s) com divergência vs. resumo oficial`
    );
  }
  if (recorrentes.pendingCount + avulsosPix.pendingCount > 0) {
    pendencias.push(
      `${recorrentes.pendingCount + avulsosPix.pendingCount} conta(s) fixa(s)/avulsa(s) em aberto`
    );
  }
  if (evandroPendingCount > 0) {
    pendencias.push(`${evandroPendingCount} item(ns) aguardando conferência do Evandro`);
  }
  if (evandroFlaggedCount > 0) {
    pendencias.push(`${evandroFlaggedCount} item(ns) sinalizado(s) como divergente/pessoal`);
  }
  if (interSummary.pendingCount > 0) {
    pendencias.push(`${interSummary.pendingCount} transferência(s) Inter pendente(s)`);
  }
  if (suspectedDuplicates.length > 0) {
    pendencias.push(`${suspectedDuplicates.length} possível(is) duplicidade(s) para revisão`);
  }

  const observacoes = (
    overrides.notes ??
    savedClosing?.notes ??
    histRec?.observacoes ??
    ''
  ).trim();

  const nextCompetencia = addMonthsToCompetencia(competencia, 1);
  const nextCycleBreakdown = computeCyclePayableBreakdown(db, nextCompetencia);
  const pendingCurrentCount =
    cardsTotalUnpaidItems + recorrentes.pendingCount + avulsosPix.pendingCount;
  const pendingCurrentBRL = round2(
    cardsTotalUnpaidAmount + recStatus.pendingTotal + avulsosStatus.pendingTotal
  );
  const nextCycleCardsCount = nextCycleBreakdown.cartoes.count;
  const nextCycleCardsBRL = round2(nextCycleBreakdown.cartoes.total);
  const nextCycleOtherCount =
    nextCycleBreakdown.recorrentes.count + nextCycleBreakdown.avulsosPix.count;
  const nextCycleOtherBRL = round2(
    nextCycleBreakdown.recorrentes.total + nextCycleBreakdown.avulsosPix.total
  );
  const nextCycleLoadedCount = nextCycleCardsCount + nextCycleOtherCount;
  const nextCycleLoadedTotalBRL = round2(nextCycleCardsBRL + nextCycleOtherBRL);
  const deltaNextMinusPendingBRL = round2(nextCycleLoadedTotalBRL - pendingCurrentBRL);

  const transitionDelta = {
    nextCompetencia,
    nextCompetenciaMMYYYY: formatCompetenciaMMYYYY(nextCompetencia),
    pendingCurrentCount,
    pendingCurrentBRL,
    nextCycleCardsCount,
    nextCycleCardsBRL,
    nextCycleOtherCount,
    nextCycleOtherBRL,
    nextCycleLoadedCount,
    nextCycleLoadedTotalBRL,
    deltaNextMinusPendingBRL,
  };

  const atacadaoCard = cards.find((c) => /atacad/i.test(c.cardName));
  const interCard = cards.find((c) => /inter/i.test(c.cardName));
  const mapCardToPillar = (
    key: 'atacadao' | 'inter',
    label: string,
    card?: PartnerReportCardRow
  ): PartnerReportPillarStatus => {
    if (!card || card.itemCount === 0) {
      return {
        key,
        label,
        status: 'estimativa',
        statusLabel: 'Sem fatura lançada',
        detail: '0 itens no ciclo',
        valueBRL: 0,
      };
    }
    if (card.conferenceStatus === 'divergente') {
      return {
        key,
        label,
        status: 'divergente',
        statusLabel: card.conferenceLabel,
        detail: `${card.itemCount} itens`,
        valueBRL: card.netTotal,
      };
    }
    if (card.conferenceStatus === 'pendente') {
      return {
        key,
        label,
        status: 'pendente',
        statusLabel: `Em aberto (${card.inCostUnpaidCount} pendentes)`,
        detail: `${card.itemCount} itens`,
        valueBRL: card.netTotal,
      };
    }
    return {
      key,
      label,
      status: 'ok',
      statusLabel: 'Conferida',
      detail: `${card.itemCount} itens conciliados`,
      valueBRL: card.netTotal,
    };
  };

  const confirmedRealInflows = round2(
    interSummary.pwaInhouseToInter +
      interSummary.shoppbudToInter +
      interSummary.pagbankToInter +
      interSummary.zeuGrossToInter
  );
  const recebiveisPillar: PartnerReportPillarStatus =
    confirmedRealInflows > 0 && interSummary.pendingCount === 0
      ? {
          key: 'recebiveis',
          label: 'Recebíveis',
          status: 'ok',
          statusLabel: 'Confirmados (Real)',
          detail: 'Entradas confirmadas no extrato Inter',
          valueBRL: confirmedRealInflows,
        }
      : confirmedRealInflows > 0
        ? {
            key: 'recebiveis',
            label: 'Recebíveis',
            status: 'pendente',
            statusLabel: `Parcial (${interSummary.pendingCount} pend.)`,
            detail: `${interSummary.pendingCount} transferência(s) Inter pendente(s)`,
            valueBRL: confirmedRealInflows,
          }
        : {
            key: 'recebiveis',
            label: 'Recebíveis',
            status: 'estimativa',
            statusLabel: 'Estimativa / Sem entradas reais',
            detail: 'Aguardando confirmação no extrato Inter',
            valueBRL: entradas,
          };

  const pillarsStatus: PartnerReportPillarStatus[] = [
    mapCardToPillar('atacadao', 'Atacadão', atacadaoCard),
    mapCardToPillar('inter', 'Banco Inter', interCard),
    recebiveisPillar,
  ];

  const baseData: Omit<PartnerClosingReportData, 'whatsappText' | 'whatsappUrl'> = {
    appName: `Gestão Minimercado InHouse · ${APP_BRAND_NAME}`,
    unitName: 'Minimercado InHouse — Palm Ville',
    competencia,
    competenciaMMYYYY: formatCompetenciaMMYYYY(competencia),
    competenciaLong: formatCompetenciaLong(competencia),
    statusLabel,
    isLocked: locked,
    isHistoricalConsolidated,
    spreadsheetName,
    emittedAtISO: now.toISOString(),
    emittedAtBR: formatDateTimeBR(now),
    suggestedFilename: formatSuggestedClosingFilename(competencia, now),
    entradas,
    saidas,
    saldo,
    cards,
    cardsActiveCount: activeCards.length,
    cardsWithActivityCount,
    cardsTotalGross,
    cardsTotalDiscounts,
    cardsTotalNet,
    cardsTotalItems,
    cardsTotalUnpaidItems,
    cardsTotalUnpaidAmount,
    cardsDivergentCount,
    recorrentes,
    avulsosPix,
    demaisSaidasTotal,
    demaisSaidasCount,
    sheetReferencePaidBRL,
    sheetReferenceSource,
    diffVsSheetBRL,
    hasSheetDivergence,
    evandroPendingCount,
    evandroFlaggedCount,
    pendingInterTransfersCount: interSummary.pendingCount,
    suspectedDuplicatesCount: suspectedDuplicates.length,
    pillarsStatus,
    transitionDelta,
    pendencias,
    observacoes,
  };

  const whatsappText = buildPartnerClosingWhatsAppText(baseData);
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(whatsappText)}`;

  return {
    ...baseData,
    whatsappText,
    whatsappUrl,
  };
}
