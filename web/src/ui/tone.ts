import type { Tone } from './Page';

const TONES: Record<string, Tone> = { green: 'good', success: 'good', gold: 'warn', orange: 'warn', warning: 'warn', red: 'bad', error: 'bad', volcano: 'bad', blue: 'info', cyan: 'info', geekblue: 'info', processing: 'info' };
/** The tone of a status whose list still names an Ant Design color. */
export const toneOf = (color: string | null | undefined): Tone => TONES[color ?? ''] ?? 'none';
