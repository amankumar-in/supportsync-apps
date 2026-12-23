// Formatted email: what is written goes out as the same words with and without formatting, and what arrives is read without letting anything in.
import { describe, expect, it } from 'vitest';
import { cleanDoc, docText, emailHtml, isFormatted, readEmailHtml, safeHref, splitQuoted, textDoc } from '../../src/modules/messaging/rich-text.js';

const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const t = (text: string, ...marks: unknown[]) => ({ type: 'text', text, ...(marks.length ? { marks } : {}) });

describe('what staff write', () => {
  const doc = cleanDoc({ type: 'doc', content: [
    p(t('Hello '), t('Lee', { type: 'bold' })), { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('First'))] }, { type: 'listItem', content: [p(t('Second')), { type: 'orderedList', content: [{ type: 'listItem', content: [p(t('Inner'))] }] }] }] },
    p(t('Our site', { type: 'link', attrs: { href: 'https://example.org/a?b=1&c=2' } }), t(' and '), t('bad', { type: 'link', attrs: { href: 'javascript:alert(1)' } })), { type: 'iframe', attrs: { src: 'https://example.org' } },
  ] })!;
  it('keeps known parts and drops the rest', () => {
    expect(JSON.stringify(doc)).not.toMatch(/iframe|javascript/);
    expect(docText(doc)).toBe('Hello Lee\n\n- First\n- Second\n  1. Inner\n\nOur site (https://example.org/a?b=1&c=2) and bad');
    expect(isFormatted(doc)).toBe(true); expect(isFormatted(textDoc('Hello\nthere'))).toBe(false);
  });
  it('writes the same words as HTML, escaped', () => {
    const out = emailHtml(cleanDoc({ type: 'doc', content: [p(t('<b>5 & 6</b>', { type: 'italic' }))] })!, textDoc('Avery\nCare manager'), 'Harbor <Care>');
    expect(out).toContain('<em>&#60;b&#62;5 &#38; 6&#60;/b&#62;</em>'); expect(out).toContain('Avery<br>Care manager'); expect(out).not.toContain('<Care>');
  });
  it('refuses nothing but words as an empty document', () => { expect(cleanDoc({ type: 'doc', content: [{ type: 'paragraph' }] })).toBeNull(); expect(cleanDoc('<p>x</p>')).toBeNull(); });
  it('allows only addresses that open a page, mail or phone', () => {
    expect(safeHref('mailto:a@example.org')).toBe('mailto:a@example.org');
    for (const bad of ['java\nscript:alert(1)', 'data:text/html,x', '/relative', '', null, 'vbscript:x']) expect(safeHref(bad), String(bad)).toBeNull();
  });
});

describe('what arrives', () => {
  it('reads formatting, lists and links and never scripts, styles or pictures', () => {
    const r = readEmailHtml('<html><head><style>p{color:red}</style></head><body><p onclick="x()">Hi <b>team</b>,<br>two lines &amp; more</p><script>alert(1)</script><ul><li>One<li>Two <i>it</i></ul><img src="https://t.example/x.png" width="1" height="1"><img src="https://t.example/logo.png"><a href="https://real.example/login">www.bank.example</a></body></html>');
    expect(docText(r.doc!)).toBe('Hi team,\ntwo lines & more\n\n- One\n- Two it\n\nwww.bank.example (https://real.example/login)');
    expect(r.images).toBe(1); expect(r.links).toEqual([{ text: 'www.bank.example', href: 'https://real.example/login' }]);
  });
  it('folds the earlier messages away', () => {
    const r = readEmailHtml('<div>Yes, Tuesday works.</div><div class="gmail_quote"><div>On Mon, someone wrote:</div><blockquote>Can we meet?</blockquote></div>');
    expect(docText(r.doc!)).toBe('Yes, Tuesday works.'); expect(docText(r.quoted!)).toContain('Can we meet?');
  });
  it('shows a message that is only a quote', () => { const r = readEmailHtml('<div class="gmail_quote"><p>Forwarded words</p></div>'); expect(docText(r.doc!)).toBe('Forwarded words'); });
  it('survives broken and hostile HTML', () => {
    for (const bad of ['<', '<p', '</div></div>', '<a href="x', '<b>'.repeat(3000) + 'x', '<ul>'.repeat(500) + '<li>x', '&#xFFFFFFF; &#55296;', '<!-- open']) expect(() => readEmailHtml(bad)).not.toThrow();
  });
  it('splits plain text, also in Spanish and when the line wraps', () => {
    expect(splitQuoted('Gracias\n\nEl lun, 14 dic 2026, Harbor escribió:\n> Hola')).toEqual({ text: 'Gracias', quoted: 'El lun, 14 dic 2026, Harbor escribió:\n> Hola' });
    expect(splitQuoted('OK\n\nOn Mon, Dec 14, 2026 at 9:00 AM Harbor Care\n<care@example.test> wrote:\n> Hi').text).toBe('OK');
    expect(splitQuoted('On Monday we met.\nAll fine.')).toEqual({ text: 'On Monday we met.\nAll fine.', quoted: null });
  });
});
