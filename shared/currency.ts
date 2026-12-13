export interface CurrencyConfig {
  code: string;
  symbol: string;
  fractionDigits: number;
}

export const SUPPORTED_CURRENCIES: readonly CurrencyConfig[] = Object.freeze([
  { code: 'USD', symbol: '$', fractionDigits: 2 },
  { code: 'EUR', symbol: '€', fractionDigits: 2 },
  { code: 'GBP', symbol: '£', fractionDigits: 2 },
  { code: 'AED', symbol: 'د.إ', fractionDigits: 2 },
  { code: 'SAR', symbol: 'ر.س', fractionDigits: 2 },
  { code: 'CAD', symbol: 'C$', fractionDigits: 2 },
  { code: 'AUD', symbol: 'A$', fractionDigits: 2 },
  { code: 'LBP', symbol: 'ل.ل', fractionDigits: 2 },
  { code: 'SDG', symbol: 'ج.س', fractionDigits: 2 }
]);

export function normalizeCurrencyCode(value: unknown): string {
  if (typeof value !== 'string') return 'USD';
  const raw = value.trim();
  const aliases: Record<string, string> = {
    '$': 'USD', '€': 'EUR', '£': 'GBP', 'CAD $': 'CAD', 'AUD $': 'AUD'
  };
  if (aliases[raw]) return aliases[raw];
  const code = raw.toUpperCase();
  if (/^[A-Z]{3}$/.test(code)) return code;
  return 'USD';
}

export function getCurrencyConfig(code: unknown): CurrencyConfig {
  const normalized = normalizeCurrencyCode(code);
  return SUPPORTED_CURRENCIES.find(currency => currency.code === normalized) ?? {
    code: normalized,
    symbol: normalized,
    fractionDigits: 2
  };
}

export function minorToMajor(minor: number, code: unknown): number {
  if (!Number.isSafeInteger(minor)) throw new RangeError('currency_minor_invalid');
  return minor / (10 ** getCurrencyConfig(code).fractionDigits);
}

export function isSupportedCurrencyCode(code: unknown): code is string {
  return typeof code === 'string' && SUPPORTED_CURRENCIES.some(currency => currency.code === code);
}
