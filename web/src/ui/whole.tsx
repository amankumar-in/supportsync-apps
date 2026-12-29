// Dates, times, amounts with their unit, ranges and record numbers stay on one line: "Dec 25, 2026" or "M-000002" never breaks in the middle on a phone. The words themselves
// do not change, so copying, searching and reading aloud stay as they are. Rows, the band and the head of a page use it for every text they are given.
import { cloneElement, Fragment, isValidElement, type ReactElement, type ReactNode } from 'react';

const PIECE = /((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) \d{4}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) \d{1,2}(?:, \d{4})?|\d{1,2}(?::\d{2})? [AP]M|[A-Z]{1,5}-\d{4,}|\d[\d.,]*(?:-\d[\d.]*)? (?:mg|mcg|ml|mL|g|min|hr|units?|booked)\b(?:\/\w+)?|(?:normal )?\d[\d.]*-\d[\d.]*)/;
export function whole(node: ReactNode): ReactNode {
  if (typeof node === 'string') return PIECE.test(node) ? node.split(PIECE).map((x, i) => (i % 2 ? <span key={i} className="ss-nowrap">{x}</span> : x)) : node;
  if (Array.isArray(node)) return node.map((x, i) => { const y = whole(x as ReactNode); const key = (isValidElement(x) && x.key) || `w${i}`; return Array.isArray(y) ? <span key={key}>{y}</span> : isValidElement(y) && y.key === null ? cloneElement(y, { key }) : y; });
  // Plain wrappers only: what a part of the app draws by itself is left to it.
  if (isValidElement(node) && (node.type === Fragment || node.type === 'span' || node.type === 'b' || node.type === 'small')) { const el = node as ReactElement<{ children?: ReactNode }>; const { children } = el.props; const inner = whole(children); return inner === children ? node : cloneElement(el, undefined, ...(Array.isArray(inner) ? inner : [inner])); }
  return node;
}
