// Positions and colours on the calendar come from data (an entry's start minute, its calendar's
// colour). The project never uses inline styles, so each distinct value becomes a small class in a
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
  red: '#f5222d', volcano: '#fa541c', orange: '#fa8c16', gold: '#faad14', yellow: '#d4b106', lime: '#7cb305', green: '#389e0d', cyan: '#08979c', teal: '#0f6e6a',
  blue: '#1677ff', geekblue: '#2f54eb', purple: '#722ed1', magenta: '#eb2f96', pink: '#eb2f96', gray: '#8c8c8c', grey: '#8c8c8c', default: '#8c8c8c',
};
/** The palette offered wherever a colour is picked (Google Calendar's set, in Ant Design's hues). */
export const PALETTE: Array<{ value: string; label: string }> = [
  { value: '#d50000', label: 'Tomato' }, { value: '#e67c73', label: 'Flamingo' }, { value: '#f4511e', label: 'Tangerine' }, { value: '#f6bf26', label: 'Banana' },
  { value: '#33b679', label: 'Sage' }, { value: '#0b8043', label: 'Basil' }, { value: '#039be5', label: 'Peacock' }, { value: '#3f51b5', label: 'Blueberry' },
  { value: '#7986cb', label: 'Lavender' }, { value: '#8e24aa', label: 'Grape' }, { value: '#616161', label: 'Graphite' }, { value: '#1677ff', label: 'Blue' },
  { value: '#13c2c2', label: 'Teal' }, { value: '#52c41a', label: 'Green' }, { value: '#fa8c16', label: 'Orange' }, { value: '#eb2f96', label: 'Pink' },
  { value: '#722ed1', label: 'Purple' }, { value: '#2f54eb', label: 'Indigo' }, { value: '#a0d911', label: 'Lime' }, { value: '#fa541c', label: 'Ember' }, { value: '#faad14', label: 'Gold' },
];

export function toHex(color: string | null | undefined): string {
  if (!color) return '#1677ff';
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  return PRESETS[color.toLowerCase()] ?? '#1677ff';
}
function readableOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.45 ? '#1f1f1f' : '#ffffff';
}

const n = (value: number) => String(Math.round(value)).replace('-', 'm');
export const cv = {
  /** The entry's colour, and a text colour that reads on it. */
  color: (color: string | null | undefined) => { const hex = toHex(color); return rule(`cv-c${hex.slice(1)}`, `--ev:${hex};--ev-fg:${readableOn(hex)}`); },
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
