const DEMO_SALT = 'rentflow-v1-salt-2026';

/**
 * Deterministic client-side hash for demo credential verification.
 * Uses dual 32-bit FNV-1a/DJB2 mixing so seed hashes and browser logins
 * match synchronously across all environments without async crypto delays.
 */
export function hashPassword(plainText: string): string {
  const input = `${DEMO_SALT}:${plainText}`;
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2, 33) ^ ch;
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `rfh_${part1}${part2}`;
}

export function verifyPassword(plainText: string, expectedHash: string): boolean {
  return hashPassword(plainText) === expectedHash;
}
