#!/usr/bin/env bash
# The steps of .github/workflows/look.yml that work with git. Always run from main's own copy of this file, never from the change's.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null; git config user.name SupportSync; git config user.email contact@supportsync.co; git config core.hooksPath /dev/null
ssh=$(git config core.sshCommand || true); if [ -n "$ssh" ]; then export GIT_SSH_COMMAND="$ssh"; fi # the copy of the record needs the same key
say() { echo "$*" | tee -a "${ANSWER:-/dev/null}"; }
# What only the owner changes: the lock itself, and what decides which code goes online.
LOCKED='^(look/|\.github/|\.claude/settings)'

case "$1" in
  plan) # <commit on main> <commit of the change>: joins them and says whether pages have to be looked at
    git checkout -q --detach "$2"; git merge -q --no-edit "$3" 2>/dev/null || { say "**This change and main touch the same lines.** Join main into the branch and push it again."; exit 1; }
    if git diff --name-only "$2" HEAD | grep -E "$LOCKED"; then say "**This change touches the look check itself (look/, .github/ or the hooks).** Only the owner of the repository changes these, by hand. Take those files out of the branch."; exit 1; fi
    if git diff -U0 "$2" HEAD -- render.yaml | grep -E '^[+-] *(- )?(branch|repo|rootDir|autoDeploy|autoDeployTrigger|buildCommand|staticPublishPath|image|type|name) *:'; then say "**This change alters which code goes online (render.yaml).** Only the owner of the repository changes that, by hand."; exit 1; fi
    if git diff --quiet "$2" HEAD -- web; then echo "visible=false"; else echo "visible=true"; fi >> "$GITHUB_OUTPUT" ;;
  open) # <commit on main that was looked at> <commit of the change> <title>: puts exactly what was looked at online
    for i in 1 2 3 4 5; do
      git fetch -q origin main; now=$(git rev-parse FETCH_HEAD)
      # Pages that went online meanwhile were not in the pictures: everything is looked at again.
      if [ "${VISIBLE:-true}" = true ] && [ "$now" != "$2" ] && ! git diff --quiet "$2" "$now" -- web look; then echo again; exit 0; fi
      git checkout -q --detach "$now"; git merge -q -m "Join: $4" "$3" || { say "**Main moved, and this change now touches the same lines.** Join main into the branch and push it again."; exit 1; }
      bash "$RUNNER_TEMP/lock/look/gate.sh" record "$(git rev-parse HEAD)" >&2
      git push -q origin HEAD:refs/heads/main && { echo online; exit 0; }; sleep 3
    done; exit 1 ;;
  record) # [commit]: keeps what was said, and the commit that may stand on main
    for i in 1 2 3 4 5; do
      rm -rf "$RUNNER_TEMP/book"; git clone -q --depth 1 --branch look-record "$(git remote get-url origin)" "$RUNNER_TEMP/book" 2>/dev/null || { git init -q -b look-record "$RUNNER_TEMP/book"; git -C "$RUNNER_TEMP/book" remote add origin "$(git remote get-url origin)"; }
      ( cd "$RUNNER_TEMP/book"; git config user.name SupportSync; git config user.email contact@supportsync.co
        [ -f "$RUNNER_TEMP/record/record.json" ] && node -e '
          const fs = require("fs"); const read = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : { refused: [], last: {} }); const [a, b] = [read("record.json"), read(process.argv[1])];
          const refused = [...a.refused, ...b.refused.filter((x) => !a.refused.some((y) => y.key === x.key && y.at === x.at))].slice(-600); fs.writeFileSync("record.json", JSON.stringify({ refused, last: { ...a.last, ...b.last } }));' "$RUNNER_TEMP/record/record.json"
        [ -n "${2:-}" ] && { echo "$2" >> main.txt; }; git add -A; git commit -q -m "$([ -n "${2:-}" ] && echo "Online: ${2:0:9}" || echo "What was said")" 2>/dev/null || true
        git push -q origin HEAD:refs/heads/look-record ) && exit 0; sleep 2
    done; exit 1 ;;
esac
