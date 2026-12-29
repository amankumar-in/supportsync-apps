// What a notice about AI writing says on the screen: whose it is. The stored notice names nobody (it may leave the app); the server adds the name for
// this reader, and “Names as initials” cuts it as everywhere else.
import { initialsOf } from './privacy';

export interface AiNotice { kind: string; title: string; member?: string }

export function noticeTitle(n: AiNotice, privacy: boolean): string {
  if (!n.member || !n.kind.startsWith('ai_')) return n.title;
  const who = privacy ? initialsOf(n.member) : n.member;
  if (n.kind === 'ai_failed') return `${who}’s care plan could not be finished`;
  return n.title.endsWith('nothing to suggest') ? `${who}’s care plan: nothing to suggest` : `${who}’s care plan is ready to review`;
}
