function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r, g, b];
    }
  }
  return [15, 118, 110];
}

function darkenHex(hex: string, amount = 0.14): string {
  const [r, g, b] = parseHex(hex);
  const nr = Math.max(0, Math.round(r * (1 - amount)));
  const ng = Math.max(0, Math.round(g * (1 - amount)));
  const nb = Math.max(0, Math.round(b * (1 - amount)));
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb
    .toString(16)
    .padStart(2, '0')}`;
}

function getContrastForeground(hex: string): string {
  const [r, g, b] = parseHex(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#0f172a' : '#ffffff';
}

export function applyBrandColor(brandColor?: string): void {
  const color = brandColor && /^#[0-9a-fA-F]{3,6}$/.test(brandColor) ? brandColor : '#0f766e';
  const [r, g, b] = parseHex(color);
  const root = document.documentElement;
  root.style.setProperty('--brand-primary', color);
  root.style.setProperty('--brand-primary-hover', darkenHex(color, 0.14));
  root.style.setProperty('--brand-primary-fg', getContrastForeground(color));
  root.style.setProperty('--brand-primary-soft', `rgba(${r}, ${g}, ${b}, 0.12)`);
  root.style.setProperty('--brand-ring', `rgba(${r}, ${g}, ${b}, 0.35)`);
}

export function applyColorMode(mode: 'light' | 'dark'): void {
  const root = document.documentElement;
  if (mode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

export const BRAND_PRESET_COLORS = [
  { label: 'Deep Teal', hex: '#0f766e' },
  { label: 'Cobalt Blue', hex: '#1d4ed8' },
  { label: 'Slate Indigo', hex: '#4338ca' },
  { label: 'Forest Emerald', hex: '#15803d' },
  { label: 'Warm Amber', hex: '#b45309' },
  { label: 'Crimson Rose', hex: '#be123c' },
];
