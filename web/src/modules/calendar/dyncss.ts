// Positions and colors on the calendar come from data (an entry's start minute, its calendar's
// color). The project never uses inline styles, so each distinct value becomes a small class in a
// stylesheet this file owns, which sets one CSS variable. calendar.css turns the variables into layout.
let sheet: CSSStyleSheet | null = null;
const made = new Set<string>();

function rule(name: string, body: string): string {
  if (!made.has(name)) {
    if (!sheet) {
      const element = document.createElement('style');
      element.setAttribute('data-calendar-values', '');
      document.head.appendChild(element);
      sheet = element.sheet;
    }
    sheet?.insertRule(`.${name}{${body}}`, sheet.cssRules.length);
    made.add(name);
  }
  return name;
}

const PRESETS: Record<string, string> = {
  // Named colors stored by older records, and the old library and Google hex values, mapped onto the theme palette.
  red: '#c4553b', volcano: '#c4553b', orange: '#c47426', gold: '#b8861f', yellow: '#b8861f', lime: '#76903a', green: '#3c7d52', cyan: '#2a8383', teal: '#2a8383', /* own: a calendar's color is stored as this value */
  blue: '#2b5c9a', geekblue: '#3e5294', purple: '#6a5a96', magenta: '#9a4a78', pink: '#9a4a78', gray: '#5b6577', grey: '#5b6577', /* own: a calendar's color is stored as this value */
  '#1677ff': '#2b5c9a', '#13c2c2': '#2a8383', '#52c41a': '#3c7d52', '#fa8c16': '#c47426', '#eb2f96': '#9a4a78', '#722ed1': '#6a5a96', '#2f54eb': '#3e5294', '#a0d911': '#76903a', '#fa541c': '#c4553b', '#faad14': '#b8861f', /* own: a calendar's color is stored as this value */
  '#d50000': '#c4553b', '#e67c73': '#9a4a78', '#f4511e': '#c47426', '#f6bf26': '#b8861f', '#33b679': '#3c7d52', '#0b8043': '#3c7d52', '#039be5': '#2a8383', '#3f51b5': '#3e5294', '#7986cb': '#6a5a96', '#8e24aa': '#9a4a78', '#616161': '#5b6577', /* own: a calendar's color is stored as this value */
};
/** The palette offered wherever a color is picked. */
export const PALETTE: Array<{ value: string; label: string }> = [
  // The app theme's muted hues (theme.ts presets), so entries match tags, charts and the brand instead of stock library colors.
  { value: '#1f4e8c', label: 'Navy' }, { value: '#2b5c9a', label: 'Blue' }, { value: '#3e5294', label: 'Indigo' }, { value: '#2a8383', label: 'Teal' }, /* own: a calendar's color is stored as this value */
  { value: '#3c7d52', label: 'Green' }, { value: '#76903a', label: 'Olive' }, { value: '#b8861f', label: 'Gold' }, { value: '#c47426', label: 'Orange' }, /* own: a calendar's color is stored as this value */
  { value: '#c4553b', label: 'Brick' }, { value: '#9a4a78', label: 'Plum' }, { value: '#6a5a96', label: 'Violet' }, { value: '#5b6577', label: 'Slate' }, /* own: a calendar's color is stored as this value */
];

export function toHex(color: string | null | undefined): string | null {
  if (!color) return null;
  const key = color.toLowerCase();
  if (PRESETS[key]) return PRESETS[key]!;
  if (/^#[0-9a-f]{6}$/i.test(color)) return key;
  return null;
}
/** Dark or light text, whichever has the higher contrast on this color (WCAG 2.2 contrast ratio). */
function readableOn(hex: string): string {
  const lum = (h: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l = lum(hex);
  const onWhite = 1.05 / (l + 0.05);
  const onDark = (l + 0.05) / (lum('#1f1f1f') + 0.05); /* own: a calendar's color is stored as this value */
  return onWhite >= 4.5 || onWhite >= onDark ? '#ffffff' : '#1f1f1f'; /* own: a calendar's color is stored as this value */
}

const n = (value: number) => String(Math.round(value)).replace('-', 'm');
export const cv = {
  /** The entry's color, and a text color that reads on it. */
  color: (color: string | null | undefined) => {
    const hex = toHex(color);
    // No color of its own: follow the agency's theme.
    if (!hex) return rule('cv-ctheme', '--ev:var(--ant-color-primary);--ev-fg:var(--ant-color-text-light-solid)');
    return rule(`cv-c${hex.slice(1)}`, `--ev:${hex};--ev-fg:${readableOn(hex)}`);
  },
  /** A theme color by meaning, so it follows the agency's theme: success, info, neutral, primary. */
  token: (name: 'success' | 'info' | 'neutral' | 'primary') => rule(`cv-k${name}`, {
    success: '--ev:var(--ant-color-success);--ev-fg:var(--ant-color-text-light-solid)',
    info: '--ev:var(--ant-color-info);--ev-fg:var(--ant-color-text-light-solid)',
    neutral: '--ev:var(--ant-color-text-tertiary);--ev-fg:var(--ant-color-bg-container)',
    primary: '--ev:var(--ant-color-primary);--ev-fg:var(--ant-color-text-light-solid)',
  }[name]),
  /** Start, in minutes after midnight. */
  top: (minutes: number) => rule(`cv-t${n(minutes)}`, `--t:${Math.round(minutes)}`),
  /** Length in minutes. */
  dur: (minutes: number) => rule(`cv-d${n(minutes)}`, `--d:${Math.round(minutes)}`),
  /** Left edge and width inside a day column, in thousandths of the column. */
  left: (permille: number) => rule(`cv-l${n(permille)}`, `--l:${Math.round(permille)}`),
  width: (permille: number) => rule(`cv-w${n(permille)}`, `--w:${Math.round(permille)}`),
  /** Grid placement for banner rows and month weeks (1-based column, span, row). */
  col: (column: number) => rule(`cv-x${column}`, `--x:${column}`),
  span: (span: number) => rule(`cv-s${span}`, `--s:${span}`),
  row: (row: number) => rule(`cv-r${row}`, `--r:${row}`),
  /** How many columns the grid has. */
  cols: (count: number) => rule(`cv-n${count}`, `--n:${count}`),
  /** Stacking order for overlapping entries. */
  z: (index: number) => rule(`cv-z${index}`, `--z:${index}`),
  /** Any other number a layout needs (for example a percentage of a bar). */
  num: (name: string, value: number) => rule(`cv-${name}${n(value * 10)}`, `--${name}:${Math.round(value * 10) / 10}`),
};
export const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');
