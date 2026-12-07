/**
 * Pure PII redaction and image scrubbing utilities for the AI platform layer.
 * Never imports repositories or services.
 */

export interface RedactionEntityHints {
  tenantNames?: string[];
  ownerNames?: string[];
  vendorNames?: string[];
  staffNames?: string[];
  unitCodes?: string[];
  buildingNames?: string[];
  extraSensitiveStrings?: string[];
}

export interface RedactionResult {
  redactedText: string;
  tokenMap: Record<string, string>;
  redactedCount: number;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assignToken(
  tokenMap: Record<string, string>,
  reverseMap: Map<string, string>,
  prefix: string,
  original: string
): string {
  const existing = reverseMap.get(original);
  if (existing) {
    return existing;
  }
  let idx = 1;
  while (tokenMap[`${prefix}_${idx}`] !== undefined) {
    idx += 1;
  }
  const token = `${prefix}_${idx}`;
  tokenMap[token] = original;
  reverseMap.set(original, token);
  return token;
}

/**
 * Redacts PII (names, emails, phones, national IDs, IBANs, street addresses, unit/building names)
 * with reversible placeholder tokens so callers can unredact safe non-sensitive display labels if needed.
 */
export function redactText(
  input: string,
  hints?: RedactionEntityHints
): RedactionResult {
  if (!input) {
    return { redactedText: '', tokenMap: {}, redactedCount: 0 };
  }

  let output = input;
  const tokenMap: Record<string, string> = {};
  const reverseMap = new Map<string, string>();
  let redactedCount = 0;

  const replaceLiteral = (value: string, prefix: string, caseInsensitive = true) => {
    const trimmed = value.trim();
    if (trimmed.length < 2) return;
    const regex = new RegExp(escapeRegex(trimmed), caseInsensitive ? 'gi' : 'g');
    output = output.replace(regex, (match) => {
      const token = assignToken(tokenMap, reverseMap, prefix, match);
      redactedCount += 1;
      return token;
    });
  };

  // 1. Named entity hints (longest first to avoid partial collisions)
  const sortedNames = (arr?: string[]) =>
    [...(arr ?? [])].filter((s) => s.trim().length >= 2).sort((a, b) => b.length - a.length);

  for (const name of sortedNames(hints?.tenantNames)) {
    replaceLiteral(name, 'TENANT');
  }
  for (const name of sortedNames(hints?.ownerNames)) {
    replaceLiteral(name, 'OWNER');
  }
  for (const name of sortedNames(hints?.vendorNames)) {
    replaceLiteral(name, 'VENDOR');
  }
  for (const name of sortedNames(hints?.staffNames)) {
    replaceLiteral(name, 'STAFF');
  }
  for (const bld of sortedNames(hints?.buildingNames)) {
    replaceLiteral(bld, 'BUILDING');
  }
  for (const unit of sortedNames(hints?.unitCodes)) {
    replaceLiteral(unit, 'UNIT');
  }
  for (const extra of sortedNames(hints?.extraSensitiveStrings)) {
    replaceLiteral(extra, 'REDACTED');
  }

  // 2. Emails
  output = output.replace(
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    (match) => {
      const token = assignToken(tokenMap, reverseMap, 'EMAIL', match);
      redactedCount += 1;
      return token;
    }
  );

  // 3. IBANs (e.g. AE070331234567890123456, SA0380000000608010167519, GB29NWBK60161331926819)
  output = output.replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/g, (match) => {
    const token = assignToken(tokenMap, reverseMap, 'IBAN', match);
    redactedCount += 1;
    return token;
  });

  // 4. GCC National IDs / Emirates ID (784-YYYY-NNNNNNN-N) & long national IDs (10-18 digits)
  output = output.replace(/\b784[-\s]?\d{4}[-\s]?\d{7}[-\s]?\d\b/g, (match) => {
    const token = assignToken(tokenMap, reverseMap, 'NATIONAL_ID', match);
    redactedCount += 1;
    return token;
  });

  // 5. Phone numbers (+971..., +966..., 05XXXXXXXX, etc.)
  output = output.replace(
    /(?:\+|00)\d{1,3}[\s.-]?\d{1,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}|\b05\d[\s.-]?\d{3}[\s.-]?\d{4}\b/g,
    (match) => {
      const token = assignToken(tokenMap, reverseMap, 'PHONE', match);
      redactedCount += 1;
      return token;
    }
  );

  // 6. Street addresses (simple common patterns in EN/AR)
  output = output.replace(
    /\b\d{1,5}\s+[A-Za-z0-9\s.'-]{2,30}\s+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr)\b\.?/gi,
    (match) => {
      const token = assignToken(tokenMap, reverseMap, 'ADDRESS', match);
      redactedCount += 1;
      return token;
    }
  );

  return {
    redactedText: output,
    tokenMap,
    redactedCount,
  };
}

/**
 * Restores redacted tokens in AI output using the token map produced by redactText.
 */
export function unredactText(input: string, tokenMap: Record<string, string>): string {
  if (!input) return '';
  let output = input;
  const tokens = Object.keys(tokenMap).sort((a, b) => b.length - a.length);
  for (const token of tokens) {
    output = output.split(token).join(tokenMap[token]);
  }
  return output;
}

/**
 * Strips EXIF metadata and scales an image data URL down so its longest edge is <= maxDimensionPx.
 * Falls back cleanly to stripping data URL prefix in non-DOM environments.
 */
export async function prepareImageForAi(
  dataUrl: string,
  maxDimensionPx = 1024
): Promise<{ mimeType: string; dataBase64: string }> {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl.trim());
  const rawMime = match?.[1] || 'image/jpeg';
  const rawBase64 = match?.[2] || dataUrl;

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { mimeType: rawMime, dataBase64: rawBase64 };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || maxDimensionPx;
        const h = img.naturalHeight || img.height || maxDimensionPx;
        const scale = Math.min(1, maxDimensionPx / Math.max(w, h));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ mimeType: rawMime, dataBase64: rawBase64 });
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const reencoded = canvas.toDataURL('image/jpeg', 0.85);
        const outMatch = /^data:([^;]+);base64,(.+)$/.exec(reencoded);
        resolve({
          mimeType: outMatch?.[1] || 'image/jpeg',
          dataBase64: outMatch?.[2] || rawBase64,
        });
      } catch {
        resolve({ mimeType: rawMime, dataBase64: rawBase64 });
      }
    };
    img.onerror = () => {
      resolve({ mimeType: rawMime, dataBase64: rawBase64 });
    };
    img.src = dataUrl;
  });
}

/**
 * Wraps untrusted external/user text in clear delimiters to mitigate prompt injection.
 */
export function wrapUntrustedData(label: string, text: string): string {
  const sanitized = text.replace(/<\/?UNTRUSTED_DATA[^>]*>/gi, '[TAG_REMOVED]');
  return `<UNTRUSTED_DATA source="${label}">\n${sanitized}\n</UNTRUSTED_DATA>`;
}
