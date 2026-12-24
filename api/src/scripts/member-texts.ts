// Reads every text for members out of the code, in English and Spanish, into one catalog: src/modules/languages/texts.json (npm run texts). The words stay beside the screen or message that says them;
// the catalog is what a translator reads and what the console shows. A test compares it with the code, so a changed text that is not in the catalog stops the build. Precedent: FormatJS (messages in the code, extracted).
// Shapes that count: { en: …, es: … }, language === 'es' ? … : …, if (language === 'es') return …; return …, say('…', '…'), a name beside its name_es, in_spanish or es, two words side by side in the files of TUPLES,
// and the table of sentences in SENTENCES. A code (en-US, english) is no text.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { CRITICAL_KEYS, CRITICAL_WORDS, NOT_MEMBERS, partOf, SENTENCES, TUPLES, type Part } from '../modules/languages/parts.js';

export interface Text { key: string; part: Part; en: string; es: string; critical?: true; file: string }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'); const TARGET = path.join(ROOT, 'api/src/modules/languages/texts.json');

const open = (n: ts.Expression): ts.Expression => (ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) ? open(n.expression) : n);
const nameOf = (p: ts.ObjectLiteralElementLike): string => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name) || ts.isNumericLiteral(p.name)) ? p.name.text : '');
const CODE = /^(e[ns](-US)?|english|spanish|English|Spanish|EN|ES)$/;
const letters = (s: string) => /\p{L}{2,}/u.test(s.replace(/\{[^}]*\}/g, ''));

class Reader {
  /** The constants that were read as a part of a pair, so that their words are not looked for again. */
  read: ts.Node[] = [];
  consts = new Map<string, ts.Expression>(); constructor(readonly sf: ts.SourceFile) { const v = (n: ts.Node) => { if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && !this.consts.has(n.name.text)) this.consts.set(n.name.text, n.initializer); ts.forEachChild(n, v); }; v(sf); }
  /** What stands behind a name in this file, when it is fixed there. */
  behind(n: ts.Expression, deep = 0): ts.Expression | null {
    const e = open(n); if (deep > 6) return null;
    if (ts.isIdentifier(e)) { const c = this.consts.get(e.text); if (c) this.read.push(c); return c ? this.behind(c, deep + 1) ?? open(c) : null; }
    if (ts.isPropertyAccessExpression(e)) { const o = this.behind(e.expression, deep + 1); const p = o && ts.isObjectLiteralExpression(o) ? o.properties.find((x) => nameOf(x) === e.name.text) : null; return p && ts.isPropertyAssignment(p) ? this.behind(p.initializer, deep + 1) ?? open(p.initializer) : null; }
    return null;
  }
  /** The language being read: of words that depend on the language only its own half counts. */
  tongue: 'en' | 'es' | null = null;
  half(e: ts.ConditionalExpression): ts.Expression | null { const c = e.condition.getText(this.sf); return !this.tongue ? null : ISES.test(c) && !/!==/.test(c) ? (this.tongue === 'es' ? e.whenTrue : e.whenFalse) : ISEN.test(c) ? (this.tongue === 'en' ? e.whenTrue : e.whenFalse) : null; }
  gap(n: ts.Expression): string { const words = n.getText(this.sf).match(/[A-Za-z_]\w*/g) ?? ['…']; return `{${words.filter((w) => !/^(String|formatDate|formatMoney|undefined|null|lang|es|en)$/.test(w)).at(-1) ?? '…'}}`; }
  /** A text as a reader sees it: a gap is {name}, and words that depend on something stand side by side with a stroke. */
  words(n: ts.Expression, deep = 0): string {
    const e = open(n); if (deep > 8) return '';
    if (ts.isStringLiteralLike(e)) return e.text; if (ts.isNumericLiteral(e)) return e.text;
    if (ts.isTemplateExpression(e)) return e.head.text + e.templateSpans.map((s) => this.inside(s.expression, deep + 1) + s.literal.text).join('');
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) return this.inside(e.left, deep + 1) + this.inside(e.right, deep + 1);
    if (ts.isConditionalExpression(e)) { const half = this.half(e); if (half) return this.words(half, deep + 1); const both = [this.words(e.whenTrue, deep + 1), this.words(e.whenFalse, deep + 1)].filter(Boolean); return [...new Set(both)].join(' / '); }
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) { if (!ts.isBlock(e.body)) return this.words(e.body, deep + 1); const out: string[] = []; const v = (x: ts.Node) => { if (ts.isReturnStatement(x) && x.expression) out.push(this.words(x.expression, deep + 1)); else ts.forEachChild(x, v); }; v(e.body); return out.filter(Boolean).join(' / '); }
    if (ts.isArrayLiteralExpression(e)) return e.elements.map((x) => this.words(x, deep + 1)).filter(Boolean).join(' / ');
    if (ts.isCallExpression(e)) { const own = ts.isIdentifier(e.expression) ? this.behind(e.expression) : null; const given = e.arguments.map((a) => this.words(a, deep + 1)).filter(letters).join(' / '); if (own && ts.isArrowFunction(own) && own.parameters.length === 1 && given) { const p = own.parameters[0]!.name.getText(this.sf); return this.words(own, deep + 1).replace(`{${p}}`, given); } return given; }
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) { const b = this.behind(e); return b && !ts.isObjectLiteralExpression(b) ? this.words(b, deep + 1) : ''; }
    return '';
  }
  inside(n: ts.Expression, deep: number): string { const e = open(n); const half = ts.isConditionalExpression(e) ? this.half(e) : null; if (half) return this.inside(half, deep + 1); const w = this.words(e, deep); if (ts.isConditionalExpression(e)) { const a = this.words(e.whenTrue, deep), b = this.words(e.whenFalse, deep); return letters(a) || letters(b) ? `(${a || '–'} / ${b || '–'})` : this.gap(e.condition); } if (ts.isCallExpression(e) && !letters(w)) return this.gap(e); if (ts.isIdentifier(e) && !letters(w)) return this.gap(e); return w || this.gap(e); }
  /** The two halves of a pair, taken apart as far as they go together. */
  pairs(key: string, en: ts.Expression, es: ts.Expression): Array<{ key: string; en: string; es: string }> {
    const a = this.behind(en) ?? open(en), b = this.behind(es) ?? open(es);
    if (ts.isObjectLiteralExpression(a) && ts.isObjectLiteralExpression(b)) return a.properties.flatMap((p) => { const k = nameOf(p); const q = b.properties.find((x) => nameOf(x) === k); const of = (x?: ts.ObjectLiteralElementLike): ts.Expression | null => (x && ts.isPropertyAssignment(x) ? x.initializer : x && ts.isShorthandPropertyAssignment(x) ? x.name : null); const l = of(p), r = of(q); return l ? (r ? this.pairs(`${key}.${k}`, l, r) : [{ key: `${key}.${k}`, en: this.words(l), es: '' }].filter((x) => letters(x.en))) : []; });
    if (ts.isConditionalExpression(a) && ts.isConditionalExpression(b) && a.condition.getText(this.sf) === b.condition.getText(this.sf)) return [...this.pairs(key, a.whenTrue, b.whenTrue), ...this.pairs(key, a.whenFalse, b.whenFalse)];
    const read = (tongue: 'en' | 'es', n: ts.Expression) => { this.tongue = tongue; try { return this.words(n).trim(); } finally { this.tongue = null; } };
    // A setting that asks staff for the Spanish of something is no text for members.
    const said = { key, en: read('en', a), es: read('es', b) }; if (/ in Spanish\b|no Spanish version/.test(said.es)) return []; return CODE.test(said.es) || CODE.test(said.en) || /^(and|or)$/.test(said.en) || said.en === said.es || !(letters(said.en) || letters(said.es)) ? [] : [said];
  }
  /** Where something stands: the names of the constants, functions and fields around it. */
  place(n: ts.Node): string { const out: string[] = []; for (let p = n.parent; p; p = p.parent) { if ((ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)) && p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))) out.unshift(p.name.text.slice(0, 40)); } return out.filter((x, i) => x !== out[i - 1]).slice(-2).join('.'); }
}
const ISES = /===? '(es|spanish)'|\b(spanish|isSpanish|es|inSpanish)\b(?!['.:])/; const ISEN = /===? '(en|english)'/;

export function filesOf(root = ROOT): string[] {
  const out: string[] = []; const walk = (d: string) => { for (const f of readdirSync(path.join(root, d), { withFileTypes: true })) { const p = `${d}/${f.name}`; if (f.isDirectory()) walk(p); else if (/\.tsx?$/.test(f.name) && !f.name.endsWith('.d.ts')) out.push(p); } }; walk('api/src'); walk('web/src'); return out.sort();
}
type Found = { key: string; en: string; es: string; at: [number, number] };
export function readTexts(file: string, source: string, seen?: Array<[number, number]>): Found[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS); const r = new Reader(sf); const out: Array<{ key: string; en: string; es: string; at: [number, number] }> = []; const at = (n: ts.Node): [number, number] => [n.getStart(sf), n.getEnd()];
  const add = (n: ts.Node, found: Array<{ key: string; en: string; es: string }>) => { if (found.length) { out.push(...found.map((f) => ({ ...f, at: at(n) }))); } return found.length > 0; };
  const visit = (n: ts.Node): void => {
    if (ts.isObjectLiteralExpression(n)) {
      const of = (k: string): ts.Expression | null => { const p = n.properties.find((x) => nameOf(x) === k); return p && ts.isPropertyAssignment(p) ? p.initializer : p && ts.isShorthandPropertyAssignment(p) ? p.name : null; }; const en = of('en') ?? of('english'), es = of('es') ?? of('spanish');
      if (en && es && add(n, r.pairs(r.place(n), en, es))) return;
      if (SENTENCES.has(file) && ts.isVariableDeclaration(n.parent) && n.parent.name.getText(sf) === 'ES') { add(n, n.properties.flatMap((p) => (ts.isPropertyAssignment(p) ? [{ key: '', en: nameOf(p), es: r.words(p.initializer) }] : []))); return; }
      // A Spanish text beside its English one, in the same record: name and name_es, title and in_spanish.title, body and es.
      for (const p of n.properties) { if (!ts.isPropertyAssignment(p)) continue; const k = nameOf(p); const base = k.endsWith('_es') ? of(k.slice(0, -3)) : k === 'es' ? of('body') ?? of('text') ?? of('title') : null; const beside = base ? r.pairs(`${r.place(p)}`, base, p.initializer) : (k === 'in_spanish' || k === 'spanish') && ts.isObjectLiteralExpression(open(p.initializer)) ? r.pairs(r.place(p), n, p.initializer).filter((x) => x.es) : []; if (beside.length) add(p, beside); }
    }
    if (ts.isIfStatement(n) && ISES.test(n.expression.getText(sf)) && !/!==?|\!/.test(n.expression.getText(sf))) {
      const back = (x: ts.Statement | undefined): ts.Expression | null => (!x ? null : ts.isReturnStatement(x) ? x.expression ?? null : ts.isBlock(x) && x.statements.length === 1 ? back(x.statements[0]) : null); const s = back(n.thenStatement); const list = ts.isBlock(n.parent) ? n.parent.statements : null; const e = back(n.elseStatement) ?? back(list?.[list.indexOf(n) + 1]); if (s && e && add(n, r.pairs(r.place(n), e, s))) return;
    }
    if (ts.isCallExpression(n) && n.arguments.length === 2 && /^(say|words|both)$/.test(n.expression.getText(sf)) && n.arguments.every((x) => letters(r.words(x))) && add(n, r.pairs(r.place(n), n.arguments[0]!, n.arguments[1]!))) return;
    if (TUPLES.has(file) && ts.isArrayLiteralExpression(n) && (n.elements.length === 2 || n.elements.length === 3) && n.elements.every((x) => ts.isStringLiteralLike(x) || ts.isTemplateExpression(x)) && /^[¿¡]*[A-ZÁ-Ú]/.test(r.words(n.elements.at(-1)!)) && add(n, r.pairs(r.place(n), n.elements.at(-2)!, n.elements.at(-1)!))) return;
    if (SENTENCES.has(file) && ts.isArrayLiteralExpression(n) && n.elements.length === 2 && ts.isRegularExpressionLiteral(n.elements[0]!)) { let i = 0; add(n, [{ key: '', en: n.elements[0].text.replace(/^\/\^|\$?\/\w*$/g, '').replace(/\(\?:([^)]*)\)/g, '$1').replace(/\((?!\?)[^)]*\)/g, () => `{${(i += 1)}}`).replace(/\\(.)/g, '$1').replace(/^\.\+/, '{1}'), es: r.words(n.elements[1]!) }]); return; }
    if (ts.isConditionalExpression(n)) { const c = n.condition.getText(sf); const es = ISES.test(c) && !/!==? '(es|spanish)'/.test(c); if (es || ISEN.test(c)) { const [e, s] = es ? [n.whenFalse, n.whenTrue] : [n.whenTrue, n.whenFalse]; const found = r.pairs(r.place(n), e, s).filter((p) => p.en && p.es); if (add(n, found)) return; } }
    ts.forEachChild(n, visit);
  }; visit(sf); seen?.push(...out.map((o) => o.at), ...r.read.map(at)); return out;
}
/** Words that are plainly Spanish and stand in no pair: a text the catalog would miss. */
export function strayTexts(file: string, source: string): string[] {
  const known: Array<[number, number]> = []; readTexts(file, source, known); const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS); const out: string[] = [];
  const v = (n: ts.Node) => { if (known.some(([a, b]) => n.getStart(sf) >= a && n.getEnd() <= b)) return; if ((ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) || ts.isJsxText(n)) && /[ñ¿¡]|\b(usted|su|para|llame|llámenos|cita|gracias)\b/i.test(n.text) && /\p{L}{3,} \p{L}{2,}/u.test(n.text) && /[áéíóúñ¿¡]|\b(el|la|de|con|por|una?)\b/i.test(n.text)) out.push(n.text.trim().slice(0, 90)); ts.forEachChild(n, v); }; v(sf); return out;
}
const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\{[^}]*\}/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 6).join('_') || 'text';

export function collect(root = ROOT): { texts: Text[]; nowhere: string[] } {
  const texts: Text[] = []; const nowhere: string[] = []; const used = new Set<string>();
  for (const file of filesOf(root)) {
    if (NOT_MEMBERS.has(file)) continue; const source = readFileSync(path.join(root, file), 'utf8'); if (!/\bes\b|spanish/i.test(source)) continue; const found = readTexts(file, source); if (!found.length) continue;
    const home = file.replace(/^(api|web)\/src\/(modules\/)?/, '').replace(/\.tsx?$/, '').replace(/\//g, '.'); let missed = false;
    for (const f of found) {
      const part = partOf(file, f.key); if (!part) { missed = true; continue; } const named = f.key && file.includes('portal/strings') ? `site${f.key.replace(/^STRINGS/, '')}` : `${home}${f.key ? `.${f.key}` : ''}`; let key = f.key && /\.\w+$/.test(f.key) && !used.has(named) && !/[ ']/.test(f.key) ? named : `${named}.${slug(f.en || f.es)}`;
      if (used.has(key)) { const same = texts.find((t) => t.key === key); if (same && same.en === f.en && same.es === f.es) continue; let i = 2; while (used.has(`${key}_${i}`)) i += 1; key = `${key}_${i}`; } used.add(key);
      texts.push({ key, part, en: f.en, es: f.es, ...(CRITICAL_KEYS.test(key) || CRITICAL_WORDS.test(f.en) ? { critical: true as const } : {}), file });
    }
    if (missed) nowhere.push(file);
  }
  return { texts: texts.sort((a, b) => (a.part < b.part ? -1 : a.part > b.part ? 1 : 0)), nowhere };
}
/** Pages of the web app that a member, a helper or a signer sees. Their words stand in both languages, so none is typed where it is shown. */
export const MEMBER_PAGES = /^web\/src\/(portal\/(?!staff\/)|modules\/(calendar|documents|billing|messaging|resources|visits)\/public\/|modules\/documents\/sign\/PublicSignPage|modules\/visits\/JoinPage|modules\/clinical\/forms\/PublicFormPage|modules\/accessibility\/|pages\/PublicLeadFormPage)/;
/** Words typed straight into a page: between tags, or in a title, label, placeholder or page title. */
export function typedTexts(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const out: string[] = []; const wordy = (t: string) => /[A-Za-zÁ-ú]{2,}/.test(t) && !/^(SupportSync|English|Español|EN|ES|PDF|px|MM|DD|YYYY|MM\/DD\/YYYY)$/.test(t.trim());
  const visit = (n: ts.Node) => {
    if (ts.isJsxText(n) && wordy(n.text)) out.push(n.text.trim());
    if (ts.isJsxAttribute(n) && /^(title|label|placeholder|aria-label|alt|description|subTitle|okText|cancelText)$/.test(n.name.getText(sf)) && n.initializer && ts.isStringLiteral(n.initializer) && wordy(n.initializer.text)) out.push(n.initializer.text);
    if (ts.isCallExpression(n) && /^(setPageTitle|message\.\w+)$/.test(n.expression.getText(sf)) && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) && wordy(n.arguments[0].text)) out.push(n.arguments[0].text);
    ts.forEachChild(n, visit);
  }; visit(sf); return out;
}
export const typedInPages = (root = ROOT): string[] => filesOf(root).filter((f) => MEMBER_PAGES.test(f)).flatMap((f) => typedTexts(f, readFileSync(path.join(root, f), 'utf8')).map((t) => `${f}: ${t}`));
export const written = (texts: Text[]) => `[\n${texts.map((t) => ` ${JSON.stringify(t)}`).join(',\n')}\n]\n`;
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { texts, nowhere } = collect(); if (nowhere.length) { console.error(`These files hold Spanish and belong to no part in modules/languages/parts.ts:\n${nowhere.join('\n')}`); process.exit(1); }
  writeFileSync(TARGET, written(texts)); console.log(`${texts.length} texts for members, ${texts.filter((t) => !t.es).length} without Spanish`);
}
