/**
 * Card validation helpers (Luhn, expiry MM/YY, CVC) for MockGateway checkout.
 * Never persists card numbers anywhere; operates purely in memory for form checks.
 */

export function normalizeCardDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function formatCardGroups(raw: string): string {
  const digits = normalizeCardDigits(raw).slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function passesLuhn(cardNumber: string): boolean {
  const digits = normalizeCardDigits(cardNumber);
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let doubleNext = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (doubleNext) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

export function isValidCardExpiry(expiry: string): boolean {
  const match = expiry.trim().match(/^(\d{2})\s*\/\s*(\d{2})$/);
  if (!match) return false;
  const month = Number(match[1]);
  const year2 = Number(match[2]);
  if (month < 1 || month > 12) return false;

  const now = new Date();
  const currentYear2 = now.getUTCFullYear() % 100;
  const currentMonth = now.getUTCMonth() + 1;
  if (year2 < currentYear2) return false;
  if (year2 === currentYear2 && month < currentMonth) return false;
  return true;
}

export function isValidCvc(cvc: string): boolean {
  return /^\d{3,4}$/.test(cvc.trim());
}
