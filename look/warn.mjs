// The hook in Claude Code (.claude/settings.json). It stops a push of pages that have not passed the look check on this computer, before git's own hook does (pre-push.mjs), and a change of the check itself.
// Whoever gets round it gains nothing: GitHub puts no version of a page online without the seal of a pass.
import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { guard, problem, WAY } from './passed.mjs';
let text = ''; for await (const part of process.stdin) text += part;
const { tool_name: tool, tool_input: input = {}, cwd = process.cwd() } = JSON.parse(text);
const stop = (why) => { console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } })); process.exit(0); };
try { guard(process.env.CLAUDE_PROJECT_DIR || cwd); } catch { /* no clone here */ }
if (tool === 'Bash') {
  let at = cwd;
  for (const one of String(input.command ?? '').split(/&&|\|\||[;|\n]/)) {
    const cd = /^\s*\(?\s*cd\s+["']?([^"'\s)]+)/.exec(one); if (cd) at = path.resolve(at, cd[1].replace(/^~/, process.env.HOME ?? '~'));
    const push = /\bgit\b((?:\s+-\S+(?:\s+(?!push\b)\S+)?)*?)\s+push\b(.*)/.exec(one); if (!push) continue; const there = /-C\s+["']?([^"'\s]+)/.exec(push[1]); const repo = there ? path.resolve(at, there[1]) : at;
    if (/--(all|mirror)\b/.test(push[2])) stop(`Push one branch at a time. ${WAY}`); if (/--no-verify\b/.test(push[2])) stop(`A push is never sent past its check. ${WAY}`);
    const git = (...a) => { try { return execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } }; if (!/supportsync-apps/.test(git('remote', '-v'))) continue; const here = git('branch', '--show-current');
    const refs = push[2].trim().split(/\s+/).map((w) => w.replace(/["')]/g, '')).filter((w) => w && !w.startsWith('-') && !/^[&\d]*>/.test(w)).slice(1); if (/\s(-d|--delete)\b/.test(push[2])) continue;
    for (const ref of refs.length ? refs : [here]) { const [from, to] = ref.replace(/^\+/, '').split(':'); if (!from) continue; const change = git('rev-parse', '--verify', '-q', `${from}^{commit}`); const branch = (to ?? (from === 'HEAD' ? here : from)).replace('refs/heads/', ''); const why = problem(repo, change || 'HEAD', branch); if (why) stop(why); }
  }
  if (/\bgh\b.*\bpulls\/\d+\/merge\b/.test(input.command ?? '')) stop(`Nobody merges by hand. ${WAY}`);
} else if (/^(look\/|\.github\/|\.claude\/settings)/.test(String(input.file_path ?? '').replace(`${process.env.CLAUDE_PROJECT_DIR || cwd}/`, ''))) stop('Only the owner of the repository changes the look check and its lock. A page that is refused is made better, not the check.');
