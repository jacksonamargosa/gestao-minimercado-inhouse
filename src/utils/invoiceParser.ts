import * as XLSX from 'xlsx';
import type {
  FinanceTransaction,
  ImportCardName,
  InvoiceItemCategory,
  InvoiceParseResult,
  InvoiceSummaryBlock,
  NextInvoiceReferenceItem,
  ParsedInvoiceItem,
} from '../types/finance';
import {
  addMonthsToCompetencia,
  generateId,
  getTodayISO,
  normalizeToISODate,
  parseBRL,
} from './format';
import {
  buildCanonicalKey,
  buildExactAntiDuplicateKey,
  computeGrupoParcelamentoId,
  getTransactionAntiDuplicateKey,
  getTransactionGrupoParcelamentoId,
  inferExpenseCategory,
  normalizeDescriptionForKey,
} from '../storage/localDb';

const MONTH_NAME_MAP: Record<string, string> = {
  jan: '01',
  janeiro: '01',
  fev: '02',
  feb: '02',
  fevereiro: '02',
  mar: '03',
  marco: '03',
  abr: '04',
  apr: '04',
  abril: '04',
  mai: '05',
  may: '05',
  maio: '05',
  jun: '06',
  junho: '06',
  jul: '07',
  julho: '07',
  ago: '08',
  aug: '08',
  agosto: '08',
  set: '09',
  sep: '09',
  setembro: '09',
  out: '10',
  oct: '10',
  outubro: '10',
  nov: '11',
  novembro: '11',
  dez: '12',
  dec: '12',
  dezembro: '12',
};

/**
 * Explicit idempotency key for CSV and batch invoice imports:
 * data + estabelecimento_normalizado + parcela (k/N) + valor_em_centavos + ciclo_ref
 */
export function buildCsvIdempotencyKey(params: {
  purchaseDate: string;
  description: string;
  installmentNumber: number;
  totalInstallments: number;
  amount: number;
  cycleRef: string;
}): string {
  const dateNorm = (params.purchaseDate || '').trim().slice(0, 10);
  const merchantNorm =
    normalizeMerchantNameForDuplicity(params.description || '')
      .replace(/\s+/g, '_')
      .trim() || normalizeDescriptionForKey(params.description || '');
  const parcelaNorm = `${Math.max(1, params.installmentNumber || 1)}/${Math.max(
    1,
    params.totalInstallments || 1
  )}`;
  const cents = Math.round(Number(params.amount || 0) * 100);
  const cycleNorm = (params.cycleRef || '').trim();
  return `${dateNorm}|${merchantNorm}|${parcelaNorm}|${cents}|${cycleNorm}`;
}

function stripAccents(str: string): string {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeHeaderKey(header: string): string {
  return stripAccents(header || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

export function isDebitInvoiceCategory(cat: InvoiceItemCategory): boolean {
  return cat === 'compra' || cat === 'tarifa_anuidade' || cat === 'encargo';
}

/**
 * Lines that MUST ALWAYS be discarded (Parcele Fácil, CET, barcodes, legal footers, limits, summary totals).
 * NOTE: "Saldo anterior" / "Saldo pendente" / "Fatura anterior" are NO LONGER silently discarded here —
 * they are explicitly classified as 'saldo_anterior' so the user sees them separated outside the purchase sum!
 */
const GLOBAL_DISCARD_PATTERNS = [
  /parcele\s+f[aá]cil/i,
  /parcelamento\s+d[ae]\s+fatura/i,
  /parcelar\s+(?:sua\s+)?fatura/i,
  /simula[çc][ãa]o\s+de\s+parcelamento/i,
  /op[çc][õo]es\s+de\s+parcelamento/i,
  /entrada\s*\+\s*\d+x/i,
  /\b1\s*\+\s*(?:[2-9]|1[0-2])\b/,
  /custo\s+efetivo\s+total|\bcet\b/i,
  /taxa\s+de\s+juros/i,
  /encargos\s+contratuais/i,
  /(?:juros\s+rotativos?|cr[eé]dito\s+rotativo|juros\s+de\s+mora|multa\s+por\s+atraso).*(?:%|a\.m\.|a\.a\.)/i,
  /pontos?\s+loop/i,
  /inter\s+loop/i,
  /saldo\s+de\s+pontos/i,
  /pontos\s+(?:acumulados|a\s+expirar|expirando|ganhos)/i,
  /ficha\s+de\s+compensa[çc][ãa]o/i,
  /autentica[çc][ãa]o\s+mec[âa]nica/i,
  /recibo\s+do\s+pagador/i,
  /linha\s+digit[áa]vel/i,
  /c[óo]digo\s+de\s+barras/i,
  /nosso\s+n[úu]mero/i,
  /ag[êe]ncia\s*\/\s*c[óo]digo/i,
  /cedente|benefici[áa]rio|sacador/i,
  /ouvidoria|central\s+de\s+atendimento|\bsac\b|deficiente\s+auditivo/i,
  /cnpj\s*[:.]?\s*\d{2}\.\d{3}\.\d{3}/i,
  /resolu[çc][ãa]o\s+(?:cmn|bacen|bcb)/i,
  /total\s+da\s+(?:sua\s+)?fatura/i,
  /total\s+a\s+pagar/i,
  /valor\s+total\s+da\s+fatura/i,
  /pagamento\s+m[ií]nimo/i,
  /m[ií]nimo\s+para\s+pagamento/i,
  /saldos?\s+futuros?/i,
  /saldo\s+total\s+de\s+compras?\s+parceladas?/i,
  /saldo\s+em\s+aberto\s+total/i,
  /compras?\s+parceladas?\s+a\s+vencer/i,
  /limite\s+(?:total|dispon[ií]vel|de\s+cr[eé]dito|de\s+saque|utilizado|por\s+produto|emergencial|parcelado|de\s+compras?)/i,
  /meus\s+limites/i,
  /cr[eé]dito\s+dispon[ií]vel/i,
  /resumo\s+da\s+fatura/i,
  /total\s+dos?\s+lan[çc]amentos?/i,
  /total\s+de\s+despesas?/i,
  /total\s+de\s+descontos?(\s+da\s+fatura)?/i,
  /total\s+descontos?/i,
  /total\s+de\s+cr[eé]ditos?(\s+da\s+fatura)?/i,
  /total\s+cart[ãa]o/i,
  /voc[êe]\s+j[aá]\s+economizou/i,
  /com\s+o\s+cart[ãa]o\s+atacad[ãa]o.*economizou/i,
  /economizou\s+(?:nesse|neste|no)\s+ano/i,
  /economia\s+(?:acumulada|nesse\s+ano|neste\s+ano|no\s+ano)/i,
  /^subtotal\b/i,
  /\d{5}\.\d{5}\s+\d{5}\.\d{6}/,
  /\b\d{40,48}\b/,
];

const DUPLICITY_CITY_UF_TOKENS = new Set([
  'salvador',
  'pituba',
  'lauro',
  'freitas',
  'feira',
  'santana',
  'camacari',
  'bahia',
  'simoes',
  'filho',
  'candeias',
  'brotas',
  'barra',
  'itaigara',
  'imbui',
  'patamares',
  'paralela',
  'itapua',
  'cabula',
  'sao',
  'paulo',
  'rio',
  'janeiro',
  'brasil',
  'br',
  'ba',
  'sp',
  'rj',
  'mg',
  'pe',
  'ce',
  'df',
  'pr',
  'rs',
  'sc',
  'go',
  'es',
  'se',
  'al',
  'pb',
  'rn',
  'ma',
  'pi',
  'pa',
  'am',
]);

/**
 * Normaliza nome do estabelecimento para comparação rigorosa de duplicidade:
 * remove acentos, pontuação, códigos de filial/loja (ex.: 696, LJ309, LOJA 12) e sufixos de cidade/UF.
 */
export function normalizeMerchantNameForDuplicity(raw: string): string {
  const base = stripAccents(raw || '')
    .toLowerCase()
    .replace(/\b(?:lj|loja|filial|fil|unid|unidade|posto|cd)\s*\d+\b/g, ' ')
    .replace(/\b(?:lj|loja|filial|fil)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b\d{2,6}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const tokens = base
    .split(' ')
    .filter((tok) => tok.length > 0 && !DUPLICITY_CITY_UF_TOKENS.has(tok));

  const cleaned = tokens.join(' ').trim();
  return cleaned || normalizeDescriptionForKey(raw);
}

const TOTAL_FATURA_STRICT_PATTERNS: RegExp[] = [
  /total\s+da\s+(?:sua\s+)?fatura(?:\s+atual)?/i,
  /total\s+desta\s+fatura/i,
  /valor\s+total\s+da\s+fatura/i,
  /total\s+a\s+pagar/i,
  /\(\s*=\s*\)\s*total(?:\s+da\s+fatura|\s+a\s+pagar|\s+atual)?/i,
  /total\s+impresso(?:\s+na\s+fatura)?/i,
  /valor\s+da\s+fatura(?:\s+atual)?/i,
];

const TOTAL_FATURA_FORBIDDEN_CONTEXT =
  /saldo\s+(?:da\s+fatura\s+)?anterior|fatura\s+anterior|m[eê]s\s+anterior|pagamento\s+m[ií]nimo|m[ií]nimo\s+para\s+pagamento|saldos?\s+futuros?|parcelas?\s+a\s+vencer|compras?\s+parceladas?\s+a\s+vencer|limite\s+(?:total|dispon[ií]vel|utilizado)/i;

const SALDO_ANTERIOR_SUMMARY_PATTERNS: RegExp[] = [
  /valor\s+pendente\s+do\s+m[eê]s\s+anterior/i,
  /saldo\s+pendente\s+do\s+m[eê]s\s+anterior/i,
  /saldo\s+(?:da\s+fatura\s+)?anterior/i,
  /saldo\s+pendente\s+anterior/i,
  /total\s+da\s+fatura\s+anterior/i,
];

const INTER_PENDING_PREVIOUS_PATTERNS: RegExp[] = [
  /valor\s+pendente\s+do\s+m[eê]s\s+anterior/i,
  /saldo\s+pendente\s+do\s+m[eê]s\s+anterior/i,
];

const CREDITOS_PAGAMENTOS_SUMMARY_PATTERNS: RegExp[] = [
  /(?:\(\s*[-−–]\s*\)\s*)?pagamentos?\s*(?:e|\/)\s*cr[eé]ditos?/i,
  /(?:\(\s*[-−–]\s*\)\s*)?cr[eé]ditos?\s*(?:e|\/)\s*(?:pagamentos?|descontos?)/i,
  /total\s+de\s+pagamentos?(?:\s+e\s+cr[eé]ditos?)?/i,
  /total\s+de\s+cr[eé]ditos?(?:\s+da\s+fatura)?/i,
  /\(\s*[-−–]\s*\)\s*pagamentos?\b/i,
];

const DEBITOS_ATUAIS_SUMMARY_PATTERNS: RegExp[] = [
  /(?:\(\s*\+\s*\)\s*)?compras?\s*(?:e|\/)\s*d[eé]bitos?/i,
  /(?:\(\s*\+\s*\)\s*)?d[eé]bitos?\s+(?:atuais|desta\s+fatura|do\s+m[eê]s)/i,
  /(?:\(\s*\+\s*\)\s*)?lan[çc]amentos?\s+atuais/i,
  /(?:\(\s*\+\s*\)\s*)?despesas?\s+(?:do\s+m[eê]s|atuais|desta\s+fatura)/i,
  /total\s+de\s+despesas?/i,
  /total\s+dos?\s+lan[çc]amentos?/i,
  /total\s+de\s+d[eé]bitos?/i,
  /\(\s*\+\s*\)\s*(?:compras|despesas|d[eé]bitos)\b/i,
];

const SALDOS_FUTUROS_SUMMARY_PATTERNS: RegExp[] = [
  /saldos?\s+futuros?/i,
  /saldo\s+total\s+de\s+compras?\s+parceladas?/i,
  /saldo\s+em\s+aberto\s+total/i,
  /compras?\s+parceladas?\s+a\s+vencer/i,
  /total\s+(?:de\s+)?(?:parcelas|compras\s+parceladas)\s+a\s+vencer/i,
  /parcelas?\s+futuras?\s+a\s+vencer/i,
  /total\s+pr[oó]xima\s+fatura/i,
];

const INTER_PARCELAMENTO_SALDO_PATTERNS: RegExp[] = [
  /saldo\s+total\s+de\s+compras?\s+parceladas?/i,
  /saldo\s+em\s+aberto\s+total/i,
];

function extractFirstAmountFromText(text: string): {
  amount: number;
  isNegative: boolean;
} | null {
  const amountRegex =
    /((?:[-−–]\s*)?(?:R\$\s*)?(?:[-−–]\s*)?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}(?:\s*[-−–C])?)/;
  const match = amountRegex.exec(text);
  if (match) {
    const token = match[1];
    const trimmed = token.trim();
    const isNegative =
      /^[-−–]/.test(trimmed) ||
      /R\$\s*[-−–]/.test(token) ||
      /[-−–C]\s*$/i.test(trimmed);
    const cleanNumeric = token.replace(/[R$\sC\-−–]/gi, '');
    const parsed = parseBRL(cleanNumeric);
    if (Number.isFinite(parsed) && parsed > 0) {
      return { amount: Number(parsed.toFixed(2)), isNegative };
    }
  }
  return null;
}

function extractAmountAfterLabelInLines(
  lines: string[],
  patterns: RegExp[],
  options?: {
    forbiddenContext?: RegExp;
    requireNonNegative?: boolean;
  }
): number | null {
  for (const pat of patterns) {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const match = pat.exec(line);
      if (!match) continue;

      const matchStart = match.index ?? 0;
      const matchEnd = matchStart + match[0].length;
      const localWindow = line.slice(Math.max(0, matchStart - 18), Math.min(line.length, matchEnd + 24));
      if (options?.forbiddenContext && options.forbiddenContext.test(localWindow)) {
        continue;
      }

      // First try the text immediately after the matched label on the same line
      const rightSlice = line.slice(matchEnd);
      const afterAmt = extractFirstAmountFromText(rightSlice);
      if (afterAmt && afterAmt.amount > 0 && (!options?.requireNonNegative || !afterAmt.isNegative)) {
        return afterAmt.amount;
      }

      // If no amount follows on the same line, check the immediately next short value line
      if (i + 1 < lines.length && lines[i + 1].length <= 36) {
        const nextLine = lines[i + 1];
        if (!options?.forbiddenContext || !options.forbiddenContext.test(nextLine)) {
          const nextAmt = extractFirstAmountFromText(nextLine);
          if (nextAmt && nextAmt.amount > 0 && (!options?.requireNonNegative || !nextAmt.isNegative)) {
            return nextAmt.amount;
          }
        }
      }
    }
  }
  return null;
}

/**
 * Leitura estrita do bloco "Resumo da Fatura" (PDF/TXT/XLSX):
 * extrai separadamente saldoAnterior, creditosPagamentos, debitosAtuais, totalFaturaAtual e saldosFuturosBRL.
 * Garante que totalFaturaAtual NUNCA receba saldoAnterior ou pagamento mínimo.
 */
export function extractInvoiceSummaryBlock(
  lines: string[],
  resumoSheetSummary?: InvoiceSummaryBlock | null
): InvoiceSummaryBlock {
  const saldoAnteriorFromLines = extractAmountAfterLabelInLines(
    lines,
    SALDO_ANTERIOR_SUMMARY_PATTERNS
  );
  const creditosPagamentosFromLines = extractAmountAfterLabelInLines(
    lines,
    CREDITOS_PAGAMENTOS_SUMMARY_PATTERNS
  );
  const debitosAtuaisFromLines = extractAmountAfterLabelInLines(
    lines,
    DEBITOS_ATUAIS_SUMMARY_PATTERNS,
    { forbiddenContext: /saldos?\s+futuros?|a\s+vencer|saldo\s+anterior/i }
  );
  const totalFaturaAtualFromLines = extractAmountAfterLabelInLines(
    lines,
    TOTAL_FATURA_STRICT_PATTERNS,
    {
      forbiddenContext: TOTAL_FATURA_FORBIDDEN_CONTEXT,
      requireNonNegative: true,
    }
  );
  const saldosFuturosFromLines = extractAmountAfterLabelInLines(
    lines,
    SALDOS_FUTUROS_SUMMARY_PATTERNS,
    { requireNonNegative: true }
  );
  const interPendingPreviousFromLines = extractAmountAfterLabelInLines(
    lines,
    INTER_PENDING_PREVIOUS_PATTERNS,
    { requireNonNegative: true }
  );
  const interParcelamentoSaldoFromLines = extractAmountAfterLabelInLines(
    lines,
    INTER_PARCELAMENTO_SALDO_PATTERNS,
    { requireNonNegative: true }
  );

  const hasResumoXlsxTotal =
    resumoSheetSummary?.totalFaturaAtual !== null &&
    resumoSheetSummary?.totalFaturaAtual !== undefined;
  const resolvedTotalFaturaAtual =
    resumoSheetSummary?.totalFaturaAtual ?? totalFaturaAtualFromLines ?? null;

  const totalSource: InvoiceSummaryBlock['totalSource'] = hasResumoXlsxTotal
    ? 'resumo_xlsx'
    : totalFaturaAtualFromLines !== null
      ? 'pdf_total_fatura'
      : 'calculado_linhas';

  const totalSourceLabel =
    totalSource === 'resumo_xlsx'
      ? 'Aba Resumo (XLSX)'
      : totalSource === 'pdf_total_fatura'
        ? 'Total da Fatura Atual (PDF/Texto)'
        : 'Soma literal das linhas (sem total impresso)';

  const resolvedSaldoAnterior =
    resumoSheetSummary?.saldoAnterior ?? saldoAnteriorFromLines ?? interPendingPreviousFromLines ?? null;
  const resolvedCreditosPagamentos =
    resumoSheetSummary?.creditosPagamentos ?? creditosPagamentosFromLines ?? null;

  return {
    saldoAnterior: resolvedSaldoAnterior,
    creditosPagamentos: resolvedCreditosPagamentos,
    debitosAtuais: resumoSheetSummary?.debitosAtuais ?? debitosAtuaisFromLines ?? null,
    totalFaturaAtual: resolvedTotalFaturaAtual,
    saldosFuturosBRL:
      resumoSheetSummary?.saldosFuturosBRL ??
      saldosFuturosFromLines ??
      interParcelamentoSaldoFromLines ??
      null,
    totalSource,
    totalSourceLabel,
    interPendingPreviousBRL:
      resumoSheetSummary?.interPendingPreviousBRL ?? interPendingPreviousFromLines ?? null,
    interParcelamentoSaldoBRL:
      resumoSheetSummary?.interParcelamentoSaldoBRL ?? interParcelamentoSaldoFromLines ?? null,
  };
}

function extractStatementTotalBRL(lines: string[]): number | null {
  return extractInvoiceSummaryBlock(lines).totalFaturaAtual;
}

function extractAmountFromLine(line: string): {
  amount: number;
  isNegative: boolean;
  hasPlusPrefix: boolean;
  matchedToken: string;
} | null {
  const amountRegex =
    /((?:[+\-−–]\s*)?(?:R\$\s*)?(?:[+\-−–]\s*)?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}(?:\s*[-−–C])?)/g;
  const matches = Array.from(line.matchAll(amountRegex));
  if (matches.length > 0) {
    const last = matches[matches.length - 1][1];
    const trimmed = last.trim();
    const isNegative =
      /^[-−–]/.test(trimmed) ||
      /R\$\s*[-−–]/.test(last) ||
      /[-−–C]\s*$/i.test(trimmed);
    const hasPlusPrefix =
      !isNegative && (/^\+/.test(trimmed) || /R\$\s*\+/.test(last));
    const cleanNumeric = last.replace(/[R$\sC+\-−–]/gi, '');
    const parsed = parseBRL(cleanNumeric);
    if (Number.isFinite(parsed) && parsed > 0) {
      return { amount: parsed, isNegative, hasPlusPrefix, matchedToken: last };
    }
  }

  const dotRegex = /([+\-−–]?\d+\.\d{2}[-−–]?)(?:\s*$|[;\t,])/;
  const dotMatch = dotRegex.exec(line);
  if (dotMatch) {
    const rawToken = dotMatch[1];
    const isNegDot = /^[-−–]/.test(rawToken) || /[-−–]$/.test(rawToken);
    const hasPlusDot = !isNegDot && /^\+/.test(rawToken);
    const rawNum = Number.parseFloat(rawToken.replace(/[+\-−–]/g, ''));
    if (Number.isFinite(rawNum) && rawNum > 0) {
      return {
        amount: Math.abs(rawNum),
        isNegative: isNegDot,
        hasPlusPrefix: hasPlusDot,
        matchedToken: rawToken,
      };
    }
  }

  return null;
}

function extractDateFromLine(
  line: string,
  fallbackCompetencia: string,
  cardName: ImportCardName
): { iso: string; matchedToken: string; hasExplicitDate: boolean } {
  const [compYearStr, compMonthStr] = fallbackCompetencia.split('-');
  const compYear = Number.parseInt(compYearStr, 10) || new Date().getFullYear();
  const compMonth = Number.parseInt(compMonthStr, 10) || 1;

  // 1. Inter named date: "05 de dez. 2025" or "05 de dez. de 2025"
  const interDateRe =
    /\b(\d{1,2})\s+(?:de\s+)?(jan|janeiro|fev|feb|fevereiro|mar|mar[çc]o|abr|apr|abril|mai|may|maio|jun|junho|jul|julho|ago|aug|agosto|set|sep|setembro|out|oct|outubro|nov|novembro|dez|dec|dezembro)\.?(?:\s+(?:de\s+)?(\d{4}))?\b/i;
  const interMatch = interDateRe.exec(line);
  if (interMatch) {
    const d = Number.parseInt(interMatch[1], 10);
    const mKey = stripAccents(interMatch[2].toLowerCase());
    const mCode = MONTH_NAME_MAP[mKey];
    if (mCode && d >= 1 && d <= 31) {
      const mNum = Number.parseInt(mCode, 10);
      const yr = interMatch[3]
        ? Number.parseInt(interMatch[3], 10)
        : mNum > compMonth + 1
          ? compYear - 1
          : compYear;
      return {
        iso: `${yr}-${mCode}-${String(d).padStart(2, '0')}`,
        matchedToken: interMatch[0],
        hasExplicitDate: true,
      };
    }
  }

  // 2. ISO YYYY-MM-DD
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(line);
  if (iso) {
    return {
      iso: `${iso[1]}-${iso[2]}-${iso[3]}`,
      matchedToken: iso[0],
      hasExplicitDate: true,
    };
  }

  // 3. DD/MM/YYYY or DD/MM/YY
  const brFull = /\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/.exec(line);
  if (brFull) {
    const d = Number.parseInt(brFull[1], 10);
    const m = Number.parseInt(brFull[2], 10);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      const year = brFull[3].length === 2 ? `20${brFull[3]}` : brFull[3];
      return {
        iso: `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        matchedToken: brFull[0],
        hasExplicitDate: true,
      };
    }
  }

  // 4. DD/MM
  const brShortRe =
    cardName === 'Cartão Atacadão'
      ? /^[\s;]*(\d{1,2})\/(\d{1,2})(?=\s|;|\t|,|$)/
      : /(?:^|\s|;)(\d{1,2})\/(\d{1,2})(?=\s|;|\t|,|$)/;
  const brShort = brShortRe.exec(line);
  if (brShort) {
    const d = Number.parseInt(brShort[1], 10);
    const m = Number.parseInt(brShort[2], 10);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      const inferredYear = m > compMonth + 1 ? compYear - 1 : compYear;
      return {
        iso: `${inferredYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        matchedToken: brShort[0].trim(),
        hasExplicitDate: true,
      };
    }
  }

  const normalizedFallback = normalizeToISODate(`${compYear}-${String(compMonth).padStart(2, '0')}-01`);
  return {
    iso: normalizedFallback || getTodayISO(),
    matchedToken: '',
    hasExplicitDate: false,
  };
}

function extractInstallmentInfo(
  descriptionArea: string,
  cardName: ImportCardName
): {
  current: number;
  total: number;
  cleanedText: string;
} {
  const explicitParcelaRe =
    /\(?\s*parc(?:ela)?\.?\s*(\d{1,2})\s*(?:de|\/|-)\s*(\d{1,2})\s*\)?/gi;
  const explicitMatches = Array.from(descriptionArea.matchAll(explicitParcelaRe));
  for (let i = explicitMatches.length - 1; i >= 0; i -= 1) {
    const m = explicitMatches[i];
    const current = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    if (total >= 2 && total <= 24 && current >= 1 && current <= total) {
      const idx = m.index ?? 0;
      const cleaned = (
        descriptionArea.slice(0, idx) +
        ' ' +
        descriptionArea.slice(idx + m[0].length)
      )
        .replace(/\s+/g, ' ')
        .trim();
      return { current, total, cleanedText: cleaned };
    }
  }

  const suffixRe =
    /(?:\s*[-–—]\s*|\s+)(\d{1,2})\s*[-]?\s*\/\s*(\d{1,2})(?:\s*(?:x|parc\.?))?(?=\s|$|[;,\)])/gi;
  const suffixMatches = Array.from(descriptionArea.matchAll(suffixRe));
  for (let i = suffixMatches.length - 1; i >= 0; i -= 1) {
    const m = suffixMatches[i];
    const current = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    const idx = m.index ?? 0;

    if (idx === 0 && cardName === 'Cartão Atacadão') continue;

    if (total >= 2 && total <= 24 && current >= 1 && current <= total) {
      const cleaned = (
        descriptionArea.slice(0, idx) +
        ' ' +
        descriptionArea.slice(idx + m[0].length)
      )
        .replace(/\s+/g, ' ')
        .trim();
      return { current, total, cleanedText: cleaned };
    }
  }

  return { current: 1, total: 1, cleanedText: descriptionArea };
}

function parseParcelaCell(raw: string): { current: number; total: number } {
  const clean = (raw || '').trim();
  if (!clean) return { current: 1, total: 1 };
  const m = /(\d{1,2})\s*(?:\/|de|-)\s*(\d{1,2})/i.exec(clean);
  if (m) {
    const current = Math.max(1, Number.parseInt(m[1], 10) || 1);
    const total = Math.max(current, Math.min(24, Number.parseInt(m[2], 10) || 1));
    return { current, total };
  }
  return { current: 1, total: 1 };
}

function cleanDescriptionText(raw: string): string {
  return raw
    .replace(/[;|\t]+/g, ' ')
    .replace(/R\$/gi, ' ')
    .replace(/\b\d{4}\*+\d{4}\b/g, ' ')
    .replace(/^[-–—•*\s,./]+|[-–—•*\s,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isPartialPaymentLine(description: string, hasPlusPrefix?: boolean): boolean {
  const norm = stripAccents(description || '').toLowerCase();
  if (
    /deb\s*aut\s*parcial|debito\s+automatico\s+parcial|pagamento\s+parcial|pgto\s+parcial/i.test(
      norm
    )
  ) {
    return true;
  }
  if (
    hasPlusPrefix &&
    /deb\s*aut|pagamento|pgto|credito|abatimento|estorno|cashback|desconto/i.test(norm)
  ) {
    return true;
  }
  return false;
}

function classifyStatementLine(
  description: string,
  isNegative: boolean,
  _cardName: ImportCardName,
  explicitType?: string,
  hasPlusPrefix?: boolean
): InvoiceItemCategory {
  const norm = stripAccents(description).toLowerCase();
  const normType = stripAccents(explicitType || '').toLowerCase();

  // Explicit structured Tipo column priority (XLSX / CSV)
  if (normType) {
    if (/saldo[_\s-]*anterior|saldo[_\s-]*pendente|valor[_\s-]*pendente|fatura[_\s-]*anterior/.test(normType)) {
      return 'saldo_anterior';
    }
    if (/desconto/.test(normType)) {
      return 'desconto';
    }
    if (/credito|pagamento|estorno/.test(normType)) {
      return 'credito_pagamento';
    }
    if (/anuidade/.test(normType)) {
      return 'tarifa_anuidade';
    }
    if (/encargo|tarifa|iof|juros|rotativo/.test(normType)) {
      return 'encargo';
    }
  }

  // Saldo Anterior / Valor pendente do mês anterior (ALWAYS separated outside month purchase sum)
  if (
    /valor\s+pendente\s+do\s+m[eê]s\s+anterior|saldo\s+pendente\s+do\s+m[eê]s\s+anterior|saldo\s+anterior|saldo\s+pendente|fatura\s+anterior|saldo\s+restante|saldo\s+em\s+aberto/i.test(
      norm
    )
  ) {
    return 'saldo_anterior';
  }

  // Descontos (separated outside month purchase sum)
  if (/desconto\s+cart[ao]o|desconto\s+em\s+fatura|\bdesconto\b/i.test(norm)) {
    return 'desconto';
  }

  // Partial payments with "+" prefix (e.g. Banco Inter "DEB AUT PARCIAL +R$ 32,69") or Credits / Payments / Refunds
  if (
    isPartialPaymentLine(description, hasPlusPrefix) ||
    /pagamento\s+on\s*line|pagamento\s+(de\s+)?fatura|pagto\s+fatura|estorno|cr[eé]dito\s+em\s+fatura|cashback|pgto\s+debito|pagamento\s+recebido|deb\s*aut\s*fatura/i.test(
      norm
    ) ||
    isNegative
  ) {
    return 'credito_pagamento';
  }

  // Anuidade (incl. ANUIDADE Diferenciada) — DEBIT checked by default!
  if (/\banuidade\b|tarifa\s+de\s+anuidade/i.test(norm)) {
    return 'tarifa_anuidade';
  }

  // Encargos / IOF / Rotativo — DEBIT checked by default (outside Compras de Reposição)!
  if (/\biof\b|rotativo|rev\s+juros\s+projetados|juros\s+projetados|juros\s+rotativo|juros\s+de\s+mora|encargos|multa/i.test(norm)) {
    return 'encargo';
  }

  return 'compra';
}

function normalizeCardNameFromCell(raw: string, fallback: ImportCardName): ImportCardName {
  const norm = stripAccents(raw || '').toLowerCase();
  if (!norm) return fallback;
  if (norm.includes('atacad')) return 'Cartão Atacadão';
  if (norm.includes('inter')) return 'Banco Inter';
  if (norm.includes('evandro')) return 'Cartão Evandro';
  return raw.trim() || fallback;
}

function isAtacadaoSectionStart(line: string): boolean {
  const norm = stripAccents(line).toUpperCase();
  return /LANCAMENTOS\s+NO\s+BRASIL/.test(norm);
}

function isAtacadaoSectionStop(line: string): boolean {
  const norm = stripAccents(line).toUpperCase();
  return (
    /PARCELE\s+FACIL/.test(norm) ||
    /FICHA\s+DE\s+COMPENSACAO/.test(norm) ||
    /DEMONSTRATIVO\s+DE\s+ENCARGOS/.test(norm) ||
    /ENCARGOS\s+FINANCEIROS/.test(norm) ||
    /SALDOS?\s+FUTUROS?/.test(norm) ||
    /LANCAMENTOS\s+FUTUROS/.test(norm) ||
    /INFORMACOES\s+IMPORTANTES/.test(norm) ||
    /OPCOES\s+DE\s+PARCELAMENTO/.test(norm) ||
    /RESUMO\s+DOS\s+LANCAMENTOS/.test(norm)
  );
}

function isInterDespesasStart(line: string): boolean {
  const norm = stripAccents(line).toUpperCase();
  return /DESPESAS\s+DA\s+FATURA/.test(norm);
}

function isInterProximaFaturaStart(line: string): boolean {
  const norm = stripAccents(line).toUpperCase();
  return /PROXIMA\s+FATURA/.test(norm) || /LANCAMENTOS\s+FUTUROS/.test(norm);
}

function isInterSectionStop(line: string): boolean {
  const norm = stripAccents(line).toUpperCase();
  return (
    /PARCELE\s+FACIL/.test(norm) ||
    /PARCELAMENTO\s+D[AE]\s+FATURA/.test(norm) ||
    /SIMULACAO\s+DE\s+PARCELAMENTO/.test(norm) ||
    /OPCOES\s+DE\s+PARCELAMENTO/.test(norm) ||
    /PONTOS?\s+LOOP/.test(norm) ||
    /INTER\s+LOOP/.test(norm) ||
    /FICHA\s+DE\s+COMPENSACAO/.test(norm) ||
    /ENCARGOS\s+CONTRATUAIS/.test(norm) ||
    /TAXAS\s+E\s+ENCARGOS/.test(norm) ||
    /INFORMACOES\s+LEGAIS/.test(norm) ||
    /DEMONSTRATIVO\s+DE\s+LIMITES/.test(norm) ||
    /LIMITES?\s+POR\s+PRODUTO/.test(norm)
  );
}

function extractInterCardMask(line: string): string | null {
  const maskMatch = /\b(\d{4}\s*\*+\s*\d{4})\b/.exec(line);
  if (maskMatch) return maskMatch[1].replace(/\s+/g, '');
  const finalMatch = /cart[ãa]o\s+(?:final\s+)?(\d{4})\b/i.exec(line);
  if (finalMatch) return `****${finalMatch[1]}`;
  return null;
}

function parseSingleTransactionLine(
  line: string,
  cardName: ImportCardName,
  competencia: string,
  currentCardMask?: string
): {
  cardName: ImportCardName;
  description: string;
  normalizedDescription: string;
  purchaseDate: string;
  dueDate?: string;
  amount: number;
  isNegative: boolean;
  isPartialPaymentCredit?: boolean;
  currentInstallment: number;
  totalInstallments: number;
  category: InvoiceItemCategory;
  cardMask?: string;
} | null {
  const amountInfo = extractAmountFromLine(line);
  if (!amountInfo || amountInfo.amount <= 0) return null;

  const dateInfo = extractDateFromLine(line, competencia, cardName);

  const looksLikeNonDatedFeeOrSpecial =
    /anuidade|pagamento\s+(?:de\s+fatura|on\s*line|parcial)|deb\s*aut\s*parcial|desconto|\b(?:saldo|valor)\s+(?:anterior|pendente(?:\s+do\s+m[eê]s\s+anterior)?|restante)\b|fatura\s+anterior|\biof\b|rotativo|rev\s+juros|encargos/i.test(
      line
    );
  if (!dateInfo.hasExplicitDate && !looksLikeNonDatedFeeOrSpecial) {
    return null;
  }

  let remaining = line;
  if (amountInfo.matchedToken) {
    const amtIdx = remaining.lastIndexOf(amountInfo.matchedToken);
    if (amtIdx !== -1) {
      remaining =
        remaining.slice(0, amtIdx) + ' ' + remaining.slice(amtIdx + amountInfo.matchedToken.length);
    }
  }
  if (dateInfo.matchedToken) {
    const dtIdx = remaining.indexOf(dateInfo.matchedToken);
    if (dtIdx !== -1) {
      remaining =
        remaining.slice(0, dtIdx) + ' ' + remaining.slice(dtIdx + dateInfo.matchedToken.length);
    }
  }

  const inst = extractInstallmentInfo(remaining, cardName);
  const description = cleanDescriptionText(inst.cleanedText);
  if (!description || description.length < 2) return null;

  if (/^[\d.,\s/%-]+$/.test(description)) return null;

  const partialCredit = isPartialPaymentLine(description, amountInfo.hasPlusPrefix);
  const category = classifyStatementLine(
    description,
    amountInfo.isNegative,
    cardName,
    undefined,
    amountInfo.hasPlusPrefix
  );
  const normalizedDescription = normalizeDescriptionForKey(description);
  const inlineMask = extractInterCardMask(line) || currentCardMask;

  return {
    cardName,
    description,
    normalizedDescription,
    purchaseDate: dateInfo.iso,
    amount: Number(amountInfo.amount.toFixed(2)),
    isNegative: amountInfo.isNegative,
    isPartialPaymentCredit: partialCredit || undefined,
    currentInstallment: inst.current,
    totalInstallments: inst.total,
    category,
    cardMask: inlineMask,
  };
}

function matchesNextInvoiceReference(
  item: {
    normalizedDescription: string;
    currentInstallment: number;
    totalInstallments: number;
    amount: number;
  },
  nextRefItems: NextInvoiceReferenceItem[]
): boolean {
  if (item.currentInstallment >= item.totalInstallments || nextRefItems.length === 0) {
    return false;
  }
  const expectedNextInstallment = item.currentInstallment + 1;
  const itemCents = Math.round(item.amount * 100);

  return nextRefItems.some((ref) => {
    const centsDiff = Math.abs(Math.round(ref.amount * 100) - itemCents);
    if (centsDiff > 5) return false;
    const descMatch =
      ref.normalizedDescription === item.normalizedDescription ||
      (ref.normalizedDescription.length >= 6 &&
        item.normalizedDescription.length >= 6 &&
        (ref.normalizedDescription.includes(item.normalizedDescription) ||
          item.normalizedDescription.includes(ref.normalizedDescription)));
    if (!descMatch) return false;
    return (
      ref.installmentNumber === expectedNextInstallment &&
      ref.totalInstallments === item.totalInstallments
    );
  });
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

interface StructuredRowCandidate {
  cardName: ImportCardName;
  description: string;
  normalizedDescription: string;
  purchaseDate: string;
  dueDate?: string;
  amount: number;
  isNegative: boolean;
  isPartialPaymentCredit?: boolean;
  currentInstallment: number;
  totalInstallments: number;
  category: InvoiceItemCategory;
  cardMask?: string;
  rawLine: string;
}

/**
 * Attempts structured table parsing for XLSX/CSV with Portuguese headers:
 * Cartao, Vencimento_Fatura, Data, Descricao, Parcela, Valor_RS, Tipo
 */
function tryParseStructuredRows(
  rows2D: string[][],
  defaultCardName: ImportCardName,
  invoiceCompetencia: string
): {
  entries: StructuredRowCandidate[];
  detectedColumns: string[];
  detectedDueDate?: string;
  discardedCount: number;
} | null {
  if (rows2D.length < 2) return null;

  // Locate header row within first 5 rows
  let headerIdx = -1;
  let headersRaw: string[] = [];
  let headersNorm: string[] = [];

  for (let r = 0; r < Math.min(5, rows2D.length); r += 1) {
    const row = rows2D[r].map((c) => (c || '').trim());
    const norm = row.map(normalizeHeaderKey);
    const hasDesc = norm.some((h) =>
      ['descricao', 'estabelecimento', 'lancamento', 'historico', 'compra', 'item'].includes(h)
    );
    const hasVal = norm.some((h) =>
      ['valor_rs', 'valor_r', 'valor', 'valor_parcela', 'quantia', 'total'].includes(h)
    );
    if (hasDesc && hasVal) {
      headerIdx = r;
      headersRaw = row.filter(Boolean);
      headersNorm = norm;
      break;
    }
  }

  if (headerIdx === -1) return null;

  const findCol = (aliases: string[]): number =>
    headersNorm.findIndex((h) => aliases.includes(h));

  const idxCartao = findCol(['cartao', 'meio', 'forma_pagamento', 'meio_cartao']);
  const idxVenc = findCol(['vencimento_fatura', 'vencimento', 'data_vencimento']);
  const idxData = findCol(['data', 'data_compra', 'data_lancamento']);
  const idxDesc = findCol([
    'descricao',
    'estabelecimento',
    'lancamento',
    'historico',
    'compra',
    'item',
  ]);
  const idxParcela = findCol(['parcela', 'parcelas', 'parc']);
  const idxValor = findCol(['valor_rs', 'valor_r', 'valor', 'valor_parcela', 'quantia', 'total']);
  const idxTipo = findCol(['tipo', 'categoria_fatura', 'natureza']);

  const entries: StructuredRowCandidate[] = [];
  let detectedDueDate: string | undefined;
  let discardedCount = 0;

  for (let r = headerIdx + 1; r < rows2D.length; r += 1) {
    const row = rows2D[r];
    if (!row || row.every((c) => !String(c || '').trim())) continue;

    const rawDesc = String(row[idxDesc] ?? '').trim();
    const rawVal = String(row[idxValor] ?? '').trim();
    if (!rawDesc || !rawVal || GLOBAL_DISCARD_PATTERNS.some((re) => re.test(rawDesc))) {
      discardedCount += 1;
      continue;
    }

    const rowCard =
      idxCartao >= 0
        ? normalizeCardNameFromCell(String(row[idxCartao] ?? ''), defaultCardName)
        : defaultCardName;

    const rawVenc = idxVenc >= 0 ? String(row[idxVenc] ?? '').trim() : '';
    const dueIso = rawVenc
      ? extractDateFromLine(rawVenc, invoiceCompetencia, rowCard).iso
      : undefined;
    if (dueIso && !detectedDueDate) detectedDueDate = dueIso;

    const rawData = idxData >= 0 ? String(row[idxData] ?? '').trim() : '';
    const dateInfo = extractDateFromLine(rawData || rawDesc, invoiceCompetencia, rowCard);

    const isNegative =
      /^[-−–]/.test(rawVal) || /R\$\s*[-−–]/.test(rawVal) || /[-−–C]\s*$/i.test(rawVal);
    const hasPlusPrefix = !isNegative && (/^\+/.test(rawVal) || /R\$\s*\+/.test(rawVal));
    const parsedNum = parseBRL(rawVal.replace(/[C+\-−–]/gi, ''));
    if (!Number.isFinite(parsedNum) || parsedNum <= 0) {
      discardedCount += 1;
      continue;
    }

    const rawParcela = idxParcela >= 0 ? String(row[idxParcela] ?? '').trim() : '';
    let inst = rawParcela
      ? parseParcelaCell(rawParcela)
      : { current: 1, total: 1 };
    let cleanDesc = cleanDescriptionText(rawDesc);
    if (inst.total === 1) {
      const fromDesc = extractInstallmentInfo(cleanDesc, rowCard);
      inst = { current: fromDesc.current, total: fromDesc.total };
      cleanDesc = cleanDescriptionText(fromDesc.cleanedText);
    }
    if (!cleanDesc) {
      discardedCount += 1;
      continue;
    }

    const rawTipo = idxTipo >= 0 ? String(row[idxTipo] ?? '').trim() : '';
    const partialCredit = isPartialPaymentLine(cleanDesc, hasPlusPrefix);
    const category = classifyStatementLine(cleanDesc, isNegative, rowCard, rawTipo, hasPlusPrefix);
    const inlineMask = extractInterCardMask(rawDesc) || undefined;

    entries.push({
      cardName: rowCard,
      description: cleanDesc,
      normalizedDescription: normalizeDescriptionForKey(cleanDesc),
      purchaseDate: dateInfo.iso,
      dueDate: dueIso,
      amount: Number(parsedNum.toFixed(2)),
      isNegative,
      isPartialPaymentCredit: partialCredit || undefined,
      currentInstallment: inst.current,
      totalInstallments: inst.total,
      category,
      cardMask: inlineMask,
      rawLine: row.join(' ; '),
    });
  }

  return {
    entries,
    detectedColumns: headersRaw,
    detectedDueDate,
    discardedCount,
  };
}

export interface ExtractedInvoiceFilePayload {
  rawText: string;
  sourceFormat: 'pdf' | 'xlsx' | 'csv' | 'text';
  tableRows?: string[][];
  resumoSheetTotalBRL?: number | null;
  resumoSummary?: InvoiceSummaryBlock;
  detectedSheets?: string[];
  isScannedPdfWarning?: boolean;
  rawLinesCount: number;
}

function extractSummaryFromResumoSheet(rows: string[][]): InvoiceSummaryBlock {
  const flatLines: string[] = [];
  let saldoAnterior: number | null = null;
  let creditosPagamentos: number | null = null;
  let debitosAtuais: number | null = null;
  let totalFaturaAtual: number | null = null;
  let saldosFuturosBRL: number | null = null;

  const extractCellPositiveAmount = (cells: string[]): number | null => {
    for (let i = cells.length - 1; i >= 0; i -= 1) {
      const amt = extractAmountFromLine(cells[i]);
      if (amt && amt.amount > 0) {
        return Number(amt.amount.toFixed(2));
      }
      const parsed = parseBRL(cells[i]);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Number(parsed.toFixed(2));
      }
    }
    return null;
  };

  for (const row of rows) {
    const cleanCells = row.map((c) => String(c || '').trim()).filter(Boolean);
    if (cleanCells.length === 0) continue;
    flatLines.push(cleanCells.join(' ; '));
    const joinedNorm = stripAccents(cleanCells.join(' ')).toLowerCase();

    if (saldoAnterior === null && /saldo\s*(?:da\s*fatura\s*)?anterior|fatura\s*anterior/.test(joinedNorm)) {
      saldoAnterior = extractCellPositiveAmount(cleanCells);
      continue;
    }
    if (
      saldosFuturosBRL === null &&
      /saldos?\s*futuros?|parcelas?\s*a\s*vencer|compras?\s*parceladas?\s*a\s*vencer/.test(joinedNorm)
    ) {
      saldosFuturosBRL = extractCellPositiveAmount(cleanCells);
      continue;
    }
    if (
      creditosPagamentos === null &&
      /pagamentos?\s*(?:e|\/)\s*creditos?|creditos?\s*(?:e|\/)\s*(?:pagamentos?|descontos?)|total\s*(?:de\s*)?(?:pagamentos?|creditos?)/.test(
        joinedNorm
      )
    ) {
      creditosPagamentos = extractCellPositiveAmount(cleanCells);
      continue;
    }
    if (
      debitosAtuais === null &&
      /debitos?\s*atuais|compras?\s*(?:e|\/)\s*debitos?|total\s*(?:de\s*)?(?:debitos?|despesas?|lancamentos?)/.test(
        joinedNorm
      ) &&
      !/saldo\s*anterior|saldos?\s*futuros?/.test(joinedNorm)
    ) {
      debitosAtuais = extractCellPositiveAmount(cleanCells);
      continue;
    }
    if (
      totalFaturaAtual === null &&
      /total\s*(?:da\s*(?:sua\s*)?|desta\s*)?fatura(?:\s*atual)?|total\s*impresso|valor\s*total\s*(?:da\s*fatura)?|total\s*a\s*pagar|total\s*geral/.test(
        joinedNorm
      ) &&
      !/pagamento\s*minimo|saldo\s*anterior|fatura\s*anterior|saldos?\s*futuros?/.test(joinedNorm)
    ) {
      totalFaturaAtual = extractCellPositiveAmount(cleanCells);
    }
  }

  const fromLines = extractInvoiceSummaryBlock(flatLines);
  return {
    saldoAnterior: saldoAnterior ?? fromLines.saldoAnterior,
    creditosPagamentos: creditosPagamentos ?? fromLines.creditosPagamentos,
    debitosAtuais: debitosAtuais ?? fromLines.debitosAtuais,
    totalFaturaAtual: totalFaturaAtual ?? fromLines.totalFaturaAtual,
    saldosFuturosBRL: saldosFuturosBRL ?? fromLines.saldosFuturosBRL,
  };
}

/**
 * Extracts structured rows (for XLSX/CSV) or visual text lines (for PDF/TXT),
 * reading both Lancamentos and Resumo sheets when present in XLSX,
 * plus scanned-PDF detection when a PDF has no selectable text layer.
 */
export async function extractInvoiceFilePayload(
  file: File
): Promise<ExtractedInvoiceFilePayload> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  if (ext === 'csv' || ext === 'txt') {
    const rawText = await file.text();
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const delimiter = lines[0]?.includes(';') ? ';' : lines[0]?.includes('\t') ? '\t' : ',';
    const tableRows =
      ext === 'csv' || (lines[0] && (lines[0].includes(';') || lines[0].includes(',')))
        ? lines.map((l) => parseCsvLine(l, delimiter))
        : undefined;
    return {
      rawText,
      sourceFormat: ext === 'csv' ? 'csv' : 'text',
      tableRows,
      rawLinesCount: lines.length,
    };
  }

  if (ext === 'xlsx' || ext === 'xls') {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const allLines: string[] = [];
    const sheetRowsMap = new Map<string, string[][]>();

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false });
      const parsedRows: string[][] = [];
      for (const row of rows) {
        if (!Array.isArray(row)) continue;
        const cells = row.map((cell) =>
          cell === null || cell === undefined ? '' : String(cell).trim()
        );
        if (cells.some(Boolean)) {
          parsedRows.push(cells);
          allLines.push(cells.filter(Boolean).join(' ; '));
        }
      }
      sheetRowsMap.set(sheetName, parsedRows);
    }

    const normSheetNames = workbook.SheetNames.map((name) => ({
      name,
      norm: stripAccents(name).toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    }));

    const lancamentosSheet =
      normSheetNames.find((s) => /lancament|itens|compras|despesas|extrato/.test(s.norm))?.name ||
      workbook.SheetNames[0];
    const resumoSheet = normSheetNames.find((s) => /resumo|totais|capa|fechamento/.test(s.norm))?.name;

    const primaryTableRows = (lancamentosSheet ? sheetRowsMap.get(lancamentosSheet) : undefined) || [];
    const resumoRows = resumoSheet ? sheetRowsMap.get(resumoSheet) || [] : [];
    const resumoSummary = resumoRows.length > 0 ? extractSummaryFromResumoSheet(resumoRows) : undefined;
    const resumoSheetTotalBRL = resumoSummary?.totalFaturaAtual ?? null;

    return {
      rawText: allLines.join('\n'),
      sourceFormat: 'xlsx',
      tableRows: primaryTableRows,
      resumoSheetTotalBRL,
      resumoSummary,
      detectedSheets: workbook.SheetNames,
      rawLinesCount: allLines.length,
    };
  }

  if (ext === 'pdf') {
    const pdfjsLib = await import('pdfjs-dist');
    const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;

    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
    const pdf = await loadingTask.promise;
    const allLines: string[] = [];

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();

      const rowsByY = new Map<number, Array<{ x: number; text: string }>>();
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const transform = item.transform as number[];
        const x = Math.round(transform[4] || 0);
        const y = Math.round((transform[5] || 0) / 4) * 4;
        const bucket = rowsByY.get(y) || [];
        bucket.push({ x, text: item.str.trim() });
        rowsByY.set(y, bucket);
      }

      const sortedYs = Array.from(rowsByY.keys()).sort((a, b) => b - a);
      for (const y of sortedYs) {
        const line = (rowsByY.get(y) || [])
          .sort((a, b) => a.x - b.x)
          .map((part) => part.text)
          .join(' ');
        if (line.trim()) allLines.push(line.trim());
      }
    }

    const rawText = allLines.join('\n');
    const readableChars = rawText.replace(/\s+/g, '').length;
    const isScannedPdfWarning = pdf.numPages > 0 && (allLines.length < 3 || readableChars < 45);

    return {
      rawText,
      sourceFormat: 'pdf',
      isScannedPdfWarning,
      rawLinesCount: allLines.length,
    };
  }

  throw new Error(
    'Formato não suportado. Envie arquivos PDF (.pdf), Excel (.xlsx/.xls), CSV (.csv) ou TXT.'
  );
}

/**
 * Backward-compatible plain text extractor.
 */
export async function extractTextFromInvoiceFile(file: File): Promise<string> {
  const payload = await extractInvoiceFilePayload(file);
  return payload.rawText;
}

/**
 * Bulletproof invoice statement parser supporting:
 * 1. Structured XLSX / CSV tables with Portuguese headers (Cartao, Vencimento_Fatura, Data, Descricao, Parcela, Valor_RS, Tipo)
 * 2. PDF / pasted text statements (Atacadão Mastercard Gold & Banco Inter)
 * 3. ALL debit items pre-selected by default (including ANUIDADE Diferenciada & Encargos)
 * 4. Credits/Payments/Refunds, Discounts, and Saldo Anterior/Pendente automatically separated OUTSIDE the purchase sum
 * 5. Exact anti-duplicity validation by key (Cartao|Data|Valor|Parcela) — zero false positives on different days (e.g. 28/11 vs 22/11)
 */
export function parseInvoiceStatement(
  rawText: string,
  cardName: ImportCardName,
  invoiceCompetencia: string,
  existingTransactions: FinanceTransaction[],
  options?: {
    sourceFormat?: 'pdf' | 'xlsx' | 'csv' | 'text';
    tableRows?: string[][];
    resumoSheetTotalBRL?: number | null;
    resumoSummary?: InvoiceSummaryBlock;
    detectedSheets?: string[];
    isScannedPdfWarning?: boolean;
  }
): InvoiceParseResult {
  const sourceFormat = options?.sourceFormat || 'text';
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 2);

  const invoiceSummary = extractInvoiceSummaryBlock(lines, options?.resumoSummary ?? null);
  const resumoSheetTotalBRL =
    options?.resumoSheetTotalBRL ?? options?.resumoSummary?.totalFaturaAtual ?? null;
  // Official printed total reference is ALWAYS totalFaturaAtual (NEVER saldoAnterior)
  const statementTotalBRL = resumoSheetTotalBRL ?? invoiceSummary.totalFaturaAtual ?? null;
  const saldosFuturosBRL = invoiceSummary.saldosFuturosBRL ?? null;

  let rawCurrentEntries: StructuredRowCandidate[] = [];
  const nextInvoiceReference: NextInvoiceReferenceItem[] = [];
  let detectedColumns: string[] = [];
  let detectedDueDate: string | undefined;
  let discardedLinesCount = 0;
  let sectionUsed: string | null = null;

  // Attempt structured CSV/XLSX parsing first when tableRows provided or text looks delimited
  const candidateRows =
    options?.tableRows ||
    (lines.length >= 2 && (lines[0].includes(';') || lines[0].includes(','))
      ? lines.map((l) => parseCsvLine(l, lines[0].includes(';') ? ';' : ','))
      : undefined);

  const structuredAttempt = candidateRows
    ? tryParseStructuredRows(candidateRows, cardName, invoiceCompetencia)
    : null;

  if (structuredAttempt && structuredAttempt.entries.length > 0) {
    rawCurrentEntries = structuredAttempt.entries;
    detectedColumns = structuredAttempt.detectedColumns;
    detectedDueDate = structuredAttempt.detectedDueDate;
    discardedLinesCount = structuredAttempt.discardedCount;
    sectionUsed = `Tabela estruturada (${detectedColumns.join(', ')})`;
  } else {
    // Line-by-line issuer-aware statement parser (PDF / pasted text)
    const hasAtacadaoSectionHeader =
      cardName === 'Cartão Atacadão' && lines.some((l) => isAtacadaoSectionStart(l));
    const hasInterSectionHeader =
      cardName === 'Banco Inter' &&
      lines.some((l) => isInterDespesasStart(l) || isInterProximaFaturaStart(l));

    type SectionState = 'idle' | 'active' | 'proxima_fatura' | 'stopped';
    let sectionState: SectionState =
      hasAtacadaoSectionHeader || hasInterSectionHeader ? 'idle' : 'active';
    let currentCardMask: string | undefined;
    const nextComp = addMonthsToCompetencia(invoiceCompetencia, 1);

    for (const line of lines) {
      const detectedMask = extractInterCardMask(line);
      if (detectedMask) currentCardMask = detectedMask;

      if (cardName === 'Banco Inter') {
        if (isInterProximaFaturaStart(line)) {
          sectionState = 'proxima_fatura';
          continue;
        }
        if (isInterDespesasStart(line)) {
          sectionState = 'active';
          continue;
        }
        if (isInterSectionStop(line)) {
          if (hasInterSectionHeader) sectionState = 'stopped';
          discardedLinesCount += 1;
          continue;
        }
      } else {
        if (isAtacadaoSectionStart(line)) {
          sectionState = 'active';
          continue;
        }
        if (isAtacadaoSectionStop(line)) {
          if (hasAtacadaoSectionHeader) sectionState = 'stopped';
          discardedLinesCount += 1;
          continue;
        }
      }

      if (sectionState === 'idle' || sectionState === 'stopped') {
        // Still capture explicit Saldo Anterior / Valor pendente do mês anterior lines outside sections if they carry a value
        if (/(?:saldo|valor)\s+(?:anterior|pendente(?:\s+do\s+m[eê]s\s+anterior)?)/i.test(line)) {
          const parsedSaldo = parseSingleTransactionLine(
            line,
            cardName,
            invoiceCompetencia,
            currentCardMask
          );
          if (parsedSaldo && parsedSaldo.category === 'saldo_anterior') {
            const alreadySameSaldo = rawCurrentEntries.some(
              (e) =>
                e.category === 'saldo_anterior' &&
                Math.abs(e.amount - parsedSaldo.amount) <= 0.01
            );
            if (!alreadySameSaldo) {
              rawCurrentEntries.push({ ...parsedSaldo, rawLine: line });
            }
            continue;
          }
        }
        discardedLinesCount += 1;
        continue;
      }

      if (GLOBAL_DISCARD_PATTERNS.some((re) => re.test(line))) {
        discardedLinesCount += 1;
        continue;
      }

      if (sectionState === 'proxima_fatura') {
        const parsedNext = parseSingleTransactionLine(line, cardName, nextComp, currentCardMask);
        if (parsedNext && parsedNext.category === 'compra') {
          nextInvoiceReference.push({
            cardMask: parsedNext.cardMask,
            description: parsedNext.description,
            normalizedDescription: parsedNext.normalizedDescription,
            purchaseDate: parsedNext.purchaseDate,
            installmentNumber: parsedNext.currentInstallment,
            totalInstallments: parsedNext.totalInstallments,
            amount: parsedNext.amount,
            rawLine: line,
          });
        }
        continue;
      }

      const parsedLine = parseSingleTransactionLine(
        line,
        cardName,
        invoiceCompetencia,
        currentCardMask
      );
      if (!parsedLine) {
        discardedLinesCount += 1;
        continue;
      }

      // If an undated Saldo Anterior was already captured from the Resumo header with the same amount,
      // replace it with this dated statement entry so Camada 3 never double-counts Saldo Anterior.
      if (parsedLine.category === 'saldo_anterior') {
        const existingIdx = rawCurrentEntries.findIndex(
          (e) =>
            e.category === 'saldo_anterior' &&
            Math.abs(e.amount - parsedLine.amount) <= 0.01
        );
        if (existingIdx !== -1) {
          rawCurrentEntries[existingIdx] = { ...parsedLine, rawLine: line };
          continue;
        }
      }

      rawCurrentEntries.push({ ...parsedLine, rawLine: line });
    }

    if (!detectedDueDate) {
      for (const line of lines.slice(0, 60)) {
        const brMatch = /vencimento(?:\s+da\s+fatura)?\s*[:\-]?\s*(\d{2}\/\d{2}\/\d{4})/i.exec(line);
        if (brMatch) {
          const iso = normalizeToISODate(brMatch[1]);
          if (iso) {
            detectedDueDate = iso;
            break;
          }
        }
        const isoMatch = /vencimento(?:\s+da\s+fatura)?\s*[:\-]?\s*(\d{4}-\d{2}-\d{2})/i.exec(line);
        if (isoMatch) {
          detectedDueDate = isoMatch[1];
          break;
        }
      }
    }

    sectionUsed = hasAtacadaoSectionHeader
      ? 'LANÇAMENTOS NO BRASIL'
      : hasInterSectionHeader
        ? 'Despesas da fatura'
        : null;

    if (structuredAttempt?.detectedColumns?.length) {
      detectedColumns = structuredAttempt.detectedColumns;
    } else if (rawCurrentEntries.length > 0) {
      detectedColumns = ['Data', 'Descrição', 'Parcela', 'Valor_RS', 'Tipo'];
    }
  }

  // Exact anti-duplicity index: Cartao|Data|Valor|Parcela (somente Realizados/pagos; Previsto aberto será reconciliado/substituído)
  const existingExactMap = new Map<string, FinanceTransaction>();
  // Explicit CSV/batch idempotency index: data + estabelecimento + parcela + valor + ciclo_ref
  const existingIdempotencyMap = new Map<string, FinanceTransaction>();
  for (const tx of existingTransactions) {
    if (tx.projectedStatus === 'Previsto' && !tx.checked) continue;
    const key = getTransactionAntiDuplicateKey(tx);
    if (!existingExactMap.has(key)) {
      existingExactMap.set(key, tx);
    }
    const idempKey = buildCsvIdempotencyKey({
      purchaseDate: tx.purchaseDate,
      description: tx.description,
      installmentNumber: tx.installmentNumber || 1,
      totalInstallments: tx.totalInstallments || 1,
      amount: tx.amount,
      cycleRef: tx.competencia,
    });
    if (!existingIdempotencyMap.has(idempKey)) {
      existingIdempotencyMap.set(idempKey, tx);
    }
  }

  const normalizeCardKey = (raw?: string) =>
    stripAccents(raw || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');

  const dateDiffDaysLocal = (isoA: string, isoB: string): number => {
    const mA = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoA);
    const mB = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoB);
    if (!mA || !mB) return 999;
    const tA = Date.UTC(Number(mA[1]), Number(mA[2]) - 1, Number(mA[3]));
    const tB = Date.UTC(Number(mB[1]), Number(mB[2]) - 1, Number(mB[3]));
    return Math.abs(Math.round((tA - tB) / 86400000));
  };

  // Manual & quick-entry card entries (voz, foto, sms, planilha, operador_evandro, manual)
  // eligible for duplicate-free linking ("Possível match manual" — never auto-duplicated!)
  const existingManualCardTxs = existingTransactions.filter(
    (tx) =>
      tx.kind === 'cartao' &&
      (tx.source === 'manual' ||
        tx.origemLancamento === 'manual' ||
        (tx.origem && tx.origem !== 'importado_fatura')) &&
      tx.origemLancamento !== 'fatura_importada' &&
      (!tx.importOrigin || tx.importOrigin === 'Manual') &&
      !(tx.projectedStatus === 'Previsto' && !tx.checked)
  );
  const usedManualMatchIds = new Set<string>();

  const formatOrigemLabel = (tx: FinanceTransaction): string => {
    switch (tx.origem) {
      case 'voz':
        return 'Voz';
      case 'sms':
        return 'SMS';
      case 'foto':
        return 'Foto';
      case 'planilha':
        return 'Planilha';
      case 'operador_evandro':
        return 'Evandro';
      default:
        return 'Manual';
    }
  };

  const existingProjectedCardTxs = existingTransactions.filter(
    (tx) => tx.kind === 'cartao' && tx.projectedStatus === 'Previsto' && !tx.checked
  );

  const batchSeenExactKeys = new Set<string>();
  const batchSeenIdempotencyKeys = new Set<string>();
  const batchSeenDiscountKeys = new Set<string>();
  const items: ParsedInvoiceItem[] = [];

  for (const entry of rawCurrentEntries) {
    const resolvedCard = entry.cardName || cardName;
    const resolvedCardNorm = normalizeCardKey(resolvedCard);
    const deterministicGroupId =
      entry.totalInstallments > 1
        ? computeGrupoParcelamentoId(
            resolvedCard,
            entry.purchaseDate,
            entry.description,
            entry.totalInstallments
          )
        : undefined;

    const antiDuplicateKey = buildExactAntiDuplicateKey({
      cardName: resolvedCard,
      purchaseDate: entry.purchaseDate,
      amount: entry.amount,
      installmentNumber: entry.currentInstallment,
      totalInstallments: entry.totalInstallments,
    });

    const csvIdempotencyKey = buildCsvIdempotencyKey({
      purchaseDate: entry.purchaseDate,
      description: entry.description,
      installmentNumber: entry.currentInstallment,
      totalInstallments: entry.totalInstallments,
      amount: entry.isNegative ? -Math.abs(entry.amount) : Math.abs(entry.amount),
      cycleRef: invoiceCompetencia,
    });

    const canonicalKey = buildCanonicalKey({
      cardName: resolvedCard,
      competencia: invoiceCompetencia,
      description: entry.description,
      installmentNumber: entry.currentInstallment,
      totalInstallments: entry.totalInstallments,
      amount: entry.amount,
      purchaseDate: entry.purchaseDate,
    });

    let isDuplicate = false;
    let duplicateReason: ParsedInvoiceItem['duplicateReason'];
    let duplicateMatchSummary: string | undefined;
    let possiblePdfDoubleRead = false;

    // Check quick-entry / manual match FIRST so an already-entered Voice/SMS/Manual/Evandro purchase
    // links cleanly to the imported statement instead of blocking as raw duplicate or creating a second copy.
    let manualMatch: FinanceTransaction | undefined;
    let manualMatchStrong = false;
    if (isDebitInvoiceCategory(entry.category)) {
      const entryCents = Math.round(entry.amount * 100);
      const entryMerchantNorm = normalizeMerchantNameForDuplicity(entry.description);
      const entryChaveNorm = `${invoiceCompetencia}|${resolvedCardNorm}|${entry.purchaseDate}|${entryCents}|${entry.currentInstallment}/${entry.totalInstallments}|${entryMerchantNorm.replace(/\s+/g, '_')}`;

      manualMatch = existingManualCardTxs.find((tx) => {
        if (usedManualMatchIds.has(tx.id)) return false;
        if (normalizeCardKey(tx.cardName) !== resolvedCardNorm) return false;
        if (tx.competencia !== invoiceCompetencia) return false;

        if (tx.chaveNormalizada && tx.chaveNormalizada === entryChaveNorm) {
          manualMatchStrong = true;
          return true;
        }

        const txCents = Math.round(tx.amount * 100);
        const centsDiff = Math.abs(txCents - entryCents);
        const dayDiff = dateDiffDaysLocal(entry.purchaseDate, tx.purchaseDate);
        const sameInst =
          tx.installmentNumber === entry.currentInstallment &&
          tx.totalInstallments === entry.totalInstallments;
        const txMerchantNorm = normalizeMerchantNameForDuplicity(tx.description);
        const txNormDesc = normalizeDescriptionForKey(tx.description);
        const merchantSimilar =
          Boolean(txMerchantNorm && entryMerchantNorm) &&
          (txMerchantNorm === entryMerchantNorm ||
            txMerchantNorm.includes(entryMerchantNorm) ||
            entryMerchantNorm.includes(txMerchantNorm));
        const descSimilar =
          merchantSimilar ||
          txNormDesc === entry.normalizedDescription ||
          (txNormDesc.length >= 5 &&
            entry.normalizedDescription.length >= 5 &&
            (txNormDesc.includes(entry.normalizedDescription) ||
              entry.normalizedDescription.includes(txNormDesc)));

        // Strong normalized-key match: same card + cycle + k/N + ±1 cent + ±1 day + merchant alias
        if (centsDiff <= 1 && dayDiff <= 1 && sameInst && merchantSimilar) {
          manualMatchStrong = true;
          return true;
        }

        if (centsDiff > 50) return false;
        return dayDiff <= 3 || descSimilar || (centsDiff <= 5 && sameInst);
      });
      if (manualMatch) {
        usedManualMatchIds.add(manualMatch.id);
      }
    }

    if (entry.category === 'desconto') {
      const discountBatchKey = `${resolvedCardNorm}|${entry.normalizedDescription}|${entry.amount.toFixed(2)}`;
      if (batchSeenDiscountKeys.has(discountBatchKey)) {
        possiblePdfDoubleRead = true;
        isDuplicate = true;
        duplicateReason = 'batch';
        duplicateMatchSummary = 'Possível dupla leitura do PDF';
      }
      batchSeenDiscountKeys.add(discountBatchKey);
    } else if (!manualMatch) {
      const exactDbMatch =
        existingExactMap.get(antiDuplicateKey) || existingIdempotencyMap.get(csvIdempotencyKey);
      if (exactDbMatch) {
        isDuplicate = true;
        duplicateReason = 'exact';
        duplicateMatchSummary = `Bloqueado por idempotência (Data + Estabelecimento + Parcela + Valor + Ciclo): ${exactDbMatch.description} · ${exactDbMatch.purchaseDate} · ${exactDbMatch.installmentNumber}/${exactDbMatch.totalInstallments} · R$ ${exactDbMatch.amount.toFixed(2).replace('.', ',')}`;
      } else if (
        batchSeenExactKeys.has(antiDuplicateKey) ||
        batchSeenIdempotencyKeys.has(csvIdempotencyKey)
      ) {
        isDuplicate = true;
        duplicateReason = 'batch';
        duplicateMatchSummary =
          'Linha repetida bloqueada pela chave de idempotência (Data + Estabelecimento + Parcela + Valor + Ciclo)';
      }
      batchSeenExactKeys.add(antiDuplicateKey);
      batchSeenIdempotencyKeys.add(csvIdempotencyKey);
    } else {
      batchSeenExactKeys.add(antiDuplicateKey);
      batchSeenIdempotencyKeys.add(csvIdempotencyKey);
    }

    const importClassification: ParsedInvoiceItem['importClassification'] = isDuplicate
      ? 'ja_existe'
      : manualMatch
        ? 'possivel_match_manual'
        : 'novo';

    const manualMatchSummary = manualMatch
      ? `${formatOrigemLabel(manualMatch)} no app: ${manualMatch.description} · ${manualMatch.purchaseDate} · ${manualMatch.installmentNumber}/${manualMatch.totalInstallments} · R$ ${manualMatch.amount.toFixed(2).replace('.', ',')}${manualMatchStrong ? ' (conciliação exata por chave normalizada)' : ''}`
      : undefined;

    const isLastInstallment =
      entry.totalInstallments > 1 && entry.currentInstallment >= entry.totalInstallments;

    // Exact future cycles: cicloDaFatura + (m - k) for m = k+1..N
    let futureInstallmentsToCreate = 0;
    let existingFutureCount = 0;
    const projectedTargetCycles: string[] = [];

    if (isDebitInvoiceCategory(entry.category) && entry.currentInstallment < entry.totalInstallments) {
      for (let m = entry.currentInstallment + 1; m <= entry.totalInstallments; m += 1) {
        const targetCycle = addMonthsToCompetencia(
          invoiceCompetencia,
          m - entry.currentInstallment
        );
        const futureExactKey = buildExactAntiDuplicateKey({
          cardName: resolvedCard,
          purchaseDate: entry.purchaseDate,
          amount: entry.amount,
          installmentNumber: m,
          totalInstallments: entry.totalInstallments,
        });
        if (existingExactMap.has(futureExactKey)) {
          existingFutureCount += 1;
        } else {
          futureInstallmentsToCreate += 1;
          projectedTargetCycles.push(targetCycle);
        }
      }
    }

    // Count existing Previsto projections that will be cleanly replaced/reconciled
    let replacesProjectedCount = 0;
    let staleFutureIdsToRemoveCount = 0;
    if (isDebitInvoiceCategory(entry.category)) {
      const matchedProjIds = new Set<string>();
      for (const ptx of existingProjectedCardTxs) {
        if (normalizeCardKey(ptx.cardName) !== resolvedCardNorm) continue;
        const ptxGroupId = getTransactionGrupoParcelamentoId(ptx);

        if (deterministicGroupId && ptxGroupId === deterministicGroupId) {
          if (isLastInstallment && ptx.competencia > invoiceCompetencia) {
            staleFutureIdsToRemoveCount += 1;
            continue;
          }
          if (
            (ptx.installmentNumber >= entry.currentInstallment &&
              ptx.installmentNumber <= entry.totalInstallments) ||
            ptx.competencia === invoiceCompetencia ||
            projectedTargetCycles.includes(ptx.competencia)
          ) {
            matchedProjIds.add(ptx.id);
          }
        } else if (getTransactionAntiDuplicateKey(ptx) === antiDuplicateKey) {
          matchedProjIds.add(ptx.id);
        }
      }
      replacesProjectedCount = matchedProjIds.size;
    }

    const nextInvoiceConfirmed = matchesNextInvoiceReference(entry, nextInvoiceReference);

    const hasSaldoAnteriorInBatch =
      (invoiceSummary.saldoAnterior !== null && invoiceSummary.saldoAnterior > 0) ||
      rawCurrentEntries.some((r) => r.category === 'saldo_anterior');

    // Camada 1 (Débitos: compra, tarifa_anuidade, encargo) -> selecionados por padrão se não duplicados.
    // Camada 2 (Descontos reconhecidos sem dupla leitura e pagamentos parciais sem saldo anterior pendente) -> selecionados por padrão.
    // Camada 3 (Saldo Anterior e Pagamento de Fatura) e descontos em dupla leitura -> desmarcados por padrão.
    const defaultSelected =
      (isDebitInvoiceCategory(entry.category) && !isDuplicate) ||
      (entry.category === 'desconto' && !possiblePdfDoubleRead && !isDuplicate) ||
      (Boolean(entry.isPartialPaymentCredit) && !hasSaldoAnteriorInBatch && !isDuplicate);

    const resolvedExpenseCategory =
      entry.category === 'encargo' ||
      entry.category === 'tarifa_anuidade' ||
      entry.category === 'desconto' ||
      entry.isPartialPaymentCredit
        ? 'Impostos, Taxas e Bancos'
        : inferExpenseCategory(entry.description, 'cartao', entry.category);

    items.push({
      tempId: generateId('TMP'),
      selected: defaultSelected,
      cardName: resolvedCard,
      cardMask: entry.cardMask,
      category: entry.category,
      expenseCategory: resolvedExpenseCategory,
      description: entry.description,
      normalizedDescription: entry.normalizedDescription,
      purchaseDate: entry.purchaseDate,
      dueDate: entry.dueDate || detectedDueDate,
      invoiceCompetencia,
      installmentAmount: entry.amount,
      currentInstallment: entry.currentInstallment,
      totalInstallments: entry.totalInstallments,
      isLastInstallment,
      canonicalKey,
      antiDuplicateKey,
      isDuplicate,
      duplicateReason,
      duplicateMatchSummary,
      possiblePdfDoubleRead,
      isPartialPaymentCredit: entry.isPartialPaymentCredit,
      forceImportDuplicate: false,
      futureInstallmentsToCreate,
      existingFutureCount,
      grupoParcelamentoId: deterministicGroupId,
      projectedTargetCycles,
      replacesProjectedCount,
      staleFutureIdsToRemoveCount,
      nextInvoiceConfirmed,
      importClassification,
      manualMatchTxId: manualMatch?.id,
      manualMatchSummary,
      manualMatchResolution: manualMatch && manualMatchStrong ? 'vincular' : undefined,
      rawLine: entry.rawLine,
    });
  }

  const partialPaymentItems = items.filter((i) => Boolean(i.isPartialPaymentCredit));
  const summaryPartialVsSaldo =
    invoiceSummary.saldoAnterior !== null &&
    invoiceSummary.saldoAnterior > 0 &&
    invoiceSummary.creditosPagamentos !== null &&
    invoiceSummary.creditosPagamentos > 0 &&
    invoiceSummary.creditosPagamentos + 0.01 < invoiceSummary.saldoAnterior;
  const partialPaymentDetected = partialPaymentItems.length > 0 || summaryPartialVsSaldo;
  const partialPaymentNote = partialPaymentDetected
    ? partialPaymentItems.length > 0
      ? `Pagamento parcial detectado (${partialPaymentItems
          .map((p) => `${p.description}: R$ ${p.installmentAmount.toFixed(2).replace('.', ',')}`)
          .join(' · ')}). Faça conferência cruzada com o extrato antes de confirmar.`
      : `Pagamento/crédito no resumo (R$ ${(invoiceSummary.creditosPagamentos || 0).toFixed(2).replace('.', ',')}) inferior ao saldo anterior (R$ ${(invoiceSummary.saldoAnterior || 0).toFixed(2).replace('.', ',')}). Faça conferência cruzada com o extrato.`
    : undefined;

  const enrichedInvoiceSummary: InvoiceSummaryBlock = {
    ...invoiceSummary,
    partialPaymentDetected,
    partialPaymentNote,
  };

  let diagnosticsMessage = '';
  if (options?.isScannedPdfWarning) {
    diagnosticsMessage =
      'Aviso: este PDF parece escaneado (imagem sem texto selecionável). Exporte em XLSX/CSV ou cole as linhas no campo de texto.';
  } else if (items.length === 0) {
    diagnosticsMessage =
      detectedColumns.length > 0
        ? `Colunas detectadas (${detectedColumns.join(', ')}), mas nenhum lançamento válido foi encontrado.`
        : 'Nenhuma linha de fatura reconhecida. Para XLSX/CSV use os cabeçalhos: Cartao, Vencimento_Fatura, Data, Descricao, Parcela, Valor_RS, Tipo.';
  } else {
    const debitCount = items.filter((i) => isDebitInvoiceCategory(i.category)).length;
    const sepCount = items.length - debitCount;
    const manualMatchCount = items.filter(
      (i) => i.importClassification === 'possivel_match_manual'
    ).length;
    const sheetInfo =
      options?.detectedSheets && options.detectedSheets.length > 1
        ? ` · Abas: ${options.detectedSheets.join(', ')}`
        : '';
    const matchInfo =
      manualMatchCount > 0 ? ` · ${manualMatchCount} possível(is) match(es) manual(is)` : '';
    diagnosticsMessage = `${items.length} item(ns) lido(s) (${debitCount} débito(s), ${sepCount} fora da soma${matchInfo})${sheetInfo}`;
  }

  return {
    items,
    nextInvoiceReference,
    statementTotalBRL,
    resumoSheetTotalBRL,
    invoiceSummary: enrichedInvoiceSummary,
    saldosFuturosBRL,
    detectedSheets: options?.detectedSheets,
    sectionUsed,
    discardedLinesCount,
    sourceFormat,
    detectedColumns,
    isScannedPdfWarning: Boolean(options?.isScannedPdfWarning),
    detectedDueDate,
    rawLinesCount: lines.length,
    diagnosticsMessage,
  };
}
