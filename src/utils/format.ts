const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const brlCompactFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export const MONTH_SHORT_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

const WEEKDAY_LONG_PT = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

const MONTH_LONG_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

export function formatBRL(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return brlFormatter.format(safe);
}

export function formatMoney(value: number, hideValues: boolean): string {
  if (hideValues) return 'R$ •••••';
  return formatBRL(value);
}

export function formatCompactBRL(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return brlCompactFormatter.format(safe);
}

export function parseBRL(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;

  const cleaned = trimmed.replace(/R\$/gi, '').replace(/\s+/g, '');

  if (cleaned.includes(',') && cleaned.includes('.')) {
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      const normalized = cleaned.replace(/\./g, '').replace(',', '.');
      const parsed = Number.parseFloat(normalized);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    const normalized = cleaned.replace(/,/g, '');
    const parsed = Number.parseFloat(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  if (cleaned.includes(',')) {
    const normalized = cleaned.replace(',', '.');
    const parsed = Number.parseFloat(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentCompetencia(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function normalizeToISODate(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 90000) {
    const epochUtc = Date.UTC(1899, 11, 30);
    const date = new Date(epochUtc + Math.round(raw) * 86400000);
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    const d = String(date.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof raw !== 'string') return '';
  const value = raw.trim();
  if (!value) return '';

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(value);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const brFullMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (brFullMatch) {
    const [, d, m, y] = brFullMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const brShortYearMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(value);
  if (brShortYearMatch) {
    const [, d, m, yy] = brShortYearMatch;
    return `20${yy}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  return value;
}

/**
 * Formats YYYY-MM-DD into DD/MM/YYYY strictly via string parts (zero UTC offset drift).
 */
export function formatISOToBR(iso: string): string {
  if (!iso) return '—';
  const normalized = normalizeToISODate(iso);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!match) return iso;
  const [, y, m, d] = match;
  return `${d}/${m}/${y}`;
}

export function formatISOShortDayMonth(iso: string): string {
  const normalized = normalizeToISODate(iso);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!match) return iso;
  return `${match[3]}/${match[2]}`;
}

/**
 * Formats YYYY-MM-DD as "Quarta-feira, 30/12/2026" using local calendar date (zero UTC shift).
 */
export function formatISOWithWeekday(iso: string): string {
  const normalized = normalizeToISODate(iso);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!match) return formatISOToBR(iso);
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const weekdayIdx = new Date(year, month - 1, day).getDay();
  const weekday = WEEKDAY_LONG_PT[weekdayIdx] || '';
  return weekday ? `${weekday}, ${match[3]}/${match[2]}/${match[1]}` : `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatCompetenciaShort(competencia: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec((competencia || '').trim());
  if (!match) return competencia;
  const idx = Number.parseInt(match[2], 10) - 1;
  if (idx < 0 || idx > 11) return competencia;
  return `${MONTH_SHORT_PT[idx]}/${match[1].slice(2)}`;
}

export function formatCompetenciaLong(competencia: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec((competencia || '').trim());
  if (!match) return competencia;
  const idx = Number.parseInt(match[2], 10) - 1;
  if (idx < 0 || idx > 11) return competencia;
  return `${MONTH_LONG_PT[idx]} ${match[1]}`;
}

export function formatCompetenciaMMYYYY(competencia: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec((competencia || '').trim());
  if (!match) return competencia;
  return `${match[2]}/${match[1]}`;
}

export function addDaysToISO(isoDate: string, days: number): string {
  const normalized = normalizeToISODate(isoDate);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!match) return normalized || getTodayISO();
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const target = new Date(Date.UTC(year, month - 1, day + Math.round(days)));
  const y = target.getUTCFullYear();
  const m = String(target.getUTCMonth() + 1).padStart(2, '0');
  const d = String(target.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addMonthsToCompetencia(competencia: string, deltaMonths: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec((competencia || '').trim());
  const base = match ? competencia.trim() : getCurrentCompetencia();
  const [yStr, mStr] = base.split('-');
  const year = Number.parseInt(yStr, 10);
  const month = Number.parseInt(mStr, 10);
  const totalMonths = year * 12 + (month - 1) + deltaMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
}

export function getDaysInCompetencia(competencia: string): number {
  const match = /^(\d{4})-(\d{2})$/.exec((competencia || '').trim());
  if (!match) return 30;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  return new Date(year, month, 0).getDate();
}

export function clampDateInCompetencia(competencia: string, dayOfMonth: number): string {
  const maxDay = getDaysInCompetencia(competencia);
  const safeDay = Math.max(1, Math.min(maxDay, Math.round(dayOfMonth)));
  return `${competencia}-${String(safeDay).padStart(2, '0')}`;
}

export function getFirstWeekdayOfCompetencia(competencia: string): number {
  const match = /^(\d{4})-(\d{2})$/.exec((competencia || '').trim());
  if (!match) return 0;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  return new Date(year, month - 1, 1).getDay(); // 0 (Dom) .. 6 (Sab)
}

export function generateId(prefix: string): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}
