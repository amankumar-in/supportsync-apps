#!/usr/bin/env bash
# The steps of .github/workflows/look.yml that work with git. Always run from main's own copy of this file, never from the change's.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null; git config user.name SupportSync; git config user.email contact@supportsync.co; git config core.hooksPath /dev/null
ssh=$(git config core.sshCommand || true); if [ -n "$ssh" ]; then export GIT_SSH_COMMAND="$ssh"; fi # the copy of the record needs the same key
say() { echo "$*" | tee -a "${ANSWER:-/dev/null}"; }
# What only the owner changes: the lock itself, and what decides which code goes online.
LOCKED='^(look/|\.github/|\.claude/settings)'

case "$1" in
  plan) # <commit on main> <commit of the change>: joins them and says whether pages change
    git checkout -q --detach "$2"; git merge -q --no-edit "$3" 2>/dev/null || { say "**This change and main touch the same lines.** Join main into the branch and push it again."; exit 1; }
    if git diff --name-only "$2" HEAD | grep -E "$LOCKED"; then say "**This change touches the look check itself (look/, .github/ or the hooks).** Only the owner of the repository changes these, by hand. Take those files out of the branch."; exit 1; fi
    if git diff -U0 "$2" HEAD -- render.yaml | grep -E '^[+-] *(- )?(branch|repo|rootDir|autoDeploy|autoDeployTrigger|buildCommand|staticPublishPath|image|type|name) *:'; then say "**This change alters which code goes online (render.yaml).** Only the owner of the repository changes that, by hand."; exit 1; fi
    if git diff --quiet "$2" HEAD -- web; then echo "visible=false"; else echo "visible=true"; fi >> "$GITHUB_OUTPUT" ;;
  passed) # <commit on main it was checked against> <commit of the change> <seal, base64>: whether the look check (check.mjs) let exactly this version through, and main's pages are still the same
    [[ "$2" =~ ^[0-9a-f]{40}$ && -n "$4" ]] || { say "**This change alters pages and the look check has not let it through.** Run \`node look/check.mjs\` on the owner's computer. It asks for the yes of the judge thread."; exit 1; }
    base64 -d <<< "$4" > "$RUNNER_TEMP/seal"; printf 'look %s %s\n' "$2" "$3" | ssh-keygen -Y verify -f "$(dirname "$0")/signers" -I look -n look -s "$RUNNER_TEMP/seal" || { say "**The seal does not belong to this version.** Run \`node look/check.mjs\` again."; exit 1; }
    git diff --quiet "$2" "$(git rev-parse origin/main)" -- web look || { say "**Other pages went online meanwhile.** Run \`node look/check.mjs\` again. The yes still counts while the fingerprint is the same."; exit 1; } ;;
  open) # <commit of the change> <title> [<commit on main it was checked against>]: puts exactly that change on main
    for i in 1 2 3 4 5; do
      git fetch -q origin main; now=$(git rev-parse FETCH_HEAD)
      if [ -n "${4:-}" ] && ! git diff --quiet "$4" "$now" -- web look; then say "**Other pages went online meanwhile.** Run \`node look/check.mjs\` again. The yes still counts while the fingerprint is the same."; exit 1; fi
      git checkout -q --detach "$now"; git merge -q -m "Join: $3" "$2" || { say "**Main moved, and this change now touches the same lines.** Join main into the branch and check it again."; exit 1; }
      bash "$0" record "$(git rev-parse HEAD)" >&2
      git push -q origin HEAD:refs/heads/main && exit 0; sleep 3
    done; exit 1 ;;
  record) # <commit>: keeps the commit that may stand on main
    for i in 1 2 3 4 5; do
      rm -rf "$RUNNER_TEMP/book"; git clone -q --depth 1 --branch look-record "$(git remote get-url origin)" "$RUNNER_TEMP/book" 2>/dev/null || { git init -q -b look-record "$RUNNER_TEMP/book"; git -C "$RUNNER_TEMP/book" remote add origin "$(git remote get-url origin)"; }
      ( cd "$RUNNER_TEMP/book"; git config user.name SupportSync; git config user.email contact@supportsync.co
        echo "$2" >> main.txt; git add -A; git commit -q -m "Online: ${2:0:9}"
        git push -q origin HEAD:refs/heads/look-record ) && exit 0; sleep 2
    done; exit 1 ;;
esac
