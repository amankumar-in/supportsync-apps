# Handover: Members, redone as one piece (branch `claude/members-redo`)

Started from main `82e67a494`. Pull request 20 (the assessment by JahshuaSamuel) is joined in with a normal merge, as decided on 2026-12-28; that pull request itself is untouched. Nothing here is live.

## What changed for people
- A member's page has eighteen places in a list at the left, each with a word that says how it stands, in place of tabs in tabs. On a phone the list opens from one line.
- The Overview says the one thing to do now, the way through the program, what is coming and the last contacts.
- Add, Log a call and Message are on every place. Everything that can be added is in Add, with a search.
- After signing, finishing or sending, a page says what comes next and leads there.
- The back arrow goes one level up and never in a circle. Every old address leads to its new place.
- A place that a role may not open says so, with the way on.
- Members list, by case, New member (with plan and case in one step), groups, to-dos, duplicates and the authorizations list are in the same look.

## Shared parts used as they are
Frame, top bar, side menu, phone bar and Ask, `Page`, `Head`, `Panel`, `Notice`, `Nothing`, `MoreActions`, `Status`, `Face`, `DataTable`, `RecordForm`, `Drop`, `Icon`, the assessment's topics, tokens.css.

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

## Nobody has looked at it yet
No page of this was seen on a screen. Before the look check: every place light and dark, computer, tablet and phone; long names; a member without a case, before enrollment, enrolled, closing and closed.

## Found on the way, not changed
- A contact that is written into a note has no field that links the two.
- Asking again for the approval of a closing that is approved is accepted by the server.
- A form that was given to a member has no reminder that the server sends; the button copies a link.
- New member saves the person, the plan and the case one after the other. When a later one is refused, the panel goes on from there, but it is not one save.
- The reason of a charge on hold is cut in the middle of a word.
- A link around a button (`<Link><Button>`) stands in about 170 places of the app; a keyboard stops twice on each. `Link className="ant-btn"` or a shared part would mend it.
