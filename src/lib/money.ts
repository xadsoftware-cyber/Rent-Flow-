import type { CurrencyCode } from '@/src/domain/types';

export interface CurrencyConfig {
  code: CurrencyCode;
  name: string;
  symbol: string;
  minorDecimals: number;
}

export const CURRENCIES: Record<CurrencyCode, CurrencyConfig> = {
  AED: { code: 'AED', name: 'UAE Dirham', symbol: 'AED', minorDecimals: 2 },
  USD: { code: 'USD', name: 'US Dollar', symbol: '$', minorDecimals: 2 },
  EUR: { code: 'EUR', name: 'Euro', symbol: '€', minorDecimals: 2 },
  GBP: { code: 'GBP', name: 'British Pound', symbol: '£', minorDecimals: 2 },
  SAR: { code: 'SAR', name: 'Saudi Riyal', symbol: 'SAR', minorDecimals: 2 },
  PKR: { code: 'PKR', name: 'Pakistani Rupee', symbol: 'PKR', minorDecimals: 2 },
  INR: { code: 'INR', name: 'Indian Rupee', symbol: '₹', minorDecimals: 2 },
};

export const CURRENCY_LIST: CurrencyConfig[] = Object.values(CURRENCIES);

export function toMinorUnits(majorAmount: number | string, currency: CurrencyCode): number {
  const decimals = CURRENCIES[currency]?.minorDecimals ?? 2;
  const factor = Math.pow(10, decimals);
  const parsed = typeof majorAmount === 'string' ? Number(majorAmount.trim()) : majorAmount;
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return Math.round(parsed * factor);
}

export function fromMinorUnits(minorAmount: number, currency: CurrencyCode): number {
  const decimals = CURRENCIES[currency]?.minorDecimals ?? 2;
  const factor = Math.pow(10, decimals);
  return minorAmount / factor;
}

export function minorDecimals(currency: CurrencyCode): number {
  return CURRENCIES[currency]?.minorDecimals ?? 2;
}

export function formatMoney(
  minorAmount: number,
  currency: CurrencyCode,
  locale = 'en-AE',
  useArabicIndic = false
): string {
  const decimals = CURRENCIES[currency]?.minorDecimals ?? 2;
  const major = fromMinorUnits(minorAmount, currency);
  const resolvedLocale = useArabicIndic
    ? 'ar-AE-u-nu-arab'
    : locale;
  try {
    return new Intl.NumberFormat(resolvedLocale, {
      style: 'currency',
      currency,
      minimumFractionDigits: major % 1 === 0 ? 0 : decimals,
      maximumFractionDigits: decimals,
    }).format(major);
  } catch {
    return `${CURRENCIES[currency]?.symbol ?? currency} ${major.toLocaleString('en-US')}`;
  }
}

export const formatMoneyMinor = formatMoney;
