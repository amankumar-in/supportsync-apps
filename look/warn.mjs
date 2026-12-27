// The early warning in Claude Code (.claude/settings.json): says at once what GitHub would refuse a moment later. The lock itself is on GitHub; whoever skips this gains nothing.
let text = ''; for await (const part of process.stdin) text += part;
const { tool_name: tool, tool_input: input = {}, cwd = '' } = JSON.parse(text); const { execFileSync } = await import('node:child_process');
const stop = (why) => { console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } })); process.exit(0); };
const WAY = 'Push your own branch and open a pull request to main that is no draft. Then start the check with its number (the command stands in look/README.md). The look check photographs the pages itself, shows them to somebody who does not know the project beside real apps, and puts the change online by itself when they look good. A change nobody can see goes online at once. Its answer stands under the pull request. See look/README.md.';
if (tool === 'Bash') {
  for (const one of String(input.command ?? '').split(/&&|\|\||[;|\n]/)) {
    const push = /\bgit\b(?:\s+-\S+(?:\s+\S+)?)*?\s+push\b(.*)/.exec(one); if (!push) continue; const words = push[1].trim().split(/\s+/).filter((w) => w && !w.startsWith('-')); let to = words.slice(1).map((w) => w.replace(/^\+/, '').split(':').pop().replace('refs/heads/', '').replace(/["']/g, ''));
    if (!to.length || to.includes('HEAD')) { try { to.push(execFileSync('git', ['branch', '--show-current'], { cwd: cwd || undefined, encoding: 'utf8' }).trim()); } catch { /* not in the repository */ } }
    if (to.some((t) => t === 'main' || t === 'look-record') || /--(all|mirror)\b/.test(push[1])) stop(`main takes no push. ${WAY}`);
  }
  if (/\bgh\b.*\bpulls\/\d+\/merge\b/.test(input.command ?? '')) stop(`Nobody merges by hand. ${WAY}`);
} else if (/^(look\/|\.github\/|\.claude\/settings)/.test(String(input.file_path ?? '').replace(`${process.env.CLAUDE_PROJECT_DIR || cwd}/`, ''))) stop('Only the owner of the repository changes the look check and its lock. A page that is refused is made better, not the check.');
