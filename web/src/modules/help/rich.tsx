import { Fragment } from 'react';
/** **Words** between two stars are the label of a button or a page, in bold. */
export const rich = (t: string) => t.split(/\*\*(.+?)\*\*/).map((x, i) => (i % 2 ? <strong key={i}>{x}</strong> : <Fragment key={i}>{x}</Fragment>));
