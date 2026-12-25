// Every refusal the member website can get has its Spanish (R-012). Read from the code, so that a new one cannot be
// forgotten: without Spanish the member reads only "It could not be completed".
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });
const { spanishFor } = await import('../../src/lib/spanish.js');

const SRC = join(import.meta.dirname, '../../src');
/** Where the member website's requests are answered. */
const FILES = [
  ...readdirSync(join(SRC, 'modules/portal')).map((f) => `modules/portal/${f}`),
  'routes/portal.ts', 'auth/passwords.ts', 'auth/places.ts', 'modules/health-exchange/member.ts', 'modules/compliance/member-app.ts',
  'modules/billing/portal-billing.ts', 'modules/consents/portal.ts', 'modules/messaging/member-app.ts', 'modules/messaging/service.ts',
];
const REFUSALS = new Set(['badRequest', 'forbidden', 'conflict', 'fieldError', 'HttpError', 'SigningProblem', 'PortalError', 'needs', 'min', 'max', 'refine', 'regex', 'email', 'literal', 'enum']);

/** Staff's own work in these files, which no member calls. */
const STAFF_FUNCTIONS = new Set(['addParticipant', 'renderFor', 'received']);
/** Staff work takes the person's `Ctx` first, is a named action, or answers a route outside the member website. None is shown to a member. */
function forStaff(node: ts.Node): boolean {
  for (let at: ts.Node | undefined = node; at; at = at.parent) {
    if (ts.isCallExpression(at) && at.expression.getText() === 'defineAction') return true;
    if (ts.isFunctionDeclaration(at) && (STAFF_FUNCTIONS.has(at.name?.text ?? '') || at.type?.getText() === 'Promise<Ctx>')) return true;
    if (ts.isFunctionLike(at)) { const first = at.parameters[0]?.type?.getText(); if (first === 'Ctx') return true; if (first === 'View') return false; }
    if (ts.isCallExpression(at) && ts.isPropertyAccessExpression(at.expression) && ['get', 'post', 'put', 'patch', 'delete'].includes(at.expression.name.text)) {
      const path = at.arguments[0]; if (path && ts.isStringLiteral(path) && path.text.startsWith('/api/')) return !/^\/api\/(portal|public)\b/.test(path.text);
    }
  }
  return false;
}

/** The sentence with something in every gap, as a person would read it. */
function filled(node: ts.Expression): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isTemplateExpression(node)) return [node.head.text + node.templateSpans.map((s) => {
    const e = s.expression; const counted = ts.isCallExpression(e) && e.expression.getText() === 'count' && e.arguments[1] && ts.isStringLiteralLike(e.arguments[1]) ? `12 ${e.arguments[1].text}s` : '12';
    return counted + s.literal.text;
  }).join('')];
  // Written as a pair already, by the reader's language.
  if (ts.isConditionalExpression(node) && /\blang\b|language|'es'|spanish/i.test(node.condition.getText())) return [];
  if (ts.isConditionalExpression(node)) return [...filled(node.whenTrue), ...filled(node.whenFalse)];
  if (ts.isBinaryExpression(node)) return [...filled(node.left), ...filled(node.right)];
  if (ts.isObjectLiteralExpression(node)) return node.properties.flatMap((p) => (ts.isPropertyAssignment(p) && ['error', 'message'].includes(p.name.getText()) ? filled(p.initializer) : []));
  return [];
}

function sentences(file: string): Array<{ at: string; words: string }> {
  const source = ts.createSourceFile(file, readFileSync(join(SRC, file), 'utf8'), ts.ScriptTarget.Latest, true);
  const out: Array<{ at: string; words: string }> = [];
  const take = (node: ts.Node, expression: ts.Expression) => {
    for (const words of filled(expression)) if (/^[A-Z“].* .*[.?]$/s.test(words) && !forStaff(node)) out.push({ at: `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`, words });
  };
  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = node.expression; const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
      if (REFUSALS.has(name)) for (const a of node.arguments ?? []) take(node, a);
    }
    // The password rules answer with their sentence instead of throwing.
    if (file === 'auth/passwords.ts' && ts.isReturnStatement(node) && node.expression) take(node, node.expression);
    ts.forEachChild(node, walk);
  };
  walk(source);
  return out;
}

describe('refusals on the member website', () => {
  it('each has its Spanish', () => {
    const missing = FILES.flatMap(sentences).filter((s) => !spanishFor(s.words)).map((s) => `${s.at}  ${s.words}`);
    expect(missing).toEqual([]);
  });
});
