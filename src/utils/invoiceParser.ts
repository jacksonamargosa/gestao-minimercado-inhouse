import * as XLSX from 'xlsx';
import type {
  FinanceTransaction,
  ImportCardName,
  InvoiceItemCategory,
  InvoiceParseResult,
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
  findDuplicateTransaction,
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

function stripAccents(str: string): string {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Lines that MUST ALWAYS be discarded (Parcele Fácil, CET, barcodes, legal footers, limits, summary totals).
 */
const GLOBAL_DISCARD_PATTERNS = [
  /parcele\s+f[aá]cil/i,
  /parcelamento\s+da\s+fatura/i,
  /op[çc][õo]es\s+de\s+parcelamento/i,
  /entrada\s*\+\s*\d+x/i,
  /custo\s+efetivo\s+total|\bcet\b/i,
  /juros\s+rotativos?/i,
  /cr[eé]dito\s+rotativo/i,
  /juros\s+de\s+mora/i,
  /multa\s+por\s+atraso/i,
  /taxa\s+de\s+juros/i,
  /encargos\s+contratuais/i,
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
  /compras?\s+parceladas?\s+a\s+vencer/i,
  /limite\s+(?:total|dispon[ií]vel|de\s+cr[eé]dito|de\s+saque|utilizado)/i,
  /saldo\s+anterior/i,
  /fatura\s+anterior/i,
  /resumo\s+da\s+fatura/i,
  /total\s+dos?\s+lan[çc]amentos?/i,
  /total\s+de\s+despesas?/i,
  /total\s+cart[ãa]o/i,
  /^subtotal\b/i,
  // Numeric barcode / linha digitável (e.g. 23790.12345 67890.123456 ... or 40+ digits)
  /\d{5}\.\d{5}\s+\d{5}\.\d{6}/,
  /\b\d{40,48}\b/,
];

const STATEMENT_TOTAL_PATTERNS = [
  /total\s+da\s+(?:sua\s+)?fatura/i,
  /valor\s+total\s+da\s+fatura/i,
  /total\s+a\s+pagar/i,
  /valor\s+da\s+fatura/i,
];

function extractStatementTotalBRL(lines: string[]): number | null {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!STATEMENT_TOTAL_PATTERNS.some((re) => re.test(line))) continue;
    // Avoid picking up "Pagamento mínimo" on same line if it only has minimum
    if (/pagamento\s+m[ií]nimo/i.test(line) && !/total\s+da\s+(?:sua\s+)?fatura/i.test(line)) {
      continue;
    }

    const amountOnSameLine = extractAmountFromLine(line);
    if (amountOnSameLine && amountOnSameLine.amount > 0) {
      return Number(amountOnSameLine.amount.toFixed(2));
    }

    // Sometimes PDF puts label on line i and value on line i+1
    if (i + 1 < lines.length) {
      const nextAmt = extractAmountFromLine(lines[i + 1]);
      if (nextAmt && nextAmt.amount > 0 && lines[i + 1].length <= 30) {
        return Number(nextAmt.amount.toFixed(2));
      }
    }
  }
  return null;
}

function extractAmountFromLine(line: string): {
  amount: number;
  isNegative: boolean;
  matchedToken: string;
} | null {
  // Match Brazilian currency tokens (handles "- R$ 100,00", "R$ -100,00", "-100,00", "1.234,56-", "1.234,56 C")
  const amountRegex =
    /((?:-\s*)?(?:R\$\s*)?(?:-\s*)?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}(?:\s*[-C])?)/g;
  const matches = Array.from(line.matchAll(amountRegex));
  if (matches.length > 0) {
    const last = matches[matches.length - 1][1];
    const isNegative =
      /^-/.test(last.trim()) ||
      /R\$\s*-/.test(last) ||
      /[-C]\s*$/i.test(last.trim());
    const cleanNumeric = last.replace(/[R$\sC-]/gi, '');
    const parsed = parseBRL(cleanNumeric);
    if (Number.isFinite(parsed) && parsed > 0) {
      return { amount: parsed, isNegative, matchedToken: last };
    }
  }

  // Fallback for CSV dot-decimal values at end of line (e.g. 129.90 or -129.90)
  const dotRegex = /(-?\d+\.\d{2})(?:\s*$|[;\t,])/;
  const dotMatch = dotRegex.exec(line);
  if (dotMatch) {
    const rawNum = Number.parseFloat(dotMatch[1]);
    if (Number.isFinite(rawNum) && rawNum !== 0) {
      return {
        amount: Math.abs(rawNum),
        isNegative: rawNum < 0,
        matchedToken: dotMatch[1],
      };
    }
  }

  return null;
}

/**
 * Extracts date from line, supporting:
 * - Inter format: "05 de dez. 2025", "14 de nov. de 2025", "3 de jan 2026"
 * - ISO: "2025-12-14"
 * - BR full: "14/12/2025", "14/12/25"
 * - Atacadão short: "14/12" (infers year properly across Dec/Jan rollover)
 */
function extractDateFromLine(
  line: string,
  fallbackCompetencia: string,
  cardName: ImportCardName
): { iso: string; matchedToken: string; hasExplicitDate: boolean } {
  const [compYearStr, compMonthStr] = fallbackCompetencia.split('-');
  const compYear = Number.parseInt(compYearStr, 10) || new Date().getFullYear();
  const compMonth = Number.parseInt(compMonthStr, 10) || 1;

  // 1. Inter named date: "05 de dez. 2025" or "05 de dez. de 2025" or "05 dez 2025"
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

  // 4. DD/MM (Atacadão starts the line with DD/MM; avoid confusing with installment suffix at end)
  const brShortRe =
    cardName === 'Cartão Atacadão'
      ? /^[\s;]*(\d{1,2})\/(\d{1,2})(?=\s|;|\t|,|$)/
      : /(?:^|\s|;)(\d{1,2})\/(\d{1,2})(?=\s|;|\t|,|$)/;
  const brShort = brShortRe.exec(line);
  if (brShort) {
    const d = Number.parseInt(brShort[1], 10);
    const m = Number.parseInt(brShort[2], 10);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      // Handle year rollover cleanly (e.g. Dec purchase on Jan statement)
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

/**
 * Extracts installment info per issuer:
 * - Banco Inter: "(Parcela 03 de 06)", "(Parcela 01 de 04)", "Parcela 3 de 6"
 * - Atacadão: " - 3/3", " 1-/3", " 2/2", " 3/12", " 02/06", "PARC 03/05"
 */
function extractInstallmentInfo(
  descriptionArea: string,
  cardName: ImportCardName
): {
  current: number;
  total: number;
  cleanedText: string;
} {
  // Pattern 1 (Inter & explicit): "(Parcela 03 de 06)" or "Parcela 01 de 04" or "PARC 03/05"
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

  // Pattern 2 (Atacadão noisy suffixes & generic): " - 3/3", " 1-/3", " 2/2", " 3/12", " 02 / 06"
  const suffixRe =
    /(?:\s*[-–—]\s*|\s+)(\d{1,2})\s*[-]?\s*\/\s*(\d{1,2})(?:\s*(?:x|parc\.?))?(?=\s|$|[;,\)])/gi;
  const suffixMatches = Array.from(descriptionArea.matchAll(suffixRe));
  for (let i = suffixMatches.length - 1; i >= 0; i -= 1) {
    const m = suffixMatches[i];
    const current = Number.parseInt(m[1], 10);
    const total = Number.parseInt(m[2], 10);
    const idx = m.index ?? 0;

    // Avoid matching something at index 0 if it's still a date token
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

function cleanDescriptionText(raw: string): string {
  return raw
    .replace(/[;|\t]+/g, ' ')
    .replace(/R\$/gi, ' ')
    .replace(/\b\d{4}\*+\d{4}\b/g, ' ')
    .replace(/^[-–—•*\s,./]+|[-–—•*\s,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyStatementLine(
  description: string,
  isNegative: boolean,
  cardName: ImportCardName
): InvoiceItemCategory {
  const norm = stripAccents(description).toLowerCase();

  // Credits / Payments (excluded from default purchase filter)
  if (cardName === 'Cartão Atacadão') {
    if (
      /pagamento\s+(de\s+)?fatura|pagto\s+fatura|desconto\s+cart[ao]o|estorno|cr[eé]dito\s+em\s+fatura/i.test(
        norm
      ) ||
      isNegative
    ) {
      return 'credito_pagamento';
    }
    if (/\banuidade\b|tarifa\s+de\s+anuidade/i.test(norm)) {
      return 'tarifa_anuidade';
    }
    if (/\biof\b|encargos|juros|multa/i.test(norm)) {
      return 'encargo';
    }
    return 'compra';
  }

  // Banco Inter rules
  if (
    /pagamento\s+on\s*line|pagamento\s+(de\s+)?fatura|pagto\s+fatura|estorno|cr[eé]dito\s+em\s+fatura|cashback/i.test(
      norm
    ) ||
    isNegative
  ) {
    return 'credito_pagamento';
  }
  if (/\biof\b|rev\s+juros\s+projetados|juros\s+projetados|juros\s+rotativo|encargos|multa/i.test(norm)) {
    return 'encargo';
  }
  if (/\banuidade\b/i.test(norm)) {
    return 'tarifa_anuidade';
  }
  return 'compra';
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
    /PARCELAMENTO\s+DA\s+FATURA/.test(norm) ||
    /FICHA\s+DE\s+COMPENSACAO/.test(norm) ||
    /ENCARGOS\s+CONTRATUAIS/.test(norm) ||
    /TAXAS\s+E\s+ENCARGOS/.test(norm) ||
    /INFORMACOES\s+LEGAIS/.test(norm) ||
    /DEMONSTRATIVO\s+DE\s+LIMITES/.test(norm)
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
  description: string;
  normalizedDescription: string;
  purchaseDate: string;
  amount: number;
  isNegative: boolean;
  currentInstallment: number;
  totalInstallments: number;
  category: InvoiceItemCategory;
  cardMask?: string;
} | null {
  const amountInfo = extractAmountFromLine(line);
  if (!amountInfo || amountInfo.amount <= 0) return null;

  const dateInfo = extractDateFromLine(line, competencia, cardName);

  // For real statements, require an explicit date on the line unless it's a clearly categorized line like ANUIDADE/IOF/PAGAMENTO
  const looksLikeNonDatedFeeOrPayment =
    /anuidade|pagamento\s+(?:de\s+fatura|on\s*line)|desconto\s+cart[ãa]o|\biof\b|rev\s+juros/i.test(
      line
    );
  if (!dateInfo.hasExplicitDate && !looksLikeNonDatedFeeOrPayment) {
    return null;
  }

  // Remove matched amount and matched date from line before parsing installment + description
  let remaining = line;
  if (amountInfo.matchedToken) {
    const amtIdx = remaining.lastIndexOf(amountInfo.matchedToken);
    if (amtIdx !== -1) {
      remaining = remaining.slice(0, amtIdx) + ' ' + remaining.slice(amtIdx + amountInfo.matchedToken.length);
    }
  }
  if (dateInfo.matchedToken) {
    const dtIdx = remaining.indexOf(dateInfo.matchedToken);
    if (dtIdx !== -1) {
      remaining = remaining.slice(0, dtIdx) + ' ' + remaining.slice(dtIdx + dateInfo.matchedToken.length);
    }
  }

  const inst = extractInstallmentInfo(remaining, cardName);
  const description = cleanDescriptionText(inst.cleanedText);
  if (!description || description.length < 2) return null;

  // Discard pure numbers or stray headers that slipped through
  if (/^[\d.,\s/%-]+$/.test(description)) return null;

  const category = classifyStatementLine(description, amountInfo.isNegative, cardName);
  const normalizedDescription = normalizeDescriptionForKey(description);
  const inlineMask = extractInterCardMask(line) || currentCardMask;

  return {
    description,
    normalizedDescription,
    purchaseDate: dateInfo.iso,
    amount: Number(amountInfo.amount.toFixed(2)),
    isNegative: amountInfo.isNegative,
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

/**
 * Issuer-aware deterministic statement parser for Atacadão (Mastercard Gold) and Banco Inter.
 * Performs:
 * 1. Section gating ("LANÇAMENTOS NO BRASIL" for Atacadão; "Despesas da fatura" + "Próxima fatura" for Inter)
 * 2. Strict filtering of Parcele Fácil, CET, barcodes, legal footers, limits, and summary totals
 * 3. Canonical key + fuzzy (±1 day / ±R$ 0,05) duplicate verification against Lancamentos_Contas
 * 4. Remaining installment audit without duplicating already-existing future months or "Próxima fatura"
 */
export function parseInvoiceStatement(
  rawText: string,
  cardName: ImportCardName,
  invoiceCompetencia: string,
  existingTransactions: FinanceTransaction[]
): InvoiceParseResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 3);

  const statementTotalBRL = extractStatementTotalBRL(lines);

  const hasAtacadaoSectionHeader =
    cardName === 'Cartão Atacadão' && lines.some((l) => isAtacadaoSectionStart(l));
  const hasInterSectionHeader =
    cardName === 'Banco Inter' &&
    lines.some((l) => isInterDespesasStart(l) || isInterProximaFaturaStart(l));

  type SectionState = 'idle' | 'active' | 'proxima_fatura' | 'stopped';
  let sectionState: SectionState =
    hasAtacadaoSectionHeader || hasInterSectionHeader ? 'idle' : 'active';
  let currentCardMask: string | undefined;
  let discardedLinesCount = 0;

  const rawCurrentEntries: Array<
    NonNullable<ReturnType<typeof parseSingleTransactionLine>> & { rawLine: string }
  > = [];
  const nextInvoiceReference: NextInvoiceReferenceItem[] = [];
  const nextComp = addMonthsToCompetencia(invoiceCompetencia, 1);

  for (const line of lines) {
    // Track Inter card mask headers even before/between items (e.g. "Cartão 5497****2042")
    if (cardName === 'Banco Inter') {
      const detectedMask = extractInterCardMask(line);
      if (detectedMask) {
        currentCardMask = detectedMask;
      }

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
      // Atacadão Mastercard Gold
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

    // Active statement transactions section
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

    rawCurrentEntries.push({ ...parsedLine, rawLine: line });
  }

  // Build ParsedInvoiceItem list with strict canonical key + fuzzy duplicate verification
  const batchSeenKeys = new Set<string>();
  const items: ParsedInvoiceItem[] = [];

  for (const entry of rawCurrentEntries) {
    const canonicalKey = buildCanonicalKey({
      cardName,
      competencia: invoiceCompetencia,
      description: entry.description,
      installmentNumber: entry.currentInstallment,
      totalInstallments: entry.totalInstallments,
      amount: entry.amount,
    });

    let isDuplicate = false;
    let duplicateReason: ParsedInvoiceItem['duplicateReason'];
    let duplicateMatchSummary: string | undefined;

    const dbMatch = findDuplicateTransaction(
      {
        cardName,
        competencia: invoiceCompetencia,
        purchaseDate: entry.purchaseDate,
        description: entry.description,
        installmentNumber: entry.currentInstallment,
        totalInstallments: entry.totalInstallments,
        amount: entry.amount,
      },
      existingTransactions
    );

    if (dbMatch) {
      isDuplicate = true;
      duplicateReason = dbMatch.reason;
      duplicateMatchSummary = dbMatch.summary;
    } else if (batchSeenKeys.has(canonicalKey)) {
      isDuplicate = true;
      duplicateReason = 'batch';
      duplicateMatchSummary = 'Linha repetida nesta mesma fatura';
    }
    batchSeenKeys.add(canonicalKey);

    const isLastInstallment =
      entry.totalInstallments > 1 && entry.currentInstallment >= entry.totalInstallments;

    // Count how many remaining installments (k+1..n) are NEW vs already in Lancamentos_Contas
    let futureInstallmentsToCreate = 0;
    let existingFutureCount = 0;

    if (entry.category === 'compra' && entry.currentInstallment < entry.totalInstallments) {
      for (let k = entry.currentInstallment + 1; k <= entry.totalInstallments; k += 1) {
        const futureComp = addMonthsToCompetencia(
          invoiceCompetencia,
          k - entry.currentInstallment
        );
        const alreadyExists = findDuplicateTransaction(
          {
            cardName,
            competencia: futureComp,
            purchaseDate: entry.purchaseDate,
            description: entry.description,
            installmentNumber: k,
            totalInstallments: entry.totalInstallments,
            amount: entry.amount,
          },
          existingTransactions
        );
        if (alreadyExists) {
          existingFutureCount += 1;
        } else {
          futureInstallmentsToCreate += 1;
        }
      }
    }

    const nextInvoiceConfirmed = matchesNextInvoiceReference(entry, nextInvoiceReference);

    // Default selection rule: ONLY non-duplicate purchases ('compra') are pre-selected!
    // Credits/Payments, Tarifa/Anuidade, Encargos, and Duplicates are unchecked by default.
    const defaultSelected = entry.category === 'compra' && !isDuplicate;

    items.push({
      tempId: generateId('TMP'),
      selected: defaultSelected,
      cardName,
      cardMask: entry.cardMask,
      category: entry.category,
      expenseCategory: inferExpenseCategory(entry.description, 'cartao', entry.category),
      description: entry.description,
      normalizedDescription: entry.normalizedDescription,
      purchaseDate: entry.purchaseDate,
      invoiceCompetencia,
      installmentAmount: entry.amount,
      currentInstallment: entry.currentInstallment,
      totalInstallments: entry.totalInstallments,
      isLastInstallment,
      canonicalKey,
      isDuplicate,
      duplicateReason,
      duplicateMatchSummary,
      futureInstallmentsToCreate,
      existingFutureCount,
      nextInvoiceConfirmed,
      rawLine: entry.rawLine,
    });
  }

  return {
    items,
    nextInvoiceReference,
    statementTotalBRL,
    sectionUsed: hasAtacadaoSectionHeader
      ? 'LANÇAMENTOS NO BRASIL'
      : hasInterSectionHeader
        ? 'Despesas da fatura'
        : null,
    discardedLinesCount,
  };
}

/**
 * Extracts readable text lines from uploaded CSV, TXT, Excel (.xlsx/.xls), or PDF (.pdf) files.
 */
export async function extractTextFromInvoiceFile(file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  if (ext === 'csv' || ext === 'txt') {
    return file.text();
  }

  if (ext === 'xlsx' || ext === 'xls') {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const lines: string[] = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false });
      for (const row of rows) {
        if (!Array.isArray(row)) continue;
        const joined = row
          .map((cell) => (cell === null || cell === undefined ? '' : String(cell).trim()))
          .filter(Boolean)
          .join(' ; ');
        if (joined) lines.push(joined);
      }
    }
    return lines.join('\n');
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

      // Group text items by vertical Y coordinate to reconstruct visual statement rows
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

    return allLines.join('\n');
  }

  throw new Error('Formato não suportado. Envie arquivos CSV, Excel (.xlsx/.xls), PDF ou TXT.');
}
