// The signed copy of a document is the same, byte for byte, however often it is opened. Everyone is fictional.
import { describe, expect, it } from 'vitest';
import { fingerprint, isIntact, signedText, type DocNode } from '../../src/modules/documents/signed-doc.js';

const p = (...content: DocNode[]): DocNode => ({ type: 'paragraph', content }); const t = (text: string, ...marks: Array<{ type: string; attrs?: Record<string, unknown> }>): DocNode => ({ type: 'text', text, ...(marks.length ? { marks } : {}) });
const doc = (...content: DocNode[]): DocNode => ({ type: 'doc', content });
describe('the signed copy', () => {
  it('has one spelling: order of keys, unset values and letters written two ways make no difference', () => {
    const a = signedText(doc({ type: 'heading', attrs: { level: 2, lang: null }, content: [t('Plan de cuidado')] }, p(t('José', { type: 'bold' }, { type: 'italic' }))));
    const b = signedText({ content: [{ content: [{ text: 'Plan de cuidado', type: 'text' }], type: 'heading', attrs: { level: 2 } }, { type: 'paragraph', content: [t('Jose\u0301', { type: 'italic' }, { type: 'bold' })] }], type: 'doc' });
    expect(a).toBe(b); expect(signedText(JSON.parse(a) as DocNode)).toBe(a); expect(isIntact(a, fingerprint(b))).toBe(true);
  });
  it('leaves comments out and joins the words they split', () => {
    expect(signedText(doc(p(t('Keep A1C '), t('below 8.0%', { type: 'comment', attrs: { id: 'c1' } }), t(' by March.'))))).toBe(signedText(doc(p(t('Keep A1C below 8.0% by March.')))));
  });
  it('refuses open suggestions and anything it does not know, and notices one changed letter', () => {
    expect(() => signedText(doc(p(t('new', { type: 'insertion', attrs: { id: 'a' } }))))).toThrow('Accept or reject every suggestion'); expect(() => signedText(doc({ type: 'image' }))).toThrow('The document contains content that can’t be signed (image)'); expect(() => signedText(p(t('x')))).toThrow('not a document');
    const kept = signedText(doc(p(t('Take 5 mg.')))); expect(isIntact(kept.replace('5 mg', '50 mg'), fingerprint(kept))).toBe(false);
  });
});
