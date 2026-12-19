import type { CategoryConfig, CreditCardConfig } from '../types/finance';
import { inferCategoryAndSubcategory } from '../storage/localDb';
import { getTodayISO, normalizeToISODate } from './format';

export interface QuickCaptureExtraction {
  cardName: string;
  description: string;
  amount: number | null;
  installments: number;
  purchaseDate: string;
  attachmentNote: string;
  category: string;
  subcategory: string;
  rawText: string;
  confidenceNotes: string[];
}

function stripAccents(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function shiftDaysISO(baseISO: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseISO);
  if (!m) return baseISO;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${day}`;
}

function detectCardFromText(text: string, activeCards: CreditCardConfig[]): string {
  const norm = stripAccents(text).toLowerCase();
  const defaultCard = activeCards[0]?.name || 'Cartão Atacadão';

  if (/\bevandro\b/.test(norm)) {
    return activeCards.find((c) => /evandro/i.test(c.name))?.name || 'Cartão Evandro';
  }
  if (/\binter\b|banco\s+inter|5497/.test(norm)) {
    return activeCards.find((c) => /inter/i.test(c.name))?.name || 'Banco Inter';
  }
  if (/atacadao|atacado\s+card|carrefour/.test(norm)) {
    return activeCards.find((c) => /atacad/i.test(stripAccents(c.name)))?.name || 'Cartão Atacadão';
  }

  for (const card of activeCards) {
    const labelNorm = stripAccents(card.shortLabel || card.name).toLowerCase();
    if (labelNorm.length >= 4 && norm.includes(labelNorm)) {
      return card.name;
    }
  }

  return defaultCard;
}

function parseSpokenBRL(rawText: string): { value: number | null; matchedSnippet: string } {
  const clean = rawText.replace(/\u00A0/g, ' ');

  // 1. "184 e 50" / "184 reais e 50" / "1.250 e 90"
  const spokenCentsMatch =
    /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+|\d{1,6})\s*(?:reais?\s*)?\be\s+(\d{1,2})\b(?:\s*centavos?)?/i.exec(
      clean
    );
  if (spokenCentsMatch) {
    const intPart = Number.parseInt(spokenCentsMatch[1].replace(/\./g, ''), 10);
    const decRaw = spokenCentsMatch[2];
    const decPart = Number.parseInt(decRaw.length === 1 ? `${decRaw}0` : decRaw, 10);
    if (Number.isFinite(intPart) && Number.isFinite(decPart) && intPart >= 0 && decPart < 100) {
      return {
        value: Number((intPart + decPart / 100).toFixed(2)),
        matchedSnippet: spokenCentsMatch[0],
      };
    }
  }

  // 2. Standard BRL decimal: "R$ 184,50", "1.250,90", "184.50"
  const decimalMatch =
    /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+,\d{2}|\d+[,.]\d{2})(?!\d)/i.exec(clean);
  if (decimalMatch) {
    const normalized = decimalMatch[1].includes(',')
      ? decimalMatch[1].replace(/\./g, '').replace(',', '.')
      : decimalMatch[1];
    const num = Number.parseFloat(normalized);
    if (Number.isFinite(num) && num > 0) {
      return { value: Number(num.toFixed(2)), matchedSnippet: decimalMatch[0] };
    }
  }

  // 3. Whole amount with "reais" or "R$" (e.g. "R$ 150", "150 reais", "200 real")
  const reaisMatch =
    /(?:r\$\s*(\d{1,3}(?:\.\d{3})+|\d{1,6})\b|\b(\d{1,3}(?:\.\d{3})+|\d{1,6})\s*reais?\b)/i.exec(
      clean
    );
  if (reaisMatch) {
    const digits = (reaisMatch[1] || reaisMatch[2] || '').replace(/\./g, '');
    const num = Number.parseInt(digits, 10);
    if (Number.isFinite(num) && num > 0) {
      return { value: num, matchedSnippet: reaisMatch[0] };
    }
  }

  // 4. Standalone integer that is NOT an installment ("2x", "3 vezes") or day ("dia 12")
  const sanitized = clean
    .replace(/\b\d{1,2}\s*(?:x|vezes|parcelas?)\b/gi, ' ')
    .replace(/\bdia\s+\d{1,2}\b/gi, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ');
  const plainNumMatch = /\b(\d{1,5})\b/.exec(sanitized);
  if (plainNumMatch) {
    const num = Number.parseInt(plainNumMatch[1], 10);
    if (Number.isFinite(num) && num > 0) {
      return { value: num, matchedSnippet: plainNumMatch[0] };
    }
  }

  return { value: null, matchedSnippet: '' };
}

function parseInstallmentsFromText(text: string): { count: number; matchedSnippet: string } {
  const norm = stripAccents(text).toLowerCase();

  // "2x", "em 3x", "3 vezes", "4 parcelas", "parcelado em 3"
  const multMatch =
    /\b(?:em\s+)?(\d{1,2})\s*(?:x|vezes|vez|parcelas?)\b|\bparcelado\s+(?:em\s+)?(\d{1,2})\b/i.exec(
      norm
    );
  if (multMatch) {
    const n = Number.parseInt(multMatch[1] || multMatch[2] || '1', 10);
    if (Number.isFinite(n) && n >= 1 && n <= 12) {
      return { count: n, matchedSnippet: multMatch[0] };
    }
  }

  // Spoken words for 2..12x
  const spokenMap: Array<[RegExp, number]> = [
    [/\b(?:a\s+vista|uma\s+vez)\b/i, 1],
    [/\b(?:duas\s+vezes|dois\s+x|em\s+duas)\b/i, 2],
    [/\b(?:tres\s+vezes|em\s+tres)\b/i, 3],
    [/\b(?:quatro\s+vezes|em\s+quatro)\b/i, 4],
    [/\b(?:cinco\s+vezes|em\s+cinco)\b/i, 5],
    [/\b(?:seis\s+vezes|em\s+seis)\b/i, 6],
    [/\b(?:dez\s+vezes|em\s+dez)\b/i, 10],
    [/\b(?:doze\s+vezes|em\s+doze)\b/i, 12],
  ];
  for (const [rx, val] of spokenMap) {
    const m = rx.exec(norm);
    if (m) return { count: val, matchedSnippet: m[0] };
  }

  // Receipt pattern: "01/03" or "PARC 1/2"
  const slashMatch = /\bparc(?:ela)?\.?\s*\d{1,2}\s*\/\s*(\d{1,2})\b/i.exec(norm);
  if (slashMatch) {
    const n = Number.parseInt(slashMatch[1], 10);
    if (Number.isFinite(n) && n >= 1 && n <= 12) {
      return { count: n, matchedSnippet: slashMatch[0] };
    }
  }

  return { count: 1, matchedSnippet: '' };
}

function parseDateFromText(
  text: string,
  todayISO: string
): { isoDate: string; matchedSnippet: string; detected: boolean } {
  const norm = stripAccents(text).toLowerCase();

  // Explicit DD/MM/YYYY or DD/MM/YY
  const fullDateMatch = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/.exec(text);
  if (fullDateMatch) {
    const dd = Number.parseInt(fullDateMatch[1], 10);
    const mm = Number.parseInt(fullDateMatch[2], 10);
    let yy = Number.parseInt(fullDateMatch[3], 10);
    if (yy < 100) yy += 2000;
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12 && yy >= 2020 && yy <= 2035) {
      return {
        isoDate: `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
        matchedSnippet: fullDateMatch[0],
        detected: true,
      };
    }
  }

  // DD/MM (assume current year)
  const shortDateMatch = /\b(\d{1,2})\/(\d{1,2})\b/.exec(text);
  if (shortDateMatch) {
    const dd = Number.parseInt(shortDateMatch[1], 10);
    const mm = Number.parseInt(shortDateMatch[2], 10);
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
      const yr = todayISO.slice(0, 4);
      return {
        isoDate: `${yr}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
        matchedSnippet: shortDateMatch[0],
        detected: true,
      };
    }
  }

  if (/\banteontem\b/.test(norm)) {
    return { isoDate: shiftDaysISO(todayISO, -2), matchedSnippet: 'anteontem', detected: true };
  }
  if (/\bontem\b/.test(norm)) {
    return { isoDate: shiftDaysISO(todayISO, -1), matchedSnippet: 'ontem', detected: true };
  }
  if (/\bhoje\b/.test(norm)) {
    return { isoDate: todayISO, matchedSnippet: 'hoje', detected: true };
  }

  // "dia 15"
  const dayOnlyMatch = /\bdia\s+(\d{1,2})\b/i.exec(norm);
  if (dayOnlyMatch) {
    const dd = Number.parseInt(dayOnlyMatch[1], 10);
    if (dd >= 1 && dd <= 31) {
      const candidate = normalizeToISODate(`${todayISO.slice(0, 7)}-${String(dd).padStart(2, '0')}`);
      return { isoDate: candidate || todayISO, matchedSnippet: dayOnlyMatch[0], detected: true };
    }
  }

  return { isoDate: todayISO, matchedSnippet: '', detected: false };
}

/**
 * Parses short Portuguese voice commands like:
 * - "Atacadão, 184 e 50, 2x, hoje"
 * - "Inter, posto ipiranga, 150 reais, ontem"
 * - "Cartão Evandro gasolina 120 e 30"
 */
export function parseVoicePurchaseTranscript(
  transcript: string,
  activeCards: CreditCardConfig[],
  categories: CategoryConfig[],
  todayISO = getTodayISO()
): QuickCaptureExtraction {
  const cleanRaw = (transcript || '').trim();
  const cardName = detectCardFromText(cleanRaw, activeCards);
  const { value: amount, matchedSnippet: amountSnippet } = parseSpokenBRL(cleanRaw);
  const { count: installments, matchedSnippet: instSnippet } = parseInstallmentsFromText(cleanRaw);
  const { isoDate: purchaseDate, matchedSnippet: dateSnippet } = parseDateFromText(
    cleanRaw,
    todayISO
  );

  // Strip extracted tokens to isolate the cleanest description
  let residual = cleanRaw;
  for (const snippet of [amountSnippet, instSnippet, dateSnippet]) {
    if (snippet) {
      residual = residual.replace(new RegExp(snippet.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ');
    }
  }

  // Remove card prefix phrases like "cartão inter", "no cartão atacadão", "banco inter", "cartão evandro"
  residual = residual
    .replace(/\b(?:no\s+)?cart[aã]o\s+(?:do\s+|da\s+)?(?:atacad[aã]o|inter|evandro)\b/gi, ' ')
    .replace(/\bbanco\s+inter\b/gi, ' ')
    .replace(/\b(?:no\s+|pelo\s+|com\s+)?(?:inter|evandro)\b/gi, ' ')
    .replace(/\b(?:comprei|compra|gastei|paguei|no|na|em|de|do|da|reais?|centavos?)\b/gi, ' ')
    .replace(/[,;.\-–]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // If the user only said "Atacadão, 184 e 50, 2x, hoje", keep "Atacadão" as the store description!
  if (!residual || residual.length < 2) {
    if (/atacad[aã]o/i.test(cleanRaw)) {
      residual = 'Atacadão';
    } else if (/posto|gasolina|combust/i.test(cleanRaw)) {
      residual = 'Combustível';
    } else {
      residual = cardName === 'Cartão Atacadão' ? 'Atacadão' : `Compra ${cardName}`;
    }
  } else {
    residual = residual.charAt(0).toUpperCase() + residual.slice(1);
  }

  const inferred = inferCategoryAndSubcategory(residual, 'cartao', undefined, categories);
  const confidenceNotes: string[] = [];
  if (amount !== null) confidenceNotes.push('Valor identificado');
  else confidenceNotes.push('Valor não detectado — preencha manualmente');
  if (installments > 1) confidenceNotes.push(`${installments}x detectado`);

  return {
    cardName,
    description: residual,
    amount,
    installments,
    purchaseDate,
    attachmentNote: '',
    category: inferred.category,
    subcategory: inferred.subcategory,
    rawText: cleanRaw,
    confidenceNotes,
  };
}

/**
 * Parses OCR text from a Brazilian cupom fiscal / NFC-e / POS card slip.
 */
export function parseReceiptOCRText(
  ocrText: string,
  fileName: string,
  activeCards: CreditCardConfig[],
  categories: CategoryConfig[],
  todayISO = getTodayISO()
): QuickCaptureExtraction {
  const lines = (ocrText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);

  const cardName = detectCardFromText(ocrText, activeCards);
  const { count: installments } = parseInstallmentsFromText(ocrText);
  const { isoDate: purchaseDate } = parseDateFromText(ocrText, todayISO);

  // Value extraction prioritizing TOTAL / VALOR PAGO / CREDITO lines
  let bestAmount: number | null = null;
  const totalLineRegex =
    /(?:valor\s+total|total\s+a\s+pagar|valor\s+a\s+pagar|valor\s+pago|total\s+r\$|credito|total\s*[:=])/i;

  for (const line of lines) {
    if (totalLineRegex.test(stripAccents(line))) {
      const m = /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})/i.exec(line);
      if (m) {
        const val = Number.parseFloat(m[1].replace(/\./g, '').replace(',', '.'));
        if (Number.isFinite(val) && val > 0 && (bestAmount === null || val > bestAmount)) {
          bestAmount = Number(val.toFixed(2));
        }
      }
    }
  }

  // Fallback: largest BRL value across the receipt
  if (bestAmount === null) {
    const allMatches = ocrText.matchAll(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})/gi);
    for (const m of allMatches) {
      const val = Number.parseFloat(m[1].replace(/\./g, '').replace(',', '.'));
      if (Number.isFinite(val) && val > 0 && val < 50000) {
        if (bestAmount === null || val > bestAmount) {
          bestAmount = Number(val.toFixed(2));
        }
      }
    }
  }

  // Extract merchant name from top non-boilerplate lines
  const skipLineRegex =
    /^(?:cnpj|cpf|ie\b|im\b|danfe|nfc-?e|extrato|cupom|documento|auxiliar|nota\s+fiscal|comprovante|via\s+cliente|autoriza|mastercard|visa|elo|credito|debito|data|hora|valor|total|rua\b|av\.|avenida|cep|tel|fone|\d{2,})/i;
  let description = '';
  for (const line of lines.slice(0, 8)) {
    const cleanLine = line.replace(/[^a-zA-ZÀ-ÿ0-9\s&.-]/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleanLine.length >= 4 && !skipLineRegex.test(stripAccents(cleanLine))) {
      description = cleanLine.slice(0, 48);
      break;
    }
  }

  if (!description) {
    if (/atacad/i.test(ocrText)) description = 'Atacadão';
    else if (/posto|ipiranga|shell|petrobras|gasolina/i.test(ocrText)) description = 'Posto Combustível';
    else description = 'Compra via comprovante';
  }

  // Extract NF / Cupom / COO reference if present
  const docNumMatch = /(?:nf-?e?|coo|ccf|doc|cupom|extrato)\s*(?:n[ºo°.]?|#|:)?\s*(\d{3,9})/i.exec(
    ocrText
  );
  const shortFile = (fileName || 'foto').slice(0, 28);
  const attachmentNote = docNumMatch
    ? `NF/Doc ${docNumMatch[1]} (${shortFile})`
    : `Foto: ${shortFile}`;

  const inferred = inferCategoryAndSubcategory(description, 'cartao', undefined, categories);
  const confidenceNotes: string[] = [];
  if (bestAmount !== null) confidenceNotes.push('Valor lido da foto');
  else confidenceNotes.push('Valor não reconhecido — confira e preencha');
  if (docNumMatch) confidenceNotes.push(`Ref. ${docNumMatch[1]}`);

  return {
    cardName,
    description,
    amount: bestAmount,
    installments,
    purchaseDate,
    attachmentNote,
    category: inferred.category,
    subcategory: inferred.subcategory,
    rawText: ocrText.trim(),
    confidenceNotes,
  };
}

/**
 * Runs client-side OCR via Tesseract.js (Portuguese) on an uploaded/captured receipt photo.
 */
export async function extractReceiptFromImage(
  file: File,
  activeCards: CreditCardConfig[],
  categories: CategoryConfig[],
  onProgress?: (pct: number) => void
): Promise<QuickCaptureExtraction> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('por', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(Math.round(m.progress * 100));
      }
    },
  });

  try {
    const { data } = await worker.recognize(file);
    return parseReceiptOCRText(data.text || '', file.name, activeCards, categories);
  } finally {
    await worker.terminate();
  }
}
