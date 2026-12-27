# The look check

Nothing goes online that does not look good. Whether it does is not a list of points: somebody who has never seen the project gets the picture of our page among pictures of the same kind of page
from several real apps, under neutral names and in a new order, and says of each whether they would be proud to put it in front of customers as it is. Two of them, each alone, have to say yes. Their question is `judge.md`.

## Getting a change online
1. Push your branch and open a pull request to `main` (no draft). Then start the check for it, after every further push too: `gh api -X POST repos/amankumar-in/supportsync-apps/actions/workflows/look.yml/dispatches -f ref=main -f 'inputs[change]=<number>'`. Until somebody starts it, the change simply waits.
2. The check joins it with main. If no file in `web/` changed, it goes online at once.
3. Otherwise it builds the version that is online and the new one, starts them on the same demonstration data and photographs the pages of `pages.mjs` and of both menus (staff and member website) in both, on a computer and on a phone, down to three screens far.
   Pages that no changed file is a part of are left out (`reach.mjs` follows what each file brings in; a file outside `web/src` counts for every page). What looks the same in both is not asked about.
   A page that the change reaches and the camera does not open is named in the answer as **Not looked at**: look at it yourself.
   The member website is opened as somebody with a full record and as somebody who has just joined (`members.ts`).
4. The changed pages are shown to the judge. Good: the check puts exactly that version on main. Not good: the answer under the pull request says what somebody sees. Make the page better and push again.

A changed page is judged as it now stands as a whole. A corrected word or number passes; many small changes count together from the last picture that was looked at.

## Why it holds
| Way around | What stops it |
| --- | --- |
| Pushing or merging to main by hand | The rule on GitHub refuses everybody, the owner's sign-in too. Only the key of the check gets through, and it lies where no branch but main can read it |
| Changing the check, its question or its lock in a branch | Main's own copy always runs, and a change of `look/`, `.github/` or the hook settings is refused |
| Switching off the hooks in Claude Code | They only warn early. The lock is on GitHub |
| An old picture, or one of another page | Nobody can hand a picture in. The check photographs the very commit that it then puts online |
| Main moves meanwhile | With other pages in it, everything is looked at again |
| Asking until somebody says yes | What was refused is on record (`look-record`). Nearly the same picture gets the same answer without a question |
| Writing the approval by hand | There is none to write: no comment, label or status is read |
| Talking the judge round | They get the pictures and what the page is for. No reasons, no names, no project files |
| The judge cannot be asked | Nothing visible goes online until they can |

## What it does not see
- A fault that shows only sometimes. A page that differs is photographed up to four times, and is unchanged when one picture of it is the same in both versions. The pictures of both versions are kept with the run for 30 days (`was/` holds those of the version online).
- Dialogs, side panels and menus that open on a page, the dark look, and the public website (`site/`).
- A page without demonstration data that would show its faults, and a visible change that comes from the server alone (`api/`).
- Whoever signs in on GitHub as the owner can take the rule off, and whoever has the hosting account can put another version online there. The check writes an issue, which GitHub mails to the owner, when main changed on another way.
