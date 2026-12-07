/**
 * Numeric & Date Grounding Guard for AI outputs.
 * Verifies every number and date emitted in AI text exists in the deterministic allowedFacts set.
 * Supports Latin digits, Arabic-Indic digits (٠-٩), Eastern Arabic-Indic digits (۰-۹),
 * Arabic decimal separator (٫), and common formatted numbers/dates.
 */

export interface NumericGuardResult {
  passed: boolean;
  ungroundedTokens: string[];
  checkedTokens: string[];
}

const ARABIC_INDIC_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٫': '.',
  '٬': ',',
};

export function normalizeArabicIndicDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    out += ARABIC_INDIC_MAP[ch] ?? ch;
  }
  return out;
}

function canonicalNumberString(raw: string): string | null {
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned || !/^-?\d+(?:\.\d+)?$/.test(cleaned)) {
    return null;
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  // Normalize trailing .00 so 12000.00 matches 12000, while keeping real decimals like 12000.5
  return Number.isInteger(num) ? String(num) : String(num);
}

/**
 * Builds the canonical set of allowed numeric and date representations from raw facts.
 */
function buildAllowedFactSet(allowedFacts: Array<string | number>): {
  numbers: Set<string>;
  dates: Set<string>;
  rawTokens: Set<string>;
} {
  const numbers = new Set<string>();
  const dates = new Set<string>();
  const rawTokens = new Set<string>();

  for (const fact of allowedFacts) {
    const str = normalizeArabicIndicDigits(String(fact)).trim();
    if (!str) continue;
    rawTokens.add(str.toLowerCase());

    // Direct numeric value
    const directNum = canonicalNumberString(str);
    if (directNum !== null) {
      numbers.add(directNum);
      numbers.add(String(Math.abs(Number(directNum))));
    }

    // Dates in fact (YYYY-MM-DD, DD/MM/YYYY, YYYY-MM)
    const isoDates = str.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? [];
    for (const d of isoDates) {
      dates.add(d);
      const [y, m, day] = d.split('-');
      dates.add(`${day}/${m}/${y}`);
      dates.add(`${Number(day)}/${Number(m)}/${y}`);
      dates.add(`${y}-${m}`);
      // Also allow component numbers of an explicit allowed date (year, month, day)
      numbers.add(String(Number(y)));
      numbers.add(String(Number(m)));
      numbers.add(String(Number(day)));
    }

    const slashDates = str.match(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/g) ?? [];
    for (const sd of slashDates) {
      dates.add(sd);
      const [dPart, mPart, yPart] = sd.split('/');
      const iso = `${yPart}-${mPart.padStart(2, '0')}-${dPart.padStart(2, '0')}`;
      dates.add(iso);
      numbers.add(String(Number(yPart)));
      numbers.add(String(Number(mPart)));
      numbers.add(String(Number(dPart)));
    }

    // Any embedded numbers inside string facts (e.g. "INV-2026-000012" or "3 installments")
    const embeddedNums = str.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
    for (const n of embeddedNums) {
      const c = canonicalNumberString(n);
      if (c !== null) {
        numbers.add(c);
      }
    }
  }

  return { numbers, dates, rawTokens };
}

/**
 * Checks every numeric/date token in AI-generated text against allowedFacts.
 * Note: Token placeholders like TENANT_1 or UNIT_2 are ignored so redaction tokens don't false-fail.
 */
export function guardNumbers(
  outputText: string,
  allowedFacts: Array<string | number>
): NumericGuardResult {
  const normalized = normalizeArabicIndicDigits(outputText);
  // Strip redaction tokens like TENANT_1, OWNER_2, UNIT_1, INVOICE_3 before scanning digits
  const withoutPlaceholders = normalized.replace(
    /\b(?:TENANT|OWNER|VENDOR|STAFF|BUILDING|UNIT|EMAIL|IBAN|NATIONAL_ID|PHONE|ADDRESS|REDACTED)_\d+\b/g,
    ' '
  );

  const allowed = buildAllowedFactSet(allowedFacts);
  const ungroundedTokens: string[] = [];
  const checkedTokens: string[] = [];

  // 1. Check explicit dates first (YYYY-MM-DD, DD/MM/YYYY)
  let remaining = withoutPlaceholders;
  const dateMatches = remaining.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/g) ?? [];
  for (const dt of dateMatches) {
    checkedTokens.push(dt);
    if (!allowed.dates.has(dt)) {
      ungroundedTokens.push(dt);
    }
    remaining = remaining.replace(dt, ' ');
  }

  // 2. Strip allowed invoice/ticket/receipt numbers (e.g. INV-2026-000014, MNT-2026-000001) if exact token exists
  remaining = remaining.replace(/\b[A-Z]{2,5}-\d{4}-\d{4,6}\b/g, (ref) => {
    checkedTokens.push(ref);
    if (!allowed.rawTokens.has(ref.toLowerCase())) {
      ungroundedTokens.push(ref);
    }
    return ' ';
  });

  // 3. Check remaining numeric values (percentages, amounts, counts, day offsets)
  const numMatches = remaining.match(/-?\d[\d,]*(?:\.\d+)?/g) ?? [];
  for (const rawNum of numMatches) {
    checkedTokens.push(rawNum);
    const canon = canonicalNumberString(rawNum);
    if (canon === null) continue;
    if (!allowed.numbers.has(canon) && !allowed.numbers.has(String(Math.abs(Number(canon))))) {
      ungroundedTokens.push(rawNum);
    }
  }

  return {
    passed: ungroundedTokens.length === 0,
    ungroundedTokens: Array.from(new Set(ungroundedTokens)),
    checkedTokens,
  };
}
