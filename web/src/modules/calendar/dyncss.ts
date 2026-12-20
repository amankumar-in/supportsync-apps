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
  // Named colors stored by older records, mapped to the same palette people pick from (Google's set).
  red: '#d50000', volcano: '#f4511e', orange: '#f4511e', gold: '#f6bf26', yellow: '#f6bf26', lime: '#33b679', green: '#0b8043', cyan: '#039be5', teal: '#0b8043',
  blue: '#3f51b5', geekblue: '#3f51b5', purple: '#8e24aa', magenta: '#e67c73', pink: '#e67c73', gray: '#616161', grey: '#616161',
};
/** The palette offered wherever a color is picked (Google Calendar's set, in Ant Design's hues). */
export const PALETTE: Array<{ value: string; label: string }> = [
  { value: '#d50000', label: 'Tomato' }, { value: '#e67c73', label: 'Flamingo' }, { value: '#f4511e', label: 'Tangerine' }, { value: '#f6bf26', label: 'Banana' },
  { value: '#33b679', label: 'Sage' }, { value: '#0b8043', label: 'Basil' }, { value: '#039be5', label: 'Peacock' }, { value: '#3f51b5', label: 'Blueberry' },
  { value: '#7986cb', label: 'Lavender' }, { value: '#8e24aa', label: 'Grape' }, { value: '#616161', label: 'Graphite' },
];

export function toHex(color: string | null | undefined): string | null {
  if (!color) return null;
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  return PRESETS[color.toLowerCase()] ?? null;
}
/** Dark or light text, whichever has the higher contrast on this color (WCAG 2.2 contrast ratio). */
function readableOn(hex: string): string {
  const lum = (h: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l = lum(hex);
  const onWhite = 1.05 / (l + 0.05);
  const onDark = (l + 0.05) / (lum('#1f1f1f') + 0.05);
  return onWhite >= 4.5 || onWhite >= onDark ? '#ffffff' : '#1f1f1f';
}

const n = (value: number) => String(Math.round(value)).replace('-', 'm');
export const cv = {
  /** The entry's color, and a text color that reads on it. */
  color: (color: string | null | undefined) => {
    const hex = toHex(color);
    // No color of its own: follow the agency's theme.
    if (!hex) return rule('cv-ctheme', '--ev:var(--ant-color-primary);--ev-fg:var(--ant-color-text-light-solid, #fff)');
    return rule(`cv-c${hex.slice(1)}`, `--ev:${hex};--ev-fg:${readableOn(hex)}`);
  },
  /** A theme color by meaning, so it follows the agency's theme: success, info, neutral, primary. */
  token: (name: 'success' | 'info' | 'neutral' | 'primary') => rule(`cv-k${name}`, {
    success: '--ev:var(--ant-color-success);--ev-fg:var(--ant-color-text-light-solid, #fff)',
    info: '--ev:var(--ant-color-info);--ev-fg:var(--ant-color-text-light-solid, #fff)',
    neutral: '--ev:var(--ant-color-text-tertiary);--ev-fg:var(--ant-color-bg-container)',
    primary: '--ev:var(--ant-color-primary);--ev-fg:var(--ant-color-text-light-solid, #fff)',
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
