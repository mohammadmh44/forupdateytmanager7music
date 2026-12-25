import { decodeHtmlEntities } from '../ytHelpers';

const HTML_ESC_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

export const PALETTE = [
  '#e53935',
  '#fb8c00',
  '#fdd835',
  '#43a047',
  '#1e88e5',
  '#8e24aa',
  '#d81b60',
  '#555555',
];

export const EMOJIS = [
  '📁', '😂', '🎵', '🎮', '🎬', '📚', '💡', '🔥',
  '🎙️', '💻', '⚽', '✈️', '🍳', '🎨', '⭐', '❤️',
];

export function esc(s: unknown): string {
  return String(s == null ? '' : s).replace(/[&<>"]/g, ch => HTML_ESC_MAP[ch] || ch);
}

export function decodeHtml(s: unknown): string {
  return decodeHtmlEntities(String(s == null ? '' : s));
}

export function safeText(s: unknown): string {
  return esc(decodeHtml(s));
}

export function hexToRgba(hex: string | undefined, alpha: number): string {
  if (!hex || hex.length < 7 || hex[0] !== '#') return 'transparent';
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return 'transparent';
  return `rgba(${r},${g},${b},${alpha})`;
}

export function formatViews(n: unknown): string {
  if (n == null || n === '' || typeof n === 'boolean') return '';
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return '';
  if (v >= 1e9) return (v / 1e9).toFixed(v >= 1e10 ? 0 : 1).replace(/\.0$/, '') + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(v >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K';
  return String(Math.round(v));
}

export function toEnglishDigits(s: string): string {
  return s
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660));
}

export function fmtDate(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : toEnglishDigits(d.toLocaleString('fa-IR-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }));
}

export function normSearchText(s: unknown): string {
  return decodeHtml(s == null ? '' : String(s))
    .replace(/[\u064A\u0649]/g, 'ی')
    .replace(/\u0643/g, 'ک')
    .replace(/\u0629/g, 'ه')
    .replace(/[\u064B-\u065F\u0670\u0640\u200c\u200d]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function getVideoThumbUrl(id: string, quality: 'mq' | 'hq' = 'mq'): string {
  // mqdefault (320x180) matches 16:9 natively without black bars and loads ~3x faster than hqdefault
  return `https://i.ytimg.com/vi/${id}/${quality === 'hq' ? 'hqdefault' : 'mqdefault'}.jpg`;
}

export function videoCats(v: { categories?: string[]; category?: string } | null | undefined): string[] {
  return Array.isArray(v?.categories) && v.categories.length
    ? v.categories
    : [v?.category || 'عمومی'];
}

export function setVideoCats<T extends { categories?: string[]; category?: string }>(v: T, arr: string[]): T {
  const uniq = [...new Set(arr.filter(Boolean))];
  const finalCats = uniq.length ? uniq : ['عمومی'];
  v.categories = finalCats;
  v.category = finalCats[0];
  return v;
}

export { isFallbackVideoTitle } from '../ytHelpers';

export function previewCats(v: { categories?: string[]; category?: string } | null | undefined, fallbackCat?: string): string[] {
  if (Array.isArray(v?.categories) && v.categories.length) {
    return v.categories.filter(Boolean);
  }
  if (v?.category) return [v.category];
  return [fallbackCat || 'عمومی'];
}

export function setPreviewCats<T extends { categories?: string[]; category?: string }>(
  v: T,
  arr: string[],
  validCategories?: string[]
): string[] {
  const allowed = Array.isArray(validCategories) ? new Set(validCategories) : null;
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < arr.length; i++) {
    const c = String(arr[i] || '').trim();
    if (!c || seen.has(c)) continue;
    if (allowed && !allowed.has(c)) continue;
    seen.add(c);
    cleaned.push(c);
  }
  const finalCats = cleaned.length ? cleaned : ['عمومی'];
  v.categories = finalCats;
  v.category = finalCats[0];
  return finalCats;
}

export function stampCatsUpdated<T extends { catsUpdatedAt?: string; updatedAt?: string }>(
  item: T,
  nowMs = Date.now()
): T {
  const prev = Math.max(
    Date.parse(String(item.catsUpdatedAt || '')) || 0,
    Date.parse(String(item.updatedAt || '')) || 0
  );
  const base = Number.isFinite(nowMs) ? nowMs : Date.now();
  const iso = new Date(Math.max(Date.now(), base, prev + 1)).toISOString();
  item.catsUpdatedAt = iso;
  item.updatedAt = iso;
  return item;
}

export function stampItemUpdated<T extends { updatedAt?: string }>(
  item: T,
  nowMs = Date.now()
): T {
  const prev = Date.parse(String(item.updatedAt || '')) || 0;
  const base = Number.isFinite(nowMs) ? nowMs : Date.now();
  item.updatedAt = new Date(Math.max(Date.now(), base, prev + 1)).toISOString();
  return item;
}
