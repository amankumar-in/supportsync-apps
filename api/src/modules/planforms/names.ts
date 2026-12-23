// What the boxes of a plan form are called on screens, in messages and for the assistant.
import { nearest } from './library/matcher.js';
import type { Control } from './maps.js';

export const cleanLabel = (label: string) => label.replace(/\*/g, '').replace(/:\s*$/, '').trim();
/** What a box is called: its full printed words, else the words found beside it. */
export const boxName = (c: Control): string => c.title ?? (c.type === 'check' ? c.labelRight || c.label : nearest(c.label));
/** A box in one line for a message or a list: a choice names its question. */
export const inWords = (c: { label: string; asks?: string }): string => cleanLabel(c.asks ? `${cleanLabel(c.asks)}: ${c.label}` : c.label);
