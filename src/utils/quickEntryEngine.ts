import * as XLSX from 'xlsx';
import type {
  CategoryConfig,
  CreditCardConfig,
  EvandroNatureza,
  FinanceTransaction,
  LancamentoOrigem,
} from '../types/finance';
import {
  addMonthsToCompetencia,
  getTodayISO,
  normalizeToISODate,
  parseBRL,
} from './format';
import { normalizeMerchantNameForDuplicity } from './invoiceParser';
import { computeCardFirstCompetencia, inferCategoryAndSubcategory } from '../storage/localDb';
import { parseVoicePurchaseTranscript } from './quickCaptureParser';

export type QuickEntryMode = 'manual' | 'voz' | 'planilha' | 'foto' | 'sms';
export type QuickPaymentOption =
  | 'Banco Inter'
  | 'Cartão Atacadão'
  | 'Cartão Evandro'
  | 'Pix';
export type RecognitionConfidence = 'alta' | 'media' | 'baixa';

export interface WholesaleShortcutItem {
  id: string;
  label: string;
  canonicalSupplier: string;
  defaultCategory: string;
  defaultSubcategory: string;
  defaultPaymentHint?: QuickPaymentOption;
  aliases: string[];
}

export const WHOLESALE_SHORTCUTS: WholesaleShortcutItem[] = [
  {
    id: 'atacadao',
    label: 'Atacadão',
    canonicalSupplier: 'Atacadão',
    defaultCategory: 'Compras de Reposição',
    defaultSubcategory: 'Atacado / Reposição',
    defaultPaymentHint: 'Cartão Atacadão',
    aliases: [
      'atacadao',
      'atacadao sa',
      'atacadao s a',
      'carrefour atacadao',
      'atacadao distribuicao',
      'atacadao distribuidora',
    ],
  },
  {
    id: 'assai',
    label: 'Assaí',
    canonicalSupplier: 'Assaí',
    defaultCategory: 'Compras de Reposição',
    defaultSubcategory: 'Atacado / Reposição',
    defaultPaymentHint: 'Banco Inter',
    aliases: [
      'assai',
      'assai atacadista',
      'sendas',
      'sendas distribuidora',
      'sendas distr',
    ],
  },
  {
    id: 'atakarejo',
    label: 'Atakarejo',
    canonicalSupplier: 'Atakarejo',
    defaultCategory: 'Compras de Reposição',
    defaultSubcategory: 'Atacado / Reposição',
    defaultPaymentHint: 'Banco Inter',
    aliases: [
      'atakarejo',
      'atakarejo distribuidor',
      'atakarejo distribuidora',
      'atacarejo',
    ],
  },
  {
    id: 'lojas_americanas',
    label: 'Lojas Americanas',
    canonicalSupplier: 'Lojas Americanas',
    defaultCategory: 'Compras de Reposição',
    defaultSubcategory: 'Atacado / Reposição',
    defaultPaymentHint: 'Banco Inter',
    aliases: [
      'lojas americanas',
      'americanas',
      'americanas express',
      'americanas sa',
      'americanas s a',
      'lasa',
    ],
  },
];

export const RECURRING_PURCHASE_SHORTCUTS: WholesaleShortcutItem[] = [
  {
    id: 'reposicao_bebidas',
    label: 'Reposição bebidas',
    canonicalSupplier: 'Reposição de Bebidas',
    defaultCategory: 'Compras de Reposição',
    defaultSubcategory: 'Bebidas',
    defaultPaymentHint: 'Banco Inter',
    aliases: ['reposicao bebidas', 'reposicao de bebidas', 'bebidas', 'refrigerante', 'cerveja'],
  },
  {
    id: 'picole',
    label: 'Picolé',
    canonicalSupplier: 'Picolé (Reposição)',
    defaultCategory: 'Compras de Reposição',
    defaultSubcategory: 'Picolé / Sazonal',
    defaultPaymentHint: 'Pix',
    aliases: ['picole', 'picoles', 'kibon', 'sorvete', 'sorvetes', 'sorveteria'],
  },
  {
    id: 'marmita',
    label: 'Marmita',
    canonicalSupplier: 'Marmita / Alimentação',
    defaultCategory: 'Operacional',
    defaultSubcategory: 'Alimentação / Marmita',
    defaultPaymentHint: 'Pix',
    aliases: ['marmita', 'marmitex', 'almoco', 'refeicao', 'restaurante', 'quentinhas', 'quentinha'],
  },
  {
    id: 'agua_gas',
    label: 'Água/Gás',
    canonicalSupplier: 'Água / Gás',
    defaultCategory: 'Contas Fixas',
    defaultSubcategory: 'Água / Gás',
    defaultPaymentHint: 'Pix',
    aliases: ['agua gas', 'agua e gas', 'gas', 'botijao', 'agua mineral', 'galao agua', 'garrafao'],
  },
];

interface MerchantDictionaryEntry {
  canonicalSupplier: string;
  category: string;
  subcategory: string;
  aliases: string[];
  isWholesaleShortcut: boolean;
}

const MERCHANT_DICTIONARY: MerchantDictionaryEntry[] = [
  ...WHOLESALE_SHORTCUTS.map((s) => ({
    canonicalSupplier: s.canonicalSupplier,
    category: s.defaultCategory,
    subcategory: s.defaultSubcategory,
    aliases: s.aliases,
    isWholesaleShortcut: true,
  })),
  ...RECURRING_PURCHASE_SHORTCUTS.map((s) => ({
    canonicalSupplier: s.canonicalSupplier,
    category: s.defaultCategory,
    subcategory: s.defaultSubcategory,
    aliases: s.aliases,
    isWholesaleShortcut: true,
  })),
  {
    canonicalSupplier: 'Mix Mateus',
    category: 'Compras de Reposição',
    subcategory: 'Atacado / Reposição',
    aliases: ['mix mateus', 'mateus supermercados', 'grupo mateus'],
    isWholesaleShortcut: false,
  },
  {
    canonicalSupplier: "Sam's Club",
    category: 'Compras de Reposição',
    subcategory: 'Atacado / Reposição',
    aliases: ['sams club', 'sam s club', 'sams'],
    isWholesaleShortcut: false,
  },
  {
    canonicalSupplier: 'Makro',
    category: 'Compras de Reposição',
    subcategory: 'Atacado / Reposição',
    aliases: ['makro', 'makro atacadista'],
    isWholesaleShortcut: false,
  },
  {
    canonicalSupplier: 'GBarbosa',
    category: 'Compras de Reposição',
    subcategory: 'Atacado / Reposição',
    aliases: ['gbarbosa', 'g barbosa', 'cencosud'],
    isWholesaleShortcut: false,
  },
  {
    canonicalSupplier: 'RedeMix',
    category: 'Compras de Reposição',
    subcategory: 'Atacado / Reposição',
    aliases: ['redemix', 'rede mix'],
    isWholesaleShortcut: false,
  },
  {
    canonicalSupplier: 'Ambev / Bebidas',
    category: 'Compras de Reposição',
    subcategory: 'Bebidas',
    aliases: ['ambev', 'distribuidora bebidas', 'coca cola', 'solar coca', 'heineken'],
    isWholesaleShortcut: false,
  },
  {
    canonicalSupplier: 'Combustível',
    category: 'Combustível e Deslocamento',
    subcategory: 'Combustível',
    aliases: [
      'combustivel',
      'gasolina',
      'etanol',
      'abastecimento',
      'posto ipiranga',
      'posto shell',
      'posto petrobras',
      'posto br',
      'auto posto',
      'autoposto',
      'ipiranga',
      'shell',
      'br mania',
    ],
    isWholesaleShortcut: false,
  },
];

export const QUICK_PAYMENT_OPTIONS: Array<{
  id: QuickPaymentOption;
  label: string;
  shortLabel: string;
  isCard: boolean;
}> = [
  { id: 'Banco Inter', label: 'Cartão Inter', shortLabel: 'Inter', isCard: true },
  { id: 'Cartão Atacadão', label: 'Cartão Atacadão', shortLabel: 'Atacadão', isCard: true },
  { id: 'Cartão Evandro', label: 'Cartão Evandro', shortLabel: 'Evandro', isCard: true },
  { id: 'Pix', label: 'Pix', shortLabel: 'Pix', isCard: false },
];

export interface WholesaleRecognitionResult {
  canonicalSupplier: string;
  normalizedMerchant: string;
  suggestedCategory: string;
  suggestedSubcategory: string;
  confidence: RecognitionConfidence;
  matchedAlias: string | null;
  isWholesaleShortcut: boolean;
  reason: string;
}

export interface QuickEntryDraft {
  description: string;
  rawMerchant?: string;
  amount: number | null;
  amountMode: 'total' | 'parcela';
  totalInstallments: number;
  purchaseDate: string;
  paymentChannel: QuickPaymentOption;
  cardMask?: string;
  category: string;
  subcategory: string;
  note?: string;
  origem: LancamentoOrigem;
  evandroNatureza?: EvandroNatureza;
  recognition: WholesaleRecognitionResult;
  confidence: RecognitionConfidence;
  confidenceReasons: string[];
}

export interface InstallmentProjectionRow {
  installmentNumber: number;
  totalInstallments: number;
  label: string;
  competencia: string;
  amount: number;
  isCurrentCycle: boolean;
  status: 'Realizado' | 'Previsto';
  statusLabel: string;
}

export interface InstallmentProjectionPreview {
  totalAmount: number;
  averageInstallment: number;
  firstCompetencia: string;
  rows: InstallmentProjectionRow[];
  futureProjectedCount: number;
  futureProjectedTotal: number;
}

function stripAccents(str: string): string {
  return (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeStoreText(raw: string): string {
  return normalizeMerchantNameForDuplicity(raw || '')
    .replace(/\b(?:sa|s\s*a|ltda|eireli|me|epp|comercio|com|supermercados?|hipermercado|distribuidora?|atacadista)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes merchant names via wholesale/supplier dictionary & aliases,
 * stripping branch/store codes (696, LJ309, LOJA 12), cities and UFs (PITUBA, SALVADOR, BA).
 */
export function recognizeWholesaleMerchant(rawInput: string): WholesaleRecognitionResult {
  const cleanRaw = (rawInput || '').trim();
  const normalizedBase = normalizeMerchantNameForDuplicity(cleanRaw);
  const compactNorm = normalizeStoreText(cleanRaw);

  if (!cleanRaw) {
    return {
      canonicalSupplier: '',
      normalizedMerchant: '',
      suggestedCategory: 'Compras de Reposição',
      suggestedSubcategory: 'Atacado / Reposição',
      confidence: 'baixa',
      matchedAlias: null,
      isWholesaleShortcut: false,
      reason: 'Informe ou selecione o estabelecimento.',
    };
  }

  for (const entry of MERCHANT_DICTIONARY) {
    for (const alias of entry.aliases) {
      const aliasNorm = stripAccents(alias).toLowerCase().replace(/\s+/g, ' ').trim();
      if (
        normalizedBase === aliasNorm ||
        compactNorm === aliasNorm ||
        normalizedBase.startsWith(`${aliasNorm} `) ||
        compactNorm.startsWith(`${aliasNorm} `) ||
        normalizedBase.includes(` ${aliasNorm} `) ||
        normalizedBase.endsWith(` ${aliasNorm}`)
      ) {
        return {
          canonicalSupplier: entry.canonicalSupplier,
          normalizedMerchant: stripAccents(entry.canonicalSupplier).toLowerCase(),
          suggestedCategory: entry.category,
          suggestedSubcategory: entry.subcategory,
          confidence: 'alta',
          matchedAlias: alias,
          isWholesaleShortcut: entry.isWholesaleShortcut,
          reason: `Fornecedor reconhecido automaticamente (${entry.canonicalSupplier}) após limpeza de filial/cidade/UF.`,
        };
      }
    }
  }

  // Substring fallback (medium confidence)
  for (const entry of MERCHANT_DICTIONARY) {
    for (const alias of entry.aliases) {
      const aliasNorm = stripAccents(alias).toLowerCase().replace(/[^a-z0-9]/g, '');
      const compactAlpha = normalizedBase.replace(/[^a-z0-9]/g, '');
      if (aliasNorm.length >= 5 && compactAlpha.includes(aliasNorm)) {
        return {
          canonicalSupplier: entry.canonicalSupplier,
          normalizedMerchant: stripAccents(entry.canonicalSupplier).toLowerCase(),
          suggestedCategory: entry.category,
          suggestedSubcategory: entry.subcategory,
          confidence: 'media',
          matchedAlias: alias,
          isWholesaleShortcut: entry.isWholesaleShortcut,
          reason: `Correspondência aproximada com ${entry.canonicalSupplier} — confirme valor, data e parcelas.`,
        };
      }
    }
  }

  const inferred = inferCategoryAndSubcategory(cleanRaw, 'cartao');
  return {
    canonicalSupplier: cleanRaw,
    normalizedMerchant: normalizedBase || stripAccents(cleanRaw).toLowerCase(),
    suggestedCategory: inferred.category,
    suggestedSubcategory: inferred.subcategory,
    confidence: normalizedBase.length >= 4 ? 'media' : 'baixa',
    matchedAlias: null,
    isWholesaleShortcut: false,
    reason: 'Estabelecimento fora do dicionário de atacados — confirme fornecedor, valor, data e parcelas.',
  };
}

export function normalizeChannelForChave(paymentOrCard?: string, cardMask?: string): string {
  const base = stripAccents(paymentOrCard || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

  let canonical = base || 'outro';
  if (canonical.includes('atacad')) canonical = 'cartao_atacadao';
  else if (canonical.includes('inter')) canonical = 'banco_inter';
  else if (canonical.includes('evandro')) canonical = 'cartao_evandro';
  else if (canonical.includes('pix')) canonical = 'pix';
  else if (canonical.includes('boleto')) canonical = 'boleto';

  const maskDigits = (cardMask || '').replace(/\D/g, '').slice(-4);
  return maskDigits.length === 4 ? `${canonical}_${maskDigits}` : canonical;
}

/**
 * Deterministic reconciliation key:
 * ciclo|meio_ou_final_cartao|data_janela|valor_centavos|parcela_k_N|loja_normalizada
 */
export function buildChaveNormalizada(params: {
  competencia: string;
  paymentOrCard?: string;
  cardMask?: string;
  purchaseDate: string;
  amount: number;
  installmentNumber?: number;
  totalInstallments?: number;
  description: string;
}): string {
  const ciclo = (params.competencia || '').trim().slice(0, 7);
  const meio = normalizeChannelForChave(params.paymentOrCard, params.cardMask);
  const dataJanela = normalizeToISODate(params.purchaseDate) || params.purchaseDate || '';
  const valorCentavos = Math.round(Math.abs(Number(params.amount) || 0) * 100);
  const k = Math.max(1, Math.round(params.installmentNumber || 1));
  const n = Math.max(k, Math.round(params.totalInstallments || 1));
  const rec = recognizeWholesaleMerchant(params.description || '');
  const lojaNorm = (rec.normalizedMerchant || normalizeMerchantNameForDuplicity(params.description || ''))
    .replace(/\s+/g, '_')
    .slice(0, 40);

  return `${ciclo}|${meio}|${dataJanela}|${valorCentavos}|${k}/${n}|${lojaNorm}`;
}

function isoDateDiffDays(a: string, b: string): number {
  const mA = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a || '');
  const mB = /^(\d{4})-(\d{2})-(\d{2})$/.exec(b || '');
  if (!mA || !mB) return 999;
  const tA = Date.UTC(Number(mA[1]), Number(mA[2]) - 1, Number(mA[3]));
  const tB = Date.UTC(Number(mB[1]), Number(mB[2]) - 1, Number(mB[3]));
  return Math.abs(Math.round((tA - tB) / 86400000));
}

function baseChannelWithoutMask(channelKey: string): string {
  return channelKey.replace(/_\d{4}$/, '');
}

/**
 * Matches an incoming statement line / quick entry against an existing FinanceTransaction
 * using chaveNormalizada and normalized wholesale aliases (date ±1 day, amount ±R$ 0,01, same k/N).
 */
export function matchesByChaveNormalizada(
  candidate: {
    competencia: string;
    paymentOrCard?: string;
    cardMask?: string;
    purchaseDate: string;
    amount: number;
    installmentNumber?: number;
    totalInstallments?: number;
    description: string;
  },
  existingTx: FinanceTransaction
): { matched: boolean; exactKey: boolean; reason?: string } {
  const candKey = buildChaveNormalizada(candidate);
  const existingKey =
    existingTx.chaveNormalizada ||
    buildChaveNormalizada({
      competencia: existingTx.competencia,
      paymentOrCard: existingTx.cardName || existingTx.paymentMethod,
      cardMask: existingTx.cardMask,
      purchaseDate: existingTx.purchaseDate,
      amount: existingTx.amount,
      installmentNumber: existingTx.installmentNumber,
      totalInstallments: existingTx.totalInstallments,
      description: existingTx.description,
    });

  if (candKey === existingKey) {
    return {
      matched: true,
      exactKey: true,
      reason: 'Chave normalizada idêntica (ciclo, meio, data, centavos, parcela e loja).',
    };
  }

  if (candidate.competencia !== existingTx.competencia) {
    return { matched: false, exactKey: false };
  }

  const candChannel = normalizeChannelForChave(candidate.paymentOrCard, candidate.cardMask);
  const existingChannel = normalizeChannelForChave(
    existingTx.cardName || existingTx.paymentMethod,
    existingTx.cardMask
  );
  if (baseChannelWithoutMask(candChannel) !== baseChannelWithoutMask(existingChannel)) {
    return { matched: false, exactKey: false };
  }

  const candCents = Math.round(Math.abs(candidate.amount) * 100);
  const txCents = Math.round(Math.abs(existingTx.amount) * 100);
  const centsDiff = Math.abs(candCents - txCents);
  if (centsDiff > 1) {
    return { matched: false, exactKey: false };
  }

  const candK = Math.max(1, Math.round(candidate.installmentNumber || 1));
  const candN = Math.max(candK, Math.round(candidate.totalInstallments || 1));
  const txK = Math.max(1, Math.round(existingTx.installmentNumber || 1));
  const txN = Math.max(txK, Math.round(existingTx.totalInstallments || 1));
  if (candK !== txK || candN !== txN) {
    return { matched: false, exactKey: false };
  }

  const dayDiff = isoDateDiffDays(candidate.purchaseDate, existingTx.purchaseDate);
  if (dayDiff > 1) {
    return { matched: false, exactKey: false };
  }

  const candRec = recognizeWholesaleMerchant(candidate.description);
  const txRec = recognizeWholesaleMerchant(existingTx.description);
  const candStore = candRec.normalizedMerchant;
  const txStore = txRec.normalizedMerchant;
  const storeMatch =
    Boolean(candStore && txStore) &&
    (candStore === txStore ||
      candStore.includes(txStore) ||
      txStore.includes(candStore));

  if (!storeMatch) {
    return { matched: false, exactKey: false };
  }

  return {
    matched: true,
    exactKey: false,
    reason: `Conciliado por chave normalizada (${candRec.canonicalSupplier} · Δ${dayDiff}d · ${candK}/${candN}).`,
  };
}

function splitInstallmentsExactLocal(totalAmount: number, count: number): number[] {
  const safeCount = Math.max(1, Math.min(24, Math.round(count)));
  const totalCents = Math.round(totalAmount * 100);
  const baseCents = Math.floor(totalCents / safeCount);
  const remainder = totalCents - baseCents * safeCount;
  return Array.from({ length: safeCount }, (_, idx) =>
    Number(((baseCents + (idx === 0 ? remainder : 0)) / 100).toFixed(2))
  );
}

/**
 * Live anti-shock k/N projection preview.
 * Explicitly separates current-cycle cost vs future "Projetado" installments.
 */
export function buildInstallmentProjectionPreview(params: {
  amountMode: 'total' | 'parcela';
  inputAmount: number;
  totalInstallments: number;
  purchaseDate: string;
  closingDay: number;
  activeCompetencia: string;
  isCard: boolean;
}): InstallmentProjectionPreview {
  const safeInput = Math.max(0, Number(params.inputAmount) || 0);
  const count = params.isCard ? Math.max(1, Math.min(24, Math.round(params.totalInstallments || 1))) : 1;
  const totalAmount =
    params.amountMode === 'parcela'
      ? Number((safeInput * count).toFixed(2))
      : Number(safeInput.toFixed(2));
  const amounts =
    params.amountMode === 'parcela'
      ? Array.from({ length: count }, () => Number(safeInput.toFixed(2)))
      : splitInstallmentsExactLocal(totalAmount, count);

  const normalizedDate = normalizeToISODate(params.purchaseDate) || getTodayISO();
  const firstCompetencia = params.isCard
    ? computeCardFirstCompetencia(normalizedDate, params.closingDay)
    : normalizedDate.slice(0, 7);

  const rows: InstallmentProjectionRow[] = amounts.map((amt, idx) => {
    const k = idx + 1;
    const competencia = addMonthsToCompetencia(firstCompetencia, idx);
    const isFuture = idx > 0 || competencia > params.activeCompetencia;
    return {
      installmentNumber: k,
      totalInstallments: count,
      label: `${k}/${count}`,
      competencia,
      amount: amt,
      isCurrentCycle: competencia === params.activeCompetencia && idx === 0,
      status: isFuture ? 'Previsto' : 'Realizado',
      statusLabel: isFuture
        ? 'Projetado (fora do custo efetivo)'
        : 'Ciclo atual',
    };
  });

  const futureRows = rows.filter((r) => r.status === 'Previsto');
  const futureProjectedTotal = Number(
    futureRows.reduce((acc, r) => acc + r.amount, 0).toFixed(2)
  );

  return {
    totalAmount,
    averageInstallment: count > 0 ? Number((totalAmount / count).toFixed(2)) : 0,
    firstCompetencia,
    rows,
    futureProjectedCount: futureRows.length,
    futureProjectedTotal,
  };
}

function detectQuickPaymentOption(rawText: string, defaultOption: QuickPaymentOption = 'Banco Inter'): {
  payment: QuickPaymentOption;
  cardMask?: string;
  explicit: boolean;
} {
  const norm = stripAccents(rawText || '').toLowerCase();
  const maskMatch = /(?:final|cartao|\*{2,4})\s*[:\-]?\s*(\d{4})\b/i.exec(rawText || '');
  const cardMask = maskMatch ? `****${maskMatch[1]}` : undefined;

  if (/\b(?:pix|transferencia\s+pix|chave\s+pix)\b/.test(norm)) {
    return { payment: 'Pix', cardMask: undefined, explicit: true };
  }
  if (/\bevandro\b/.test(norm)) {
    return { payment: 'Cartão Evandro', cardMask, explicit: true };
  }
  if (/\b(?:cartao\s+atacadao|atacadao\s+card|carrefour\s+solucoes|final\s*2042)\b/.test(norm)) {
    return { payment: 'Cartão Atacadão', cardMask, explicit: true };
  }
  if (/\b(?:banco\s+inter|cartao\s+inter|\binter\b|final\s*5497)\b/.test(norm)) {
    return { payment: 'Banco Inter', cardMask, explicit: true };
  }
  if (/\batacadao\b/.test(norm) && /\b(?:cartao|fatura|compra\s+aprovada)\b/.test(norm)) {
    return { payment: 'Cartão Atacadão', cardMask, explicit: true };
  }
  return { payment: defaultOption, cardMask, explicit: false };
}

function parseDateFromRawPTBR(rawText: string, todayISO = getTodayISO()): { iso: string; explicit: boolean } {
  const full = /\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/.exec(rawText);
  if (full) {
    const dd = Number(full[1]);
    const mm = Number(full[2]);
    let yy = Number(full[3]);
    if (yy < 100) yy += 2000;
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12 && yy >= 2020 && yy <= 2035) {
      return {
        iso: `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
        explicit: true,
      };
    }
  }
  const short = /\b(?:em|dia|no\s+dia)?\s*(\d{1,2})\/(\d{1,2})\b/.exec(rawText);
  if (short) {
    const dd = Number(short[1]);
    const mm = Number(short[2]);
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
      return {
        iso: `${todayISO.slice(0, 4)}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
        explicit: true,
      };
    }
  }
  const norm = stripAccents(rawText).toLowerCase();
  if (/\bontem\b/.test(norm)) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayISO);
    if (m) {
      const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1));
      return { iso: d.toISOString().slice(0, 10), explicit: true };
    }
  }
  if (/\bhoje\b/.test(norm)) {
    return { iso: todayISO, explicit: true };
  }
  return { iso: todayISO, explicit: false };
}

/**
 * Deterministic PT-BR bank/card SMS parser (Inter, Atacadão, Pix, Evandro).
 */
export function parseBankSmsText(
  smsText: string,
  defaultPayment: QuickPaymentOption = 'Banco Inter',
  todayISO = getTodayISO()
): QuickEntryDraft {
  const clean = (smsText || '').replace(/\s+/g, ' ').trim();
  const paymentHit = detectQuickPaymentOption(clean, defaultPayment);
  const dateHit = parseDateFromRawPTBR(clean, todayISO);

  let amountMode: 'total' | 'parcela' = 'total';
  let totalInstallments = 1;
  let amount: number | null = null;

  // Pattern: "em 3x de R$ 150,00"
  const instWithVal = /\b(\d{1,2})\s*(?:x|vezes|parcelas?)\s+de\s+R\$\s*([\d.,]+)/i.exec(clean);
  if (instWithVal) {
    totalInstallments = Math.max(1, Math.min(24, Number(instWithVal[1]) || 1));
    const parsedPart = parseBRL(instWithVal[2]);
    if (parsedPart > 0) {
      amount = parsedPart;
      amountMode = 'parcela';
    }
  }

  // Otherwise check general total amount + optional "em 3x"
  if (amount === null) {
    const valMatch = /(?:valor(?:\s+de)?|de|compra\s+aprovada(?:\s+de)?|pix\s+enviado(?:\s+de)?)\s*R\$\s*([\d.,]+)|\bR\$\s*([\d.,]+)/i.exec(
      clean
    );
    const valStr = valMatch?.[1] || valMatch?.[2] || '';
    const parsed = parseBRL(valStr);
    if (parsed > 0) amount = parsed;
  }

  if (totalInstallments === 1) {
    const instOnly = /\b(?:em\s+)?(\d{1,2})\s*(?:x|vezes|parcelas?)\b/i.exec(clean);
    if (instOnly) {
      totalInstallments = Math.max(1, Math.min(24, Number(instOnly[1]) || 1));
    }
  }

  // Extract merchant segment ("em <MERCHANT> em DD/MM", "no <MERCHANT>", "para <MERCHANT>")
  let rawMerchant = '';
  const merchantPatterns = [
    /\b(?:no\s+estabelecimento|estabelecimento|local|loja)\s*[:\-]?\s*([A-Z0-9À-ÿ][A-Za-z0-9À-ÿ\s.*\/\-&]{2,55}?)(?=\s+(?:em\s+\d|no\s+dia|as\s+\d|às\s+\d|em\s+\d+x|valor|R\$)|[.,;]|$)/i,
    /\b(?:em|para)\s+([A-Z][A-Za-z0-9À-ÿ\s.*\/\-&]{2,55}?)(?=\s+(?:em\s+\d|no\s+dia|as\s+\d|às\s+\d|em\s+\d+x|valor|R\$)|[.,;]|$)/,
    /\b(?:em|para)\s+([A-Za-z0-9À-ÿ][A-Za-z0-9À-ÿ\s.*\/\-&]{2,55}?)(?=\s+(?:em\s+\d|no\s+dia|as\s+\d|às\s+\d|em\s+\d+x|valor|R\$)|[.,;]|$)/i,
  ];
  for (const rx of merchantPatterns) {
    const m = rx.exec(clean);
    if (m?.[1]) {
      const candidate = m[1].trim();
      if (!/^\d{1,2}[x\/]/.test(candidate) && !/^r\$/i.test(candidate)) {
        rawMerchant = candidate;
        break;
      }
    }
  }
  if (!rawMerchant) {
    rawMerchant = clean
      .replace(/R\$\s*[\d.,]+/gi, ' ')
      .replace(/\b\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?\b/g, ' ')
      .replace(/\b(?:compra\s+aprovada|cartao|banco\s+inter|atacadao\s+final|final\s+\d{4}|valor|pix\s+enviado|em\s+\d+x)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
  }

  const recognition = recognizeWholesaleMerchant(rawMerchant || clean);
  const reasons: string[] = [];
  if (amount === null) reasons.push('Valor não detectado no SMS');
  if (!dateHit.explicit) reasons.push('Data assumida como hoje');
  if (!paymentHit.explicit) reasons.push('Meio de pagamento inferido — confira');
  if (totalInstallments > 1) {
    reasons.push(
      amountMode === 'parcela'
        ? `Parcelado (${totalInstallments}x) com valor lido como PARCELA`
        : `Parcelado (${totalInstallments}x) — confirme se valor é TOTAL ou PARCELA`
    );
  }
  reasons.push(recognition.reason);

  const confidence: RecognitionConfidence =
    amount !== null && recognition.confidence === 'alta' && paymentHit.explicit
      ? 'alta'
      : amount !== null && recognition.confidence !== 'baixa'
        ? 'media'
        : 'baixa';

  const finalPayment =
    paymentHit.explicit || !recognition.isWholesaleShortcut
      ? paymentHit.payment
      : WHOLESALE_SHORTCUTS.find((w) => w.canonicalSupplier === recognition.canonicalSupplier)
          ?.defaultPaymentHint || paymentHit.payment;

  return {
    description: recognition.canonicalSupplier || rawMerchant || 'Compra via SMS',
    rawMerchant,
    amount,
    amountMode,
    totalInstallments,
    purchaseDate: dateHit.iso,
    paymentChannel: finalPayment,
    cardMask: paymentHit.cardMask,
    category: recognition.suggestedCategory,
    subcategory: recognition.suggestedSubcategory,
    note: clean ? `SMS: ${clean.slice(0, 140)}` : undefined,
    origem: 'sms',
    evandroNatureza: finalPayment === 'Cartão Evandro' ? 'custo_operacional_evandro' : undefined,
    recognition,
    confidence,
    confidenceReasons: reasons,
  };
}

/**
 * Deterministic PT-BR Voice transcript parser integrated with wholesale aliases & Pix/Evandro.
 */
export function parseVoiceQuickEntry(
  transcript: string,
  activeCards: CreditCardConfig[],
  categories: CategoryConfig[],
  defaultPayment: QuickPaymentOption = 'Banco Inter',
  todayISO = getTodayISO()
): QuickEntryDraft {
  const clean = (transcript || '').trim();
  const base = parseVoicePurchaseTranscript(clean, activeCards, categories, todayISO);
  const paymentHit = detectQuickPaymentOption(clean, defaultPayment);

  const norm = stripAccents(clean).toLowerCase();
  const isParcelaSpoken = /\b(?:parcela\s+de|cada\s+parcela|vezes\s+de|x\s+de)\b/.test(norm);
  const amountMode: 'total' | 'parcela' = isParcelaSpoken ? 'parcela' : 'total';

  const recognition = recognizeWholesaleMerchant(base.description || clean);
  let paymentChannel: QuickPaymentOption = paymentHit.payment;
  if (!paymentHit.explicit) {
    if (base.cardName === 'Cartão Atacadão') paymentChannel = 'Cartão Atacadão';
    else if (base.cardName === 'Banco Inter') paymentChannel = 'Banco Inter';
    else if (base.cardName === 'Cartão Evandro') paymentChannel = 'Cartão Evandro';
  }

  const reasons: string[] = [...base.confidenceNotes];
  reasons.push(recognition.reason);
  if (base.installments > 1) {
    reasons.push(
      amountMode === 'parcela'
        ? `Fala indica ${base.installments}x com valor da PARCELA`
        : `Parcelamento ${base.installments}x detectado — confirme TOTAL vs PARCELA`
    );
  }

  const confidence: RecognitionConfidence =
    base.amount !== null && recognition.confidence === 'alta'
      ? 'alta'
      : base.amount !== null
        ? 'media'
        : 'baixa';

  return {
    description: recognition.canonicalSupplier || base.description || 'Compra por voz',
    rawMerchant: base.description,
    amount: base.amount,
    amountMode,
    totalInstallments: paymentChannel === 'Pix' ? 1 : base.installments,
    purchaseDate: base.purchaseDate,
    paymentChannel,
    cardMask: paymentHit.cardMask,
    category: recognition.suggestedCategory || base.category,
    subcategory: recognition.suggestedSubcategory || base.subcategory,
    note: clean ? `Voz: "${clean.slice(0, 140)}"` : undefined,
    origem: 'voz',
    evandroNatureza: paymentChannel === 'Cartão Evandro' ? 'custo_operacional_evandro' : undefined,
    recognition,
    confidence,
    confidenceReasons: reasons,
  };
}

/**
 * Deterministic Receipt / Cupom text parser (offline helper paired with image preview).
 */
export function parseReceiptTextQuickEntry(
  receiptText: string,
  fileName?: string,
  defaultPayment: QuickPaymentOption = 'Banco Inter',
  todayISO = getTodayISO()
): QuickEntryDraft {
  const combined = `${receiptText || ''}\n${fileName || ''}`.trim();
  const lines = (receiptText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const paymentHit = detectQuickPaymentOption(combined, defaultPayment);
  const dateHit = parseDateFromRawPTBR(combined, todayISO);

  // Look for TOTAL / VALOR A PAGAR first
  let amount: number | null = null;
  for (const line of lines) {
    if (/\b(?:valor\s+total|total\s+a\s+pagar|valor\s+a\s+pagar|total\s+r\$|total)\b/i.test(line)) {
      const m = /(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+\.\d{2})/.exec(line);
      if (m) {
        const val = parseBRL(m[1]);
        if (val > 0) amount = val;
      }
    }
  }
  if (amount === null) {
    const anyVal = /(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})/.exec(combined);
    if (anyVal) {
      const val = parseBRL(anyVal[1]);
      if (val > 0) amount = val;
    }
  }

  let totalInstallments = 1;
  const instMatch = /\b(\d{1,2})\s*(?:x|vezes|parcelas?)\b/i.exec(combined);
  if (instMatch) {
    totalInstallments = Math.max(1, Math.min(24, Number(instMatch[1]) || 1));
  }

  // First meaningful header line is typically merchant name on NFC-e/cupom
  const merchantCandidate =
    lines.find(
      (l) =>
        l.length >= 3 &&
        !/^(?:cnpj|cpf|ie|im|extrato|cupom|danfe|nfce|data|hora|valor|total|\d+[\/\-]\d+)/i.test(l)
    ) ||
    (fileName ? fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[_\-]+/g, ' ') : '');

  const recognition = recognizeWholesaleMerchant(merchantCandidate || combined);
  const confidence: RecognitionConfidence =
    amount !== null && recognition.confidence === 'alta'
      ? 'alta'
      : amount !== null
        ? 'media'
        : 'baixa';

  return {
    description: recognition.canonicalSupplier || merchantCandidate || 'Cupom / Nota fiscal',
    rawMerchant: merchantCandidate,
    amount,
    amountMode: 'total',
    totalInstallments: paymentHit.payment === 'Pix' ? 1 : totalInstallments,
    purchaseDate: dateHit.iso,
    paymentChannel: paymentHit.payment,
    cardMask: paymentHit.cardMask,
    category: recognition.suggestedCategory,
    subcategory: recognition.suggestedSubcategory,
    note: fileName ? `Cupom/Foto: ${fileName}` : 'Cupom/Foto registrado',
    origem: 'foto',
    evandroNatureza: paymentHit.payment === 'Cartão Evandro' ? 'custo_operacional_evandro' : undefined,
    recognition,
    confidence,
    confidenceReasons: [
      recognition.reason,
      amount !== null ? 'Total extraído do texto do cupom' : 'Informe ou confirme o valor total do cupom',
    ],
  };
}

function normalizeHeaderToken(header: string): string {
  return stripAccents(header || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function parseTabularRowsToDrafts(
  rows: string[][],
  defaultPayment: QuickPaymentOption,
  todayISO: string
): QuickEntryDraft[] {
  const cleaned = rows
    .map((r) => r.map((c) => String(c ?? '').trim()))
    .filter((r) => r.some((c) => c.length > 0));
  if (cleaned.length === 0) return [];

  const firstNorm = cleaned[0].map(normalizeHeaderToken);
  const hasHeader = firstNorm.some((h) =>
    /^(data|date|descricao|estabelecimento|fornecedor|loja|valor|amount|total|parcelas|meio|cartao|pagamento)$/.test(
      h
    )
  );

  let idxDate = 0;
  let idxDesc = 1;
  let idxAmount = 2;
  let idxInst = 3;
  let idxPay = 4;

  if (hasHeader) {
    const findIdx = (rx: RegExp, fallback: number) => {
      const i = firstNorm.findIndex((h) => rx.test(h));
      return i >= 0 ? i : fallback;
    };
    idxDate = findIdx(/^(data|date|dt)$/, 0);
    idxDesc = findIdx(/^(descricao|estabelecimento|fornecedor|loja|merchant|item)$/, 1);
    idxAmount = findIdx(/^(valor|amount|total|valor_total|preco)$/, 2);
    idxInst = findIdx(/^(parcelas|parcela|qtd_parcelas|vezes|x)$/, -1);
    idxPay = findIdx(/^(meio|cartao|pagamento|canal|forma)$/, -1);
  }

  const dataRows = hasHeader ? cleaned.slice(1) : cleaned;
  const drafts: QuickEntryDraft[] = [];

  for (const row of dataRows) {
    const rawDate = idxDate >= 0 ? row[idxDate] || '' : '';
    const rawDesc = idxDesc >= 0 ? row[idxDesc] || '' : '';
    const rawVal = idxAmount >= 0 ? row[idxAmount] || '' : '';
    const rawInst = idxInst >= 0 ? row[idxInst] || '' : '';
    const rawPay = idxPay >= 0 ? row[idxPay] || '' : '';

    // Support 2-column paste: "Atacadão; 350,00"
    let desc = rawDesc;
    let valStr = rawVal;
    let dateStr = rawDate;
    if (!hasHeader && row.length === 2) {
      desc = row[0];
      valStr = row[1];
      dateStr = '';
    }

    const amount = parseBRL(valStr);
    if (!desc && amount <= 0) continue;

    const dateIso = normalizeToISODate(dateStr) || parseDateFromRawPTBR(dateStr, todayISO).iso;
    const instNum = Math.max(
      1,
      Math.min(24, Number.parseInt(String(rawInst).replace(/\D/g, ''), 10) || 1)
    );
    const payHit = detectQuickPaymentOption(`${rawPay} ${desc}`, defaultPayment);
    const recognition = recognizeWholesaleMerchant(desc);

    drafts.push({
      description: recognition.canonicalSupplier || desc || 'Item da planilha',
      rawMerchant: desc,
      amount: amount > 0 ? amount : null,
      amountMode: 'total',
      totalInstallments: payHit.payment === 'Pix' ? 1 : instNum,
      purchaseDate: dateIso,
      paymentChannel: payHit.payment,
      cardMask: payHit.cardMask,
      category: recognition.suggestedCategory,
      subcategory: recognition.suggestedSubcategory,
      note: 'Importado via Lançamento Rápido (Planilha)',
      origem: 'planilha',
      evandroNatureza: payHit.payment === 'Cartão Evandro' ? 'custo_operacional_evandro' : undefined,
      recognition,
      confidence: amount > 0 && recognition.confidence === 'alta' ? 'alta' : amount > 0 ? 'media' : 'baixa',
      confidenceReasons: [recognition.reason],
    });
  }

  return drafts;
}

export function parsePastedSpreadsheetQuickEntries(
  rawText: string,
  defaultPayment: QuickPaymentOption = 'Banco Inter',
  todayISO = getTodayISO()
): QuickEntryDraft[] {
  const lines = (rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  const rows = lines.map((line) => {
    if (line.includes('\t')) return line.split('\t');
    if (line.includes(';')) return line.split(';');
    return line.split(',');
  });
  return parseTabularRowsToDrafts(rows, defaultPayment, todayISO);
}

export function parseSpreadsheetFileQuickEntries(
  buffer: ArrayBuffer,
  defaultPayment: QuickPaymentOption = 'Banco Inter',
  todayISO = getTodayISO()
): QuickEntryDraft[] {
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false });
  const stringRows = rawRows.map((r) => (Array.isArray(r) ? r.map((v) => String(v ?? '')) : []));
  return parseTabularRowsToDrafts(stringRows, defaultPayment, todayISO);
}
