/**
 * Parser e matcher de busca por valor monetário (PT-BR e numérico),
 * suportando formatos com/sem R$, separador de milhar, sinais negativos
 * e comparadores simples (>100, >=100, <50, <=50, 100-300, 100..300).
 */

export type AmountMatchMode = 'contains' | 'exact';

export interface ParsedBrazilianNumber {
  value: number;
  hasSign: boolean;
  hasDecimals: boolean;
  cleanDigits: string;
}

export type ParsedAmountQuery =
  | {
      kind: 'range';
      min: number;
      max: number;
      hasNegativeBound: boolean;
    }
  | {
      kind: 'gt' | 'gte' | 'lt' | 'lte';
      value: number;
      hasSign: boolean;
    }
  | {
      kind: 'value';
      value: number;
      hasSign: boolean;
      hasDecimals: boolean;
      rawNormalized: string;
    };

const CENT_TOLERANCE = 0.015;

/**
 * Converte um token numérico brasileiro ou internacional para number:
 * - "17,10" -> 17.1
 * - "17.10" -> 17.1
 * - "-17,10" / "R$ -17,10" / "-R$ 17,10" -> -17.1
 * - "195" -> 195
 * - "1.250" -> 1250 (ponto seguido de 3 dígitos sem vírgula = milhar)
 * - "1.250,50" -> 1250.5
 * - "1,250.50" -> 1250.5
 */
export function parseBrazilianNumberToken(raw: string): ParsedBrazilianNumber | null {
  let s = raw
    .trim()
    .replace(/\u2212/g, '-') // Unicode minus -> ASCII minus
    .replace(/r\$\s*/gi, '')
    .replace(/\s+/g, '');

  if (!s) return null;

  let sign = 1;
  let hasSign = false;
  if (s.startsWith('-')) {
    sign = -1;
    hasSign = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    hasSign = true;
    s = s.slice(1);
  } else if (s.endsWith('-')) {
    // Formato de fatura com sinal sufixado (ex.: "17,10-")
    sign = -1;
    hasSign = true;
    s = s.slice(0, -1);
  }

  s = s.replace(/^r\$\s*/i, '').trim();
  if (!s || !/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;

  let normalized = s;
  let hasDecimals = false;

  if (s.includes(',') && s.includes('.')) {
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > lastDot) {
      // Formato PT-BR: 1.250,50
      normalized = s.replace(/\./g, '').replace(',', '.');
      hasDecimals = true;
    } else {
      // Formato EN: 1,250.50
      normalized = s.replace(/,/g, '');
      hasDecimals = true;
    }
  } else if (s.includes(',')) {
    const parts = s.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      normalized = `${parts[0]}.${parts[1]}`;
      hasDecimals = true;
    } else if (/^\d{1,3}(,\d{3})+$/.test(s)) {
      normalized = s.replace(/,/g, '');
      hasDecimals = false;
    } else {
      normalized = s.replace(',', '.');
      hasDecimals = true;
    }
  } else if (s.includes('.')) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
      // Separador de milhar PT-BR sem centavos: "1.250" -> 1250
      normalized = s.replace(/\./g, '');
      hasDecimals = false;
    } else {
      const parts = s.split('.');
      if (parts.length === 2) {
        normalized = s;
        hasDecimals = true;
      } else {
        return null;
      }
    }
  }

  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed)) return null;

  return {
    value: Number((sign * parsed).toFixed(2)),
    hasSign,
    hasDecimals,
    cleanDigits: normalized.replace(/[^\d]/g, ''),
  };
}

/**
 * Faz o parse de uma consulta de valor com suporte a:
 * - Intervalo: "100-300", "100..300", "R$ 100 - R$ 300", "100,50..250,90"
 * - Comparadores: ">100", ">=100", "<50", "<=50"
 * - Valor direto: "17,10", "17.10", "-17,10", "195", "1.250"
 */
export function parseAmountSearchQuery(rawQuery: string): ParsedAmountQuery | null {
  const trimmed = rawQuery.trim().replace(/\u2212/g, '-');
  if (!trimmed) return null;

  // 1. Intervalo explícito com ".." (ex.: "100..300", "-50..50")
  if (trimmed.includes('..')) {
    const parts = trimmed.split('..').map((p) => p.trim());
    if (parts.length === 2 && parts[0] && parts[1]) {
      const left = parseBrazilianNumberToken(parts[0]);
      const right = parseBrazilianNumberToken(parts[1]);
      if (left && right) {
        const min = Math.min(left.value, right.value);
        const max = Math.max(left.value, right.value);
        return {
          kind: 'range',
          min,
          max,
          hasNegativeBound: left.value < 0 || right.value < 0,
        };
      }
    }
  }

  // 2. Intervalo com hífen entre dois números (ex.: "100-300", "R$ 100 - R$ 300")
  // Evita confundir número negativo simples ("-17,10") ou data ISO ("2026-12-10")
  const isIsoDateLike = /^\d{4}-\d{2}(?:-\d{2})?$/.test(trimmed);
  if (!isIsoDateLike) {
    const rangeMatch = trimmed.match(
      /^((?:r\$\s*)?[+-]?\d[\d.,]*)\s*-\s*((?:r\$\s*)?[+-]?\d[\d.,]*)$/i
    );
    if (rangeMatch) {
      const left = parseBrazilianNumberToken(rangeMatch[1]);
      const right = parseBrazilianNumberToken(rangeMatch[2]);
      if (left && right) {
        const min = Math.min(left.value, right.value);
        const max = Math.max(left.value, right.value);
        return {
          kind: 'range',
          min,
          max,
          hasNegativeBound: left.value < 0 || right.value < 0,
        };
      }
    }
  }

  // 3. Comparadores simples (">", ">=", "<", "<=")
  const cmpMatch = trimmed.match(/^(>=|<=|>|<)\s*(.+)$/);
  if (cmpMatch) {
    const op = cmpMatch[1];
    const parsed = parseBrazilianNumberToken(cmpMatch[2]);
    if (parsed) {
      const kind =
        op === '>=' ? 'gte' : op === '<=' ? 'lte' : op === '>' ? 'gt' : 'lt';
      return {
        kind,
        value: parsed.value,
        hasSign: parsed.hasSign,
      };
    }
  }

  // 4. Valor direto (com ou sem sinal, R$, separador de milhar ou decimal)
  const direct = parseBrazilianNumberToken(trimmed);
  if (direct) {
    const rawNormalized = trimmed
      .replace(/r\$\s*/gi, '')
      .replace(/\s+/g, '')
      .replace(/\./g, (m, offset, full) => {
        // Mantém ponto decimal se tiver 1-2 dígitos no fim; remove ponto de milhar
        return /^\d{1,3}(\.\d{3})+$/.test(full.replace(/^[+-]/, '')) ? '' : m;
      })
      .replace('.', ',');
    return {
      kind: 'value',
      value: direct.value,
      hasSign: direct.hasSign,
      hasDecimals: direct.hasDecimals,
      rawNormalized,
    };
  }

  return null;
}

/**
 * Avalia se um valor monetário (`amount`, positivo ou negativo) corresponde à consulta.
 * Compara valor absoluto e com sinal com tolerância de centavos (±R$ 0,01).
 */
export function matchesAmountSearchQuery(
  amount: number,
  parsed: ParsedAmountQuery,
  mode: AmountMatchMode = 'contains'
): boolean {
  if (!Number.isFinite(amount)) return false;
  const signedVal = Number(amount.toFixed(2));
  const absVal = Math.abs(signedVal);

  if (parsed.kind === 'range') {
    const target = parsed.hasNegativeBound ? signedVal : absVal;
    return target >= parsed.min - CENT_TOLERANCE && target <= parsed.max + CENT_TOLERANCE;
  }

  if (parsed.kind !== 'value') {
    const useSigned = parsed.hasSign && parsed.value < 0;
    const target = useSigned ? signedVal : absVal;
    if (parsed.kind === 'gt') return target > parsed.value + 0.005;
    if (parsed.kind === 'gte') return target >= parsed.value - CENT_TOLERANCE;
    if (parsed.kind === 'lt') return target < parsed.value - 0.005;
    return target <= parsed.value + CENT_TOLERANCE;
  }

  // Direct numeric value
  if (parsed.hasSign) {
    // Sinal explícito (ex.: "-17,10" ou "+17,10"): respeita o sinal
    if (Math.abs(signedVal - parsed.value) <= CENT_TOLERANCE) return true;
    if (mode === 'exact') return false;
    if (!parsed.hasDecimals && Math.sign(signedVal) === Math.sign(parsed.value)) {
      if (Math.floor(absVal) === Math.floor(Math.abs(parsed.value))) return true;
      const brSigned = `${signedVal < 0 ? '-' : ''}${absVal.toFixed(2).replace('.', ',')}`;
      return brSigned.includes(parsed.rawNormalized);
    }
    return false;
  }

  // Sem sinal explícito (ex.: "17,10", "17.10", "195", "1.250"): compara absoluto e com sinal
  const targetAbs = Math.abs(parsed.value);
  if (Math.abs(absVal - targetAbs) <= CENT_TOLERANCE) return true;
  if (Math.abs(signedVal - parsed.value) <= CENT_TOLERANCE) return true;

  if (mode === 'exact') return false;

  // Modo "Contém"
  if (!parsed.hasDecimals) {
    // Ex.: buscar "195" encontra R$ 195,00, R$ 195,40, -R$ 195,00 e também substring "1195,00"
    if (Math.floor(absVal) === Math.floor(targetAbs)) return true;
    const brNoThousands = absVal.toFixed(2).replace('.', ',');
    const brFormatted = absVal.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const needle = parsed.rawNormalized.replace(/^[+-]/, '');
    return brNoThousands.includes(needle) || brFormatted.includes(needle);
  }

  // Com decimais em modo "Contém": aceita tolerância de centavos (já verificada acima) ou substring exata de valor
  const brNoThousands = absVal.toFixed(2).replace('.', ',');
  const needle = parsed.rawNormalized.replace(/^[+-]/, '');
  return brNoThousands.includes(needle);
}
