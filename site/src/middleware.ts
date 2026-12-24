import type { MiddlewareHandler } from 'astro';

/** Keeps "Medi-Cal" on one line wherever it stands in the text of a page. Titles, attributes and scripts are left alone. */
export const onRequest: MiddlewareHandler = async (_context, next) => {
  const response = await next();
  if (!response.headers.get('content-type')?.includes('text/html')) return response;
  const html = await response.text();
  const start = html.indexOf('<body');
  const body = html.slice(start).replace(/<(script|style)\b[\s\S]*?<\/\1>|<[^>]*>|Medi-Cal/g, (part) => (part === 'Medi-Cal' ? '<span class="nb">Medi-Cal</span>' : part));
  return new Response(html.slice(0, start) + body, { status: response.status, headers: response.headers });
};
