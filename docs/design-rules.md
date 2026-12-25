# Design rules

How every screen is laid out and worded. The owner approved the look on 2026-12-23. The parts are in `web/src/ui`, their list and the colors are in
`docs/engineering.md` ("Design standard"). When a rule here does not fit a screen, change the rule here in the same commit. Do not make a private exception.

**A page is finished** when its layout and words follow this file, and so does everything that opens on it: dialogs, side panels, menus, drop-downs, popovers,
confirmations, the empty page, the long page, the page that could not load. On web (1440) and phone (390), light and dark. New colors on an old layout are not a redesign.

## 1. Pick the layout first
| Layout | For | Good example |
| --- | --- | --- |
| List | Many records of one kind, or a work queue | `platform/ObjectListPage.tsx`, `clinical/supervision/ReviewQueue.tsx` |
| Record | One thing with facts, history and actions: `Page`, `Head`, `Columns` | `members/CaseOverview.tsx`, `intake/ReferralPage.tsx` |
| Document | Something that is written, read and signed | `clinical/careplan/PlanView.tsx` |
| Canvas | Calendar, inbox, board: `Page fill` | `messaging/InboxPage.tsx` |
| Form in a side panel | Creating or changing a record | `platform/RecordForm.tsx` |

Never cards inside cards, a grid of cards where a table belongs, a row of number tiles over a list that shows the same counts in its tabs, or a dashboard on a record.

On a phone, content sits straight on the page: no card or box around a whole screen's content.

## 2. The frame
1. The way back (`Head back`) is in the top bar. The title never moves.
2. Title, then one status, then one line of facts about it. On every screen about a member: name, date of birth, allergies (`MemberFacts`).
3. Actions at the right edge: `…` first, then at most one other button, then the **one solid button: the real next step** for this person now. Nothing to do means no solid button.
4. No sentence that explains what the page is for. Help does that.

- **Above a page stands one line at most**, and only for what stops or frames the person's work now. Passing notices and standing lines count together (`OneLine` in `ui/Frame.tsx`): an error leads and stays until it is closed or solved, then a standing line (`going` in `shell/AppShell.tsx`, in its order), then the newest notice; the rest waits behind "and 2 more". Several reminders are one line with their count. What only informs goes to Home or the bell; a paused service stands in the bell. A page never adds a bar of its own.

## 3. What leads the page
The reader needs three answers in this order: how does it stand, what do I do now, where is the rest.
1. **State and next step**: `Lead` on a record, "Next step" at the top of the right column on a document, nothing on a list (the rows are the answer).
2. **The work**: the table, the document, the goals.
3. **The rest**, folded (`Fold`) with a summary that can be read without opening.

A fact stands once on a page. If it is in the head, it is not in a card below. If it is in a tab, it is not in the right column.

## 4. One situation, one notice, one next step
- What is in the way is said **once**, in `Notice`, under the head, with the one button that solves it. Several situations are lines in the same box. Never two boxes.
- The words are what it means for the work ("The payer could not find this member. Check the ID and date of birth."), never the system's answer ("AAA 75").
- Codes, trace numbers, times taken and raw answers go in the notice's `details`, which are folded.
- A notice may appear only when somebody must do or know something **now**: an error, a missing thing that blocks the work, late work, someone else writing here.
- Not a notice: what the status already says, what went well (a short message at the edge of the screen says that), advice, how a feature works, "not connected" on a page that works without the connection.
- What is missing on a form stands at the field. A list of what is missing stands once, at the next step, and each line leads to its place.
- An area that is not set up says so once, where it is set up or where the person first needs it, with the way to set it up.

## 5. Page of its own, side panel or dialog
| Use | When |
| --- | --- |
| In place | One value: a status, a date, a person, a name. Press it, choose, done. Saved at once. |
| Dialog (480 wide, 640 with a list) | One question, one to four fields, or a choice that ends an action. |
| Side panel (640, 960 with a table) | Creating or changing a record while the page behind it still matters. |
| Page | It has steps, is written over more than one sitting, is signed, or somebody sends its link. |
- Never a dialog on a dialog or a panel on a panel. A confirmation may stand on a panel.
- Its title says what will happen, in the words of the button that opened it: "Record signature" opens "Record signature".
- After sign-in and on arrival at a page nothing opens by itself.
- Escape and a press outside close it. With words typed in it, it asks first.
- Leave everything the page already knows filled in. Do not ask again.

**One way for each of these**, never a second one: a document that is written and signed, `ui/document`; text with fields of a record in it (letters, templates), `documents/merge/MergeEditor.tsx`, with the names of
the fields and never `{{codes}}`; choosing an open time, `platform/SlotPicker`; a date, `platform/FieldInput` and `platform/pickers`; a chart, `ui/Chart`; one person's measurements over time, `ui/TimeChart` (from the second one on: a single value is a sentence, not a chart).

## 6. Buttons in dialogs and panels
- At the right end: Cancel, then the solid button, last. On a phone they share the width in the same order. A third one ("Save as draft") stands at the left.
- The solid button names the action: "Save goal", "Send for approval". Not "OK", "Yes" or "Submit" alone. The message afterwards uses the same word: "Goal saved".
- "Cancel" leaves without a change. Where the thing itself is canceled (an appointment, a prescription), the way out is "Keep appointment", not a second "Cancel". "Close" is for something that was only read.
- While it works the button shows it and cannot be pressed twice. When it fails, the panel stays open, the words stay, and the reason stands at the field or over the buttons.
- Red only for what destroys something.
- What may stay empty says "(optional)" by itself; the required ones say nothing and there are no stars. A record form in a side panel marks the smaller group: when most of its fields may stay empty, the few required ones say "(required)" and the others say nothing (`RecordForm`). Do not write "(optional)" into a label. So every field the server refuses when empty carries a `required` rule (or `required` on a `Form.Item` without a name), or it wrongly says "(optional)". Leave out `requiredMark={false}` where needed and optional fields stand together. A labelled on/off switch always has a value: `required`.
- Where only a few fields may change, the panel shows only those and names the record above them. Not a form of locked fields.

## 7. When to confirm
- Only for what **cannot be taken back**, reaches somebody outside, bills, signs, or removes work: say what will happen and to how many. "Delete draft? The draft and its 3 goals are removed."
- Everything else happens at once. Where it is easy to do by mistake, the message offers Undo.
- Ask for a reason only when the record's history needs one, in the same dialog.
- Never "Are you sure?".

## 8. Choices
- Up to four answers to one question: buttons (`ui/Choose`). Up to seven: a plain list. **A search box only from eight on**, or when the list is searched on the server (`searchBox(count)`).
- One possible answer is filled in. The usual answer is first or chosen already. A question that a person must decide (yes or no about care, consent, eligibility) starts without an answer.
- Actions on a row or page are a menu behind `…`, most used first, the destructive one last under a line.
- An on and off switch works at once. In a form with a Save button use a tick box or Yes and No.
- An empty list of choices says why and leads to where one is added.

## 9. Lists and tables
- Always `platform/DataTable`. First column the name in bold; the row opens it. One status per row. Money and numbers to the right, with one total line.
- **No solid button on every row.** A solid button repeated down a list points nowhere. A work queue's own button (Approve, Find a time) is a plain one.
- Tabs split by state with the count. Filters stand in one row; more than three go behind Filter.
- On a phone each row is a block: name, then "Label value" pairs. `cards` names the columns that come first, `KEEP` the ones that never go away. No table scrolls sideways.
- Empty: "No claims" and, when the person may add one, the button. No picture and **no column heads**: `DataTable` leaves them out by itself, so give it `locale.emptyText`. A list that never had a record shows no search, filters or views either;
  a filtered list without matches keeps them, with "Clear filters".

- **The head of a list is one quiet row and no title row** (`ObjectListPage`, class `ls-led`; after Attio and Linear): the view's name with its count is the title and opens the views; then search, Filter and sort as plain signs or words, and one columns sign that also holds the preview switch, row height and grouping. A set filter or sort shows its count. On a phone the bar names the view and holds the plus (`NameSlot` in `ui/Frame.tsx`), and one light row has the search line, filter, sort and the dots. Tools over a list never have a border or a fill.

## 10. Phone (up to 600) and tablet
- A dialog that is filled in takes the whole screen; a short question rises from the bottom. At any size a dialog over a dialog hides the lower one until it is answered (`app.css`, nothing to do per screen).
- One main button; everything else under `…`. Nothing to press is lower than 44 pixels in a page, 32 inside a row.
- Dialogs come from the bottom edge, side panels fill the screen. Choices next to each other must fit 358 pixels or become a list; they are never squeezed or stacked half-width.
- The right column goes under the main one. Only the next step stays above.
- Never hidden, at any size: allergies, risk alerts, errors, deadlines, "Sign out" on the member website.
- Nothing works only by hovering.
- The one grid that scrolls sideways on a phone is a month of one member's medication record, inside its own box with the medication held in view.

- **A person's head** (`modules/members/Head.tsx`): name, who and how to reach in two lines, and one red line in words for what can harm somebody (safety hold, safety flags, critical and high alerts, allergies), said once and opening its details. A good state has no place there. On a phone the actions are three plain signs beside the name; on a tablet they stand on a line above it.
- On a phone a page that is no record keeps its title's line: adding is a plain plus, never a block across the screen. A notice keeps its sign beside its words and its button under them.

## 11. Words
`docs/ui-text-brief.md` has the terms. In short: sentence case, no long dash, "Label" without a colon, one date form (Dec 22, 2026), names instead of codes, no "please", no "successfully". A button is a verb.
Headings name the thing ("Payments"), not the feature ("Payment management").

## 12. Loading, failure, no access
- Loading: gray lines in the shape of the page (`Skeleton`), never a spinner on an empty page.
- Could not load: one `Nothing` in the place of the content with "Try again". Never an empty list, because empty means there is none.
- No access: say it, and who can give it. Do not show a button that is refused afterwards; leave it out, or turn it off with the reason when others on the team can do it.

## 13. What we decided against
Floating action buttons. A right column on a list. Sticky footers with buttons (the head has them). Tabs inside tabs. Accordions with everything closed. Icons without words, except in the top bar, the text toolbar and `…`.
Green banners. Colored side stripes. Capitals for labels. Popups on arrival. Boxes that repeat the status. "View" and "Open" buttons in rows. Tooltips that carry something a person needs.

## Checking a page
```bash
STATE=<signed-in state> node --env-file=api/.env e2e/open-all.mjs <out folder> /path/one /path/two
```
It opens everything that opens on a page, saves nothing, takes the pictures and lists what is cut, runs off the screen, is too small to press, has a needless search box, two solid buttons or a stored value in its
text. Look at the pictures yourself: it cannot see whether a page says the same thing twice. `docs/requirements/pages-done.md` lists the pages that are finished by this file, with what was opened on each.
