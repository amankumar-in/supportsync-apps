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
    const release = readFileSync(new URL('../../server/release.py', import.meta.url), 'utf8'); expect(release).toContain(`git('show', f'{commit}:web/server/site.conf')`); expect(release).toContain(`'custom_nginx_configuration'`);
  });
});

describe('what a page of the app may load', () => {
  // The policy is built into every page (web/vite.config.ts). It names our own files and our own server, so analytics, advertising and session replay cannot run even when somebody adds them.
  it('names no address but its own, and runs no script written into a page', () => {
    const build = readFileSync(new URL('../../web/vite.config.ts', import.meta.url), 'utf8'); const rules = build.slice(build.indexOf('export const contentPolicy'), build.indexOf('const pagePolicy')); expect(build).toContain('pagePolicy()');
    const lines = Object.fromEntries([...rules.matchAll(/'([a-z]+-[a-z]+|default-src|base-uri)': \[([^\]]*)\]/g)].map((m) => [m[1]!, m[2]!.split(',').map((x) => x.trim().replace(/"/g, ''))]));
    expect(Object.keys(lines).sort()).toEqual(['base-uri', 'connect-src', 'default-src', 'font-src', 'form-action', 'frame-src', 'img-src', 'media-src', 'object-src', 'script-src', 'style-src', 'worker-src']);
    const known = ["'self'", "'none'", "'unsafe-inline'", "'wasm-unsafe-eval'", 'own', 'live', "'data:'", "'blob:'"]; for (const [name, from] of Object.entries(lines)) expect(from.filter((x) => !known.includes(x)), name).toEqual([]);
    expect(lines['script-src']).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8')).not.toMatch(/<script(?![^>]*src=)[^>]*>[^<]|https?:\/\/(?!www\.w3\.org)/);
  });
});
