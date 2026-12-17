export const PAGE_BACKGROUND = '#101012';
export const NEUTRAL_ACCENT = '#6B7280';
const lin = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
export function evaluateTheme(hex: string) {
  const l = luminance(hex);
  const white = ratio(1, l), black = ratio(0, l);
  const textColor: 'white' | 'black' = white >= black ? 'white' : 'black';
  const textOnAccent = Math.max(white, black);
  const accentOnBackground = ratio(l, luminance(PAGE_BACKGROUND));
  return { textColor, textOnAccent, accentOnBackground, ok: textOnAccent >= 4.5 && accentOnBackground >= 3.0 };
}
