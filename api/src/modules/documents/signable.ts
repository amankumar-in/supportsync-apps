// The one set of rules for what a signable document must carry, used by the template screen, the consent forms and the request
// itself (FORM-188 to FORM-191; Civil Code 56.11 for releases). No database here.

export interface Signable {
  title?: string | null; body?: string | null; file?: boolean; summary?: string | null; what_it_means?: string | null; check_question?: string | null; check_options?: unknown; check_answer?: string | null;
  font_size?: number | null; release?: boolean; questions?: Array<{ consent_type?: string | null }> | null;
}
export function signableMissing(t: Signable): string[] {
  const options = Array.isArray(t.check_options) ? t.check_options.map(String).filter((o) => o.trim()) : [];
  return [
    !t.title?.trim() && 'Title', !t.body?.trim() && !t.file && 'Text or file', !t.summary?.trim() && 'Summary', !t.what_it_means?.trim() && 'Signing meaning',
    !t.check_question?.trim() && 'Comprehension question', (options.length < 2 || !options.includes(String(t.check_answer ?? ''))) && 'Correct answer', !t.font_size && 'Font size',
  ].filter((x): x is string => Boolean(x));
}
/** A release of information must be readable (14 point) and ask for nothing else (the date is placed by every request). */
export function releaseProblem(t: Signable): string | null {
  if (!t.release) return null;
  if ((t.font_size ?? 0) < 14) return 'A release of information needs a font size of at least 14.';
  if ((t.questions ?? []).some((q) => q.consent_type && q.consent_type !== 'release_of_information')) return 'A release of information cannot ask for any other permission. Put that in its own form.';
  return null;
}
/** Where each missing part stands on the template page, so that it can be marked there. */
export function signableFields(t: Signable): Array<{ path: string; message: string }> {
  const answers = Array.isArray(t.check_options) ? t.check_options.map(String).filter((o) => o.trim()) : [];
  const at: Record<string, [string, string]> = {
    Title: ['name', 'Name is required.'], 'Text or file': ['body', 'Text is required.'], Summary: ['summary', 'Summary for the signer is required.'], 'Signing meaning': ['what_it_means', 'Signing meaning is required.'],
    'Comprehension question': ['check_question', 'Comprehension question is required.'], 'Correct answer': answers.length < 2 ? ['check_options', 'Add at least two answers.'] : ['check_answer', 'Correct answer is required.'], 'Font size': ['font_size', 'Font size is required.'],
  };
  const out = signableMissing(t).map((name) => ({ path: at[name]![0], message: at[name]![1] }));
  return !out.length && releaseProblem(t) && (t.font_size ?? 0) < 14 ? [{ path: 'font_size', message: 'At least 14 for a release of information.' }] : out;
}
export function signableProblem(t: Signable): string | null {
  const missing = signableMissing(t);
  return missing.length ? `Add ${missing.join(', ')} before this document can be signed.` : releaseProblem(t);
}
