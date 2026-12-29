// Which AI answers: the model, and one short sum over every instruction, tool and check it works with (PLAT-278). The sum is taken from the code itself, so a
// change of a prompt always gives a new version, and nobody has to remember to raise a number. Comments and layout do not count.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Every file that tells the model something, decides what it may read or do, or checks what it says. test/assistant/evaluation.db.test.ts finds one that is missing here. */
export const AI_FILES = [
  'assistant/run', 'assistant/tools', 'assistant/scope', 'assistant/answer-checks', 'assistant/wording', 'assistant/quotes', 'assistant/provider', 'guidance/citations', 'guidance/library', 'ai/generate', 'ai/texts', 'ai/orders', 'ai/own-words',
  'ai/write', 'ai/member-picture', 'ai/plan-suggest', 'ai/mend', 'ai/messages', 'ai/listings', 'ai/tasks', 'ai/report', 'ai/kinds-care', 'ai/kinds-work', 'crisis/meaning', 'clinical/plan-start', 'clinical/goal-steps', 'clinical/own-assessment-work', 'intake/read-text', 'visits/scribe-write', 'visits/scribe-more', 'visits/translate', 'documents/sign-suggest',
];
const HERE = import.meta.dirname; let known: string | null = null;
/** A short sum over the code of these files, without comments and layout. */
export function sumOf(files: string[], more = ''): string {
  const sum = createHash('sha256');
  for (const f of files) { const path = ['ts', 'js'].map((x) => join(HERE, '..', `${f}.${x}`)).find(existsSync); if (!path) throw new Error(`The AI file ${f} is missing`); sum.update(`${f}\n${readFileSync(path, 'utf8').replace(/^\s*(\/\/.*|\/\*[\s\S]*?\*\/)\s*$/gm, '').replace(/\s+/g, ' ')}`); }
  return sum.update(more).digest('hex').slice(0, 8);
}
export const aiVersion = (): string => (known ??= `ai-${sumOf(AI_FILES)}`);
