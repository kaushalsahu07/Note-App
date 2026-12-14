/**
 * Hallmark-audited Note App Color System — Refined Utility Theme
 */

export const Colors = {
  light: {
    text: '#111827',
    background: '#F6F7F9',
    tint: '#3B62FF',
    surface: 'rgba(255, 255, 255, 0.95)',
    surfaceSolid: '#FFFFFF',
    border: 'rgba(15, 23, 42, 0.09)',
    icon: '#6B7280',
    tabIconDefault: '#9CA3AF',
    tabIconSelected: '#3B62FF',
    accent: '#3B62FF',
    accentSecondary: '#0D9488',
    accentTertiary: '#E11D48',
    danger: '#E11D48',
    warning: '#D97706',
    success: '#0D9488',
    glass: 'rgba(246, 247, 249, 0.95)',
    glassLight: 'rgba(59, 98, 255, 0.06)',
    gradient1: '#3B62FF',
    gradient2: '#0D9488',
    cardBase: '#FFFFFF',
  },
  dark: {
    text: '#F8FAFC',
    background: '#0B0F19',
    tint: '#5E7AFF',
    surface: 'rgba(18, 24, 38, 0.85)',
    surfaceSolid: '#131A29',
    border: 'rgba(255, 255, 255, 0.08)',
    icon: '#828FA3',
    tabIconDefault: '#606E85',
    tabIconSelected: '#5E7AFF',
    accent: '#5E7AFF',
    accentSecondary: '#14B8A6',
    accentTertiary: '#FB7185',
    danger: '#F43F5E',
    warning: '#F59E0B',
    success: '#14B8A6',
    glass: 'rgba(11, 15, 25, 0.85)',
    glassLight: 'rgba(94, 122, 255, 0.08)',
    gradient1: '#5E7AFF',
    gradient2: '#14B8A6',
    cardBase: '#131A29',
  },
};

// Note card color palette — subtle, refined tactile tints
export const NOTE_COLORS = [
  'rgba(94, 122, 255, 0.12)',  // cobalt
  'rgba(20, 184, 166, 0.12)',  // mint / teal
  'rgba(251, 113, 133, 0.12)', // rose
  'rgba(245, 158, 11, 0.12)',  // amber
  'rgba(56, 189, 248, 0.12)',  // sky
  'rgba(167, 139, 250, 0.12)', // iris
];

export const NOTE_BORDER_COLORS = [
  'rgba(94, 122, 255, 0.35)',
  'rgba(20, 184, 166, 0.35)',
  'rgba(251, 113, 133, 0.35)',
  'rgba(245, 158, 11, 0.35)',
  'rgba(56, 189, 248, 0.35)',
  'rgba(167, 139, 250, 0.35)',
];

export const NOTE_ACCENT_COLORS = [
  '#5E7AFF',
  '#14B8A6',
  '#FB7185',
  '#F59E0B',
  '#38BDF8',
  '#A78BFA',
];

export const NOTEBOOK_COLORS = ['#DCD7FF', '#F2F4AE', '#FFC2AF', '#FFE1AF', '#BDE7EC', '#EACAF0'];

// Map colors saved by earlier builds to the same swatches shown in the editors.
const EARLY_NOTE_COLORS = [
  'rgba(129, 140, 248, 0.22)',
  'rgba(52, 211, 153, 0.22)',
  'rgba(244, 114, 182, 0.22)',
  'rgba(251, 191, 36, 0.22)',
  'rgba(56, 189, 248, 0.22)',
  'rgba(167, 139, 250, 0.22)',
];

const noteColorIndices = new Map<string, number>();
for (const palette of [NOTEBOOK_COLORS, NOTE_COLORS, EARLY_NOTE_COLORS, NOTE_ACCENT_COLORS]) {
  palette.forEach((color, index) => noteColorIndices.set(normalizeColor(color), index));
}

function normalizeColor(color: string) {
  return color.replace(/\s/g, '').toLowerCase();
}

export function getNoteColorIndex(color: string | undefined, id: string) {
  const knownIndex = color ? noteColorIndices.get(normalizeColor(color)) : undefined;
  if (knownIndex !== undefined) return knownIndex;

  // Older imports can lack a palette color. Use the record ID so its fallback
  // stays stable across sorting, filtering, and archiving.
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (Math.imul(hash, 31) + id.charCodeAt(i)) >>> 0;
  }
  return hash % NOTEBOOK_COLORS.length;
}
