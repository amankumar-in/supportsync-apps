# The look check

No change of a page goes online without a yes. The yes comes from the thread "Judge every page's look": it sees pictures of the page, and its question is `judge.md`. The check on the owner's computer judges nothing itself. It builds nothing and takes no pictures. It has one job: to reject a change of `web/` that has no yes to exactly this version.

## Getting a change online
1. Commit on a branch of your own, with today's main in it.
2. Take pictures of every page the change alters, on a computer and on a phone, and get the fingerprint of the change:
   `node look/fingerprint.mjs`, or with the name of a branch, a commit or a bundle file behind it. It works the same in the cloud and on the Mac. A branch that does not have the file yet uses main's:
   `git fetch -q origin main && git show origin/main:look/fingerprint.mjs > /tmp/fingerprint.mjs && node /tmp/fingerprint.mjs`
3. Send both through the coordinator to the judge thread. A no comes with its reasons: make the page better, and ask with new pictures and the new fingerprint.
4. A yes is a file. It is put on the owner's computer as `~/.look/yes/<fingerprint>.json`.
5. There, `node look/check.mjs` on the branch, or `node look/check.mjs <branch>` for one on GitHub, finds the yes, seals exactly this version and pushes it, and GitHub puts it on main. Without the yes it says so with the fingerprint, and nothing is pushed.

A change without files in `web/` needs no yes and goes online at once.

## The yes
```json
{ "fingerprint": "0123456789abcdef01234567", "area": "Tasks", "pictures": ["tasks-computer.png", "tasks-phone.png"], "time": "2026-12-28T14:00:00Z" }
```
All four have to be there, with at least one picture. The name of the file is the fingerprint and `.json`. Only the judge thread writes it, and only on its word is it copied.

## The owner's own yes
The owner can say yes in place of the judge. That is another file in another folder, `~/.look/owner-yes/<fingerprint>.json`:
```json
{ "fingerprint": "0123456789abcdef01234567", "area": "Members", "asked": "May this version go online with your own yes?", "words": "yes", "message": "cmsg_…", "time": "2026-12-29T05:58:49Z" }
```
All six have to be there: which version, what it is, what the owner was asked, the owner's own words, the message they stand in and its time. It is written only when that message of the owner is at hand and names this change, never on a thread's own judgment. It counts for exactly this version and is never copied to another. The check says in its answer that it was the owner's yes and not the judge's. Without such a record the judge's yes is needed as before.

The fingerprint is made of the changed lines in `web/`, with their files and the three lines around them. It stays the same when main moves on somewhere else, so the yes still counts. It becomes another one with every changed letter in `web/`, and also when main changed a line right beside the change or a conflict was solved: then the judge is asked again.

## What stops a way around
| Way around | What stops it |
| --- | --- |
| Changing the page after the yes | Another fingerprint, so there is no yes |
| Pushing a page without the check | Git's own hook (`pre-push.mjs`, put in place for the clone and all its worktrees) and the hook in Claude Code (`warn.mjs`) refuse the push |
| Pushing past the hooks, or from another clone | The branch arrives, but it does not get online: GitHub asks for the seal of exactly this commit |
| Pushing or merging to main by hand | The rule on GitHub refuses everybody, the owner's sign-in too. Only the key of the check gets through, and it lies where no branch but main can read it |
| Changing the check, the judge's question or the lock in a branch | Main's own copy always runs, here and on GitHub, and a change of `look/`, `.github/` or the hook settings is refused |

## What it does not stop
- **A forged yes.** The yes is a plain file without a signature. Whoever can write to `~/.look/yes` or `~/.look/owner-yes` on that computer, any Claude session there included, can write one, and the check cannot tell it from a real one. The judge thread keeps its own list: a yes that is not on it is forged. The owner's yes names its message, which can be looked up.
- **Pictures of something else.** The check cannot tell whether the judge saw pictures of this very version, or of all the pages it changes. A page that a change spoils and nobody sent a picture of goes online unseen.
- **A visible change from elsewhere.** What the server alone changes on a page (`api/`), and the public website (`site/`), need no yes.
- **Main beside it.** The change is judged on the main of its pictures. Shared styles that went online since can make it look different.
- Whoever may read `~/.look/seal` on that computer could sign a version by hand. Whoever signs in on GitHub as the owner can take the rule off, and whoever has the hosting account can put another version online there. The check writes an issue, which GitHub mails to the owner, when main changed on another way.
