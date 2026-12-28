// Git asks this before every push of this clone and all its worktrees, whoever pushes and from whichever program (check.mjs puts it in place). See passed.mjs.
import { problem } from './passed.mjs';
let text = ''; for await (const part of process.stdin) text += part;
for (const line of text.split('\n').filter(Boolean)) {
  const [, change, to] = line.split(' '); if (/^0+$/.test(change) || !to.startsWith('refs/heads/')) continue;
  const why = problem(process.cwd(), change, to.replace('refs/heads/', '')); if (why) { console.error(`\nNot pushed. ${why}\n`); process.exit(1); }
}
