# Handover: Members, redone as one piece (branch `claude/members-redo`)

Started from main `82e67a494`. Pull request 20 (the assessment by JahshuaSamuel) is joined in with a normal merge, as decided on 2026-12-28; its commits land with this branch. On 2026-12-28 the owner said to put it live; it goes through the look check like every change. No table changes. The assessment's questions come to an agency as the next version of its form, and one that was started keeps its version, also when this is taken back.

Other open branches, `claude/member-messages` (Home and member Messages) above all, have to join main before they go on.

## What changed for people
- A member's page has eighteen places in a list at the left, each with a word that says how it stands, in place of tabs in tabs. On a phone the list opens from one line. The first line is the same on all of them (`members/Top.tsx`): name, age and date of birth, a phone that calls, a bubble that writes, and Add; everything else about the person opens on the name. A person in danger is one block with why, since when, whether somebody is on it and one red Call, and on every place but the first one line (`MemberCrisis` in `crisis/CrisisMark.tsx`; the reason comes with the access of whoever looks). The app's own menu folds to its icons beside it.
- The Overview says the one thing to do now, the steps left (all of them one press away), what else waits, what is coming, and what to know. The care plan of a draft is the list of what is left of it.
- Everything that can be added, a call to log too, is in Add, with a search.
- After signing, finishing or sending, a page says what comes next and leads there.
- The back arrow goes one level up and never in a circle. Every old address leads to its new place.
- A place that a role may not open says so, with the way on.
- Before enrollment, Assessments and Care plan lead with the same step as the Overview (`members/NextBand.tsx`; `toward` in `casework/overview.ts`), and an early start is one press below it.
- "Start a form" has the comprehensive assessment first, by the rules of the band (`mainRows` in `forms/assessment-data.ts`): what was started is opened, never started twice; a plan's own form stands beside ours where staff may choose.
- An open form saves one save at a time (`lib/one-save.ts`), so a quick answer is no longer refused as another person's change. Eleven titles of the assessment say what they ask; the edition before is in `EARLIER` (`own-assessment-work.ts`).
- Members list, by case, New member (with plan and case in one step), groups, to-dos, duplicates and the authorizations list are in the same look.

## Shared parts used as they are
Frame, top bar, side menu, phone bar and Ask, `Page`, `Head`, `Panel`, `Notice`, `Nothing`, `MoreActions`, `Status`, `Face`, `DataTable`, `RecordForm`, `Drop`, `Icon`, the assessment's topics, and the values of `styles/design.css`.

## Shared parts added, and what each was drawn after
| Part | Where | Drawn after |
|---|---|---|
| Ground and cards (`Page cards`) | `styles/page-cards.css` | Home `.hm-page > .pg-panel`, member website `.pt-tile` |
| `Band` | `ui/Cards.tsx` | Home `.hm-hero`, `.hm-lead` |
| `Path` | `ui/Cards.tsx` | Home `.hm-setup`, assessment `.iv-dot` |
| `Rows` | `ui/Cards.tsx` | Home `.hm-first a`, `.pt-row-link` |
| `Leaf` | `ui/Cards.tsx` | Home `.hm-leaf`, `.pt-day` |
| `Chips` | `ui/Cards.tsx` | Home `.hm-chips a` |
| `Picks` | `ui/Cards.tsx` | assessment `.iv-uses` |
| `Finished` | `ui/Cards.tsx` | member website `.pt-sent` |
| `Quiet`, the quiet `Band` | `ui/Cards.tsx` | Attio and Shopify on a phone, Jobber and HubSpot on a computer |
| `Ring`, `Nones` | `ui/Cards.tsx` | new: so many of so many; parts with nothing on file |
| `Places`, `PlaceActions` | `platform/Places.tsx` | assessment `.iv-topics`, `.iv-top` |
| `ActionMenu` | `ui/ActionMenu.tsx` | new: one Add with a search |
| `PlaceHelp`, `Term` | `help/PlaceHelp.tsx` | new, in the app's own `Drop` |
| List look | `platform/list/Look.tsx` | new, over the shared list |

Home is on branch `claude/member-messages` and was not touched. When both are on main, Home can take these parts and its own classes above can go.

## Rules changed
`docs/design-rules.md`: new sections 14 (a page of cards), 15 (a person) and 16 (the way back); a card may stand on a phone; tabs on a member are decided against. `docs/ui-text-brief.md`: the last line of the glossary.

## Checked
Type checks, style check, `test/web-*`, casework and clinical tests on an empty database. New tests: `web-trail`, `web-member-places`, and the places in `casework/next-step.db`. The whole assessment was walked in the running app: start, stop, go on, medicines, missing questions, finish, sign, second signature, read it, start the care plan.

These fail on main `82e67a494` as well, and were left alone: `assistant/ai-screens.db` (duplicate the person may not open), `clinical/workflow.db` (4), `casework/casework.db` (2), `casework/next-step.db` (the day of the task), `planforms/selection.db` (3). The plan-form tests that need the blank PDFs were not run.

## Looked at on a screen (Dec 28)
On a private copy with made-up people, in a real browser: every place of a member, the lists beside it and the main windows, at 1728, 1280, 820 and 390 px, light and dark, and as administrator, care manager, supervisor, clinician, biller, intake and privacy officer. What was wrong and is mended:
- Every page stopped at 1200 px. A page now fills the window up to `--ss-page` (1680 px); text, forms and the assessment keep their own reading width. This is the shared rule, so other pages gain it too.
- Cards beside the main ones squeezed them on a small laptop or with a panel open. A place now asks how wide it is itself (`@container place` in `styles/places.css`).
- On a phone: a long status pushed the star off the head, a tag at the end of a row squeezed its words to one letter a line, the name and the place stood twice, the filters of the notes took three lines, a short topic of the assessment left its bar in the middle of the screen.
- Health plan files, Compliance and other pages outside a member look as they do on main; only pages of Members were redrawn.
- A member without a case had no way to open one: `OpenCase`.
- "Contacts by month" counted signed notes only and seemed to contradict the overview: it says so now.

Not looked at: a real iPhone or Android (sizes were set in the browser), the printed papers on paper, a case that is already closed, and the assessment filled in to its end by eye (a script did that).

## The phone, redone (Dec 28)
The first look check and the owner refused the phone: lists stood in a card with a margin on both sides, five layers stood over the first person, and Filter took the whole screen. Now, after Quo's contacts, Linktree's filters, Jobber's rows and Shopify's order (Mobbin, phone screens):
- Lists run from edge to edge without a card. The top bar names the view (`ListViews`, `ViewSwitch`), one line searches, filters and sorts. Two lines a row, the call at its end.
- Filter is a sheet as high as its lines (`Drop`, `LookPicks plain`, `FilterBuilder lines`, `FilterLines`), in every list of the app. The layout (Table or Board) stands in it.
- The parts of a member are as wide as the screen with a strip of ground between them. The place's own signs (plus, dots, help) stand in its line.
- The row of pages under the bar leaves room for "More" (`PlaceTabs` in `ui/Frame.tsx`): the word was cut at the edge.
- Shared, so other lists of people changed too (leads, contacts): how somebody stands goes under the name.

## The private copy
A copy with made-up people ran on its own server and database, in the environment Test of the Render project: `supportsync-test-qa5w` and `supportsync-test-db-qa5w`, Blueprint `supportsync-test`. It costs about $1 a day until it is deleted: delete the Blueprint with its two resources, then the environment. Its files (`test-copy/`) are not part of this version; they stand in the branch's history at `fb567a90f`.

## Found on the way, not changed
- A contact that is written into a note has no field that links the two.
- Asking again for the approval of a closing that is approved is accepted by the server.
- A form that was given to a member has no reminder that the server sends; the button copies a link.
- New member saves the person, the plan and the case one after the other. When a later one is refused, the panel goes on from there, but it is not one save.
- The reason of a charge on hold is cut in the middle of a word.
- A link around a button (`<Link><Button>`) stands in about 170 places of the app; a keyboard stops twice on each. `Link className="ant-btn"` or a shared part would mend it.

## For the guide in CLAUDE.md
That file was left as it is on main in this change. These lines take the place of its line "Member record":

- **A member's page** has places, not tabs (`docs/design-rules.md`, sections 14 to 16). `registerRecordExtras('member', …)` adds a part, and
  `registerRecordLayout('member', …)` in `modules/members/index.tsx` says in which place it stands; a part in no place is hidden. A part puts its main button beside the
  title of its place with `PlaceActions`, and a window that adds something opens from the address too (`useAsked('allergy')`, `?add=allergy`; also in `members/AddMenu.tsx`).
  A new record type about a member names its place in `lib/member-places.ts`, a new place its help in `help/place-help.ts` and its word in `casework/places.ts`. An old address goes in
  `registerMovedTabs`. Link to a place with `memberAddress(id, 'notes')`, never with a typed address.
- **The way back** of a page is `useWayBack(parent)` or `belongsTo(…)`, one level up; never `navigate(-1)`. `api/test/web-trail.test.ts` walks it.
- **A list with a look of its own** (members, cases, groups) registers it with `registerListLook` (`platform/list/Look.tsx`): the head, the chips and the rows; the search, filters, columns and bulk edit stay the shared ones.
