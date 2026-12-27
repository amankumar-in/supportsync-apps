#!/usr/bin/env bash
# Puts the lock on main. The owner of the repository runs it once, on their own computer, after look/ and .github/workflows/look.yml are on main:
#   bash look/switch-on.sh keys <file with the key of the real screens>      then a try: Actions, Look, Run workflow, try = /,/tasks,/billing/claims
#   bash look/switch-on.sh lock                                              from now on only the look check gets anything to main
#   bash look/switch-on.sh off                                               takes the rule off again
set -euo pipefail; R=amankumar-in/supportsync-apps
case "${1:-}" in
  keys)
    gh api -X PUT "repos/$R/environments/look" --input - --silent <<< '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
    gh api "repos/$R/environments/look/deployment-branch-policies" --jq '.branch_policies[].name' | grep -qx main || gh api -X POST "repos/$R/environments/look/deployment-branch-policies" -f name=main -f type=branch --silent
    gh secret set LOOK_KEY -R $R --env look < "$2"
    T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; ssh-keygen -q -t ed25519 -N '' -C look -f "$T/key"; gh api -X POST "repos/$R/keys" -f title="Look check" -f key="$(cat "$T/key.pub")" -F read_only=false --silent; gh secret set LOOK_PUSH_KEY -R $R --env look < "$T/key"
    echo 'Now the browser opens for the one who looks at the pages. Confirm there, then paste the token that is shown here.'; claude setup-token; gh secret set LOOK_TOKEN -R $R --env look ;;
  lock)
    gh api -X POST "repos/$R/rulesets" --input - --jq '"The lock is on: " + ._links.html.href' <<< '{"name":"Only what looks good","target":"branch","enforcement":"active","bypass_actors":[{"actor_id":null,"actor_type":"DeployKey","bypass_mode":"always"}],"conditions":{"ref_name":{"include":["refs/heads/main","refs/heads/look-record"],"exclude":[]}},"rules":[{"type":"creation"},{"type":"update","parameters":{"update_allows_fetch_and_merge":false}},{"type":"deletion"},{"type":"non_fast_forward"}]}' ;;
  off) gh api "repos/$R/rulesets" --jq '.[]|select(.name=="Only what looks good").id' | xargs -I{} gh api -X DELETE "repos/$R/rulesets/{}" --silent; echo 'The lock is off.' ;;
  *) sed -n 2,6p "$0" ;;
esac
