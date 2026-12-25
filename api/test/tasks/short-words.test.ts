import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { today } from '../../src/modules/tasks/on-file.js';
import { unnamedSubject } from '../../src/modules/tasks/subject.js';
import { templates } from '../../src/modules/workflow/templates/index.js';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith('.ts') ? [join(dir, f.name)] : []));
const TYPED = /^(i|a|s|input|item|action|task)\.|\.slice\(|\.trim\(\)$|^(subject|text|words)$|sensitive === true|^\[/;
/** A risk is told in full wherever its task stands, so these have no short words. */
const SAFETY = /it records a risk|Read the message from|safely|safety concern/;
/** What stays: a restricted record is known by nothing but its number. */
const NUMBERED = /restricted|sensitive_tags/i;

interface Made { at: string; subject: string; short: string | null }
/** Every task the server makes: the sentence and the short words, as they stand in the code. */
function made(): Made[] {
  const out: Made[] = []; const src = join(import.meta.dirname, '../../src');
  for (const file of files(src)) {
    const code = readFileSync(file, 'utf8'); if (/evaluation|demo-data|scripts/.test(file) || !/createTask|'task'/.test(code)) continue;
    const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n)) {
        const name = n.expression.getText(tree).split('.').pop()!; const task = name === 'createTask' || (name === 'task' && file.endsWith('inbound.ts')) || (['createRecord', 'sysCreate'].includes(name) && n.arguments.some((a) => a.getText(tree) === `'task'`));
        if (task) for (const a of n.arguments) if (ts.isObjectLiteralExpression(a)) {
          const of = (key: string) => a.properties.find((p) => p.name?.getText(tree) === key); const subject = of('subject'); const short = of('short'); if (!subject) continue;
          out.push({ at: `${file.slice(src.length + 1)}:${tree.getLineAndCharacterOfPosition(a.getStart(tree)).line + 1}`, subject: ts.isPropertyAssignment(subject) ? subject.initializer.getText(tree) : 'subject', short: short ? (ts.isPropertyAssignment(short) ? short.initializer.getText(tree) : 'short') : null });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(tree);
  }
  return out;
}

describe('short words of a task', () => {
  const all = made();
  it('stand beside every sentence the server writes, unless a person typed it or it tells a risk', () => {
    expect(all.length).toBeGreaterThan(200);
    expect(all.filter((t) => !t.short && !TYPED.test(t.subject) && !SAFETY.test(t.subject) && !(/^['`]/.test(t.subject) && t.subject.length <= 32)).map((t) => `${t.at} ${t.subject}`)).toEqual([]);
  });
  it('have at most 30 characters', () => {
    expect(all.flatMap((t) => (t.short?.match(/'[^']*'/g) ?? []).filter((s) => s.length > 32).map((s) => `${t.at} ${s}`))).toEqual([]);
    for (const { key, body } of templates) for (const s of body.steps) for (const short of [s.task?.short, s.task?.unsentShort, s.task?.wasSentShort]) if (short) expect(short.replace(/\{\{vars\.(plan|program)\}\}/g, 'CenCal').length, `${key} ${s.key}: ${short}`).toBeLessThanOrEqual(30);
  });
  it('leave no record number in the sentence', () => {
    expect(all.filter((t) => /\.number\b/.test(t.subject) && !NUMBERED.test(t.subject)).map((t) => `${t.at} ${t.subject}`)).toEqual([]);
  });
});

describe('tasks already on file', () => {
  it('get the sentence and the short words the product writes now, and the number apart', () => {
    expect(today('Correct the time on note NOTE-0012')).toEqual({ subject: 'Correct the time on your note, so that the charge can be billed', short: 'Correct the time on the note', number: 'NOTE-0012', about: null });
    expect(today('Release records for REQ-7')).toMatchObject({ subject: 'Release the records', number: 'REQ-7' });
    expect(today('Follow up with the member after discharge')).toEqual({ subject: 'Follow up with the member after discharge', short: 'Follow up after discharge', number: null, about: null });
  });
  it('leave what somebody typed or changed', () => {
    for (const own of ['Bring ZZTEST the bus pass', 'Complete the housing form with ZZTEST Lee', 'Call back']) expect(today(own), own).toBeNull();
  });
  it('are read as they were written, before the member was named', () => {
    expect(unnamedSubject('Follow up with ZZTEST Lee after discharge', 'ZZTEST Lee')).toBe('Follow up with the member after discharge'); expect(unnamedSubject('Call back', null)).toBe('Call back');
  });
});
