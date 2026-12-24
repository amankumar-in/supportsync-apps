// What a visitor's browser does before it sends a public form: it takes the page and works out its sum.
import { solves, type Challenge } from '../src/lib/challenge.js';

export const work = (c: Challenge): Challenge & { answer: number } => { for (let answer = 0; ; answer++) if (solves(c.salt, answer, c.bits)) return { ...c, answer }; };
/** The solved sum of a page, or nothing where the page does not open. */
export async function solved(app: { inject: (o: { url: string }) => Promise<{ json: () => unknown }> }, url: string) { const page = (await app.inject({ url })).json() as { challenge?: Challenge }; return page.challenge ? work(page.challenge) : undefined; }
