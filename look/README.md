# The look check

Nothing goes online that does not look good. Whether it does is not a list of points: somebody who has never seen the project gets the picture of our page among pictures of the same kind of page
from several real apps, under neutral names and in a new order, and says of each whether they would be proud to put it in front of customers as it is. Two of them, each alone, have to say yes. Their question is `judge.md`.

## Getting a change online
Commit on a branch of your own, then run `node look/check.mjs` in the repository. It takes a few minutes and does everything (the first run takes longer: it fetches what it needs into `~/.look`).

1. It joins the commit with main. If no file in `web/` changed, it is pushed and goes online at once.
2. Otherwise it builds the version that is online and the new one, starts them on the same demonstration data and photographs the pages of `pages.mjs` and of both menus (staff and member website) in both, on a computer and on a phone, down to three screens far.
   Pages that no changed file is a part of are left out (`reach.mjs` follows what each file brings in; a file outside `web/src` counts for every page). What looks the same in both is not asked about.
   A page that the change reaches and the camera does not open is named in the answer as **Not looked at**: look at it yourself.
   The member website is opened as somebody with a full record and as somebody who has just joined (`members.ts`).
3. All changed pages are shown to the judge at the same time, as many as the memory of the computer and the account take; the others follow by themselves. Not good: the answer names every refused page and what somebody sees, then those that passed and what was good about them, and nothing leaves the computer. Make the pages better and run it again: a page that passed and still looks the same is not asked about again.
4. Good: exactly this version is sealed and pushed, and GitHub puts it on main. GitHub takes no pictures and asks nobody. It only refuses a version of a page without its seal.

`TRY=/,/tasks node look/check.mjs` says what is seen of a few pages as they stand, and seals and pushes nothing.

A changed page is judged as it now stands as a whole. A corrected word or number passes; many small changes count together from the last picture that was looked at.

It needs the claude command signed in and the key of the seal, so it runs on the owner's computer. **A branch from a cloud workspace** is pushed to GitHub as it is (that puts nothing online), and then checked from any clone on that computer: `node look/check.mjs <branch>`. The answer is the same, and so is what happens after it. The cloud session makes a refused page better, pushes again, and the check is run again.

The server and the database of the check stay on for an hour after it, so a second check starts at once. The first check of a day fills the demonstration agency, which takes about a minute.
Both versions are the finished app, as it goes online, not a development copy: building it takes a few seconds, while a development copy sends hundreds of single files for every page that is opened and orders the styles in another way.
The agency is filled once a day, and again only when what makes its records changed (the seed scripts, `members.ts`, the migrations). Another version of the server brings a copy of it up to date by itself. The pictures of the version online are kept too. A page of the new version that looks exactly like a kept picture is unchanged; any other is photographed in both versions at the same moment.

## Why it holds
| Way around | What stops it |
| --- | --- |
| Pushing a page that was not looked at | Git's own hook (`pre-push.mjs`, put in place by the check for the clone and all its worktrees) and the hook in Claude Code (`warn.mjs`) refuse the push |
| Pushing past the hooks, or from another clone | The branch arrives, but it does not get online: GitHub asks for the seal of exactly this commit |
| Pushing or merging to main by hand | The rule on GitHub refuses everybody, the owner's sign-in too. Only the key of the check gets through, and it lies where no branch but main can read it |
| Changing the check, its question or its lock in a branch | Main's own copy always runs, here and on GitHub, and a change of `look/`, `.github/` or the hook settings is refused |
| An old picture, or one of another page | Nobody can hand a picture in. The check photographs the very commit that it then seals |
| Main moves meanwhile | With other pages in it, the check has to be run again |
| Asking until somebody says yes | What was refused is on record (`~/.look/record`). Nearly the same picture gets the same answer without a question |
| Talking the judge round | They get the pictures and what the page is for. No reasons, no names, no project files |
| The judge cannot be asked | Nothing visible is sealed until they can |

## What it does not see
- A fault that shows only sometimes. A page that differs is photographed up to four times, and is unchanged when one picture of it is the same in both versions. The pictures of both versions stay in `~/.look/shots` until the next run (`was/` holds those of the version online).
- Dialogs, side panels and menus that open on a page, the dark look, and the public website (`site/`).
- A page without demonstration data that would show its faults, and a visible change that comes from the server alone (`api/`).
- Whoever signs in on GitHub as the owner can take the rule off, and whoever has the hosting account can put another version online there. The check writes an issue, which GitHub mails to the owner, when main changed on another way.
- Whoever may read `~/.look/seal` on that computer could sign a version by hand, and could empty the record there. That is a deliberate forgery, not an oversight: no step of the work leads there.
