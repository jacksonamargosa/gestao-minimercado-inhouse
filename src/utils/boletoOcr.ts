import type { BillPaymentMethod, ExpenseCategory } from '../types/finance';
import { inferExpenseCategory } from '../storage/localDb';
import { parseBRL } from './format';

export interface BoletoOcrResult {
  rawText: string;
  linhaDigitavel: string | null;
  amount: number | null;
  dueDate: string | null; // YYYY-MM-DD
  description: string;
  category: ExpenseCategory;
  paymentMethod: BillPaymentMethod;
  sourceType: 'image_ocr' | 'pdf_text';
  confidenceNote: string;
}

function addDaysUTC(year: number, monthIndex0: number, day: number, daysToAdd: number): string {
  const dt = new Date(Date.UTC(year, monthIndex0, day + daysToAdd));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Decodes FEBRABAN due-date factor (4 digits), accounting for the Feb 22, 2025 reset (factor 1000).
 */
function decodeFebrabanDueDateFactor(factor: number): string | null {
  if (!Number.isFinite(factor) || factor < 1000 || factor > 9999) return null;

  const oldEpoch = addDaysUTC(1997, 9, 7, factor); // 1997-10-07 + factor
  const newEpoch = addDaysUTC(2025, 1, 22, factor - 1000); // 2025-02-22 + (factor - 1000)

  const nowYear = new Date().getFullYear();
  const oldYear = Number.parseInt(oldEpoch.slice(0, 4), 10);
  const newYear = Number.parseInt(newEpoch.slice(0, 4), 10);

  // Prefer the epoch closest to current year (FEBRABAN rolled over on 2025-02-22)
  if (Math.abs(newYear - nowYear) <= Math.abs(oldYear - nowYear)) {
    return newEpoch;
  }
  return oldEpoch;
}

interface DecodedBarcode {
  linhaDigitavel: string;
  amount: number | null;
  dueDate: string | null;
  kind: 'bancario' | 'concessionaria';
}

function extractFebrabanBarcode(rawText: string): DecodedBarcode | null {
  // 1. Bank boleto (47 digits formatted or continuous)
  const bankFormatted =
    /\b(\d{5})[.\s]?(\d{5})[\s.]*(\d{5})[.\s]?(\d{6})[\s.]*(\d{5})[.\s]?(\d{6})[\s.]*(\d)[\s.]*(\d{14})\b/;
  const bankMatch = bankFormatted.exec(rawText);
  if (bankMatch) {
    const digits = bankMatch.slice(1).join('');
    if (digits.length === 47) {
      const tail14 = bankMatch[8];
      const factor = Number.parseInt(tail14.slice(0, 4), 10);
      const valueCents = Number.parseInt(tail14.slice(4), 10);
      const amount = valueCents > 0 ? Number((valueCents / 100).toFixed(2)) : null;
      const dueDate = factor >= 1000 ? decodeFebrabanDueDateFactor(factor) : null;
      const formatted = `${bankMatch[1]}.${bankMatch[2]} ${bankMatch[3]}.${bankMatch[4]} ${bankMatch[5]}.${bankMatch[6]} ${bankMatch[7]} ${tail14}`;
      return { linhaDigitavel: formatted, amount, dueDate, kind: 'bancario' };
    }
  }

  // 2. Concessionária / Tributos (48 digits starting with 8: 4 blocks of 11+1)
  const utilityFormatted =
    /\b(8\d{10})[-\s.]?(\d)[\s.]*(\d{11})[-\s.]?(\d)[\s.]*(\d{11})[-\s.]?(\d)[\s.]*(\d{11})[-\s.]?(\d)\b/;
  const utilMatch = utilityFormatted.exec(rawText);
  if (utilMatch) {
    const barcode44 = `${utilMatch[1]}${utilMatch[3]}${utilMatch[5]}${utilMatch[7]}`;
    const valueIndicator = barcode44[2]; // 6 or 8 => value in BRL cents
    let amount: number | null = null;
    if (valueIndicator === '6' || valueIndicator === '8') {
      const cents = Number.parseInt(barcode44.slice(4, 15), 10);
      if (Number.isFinite(cents) && cents > 0) {
        amount = Number((cents / 100).toFixed(2));
      }
    }
    const formatted = `${utilMatch[1]}-${utilMatch[2]} ${utilMatch[3]}-${utilMatch[4]} ${utilMatch[5]}-${utilMatch[6]} ${utilMatch[7]}-${utilMatch[8]}`;
    return { linhaDigitavel: formatted, amount, dueDate: null, kind: 'concessionaria' };
  }

  // 3. Fallback: scan lines with many digits (handles OCR noise inside spaces/dots)
  const lines = rawText.split(/\r?\n/);
  for (const line of lines) {
    const onlyDigits = line.replace(/\D/g, '');
    if (onlyDigits.length === 47 && !onlyDigits.startsWith('8')) {
      const factor = Number.parseInt(onlyDigits.slice(33, 37), 10);
      const valueCents = Number.parseInt(onlyDigits.slice(37, 47), 10);
      return {
        linhaDigitavel: onlyDigits,
        amount: valueCents > 0 ? Number((valueCents / 100).toFixed(2)) : null,
        dueDate: factor >= 1000 ? decodeFebrabanDueDateFactor(factor) : null,
        kind: 'bancario',
      };
    }
    if (onlyDigits.length === 48 && onlyDigits.startsWith('8')) {
      const barcode44 =
        onlyDigits.slice(0, 11) +
        onlyDigits.slice(12, 23) +
        onlyDigits.slice(24, 35) +
        onlyDigits.slice(36, 47);
      const indicator = barcode44[2];
      const cents =
        indicator === '6' || indicator === '8'
          ? Number.parseInt(barcode44.slice(4, 15), 10)
          : 0;
      return {
        linhaDigitavel: onlyDigits,
        amount: cents > 0 ? Number((cents / 100).toFixed(2)) : null,
        dueDate: null,
        kind: 'concessionaria',
      };
    }
  }

  return null;
}

function parseBRDateToISO(dayStr: string, monthStr: string, yearStr: string): string | null {
  const d = Number.parseInt(dayStr, 10);
  const m = Number.parseInt(monthStr, 10);
  const y = yearStr.length === 2 ? Number.parseInt(`20${yearStr}`, 10) : Number.parseInt(yearStr, 10);
  if (d < 1 || d > 31 || m < 1 || m > 12 || y < 2020 || y > 2040) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function extractDueDateFromText(rawText: string): string | null {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const dateRe = /\b(\d{2})\/(\d{2})\/(\d{2,4})\b/;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/vencimento|vence\s+em|pagar\s+at[eé]|data\s+limite/i.test(line)) {
      const sameLine = dateRe.exec(line);
      if (sameLine) {
        const parsed = parseBRDateToISO(sameLine[1], sameLine[2], sameLine[3]);
        if (parsed) return parsed;
      }
      if (i + 1 < lines.length) {
        const nextLine = dateRe.exec(lines[i + 1]);
        if (nextLine) {
          const parsed = parseBRDateToISO(nextLine[1], nextLine[2], nextLine[3]);
          if (parsed) return parsed;
        }
      }
    }
  }

  // Fallback: first plausible future/recent date in document
  for (const line of lines) {
    if (/emiss[ãa]o|processamento|documento/i.test(line)) continue;
    const match = dateRe.exec(line);
    if (match) {
      const parsed = parseBRDateToISO(match[1], match[2], match[3]);
      if (parsed) return parsed;
    }
  }

  return null;
}

function extractAmountFromText(rawText: string): number | null {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const moneyRe = /(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})/g;

  const priorityPatterns = [
    /valor\s+do\s+documento/i,
    /valor\s+cobrado/i,
    /valor\s+a\s+pagar/i,
    /total\s+a\s+pagar/i,
    /\(=\)\s*valor/i,
    /valor\s+total/i,
    /\bvalor\b/i,
  ];

  for (const pattern of priorityPatterns) {
    for (let i = 0; i < lines.length; i += 1) {
      if (!pattern.test(lines[i])) continue;
      const sameMatches = Array.from(lines[i].matchAll(moneyRe));
      if (sameMatches.length > 0) {
        const val = parseBRL(sameMatches[sameMatches.length - 1][1]);
        if (val > 0 && val < 1000000) return Number(val.toFixed(2));
      }
      if (i + 1 < lines.length) {
        const nextMatches = Array.from(lines[i + 1].matchAll(moneyRe));
        if (nextMatches.length > 0) {
          const val = parseBRL(nextMatches[nextMatches.length - 1][1]);
          if (val > 0 && val < 1000000) return Number(val.toFixed(2));
        }
      }
    }
  }

  // Fallback: largest reasonable BRL value found
  let maxFound = 0;
  for (const match of rawText.matchAll(moneyRe)) {
    const val = parseBRL(match[1]);
    if (val > maxFound && val < 250000) {
      maxFound = val;
    }
  }
  return maxFound > 0 ? Number(maxFound.toFixed(2)) : null;
}

function extractBeneficiaryDescription(rawText: string, fileName: string): string {
  const normAll = rawText
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const knownIssuers: Array<[RegExp, string]> = [
    [/\binhouse\b|in\s+house\s+market/i, 'Inhouse'],
    [/\bpalm\b/i, 'Palm'],
    [/\bdas\b|\bmei\b|simples\s+nacional|pgmei/i, 'MEI (DAS)'],
    [/totem|licenca\s+totem/i, 'Totem licença'],
    [/coelba|enel|cemig|cpfl|energisa|neoenergia|equatorial|energia\s+eletrica/i, 'Energia Elétrica'],
    [/embasa|sabesp|copasa|sanepar|compesa|caesb|saneamento|agua\s+e\s+esgoto/i, 'Água / Saneamento'],
    [/vivo|claro|tim\b|oi\s+fibra|brisanet|starlink|internet|fibra\s+optica/i, 'Internet'],
    [/condominio/i, 'Condomínio'],
    [/aluguel/i, 'Aluguel'],
  ];

  for (const [regex, label] of knownIssuers) {
    if (regex.test(normAll)) return label;
  }

  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const inlineMatch = /(?:benefici[áa]rio|cedente|favorecido|emissor)\s*[:\-]?\s*(.+)$/i.exec(line);
    if (inlineMatch) {
      const candidate = inlineMatch[1]
        .replace(/cnpj.*$/i, '')
        .replace(/ag[êe]ncia.*$/i, '')
        .replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g, '')
        .trim();
      if (candidate.length >= 3 && !/^(cpf|cnpj|pagador|sacado|vencimento)/i.test(candidate)) {
        return candidate.slice(0, 60);
      }
      if (i + 1 < lines.length) {
        const nextClean = lines[i + 1]
          .replace(/cnpj.*$/i, '')
          .replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g, '')
          .trim();
        if (nextClean.length >= 3 && !/^[\d\s./,-]+$/.test(nextClean)) {
          return nextClean.slice(0, 60);
        }
      }
    }
  }

  const cleanFile = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleanFile ? `Boleto — ${cleanFile.slice(0, 45)}` : 'Boleto / Conta';
}

async function extractTextFromPdfOrRenderImage(
  file: File,
  onProgress?: (pct: number, stage: string) => void
): Promise<{ text: string; sourceType: 'image_ocr' | 'pdf_text' }> {
  onProgress?.(15, 'Lendo texto do PDF...');
  const pdfjsLib = await import('pdfjs-dist');
  const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;

  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
  const allLines: string[] = [];

  for (let pageNum = 1; pageNum <= Math.min(pdf.numPages, 2); pageNum += 1) {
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
        .map((p) => p.text)
        .join(' ')
        .trim();
      if (line) allLines.push(line);
    }
  }

  const extracted = allLines.join('\n').trim();
  if (extracted.length >= 30) {
    onProgress?.(100, 'PDF lido com sucesso.');
    return { text: extracted, sourceType: 'pdf_text' };
  }

  // Scanned PDF fallback: render page 1 to canvas and run local OCR
  onProgress?.(30, 'PDF escaneado detectado — executando OCR local...');
  const page = await pdf.getPage(1);
  const viewport = page.getViewport({ scale: 2.0 });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { text: extracted, sourceType: 'pdf_text' };
  }
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  const ocrText = await runTesseractOcr(canvas, onProgress);
  return { text: ocrText, sourceType: 'image_ocr' };
}

async function runTesseractOcr(
  input: File | HTMLCanvasElement,
  onProgress?: (pct: number, stage: string) => void
): Promise<string> {
  onProgress?.(20, 'Carregando motor OCR local (pt-BR)...');
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('por', 1, {
    logger: (msg) => {
      if (msg.status === 'recognizing text' && typeof msg.progress === 'number') {
        onProgress?.(
          Math.min(95, Math.round(35 + msg.progress * 60)),
          'Lendo valores, vencimento e linha digitável...'
        );
      }
    },
  });

  try {
    const result = await worker.recognize(input);
    onProgress?.(100, 'Leitura concluída.');
    return result.data.text || '';
  } finally {
    await worker.terminate();
  }
}

/**
 * Extracts editable boleto/bill details locally in the browser (zero AI credits):
 * - Images (JPG, PNG, WEBP): Tesseract.js OCR (Portuguese)
 * - PDFs: PDF.js text layer with automatic OCR fallback for scanned documents
 * - Deterministic FEBRABAN 47/48-digit barcode decoder + Brazilian currency/date parser
 */
export async function extractBoletoFromFile(
  file: File,
  onProgress?: (pct: number, stage: string) => void
): Promise<BoletoOcrResult> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const isPdf = ext === 'pdf' || file.type === 'application/pdf';
  const isImage = file.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'bmp'].includes(ext);

  if (!isPdf && !isImage) {
    throw new Error('Envie uma foto/imagem (JPG, PNG, WEBP) ou arquivo PDF do boleto/conta.');
  }

  const { text, sourceType } = isPdf
    ? await extractTextFromPdfOrRenderImage(file, onProgress)
    : { text: await runTesseractOcr(file, onProgress), sourceType: 'image_ocr' as const };

  const barcode = extractFebrabanBarcode(text);
  const amountFromText = extractAmountFromText(text);
  const dueDateFromText = extractDueDateFromText(text);

  const amount = barcode?.amount ?? amountFromText;
  const dueDate = barcode?.dueDate ?? dueDateFromText;
  const description = extractBeneficiaryDescription(text, file.name);
  const category = inferExpenseCategory(description, 'fixo');
  const looksLikePix = /\bpix\b|chave\s+pix|qr\s*code\s+pix/i.test(text) && !barcode;
  const paymentMethod: BillPaymentMethod = looksLikePix ? 'Pix' : 'Boleto';

  const confidenceParts: string[] = [];
  if (barcode) {
    confidenceParts.push(
      barcode.kind === 'bancario'
        ? 'Linha digitável FEBRABAN (47 dígitos) decodificada'
        : 'Código de concessionária/tributo (48 dígitos) decodificado'
    );
  }
  if (amount) confidenceParts.push('Valor identificado');
  if (dueDate) confidenceParts.push('Vencimento identificado');
  if (confidenceParts.length === 0) {
    confidenceParts.push('Texto lido — confira e preencha os campos editáveis abaixo');
  }

  return {
    rawText: text.trim(),
    linhaDigitavel: barcode?.linhaDigitavel || null,
    amount,
    dueDate,
    description,
    category,
    paymentMethod,
    sourceType,
    confidenceNote: confidenceParts.join(' · '),
  };
}
