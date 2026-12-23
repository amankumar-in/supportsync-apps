// Reads the server's own code, so that a test can say which file writes which column, who makes which table and which web address opens which page.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative as between } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const API = join(dirname(fileURLToPath(import.meta.url)), '../..');
/** With slashes, also on Windows. */
const relative = (from: string, to: string) => between(from, to).replaceAll('\\', '/');
const files = (dir: string, ext: RegExp): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name), ext) : ext.test(d.name) && !/\.test\.tsx?$/.test(d.name) ? [join(dir, d.name)] : []));

/** `keys` is empty when the code does not name the columns in one place, such as a patch made elsewhere. */
export interface Write { file: string; line: number; table: string; keys: string[]; open: boolean; how: 'create' | 'update' }
export interface Page { file: string; path: string; element: string }
export interface Table { file: string; name: string }

/** Every function that writes a record takes (who, record type, data) or (who, record type, id, data), whatever a module calls its own wrapper. */
const writerOf = (name: string): 'create' | 'update' | undefined => (/^(create|sysCreate|createRecord|add|make|insert)$/.test(name) ? 'create' : /^(update|sysUpdate|updateRecord|engineUpdate|patch|set|setFields|patchRecord|save)$/.test(name) ? 'update' : undefined);
/** Wrappers for one record type: (who, row, data). */
const ONE_TYPE: Record<string, string> = { patchEpisode: 'o_episode' };
const text = (n: ts.Node): string | null => {
  if (ts.isStringLiteralLike(n)) return n.text;
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s) => `\u0001${s.literal.text}`).join('');
  return null;
};

/** The columns named in an object: its own keys and those of the plain objects spread into it. */
function keysOf(node: ts.Expression, depth = 0): { keys: string[]; open: boolean } {
  if (ts.isIdentifier(node) && depth < 3) return named(node, depth);
  if (ts.isAwaitExpression(node)) return keysOf(node.expression, depth);
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return keysOf(node.expression, depth);
  if (ts.isConditionalExpression(node)) { const a = keysOf(node.whenTrue, depth); const b = keysOf(node.whenFalse, depth); return { keys: [...a.keys, ...b.keys], open: a.open || b.open }; }
  if (ts.isBinaryExpression(node)) return keysOf(node.right, depth);
  if (!ts.isObjectLiteralExpression(node)) return { keys: [], open: true };
  const out = { keys: [] as string[], open: false };
  for (const p of node.properties) {
    if (ts.isSpreadAssignment(p)) { const k = keysOf(p.expression, depth); out.keys.push(...k.keys); out.open ||= k.open; }
    else if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))) out.keys.push(p.name.text);
    else out.open = true;
  }
  return out;
}

/** A patch built up in the same function: what it starts with, and every "patch.column = …" after that. */
function named(id: ts.Identifier, depth: number): { keys: string[]; open: boolean } {
  let scope: ts.Node = id;
  while (scope.parent) {
    scope = scope.parent; const block = ts.isBlock(scope) || ts.isSourceFile(scope) || ts.isCaseClause(scope) ? scope : null; if (!block) continue;
    const made = block.statements.flatMap((s) => (ts.isVariableStatement(s) ? [...s.declarationList.declarations] : [])).find((d) => ts.isIdentifier(d.name) && d.name.text === id.text); if (!made) continue;
    const out = made.initializer ? keysOf(made.initializer, depth + 1) : { keys: [], open: false };
    const visit = (n: ts.Node): void => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const l = n.left;
        if (ts.isPropertyAccessExpression(l) && ts.isIdentifier(l.expression) && l.expression.text === id.text) out.keys.push(l.name.text);
        else if (ts.isElementAccessExpression(l) && ts.isIdentifier(l.expression) && l.expression.text === id.text) out.open = true;
        else if (ts.isIdentifier(l) && l.text === id.text) { const k = keysOf(n.right, depth + 1); out.keys.push(...k.keys); out.open ||= k.open; }
      }
      if (ts.isCallExpression(n) && n.expression.getText() === 'Object.assign' && n.arguments[0]?.getText() === id.text) for (const a of n.arguments.slice(1)) { const k = keysOf(a, depth + 1); out.keys.push(...k.keys); out.open ||= k.open; }
      ts.forEachChild(n, visit);
    };
    visit(block); return { keys: [...new Set(out.keys)], open: out.open };
  }
  return { keys: [], open: true };
}

/** What an SQL statement writes: "update t set a = …, b = …" and "insert into t (a, b)". */
export function sqlWrites(sql: string): Array<{ table: string; keys: string[]; how: 'create' | 'update' }> {
  const out: Array<{ table: string; keys: string[]; how: 'create' | 'update' }> = [];
  for (const m of sql.matchAll(/\binsert\s+into\s+([a-z_][a-z0-9_]*)\s*\(([^)]*)\)/gi)) out.push({ table: m[1]!, keys: m[2]!.split(',').map((k) => k.trim()).filter((k) => /^[a-z_0-9]+$/.test(k)), how: 'create' });
  for (const m of sql.matchAll(/(?:\bupdate\s+(?:only\s+)?([a-z_][a-z0-9_]*)(?:\s+(?:as\s+)?(?!set\b)[a-z_]+)?|\bdo\s+update)\s+set\s/gi)) {
    if (!m[1]) continue;
    // The list ends at the first "where", "from" or "returning" outside brackets.
    let depth = 0; let end = m.index + m[0].length; const start = end;
    for (; end < sql.length; end++) { const c = sql[end]!; if (c === '(') depth++; else if (c === ')') { if (!depth) break; depth--; } else if (!depth && /\s/.test(c) && /^\s+(where|from|returning)\b/i.test(sql.slice(end, end + 14))) break; }
    let level = 0; const flat = [...sql.slice(start, end)].filter((c) => { if (c === '(') level++; const keep = level === 0; if (c === ')') level--; return keep; }).join('');
    out.push({ table: m[1], keys: [...flat.matchAll(/(?:^|,)\s*([a-z_0-9]+)\s*=/g)].map((k) => k[1]!), how: 'update' });
  }
  return out;
}

export function readServer(): { writes: Write[]; tables: Table[] } {
  const writes: Write[] = []; const tables: Table[] = [];
  for (const path of files(join(API, 'src'), /\.ts$/)) {
    const file = relative(join(API, 'src'), path); if (file.startsWith('scripts/')) continue;
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node): void => {
      const line = () => source.getLineAndCharacterOfPosition(n.getStart()).line + 1;
      if (ts.isCallExpression(n)) {
        const name = ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : '';
        if (ONE_TYPE[name] && n.arguments[2]) writes.push({ file, line: line(), table: ONE_TYPE[name], how: 'update', ...keysOf(n.arguments[2]) });
        const how = writerOf(name); const table = how && n.arguments[1] ? text(n.arguments[1]) : null;
        const data = how ? n.arguments[how === 'create' ? 2 : 3] : undefined;
        if (how && table && /^[a-z_]+$/.test(table) && data) writes.push({ file, line: line(), table: `o_${table}`, how, ...keysOf(data) });
      }
      const sql = text(n);
      if (sql !== null) {
        for (const w of sqlWrites(sql)) writes.push({ file, line: line(), open: false, ...w });
        for (const m of sql.matchAll(/create table if not exists ([a-z_][a-z0-9_]*)/gi)) tables.push({ file, name: m[1]! });
      }
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return { writes, tables };
}

/** Every web address that modules and the app itself open, with the page it shows. */
export function readPages(): Page[] {
  const web = join(API, '../web/src'); const pages: Page[] = [];
  for (const path of files(web, /\.tsx$/)) {
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const file = relative(web, path);
    const visit = (n: ts.Node): void => {
      if (ts.isObjectLiteralExpression(n)) {
        const get = (k: string) => n.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === k)?.initializer;
        const p = get('path'); const e = get('element'); const at = p ? text(p) : null;
        if (at !== null && e) pages.push({ file, path: `/${at.replace(/^\//, '')}`, element: /import\('([^']+)'\)[^=]*=> \(\{ default: m\.(\w+)/.exec(e.getText())?.slice(1).join('#') ?? e.getText().replace(/\s+/g, ' ') });
      }
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return pages;
}
