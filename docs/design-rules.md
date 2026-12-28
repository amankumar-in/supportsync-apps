# Design rules

How every screen is laid out and worded. The owner approved the look on 2026-12-23. The parts are in `web/src/ui`, their list and the colors are in
`docs/engineering.md` ("Design standard"). When a rule here does not fit a screen, change the rule here in the same commit. Do not make a private exception.

**A page is finished** when its layout and words follow this file, and so does everything that opens on it: dialogs, side panels, menus, drop-downs, popovers,
confirmations, the empty page, the long page, the page that could not load. On web (1440) and phone (390), light and dark. New colors on an old layout are not a redesign.

## 1. Pick the layout first
| Layout | For | Good example |
| --- | --- | --- |
| List | Many records of one kind, or a work queue | `platform/ObjectListPage.tsx`, `clinical/supervision/ReviewQueue.tsx` |
| Record | One thing with facts, history and actions: `Page`, `Head`, `Columns` | `intake/ReferralPage.tsx` |
| A person | A record with many parts: its places in a list at the left (section 15) | `platform/Places.tsx`, `members/index.tsx` |
| Document | Something that is written, read and signed | `clinical/careplan/PlanView.tsx` |
| Canvas | Calendar, inbox, board: `Page fill` | `messaging/InboxPage.tsx` |
| Form in a side panel | Creating or changing a record | `platform/RecordForm.tsx` |

Never cards inside cards, a grid of cards where a table belongs, a row of number tiles over a list that shows the same counts in its tabs, or a dashboard on a record.

On a phone, content sits straight on the page: no card or box around it, and nothing gives away the width that lists and tables need. A list runs from edge to edge of the screen with a small inset for its words. Where a page has several parts (section 14), each part is as wide as the screen and a strip of ground sets it apart from the next: no margin at its sides, no round corners. A person's page has many short parts: there everything stands on one white and a hairline parts them.

## 2. The frame
1. The way back (`Head back`) is in the top bar and follows section 16. The title never moves.
2. Title, then one status, then one line of facts about it. On every screen about a member: name, date of birth, allergies (`MemberFacts`).
3. Actions at the right edge: at most one other button, then the **one solid button: the real next step** for this person now, then `…`, which closes the row. Nothing to do means no solid button.
4. No sentence that explains what the page is for. Help does that.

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
- What may stay empty says "(optional)" by itself; the required ones say nothing and there are no stars. Do not write "(optional)" into a label. So every field the server refuses when empty carries a `required` rule (or `required` on a `Form.Item` without a name), or it wrongly says "(optional)". Leave out `requiredMark={false}` where needed and optional fields stand together. A labelled on/off switch always has a value: `required`.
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
- **On a phone the first row stands high**: the top bar names the view with its count and opens the others (`ListViews`, `ViewSwitch`), one line holds the search, the sort and Filter, and then come the rows. A list of people has two lines a row: the name with how it stands at the right, under it when and what to do next.
- Filter on a phone is a sheet only as high as what it holds, one plain line for each filter with the choice at its end (`Drop`, `LookPicks`, `FilterLines`). Never a lone box on an empty screen.
- On a phone each row is a block: name, then "Label value" pairs. `cards` names the columns that come first, `KEEP` the ones that never go away. No table scrolls sideways.
- Empty: "No claims" and, when the person may add one, the button. No picture and **no column heads**: `DataTable` leaves them out by itself, so give it `locale.emptyText`. A list that never had a record shows no search, filters or views either;
  a filtered list without matches keeps them, with "Clear filters".

## 10. Phone (up to 600) and tablet
- A dialog that is filled in takes the whole screen; a short question rises from the bottom. At any size a dialog over a dialog hides the lower one until it is answered (`design.css`, nothing to do per screen).
- One main button; everything else under `…`. Nothing to press is lower than 44 pixels in a page, 32 inside a row.
- Dialogs come from the bottom edge, side panels fill the screen. Choices next to each other must fit 358 pixels or become a list; they are never squeezed or stacked half-width.
- The right column goes under the main one. Only the next step stays above.
- Never hidden, at any size: allergies, risk alerts, errors, deadlines, "Sign out" on the member website.
- Nothing works only by hovering.
- The one grid that scrolls sideways on a phone is a month of one member's medication record, inside its own box with the medication held in view.

## 11. Words
`docs/ui-text-brief.md` has the terms. In short: sentence case, no long dash, "Label" without a colon, one date form (Dec 22, 2026), names instead of codes, no "please", no "successfully". A button is a verb.
Headings name the thing ("Payments"), not the feature ("Payment management").

## 12. Loading, failure, no access
- Loading: gray lines in the shape of the page (`Skeleton`), never a spinner on an empty page.
- Could not load: one `Nothing` in the place of the content with "Try again". Never an empty list, because empty means there is none.
- No access: say it, and who can give it. Do not show a button that is refused afterwards; leave it out, or turn it off with the reason when others on the team can do it.

## 13. What we decided against
Floating action buttons. A right column on a list. Sticky footers with buttons (the head has them). Tabs inside tabs. Tabs on a member. Accordions with everything closed. Icons without words, except in the top bar, the text toolbar, `…`, and the two that everybody knows and that do what they show: the phone that calls and the bubble that writes a message.
Green banners. Colored side stripes. Capitals for labels. Popups on arrival. Boxes that repeat the status. "View" and "Open" buttons in rows. Tooltips that carry something a person needs.

## 14. A page of cards
The newest look, first drawn for Home, the comprehensive assessment, the care plan draft and the member website. A page that is redone takes it; an older look of a part is not carried over, it is replaced by the piece below that does the same job.
- `Page cards`: a quiet ground, each part a white `Panel` (on a phone as wide as the screen, section 1) with a short display title and at most one quiet control at its right. A card never stands in a card: inside one there are rows (`Rows`), facts, or a table.
- **One coral band** (`Band`) where there is one thing to do now, with its one button. When nothing waits, or the step is somebody else's, the pale one (`calm`). Never two, and no other solid button in view beside it. The coral band is for Home. A place of a member, like a task, leads with a white card or a gray block: a small line (when it is due, or in red that it is late; in danger the title comes first), the title, one gray line, one button.
- **Calm is the measure.** White and gray, black for the one button that leads, red only for danger and for what is late. No tinted card or band, no row of labels in several colors, no filled circles behind the signs of rows. On a computer a page of one thing is two white panels that end at the same height (its list and itself), not many small cards.
- **Rows that look alike are what makes a list tiring.** The first words of a row are what differs, not what repeats; the same face or initials never stand on every row; more than about seven rows get groups with a word above them. A sign in front only where it is the sign of the place that opens.
- **Long text is never a slab.** At most three lines stand open, the rest one press away; dates and events get their own row, not a sentence in a colored tile.
- **A button says the act** ("Read and sign", not "Sign"; the number itself when a computer cannot call). A row says the act or the thing and, under it, why or for what ("For the goal …"). A page never counts done against all ("3 of 6") without saying which.
- On Home, what comes next stands on the pale tint (`Rows` with `next`, `Path` with `now`). Color says where to look, so it stands on one row and not on all.
- `Rows`: a sign, a face or the day (`Leaf`), the name, one line, how it stands, an arrow when it opens. `Path`: the steps of one thing in their order. `Chips`: what a list can show, with counts. `Picks`: two to four large answers. `Ring`: so many of so many.
- **Something was finished** gets `Finished`: what it was, the one thing that usually comes next, other likely steps, the way back. Nobody is left on the form they just signed.
- Parts with nothing on file stand together in one card (`Nones`), each with the button that adds the first. An empty part always says how to fill it.
- Never a page of only gray lines, nor several amber boxes under each other: what waits is a word beside its place, a row, or one notice.

## 15. A person
A member has eighteen places (`lib/member-places.ts`): Overview; Assessments, Care plan, Notes, Calls and contacts, Tasks, Referrals out, Visits, Messages; Health record, Medicines, Orders and results; Coverage, Authorization, Charges and payments; Documents, Details and family, Case and history.
- They stand in a list at the left, always in view, on a phone behind one button under the name, "Action menu", with the sign of a grid (`MENU` in `platform/Places.tsx`). The name of the open place is the title over its cards, never on the button, so nobody takes one for the other. Two lists of words side by side are two menus, so on a record with places the app's own menu stands as its rail of icons (`Frame rest`, as HubSpot does); the button in the top bar brings it back whole and is remembered for such pages.
- **No coral on a place**, only the sign of Members in the app's own menu. A person in danger is a white card (a gray block on a computer) with one red line and one red button, and the next step's button is quiet while it stands. It says in this order: what it is, why and since when, whether somebody is on it. Calling puts the caller's name on it, and the card says so. What to know before calling (language, interpreter, allergies) stands once, beside or under it. That is on the Overview; on every other place it is one slim line with the same button, so that it never pushes the work down.
- A place without news says nothing in the list; one that is late says so in red ("2 late"). The words come from the server in one answer (`casework/places.ts`), and only what the person may see has one.
- **What opens from a place keeps the frame.** An open note, assessment or care plan has the same list at the left and the same line on top (`modules/members/Paper.tsx`); its own head is its short name, one gray line and its buttons.
- **A place with much behind it says what counts first and leads to the rest itself** (`leads`, `useParts`): Details and family, Case and history. Every field is under "Show all details". What is empty is not listed, but what every record needs says "Not asked yet".
- **What can be pressed looks like it**: a button with words is a gray pill, beside a title, at the end of a row and under a text. The chosen chip is black. How something stands is a word, red only when it is late or wrong.
- **An empty place** is `Nothing` with its `sign`: in the middle of the room, one line and the one button, which then is not in the head as well.
- **A place is one page**: its title, the round help button, and its own main button at the right (`PlaceActions`). What people come for stands on it; what is looked at seldom is a row at its end that opens alone.
- **The top has a limit.** The top holds the way back, the initials, the name, one short line (age and date of birth, by which staff check who it is), the phone and the message sign, and Add. Nothing else. On a phone that is one line of 58px and under it one of 46px with the button for the places, the same on every place. On a computer it is the first line of the white panel, 52px high.
- **A warning stands there only when there is one**, in this order, and only the first is said in full: a person in danger; a safety hold; a real allergy; unsafe to call or to text. "Not asked yet" is no warning: it is work, and stands in the health record and in Also to do.
- **What gives way first** when something new wants to stand on top: every fact that is not needed to know who this is or to keep them safe. It goes to the sheet that opens on the name, then to its place. Nothing is made smaller to fit; it moves.
- **One strong button on a screen.** In a crisis it is the red Call; the phone sign in the bar is then not shown a second time, and no other button on the page is solid. Otherwise it is the next step's.
- **A sign does what it shows.** The phone calls, the bubble writes a message. To write down a call is a note: "Log a call" is in Add with the note sign. Where a call or a text is unsafe, its sign is struck through and says why on a press; it does not vanish.
- **The size of a title follows how much stands around it.** A name in the top is 20px on a phone, 18px inside a place, 26px on a computer, where it has the line to itself. The title of the one thing to do is 22px on a phone and 20px on a computer.
- **The Overview answers four questions in this order**: is anything wrong, what do I do now, what comes after that, what do I need to know (allergies, medicines, last contact). On a phone it ends with the four groups of places in words, so that nobody has to guess what stands behind the name of the place.
- Everything that can be added is in Add, with a search. A window that adds something has an address (`?add=allergy`, `lib/asked.ts`), so a menu, a task or an email can open it.
- The help of a place (`help/place-help.ts`) says what it is in one sentence, at most three steps, and what its difficult words mean. A difficult word on the page itself is a `Term`.
- A record type about a member names its place in `lib/member-places.ts`, or its page goes back to the Overview.

## 16. The way back
- **The arrow goes one level up, always to the same page**: a part to its place, a place to the Overview, the Overview to Members; a consent to Documents, a note to Notes. The trail beside it shows the levels and each can be pressed.
- When that page is in the browser's history the arrow goes back to it, with its place on the page and its filters. When it is not (a link from an email) the arrow opens it in place of this one. So two pages never lead to each other in a circle.
- A page opened from a work queue (Tasks, the Inbox, a list of approvals) goes back to that queue, because the next piece of work is there.
- A page gives its parent with `useWayBack(parent)` or `belongsTo(record, can, object)`. It never calls `navigate(-1)` for a Back button.

## Checking a page
```bash
STATE=<signed-in state> node --env-file=api/.env e2e/open-all.mjs <out folder> /path/one /path/two
```
It opens everything that opens on a page, saves nothing, takes the pictures and lists what is cut, runs off the screen, is too small to press, has a needless search box, two solid buttons or a stored value in its
text. Look at the pictures yourself: it cannot see whether a page says the same thing twice. `docs/requirements/pages-done.md` lists the pages that are finished by this file, with what was opened on each.
