// Which pages another website may show inside itself: only the booking page, the lead form and the web form that an agency places on its own website. A signing page inside a foreign page
// could be covered with something else, and a person would sign what they did not see.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const conf = readFileSync(new URL('../../web/server/site.conf', import.meta.url), 'utf8');
const block = conf.slice(conf.indexOf('map $request_uri $framed_by {'), conf.indexOf('}', conf.indexOf('"*"', conf.lastIndexOf('/web-form/'))));
const open = [...block.matchAll(/"~(\^[^"]+)" "\*";/g)].map((m) => new RegExp(m[1]!));
const anywhere = (address: string) => open.some((r) => r.test(address));

describe('pages inside other websites', () => {
  it('lets every website show the booking page and the forms an agency embeds, and nothing else', () => {
    const app = readFileSync(new URL('../../web/src/App.tsx', import.meta.url), 'utf8');
    const pages = [...app.matchAll(/<Route path="(\/[^"*]*)"/g)].map((m) => m[1]!); expect(pages.length).toBeGreaterThan(20);
    expect(pages.filter((p) => anywhere(p.replace(/:[a-zA-Z]+/g, 'zz')))).toEqual(['/f/:token', '/book/:agency/:slug', '/web-form/:token']);
    expect(open).toHaveLength(3); expect(block).toContain(`default "'self'"`);
    // Every address that a "copy this code" button puts in a frame is one of them.
    const forms = readFileSync(new URL('../../web/src/modules/crm/forms.ts', import.meta.url), 'utf8'); expect(forms).toContain('`${location.origin}/f/${token}`'); expect(anywhere('/f/abc')).toBe(true);
    for (const a of ['/book/zz/yy?embed=1', '/f/abc?utm_source=x', '/f/abc?x=1', '/f/abc/', '/web-form/abc']) expect(anywhere(a), a).toBe(true);
    for (const a of ['/sign/abc', '/sign/abc?next=/f/abc', '/x/f/abc', '/f/abc/more', '/form/abc', '/form/abc.1', '/f/abc/more', '/feedback/abc', '/', '/sign-in', '/visit/room']) expect(anywhere(a), a).toBe(false);
  });
  it('sends the rule with the page that every address gets', () => {
    const shell = conf.slice(conf.indexOf('location = /index.html'), conf.indexOf('location = /messaging-sw.js'));
    for (const line of ['frame-ancestors $framed_by', 'X-Frame-Options $frame_options', 'nosniff', 'strict-origin-when-cross-origin']) expect(shell).toContain(line);
    expect(conf).toMatch(/location \/ \{ try_files \$uri \/index\.html; \}/);
    // The release takes this file along, so the server never keeps an older one.
    expect(readFileSync(new URL('../../e2e/ship.sh', import.meta.url), 'utf8')).toContain('base64 < web/server/site.conf');
  });
});
