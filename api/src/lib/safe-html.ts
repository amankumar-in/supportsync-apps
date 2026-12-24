// Formatted text of staff, kept as the same small set of HTML that the web app shows (web/src/lib/richtext.tsx). Everything else is taken out before it is saved,
// so that no other reader (an export, an email, an app of another company) gets a script or a style.
const KEPT = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'br', 'p', 'div', 'ul', 'ol', 'li', 'a', 'blockquote', 'h3', 'h4']);
const GONE = /<(script|style|iframe|object|embed|template|noscript|svg|math|head|title)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
const attr = (s: string) => s.replace(/&(?!(?:[a-z]+|#\d+);)/gi, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function safeHtml(html: string): string {
  return html.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(GONE, '').replace(/<(\/?)([a-z][a-z0-9]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>|</gi, (whole, close: string | undefined, name: string | undefined, rest: string | undefined) => {
    if (!name) return '&lt;'; const tag = name.toLowerCase() === 'strike' ? 's' : name.toLowerCase(); if (!KEPT.has(tag)) return ''; if (close) return tag === 'br' ? '' : `</${tag}>`; if (tag !== 'a') return `<${tag}>`;
    const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(rest ?? ''); const href = (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim(); return /^(https?:|mailto:|tel:)/i.test(href) ? `<a href="${attr(href)}">` : '<a>';
  });
}
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" };
/** The words alone, with a line for each paragraph and point: for files, letters, search and the assistant. */
export const htmlWords = (html: string): string => safeHtml(html).replace(/<li>/g, '- ').replace(/<br>|<\/(?:p|div|li|h3|h4|blockquote)>/g, '\n').replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, n: string) => NAMED[n]!).replace(/\n{3,}/g, '\n\n').trim();
