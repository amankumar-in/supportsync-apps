// The agency's own words on every screen. The build wraps each fixed text that names one of the four nouns in `w` (own-words.vite.ts), so a screen is written with the standard words and shows the agency's.
// Texts stand in constants too, which are read once. So the words are known before the screens load: they are kept in this browser, and a page that started with other words loads once more.
import { withOwnWords, type OwnWords } from './nouns';

const KEY = 'supportsync.words';
const kept = (): string => { try { return sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY) ?? ''; } catch { return ''; } };
const parse = (text: string): OwnWords | null => { try { return text ? (JSON.parse(text) as OwnWords) : null; } catch { return null; } };
const started = kept(); let words: OwnWords | null = parse(started); let settled = false; const seen = new Map<string, string>();

/** A fixed text of the app in the agency's words. */
export function w(text: string): string { if (!words) return text; const hit = seen.get(text); if (hit !== undefined) return hit; const made = withOwnWords(words, text); seen.set(text, made); return made; }

/** Called when the agency is known. True means that the page is loading again to show its words. Later changes wait for the next page load, so that nobody loses what they are typing. */
export function startWords(next: OwnWords | null | undefined): boolean {
  const text = next && (Object.keys(next.nouns).length || Object.keys(next.labels ?? {}).length) ? JSON.stringify(next) : ''; if (settled) { keep(text); return false; } settled = true; if (text === started) return false;
  keep(text); if (kept() === text) { window.location.reload(); return true; } words = parse(text); seen.clear(); return false;
}
function keep(text: string) { try { sessionStorage.setItem(KEY, text); localStorage.setItem(KEY, text); } catch { /* A browser that keeps nothing shows the words from the next screen on. */ } }
