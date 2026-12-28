# SupportSync product: read this first

A California Medi-Cal EHR, CRM and claims product for community care agencies. This file holds the rules the finished
modules share. Reread it, and the code of the modules you connect to, at the start of each module and whenever the
earlier conversation is gone. A module that sets a new shared pattern changes this file in the same commit.

This repository is public: no secrets, no site addresses, no customer or competitor names, no personal details.
`api/test` has a test that refuses the names. Research digests (`docs/research`) and reviews (`docs/reviews`) stay local.

## Where to look
| Question | File |
| --- | --- |
| What happens to a member, step by step, and what is still missing | `docs/ehr-flow.md` |
| Record engine, routes, tests, web building blocks | `docs/engineering.md` |
| How a screen is laid out: layouts, notices, dialogs, choices, phones | `docs/design-rules.md` |
| Words on screen, and the glossary of standard terms | `docs/ui-text-brief.md` |
| Which leading product or research screen a screen follows | `docs/requirements/screen-precedents.md` |
| Requirements by area | `docs/requirements/` |
| Database accounts, what the server needs to start, going back | `docs/setup/database-accounts.md` |
| Faults set aside until the modules are built | `docs/parked-after-build.md` |
| Signing in, the choice of a place, the passkey step and the lock | `docs/handover/SIGN-IN.md` |
| How a change gets online, and who says that a page looks good | `look/README.md` |

## How a module is built
1. Read the research workflow and the leading product for it. Name the precedent in a comment at the top of the file.
2. Put record types in `api/src/objects/<area>.ts`, rules in `api/src/modules/<area>/`, routes in `api/src/routes/<area>.ts`,
   screens in `web/src/modules/<area>/`.
3. Connect it (see "One record leads to the next"). A module that only stands beside the others is not finished.
4. Test the rules with fictional data, walk every screen in a browser at desktop and phone width, then ship.

Never invent a rule, rate, deadline, route, signature or clinical judgment. What the research marks unconfirmed is a
setting that says "Not confirmed". When an outside company is needed, our side is built in full and shows "Not connected".

## Pages
- On a phone, content sits straight on the page: no card or box around a whole screen's content. Sign-in and every page like it stand in `pages/AuthShell.tsx`.
- A page is built from `web/src/ui` (`Page`, `Head`, `Columns`, `Section`, `Lead`, `Status`, `Icon`, `Chart`): read `docs/design-rules.md` and "Design standard" in
  `docs/engineering.md` first. At most one solid button, after the lesser ones; only the “…” of More actions stands after it, at the edge. No subtitle that explains the feature. Older screens still use
  `ss-page` and `ss-page-head`, which stand in the same frame.
- The menu has a short fixed list of areas (`shell/nav.tsx`). A new screen becomes a page in the area where the work
  happens (daily ones first, the rest `more: true`), or a page under Admin when it is set up once. Do not add an area without a decision by the owner.
- Pages that are one kind of work are one page: the others are its views (`platform/Views.tsx`: `useViews`, `ViewTabs`, `States` for the states of a view, `ToView` for the old address), named in `VIEWS_OF` in `shell/nav.tsx` so that search and favorites find each by its own name. No switch between pages that keep their own head.
  Ten things move with a page that becomes a view: the rights of the menu entry, its search words, its help topic and the words of the help steps, links that add a query (`withQuery`), the marked menu entry (`also`), what a person without the right sees, `off`, search by the view's name, and favorites (`was`). A second list of the same records is `within` with `registerListSwitch`.
- A member's lists follow the chosen case (`?case=`, `modules/members/ListCase.tsx`): a list of your own on the member's page adds `ListCase` and asks with `caseWithin(useListCase(id))` (the case, or no case at all), or `inCase(id, row)` for rows it already holds. A step page that became a panel opens by a word in the address (`?find=`, `?thread=1`), so its old address forwards.
- Tabs under the title split one list by state, with the count in the tab. Keep the tab in the address (`?tab=`).
- Under the tabs stands at most one row of pills: the states of the view (`States` in `platform/Views.tsx`). A second choice about the same list is `Narrow` there, a quiet word that opens, or a filter in the list's bar. Never a second row of pills.
  On a phone a list shows its search and at most one line of filter boxes: three or more filters stand in `FilterFold` there (the one word Filter, with how many are set). A search field has its sign inside, whichever way it is built. Two filter boxes stand side by side there, and a filter beside tabs (`tabBarExtraContent`) takes its own line under them, both by themselves (`styles/app.css`). A history's or log's phone row ends with its time by itself (`stacked` in `platform/DataTable.tsx`).
- **The look is defined in one file, `web/src/styles/design.css`**: colors, fonts, eight type sizes, spaces, corners, shadows, columns, cards, the parts
  every page uses and their states. Ant Design's theme (`theme.ts`) reads its values from there. A page uses these names and shared parts; a value that
  is missing is added there, for everybody. A style file of an area holds only what no shared part or word can say about where things stand on its screen.
  Columns that pages share have a name there (`--ss-cols-…`: label beside value, list beside detail, page beside its side column, as many boxes as fit), and a
  card, panel or sheet takes the class `ss-box`; a style file repeats neither.
  Shared values are the normal case. Where one makes a screen worse, or a screen truly needs its own, the screen gets its own style, with the reason on the same line (`/* own: … */`), which the check lets through.
  `npm run lint` in `web` refuses new values anywhere else; what was there before is counted in `scripts/style-baseline.json`, and the counts only go down.
- Layout words (`styles/design.css`): how a box arranges what is in it is said in its class list (`l-flex l-mid l-g8`, `l-grid l-g12`, `l-list`, `l-quiet`, `l-small`, with `ss-gap-top`, `ss-gap-bottom`, `ss-full`). An area's style file never holds a new rule there that a word or a shared part says. Two words that set the same thing never stand on one element. No `style=` anywhere. Sizes and colors only by name (`var(--ss-…)`, `var(--ant-…)`); the build refuses new typed ones.
- Refused: rows of counter tiles that repeat the tabs, card grids where a table belongs, large line art in empty panels,
  green zeros, success banners over nothing, a side stripe on a card.
- A page that is closed, missing, not loaded or without a connection is `platform/Stopped.tsx` (`StoppedPage` outside an agency), never Ant's `Result` with words of its own. A crash shows an error number that support finds in System health. Whether a record is really not there is `isMissing(error)` (`lib/api.ts`), never a bare 404: a stored file that is gone answers 404 too, and its page shows the server's sentence.
- Every `Modal` and `Drawer` asks before typed words are lost (`ui/antd.tsx`, 8). A panel with a way of its own carries `ss-asks`. The line that stays under the top bar while scrolling is `Kept` (`ui/Frame.tsx`).
- `e2e/overflow.mjs` measures every page at six widths; run it after a change to shared styles. What goes on paper is decided once, in `@media print` of `styles/frame.css`.
- The browser tab names the page and never a person (`lib/title.ts`).
- **A visit and its note carry one title**: whose it is and what kind, from the appointment (`visitKind` in `scheduling/visit-rules.ts`): “Walter Greene’s home visit”, the same from Start visit to Sign note; the line under it says the day and how it stands. A note without a visit is “Note for Walter Greene”. A home visit with one member is held on the visit page (`modules/visits/StaffVisitPage.tsx`): the appointment and the day sheet lead there (“Open visit”) and start nothing themselves; what is typed there opens the note.
- **Actions have shapes** (`ui/Actions.tsx`): the one thing that moves a record forward is the only solid button (`Step`, or `reach` of `Head`); a status set by hand opens from the status itself (`State`), never as buttons beside the step; a change that opens its own question (move, book the next, cancel) is a row with an arrow (`Ways`), red and last when it cannot be taken back; a helper for one fact stands beside that fact; edit, delete, copy, print and history are icons and the “…” menu at the top. No row of equal buttons.
- A link to another page says where it leads, never “Open member”: “Walter Greene’s record”, “Visit on Dec 26, 2026”. The step of a page that is written on (sign, start, end) is `reach` of `Head`: in the top bar on a phone.
- **Accessible by itself**: `ui/names.ts` names the fields and orders the headings of every page, `ui/antd.tsx` moves focus into a dialog or drawer and back. Do not repeat either in a screen. A page's words for an icon button are its `aria-label`.
  `/accessibility` is the public statement with the form for reports, answered in the console. `e2e/quality.mjs` checks every page (axe, widths, targets, focus). What stands at the bottom of a page stands at `var(--ss-bottom)`, or the phone's menu covers it.
- **Home** (`pages/WorkHome.tsx`): the coral band says the day once (a figure beside it is not repeated in its sentence), then every part is a card. On a computer all rows keep the same two columns (the wide one and `--ss-side`), and two cards side by side end at one height:
  what stands beside the list takes its length from `useWaitingLines`. A figure of the agency there is drawn in `pages/AgencyGlance.tsx` (`Board`, `Split`, `Fact`); a board of Reports shows only when a person pinned it.
- **Tasks** (`modules/tasks`, `styles/tasks.css`; the two sheets and the day tiles in part 6 of `design.css`): on a computer every list stands on the left and the open task on the right (`BesideTask`, `is-beside`; Asana, Lightfield), two white sheets of one height on Home's gray ground, and the first task is open by itself. Between a phone and that width stands the list alone, and a task opens in a panel.
  Calendar, timeline and workload (`ScheduleViews.tsx`, `TaskExtras.tsx`) are drawn twice: on a computer the days stand across, on a phone the days run down the page. The timeline on a computer is a list with its days beside it; the calendar shows four weeks and starts with the first one that has late work. Workload says who is late first, and whoever has nothing due shares one line. A short form is `ss-lines` in `design.css`: what it is about in large words (`ss-ask`), then its facts as lines of one soft card (`ss-facts`); the new task is the example. On a phone a short panel comes from below, as high as what is in it (`useShortPanel` in `ui/size.ts`). A place to type is white with a line around it and says what goes in it; gray is a card that holds rows.
  The list reads in the order of work: late, Do today (only what is due by today, as Home counts it), approvals and fixes, Next 7 days, then the rest; a new assignment stands with its date and is marked New. Going through the due tasks one by one and “What needs me first” stand under “More actions”. A row of billing work says what to do (`doOf` in `Waiting.tsx`), its reason stands where it opens.
  What a task needs from the record it is about (whom to call, the visit, the stay, the authorization) is `get_task_needs` (`tasks/needs.ts`), read with the person's own access; a new kind of work is one branch there. On a phone it stands in the member's card.
  The board has no trays: a large name over each column, exactly as many columns as fit, on a phone one column chosen from the tiles on top.
  The open task (`TaskDrawer`, `tk-paper`, the same beside the list and in a panel) says in this order: title, how late and due, the words, the member with Call and Write note, checklist and subtasks when there are any, then Details, Files and History folded, and comments. Its one solid button leads to the page of the work when there is one, else it is Mark complete; on a phone it stands at the foot. Snoozing, handing over, a signature and what it does not have yet are under “More actions”. Its words are text until somebody edits them, and lines that give one reason several times are said once (`Told`). The same work for three or more members is one row that opens (`Bundled`), finished work stands under its days, and charges on hold (“On hold”) have a pane of their own: the reasons at the left, the charges of one at the right (`Fixes`). A list with nothing in it is `Clear`. Links are coral.
- **A page of parts** (`<Page cards parts>`, `styles/page-cards.css`): the gray ground with each part a white card, on a phone a strip from edge to edge. The few large figures of a record are `Sums` (`ui/Page.tsx`), once, under its head. Billing's lists stand in `BillFrame` (`modules/billing/PaymentsFrame.tsx`): the views are the title, the states with their count and money are `States`, and a row begins with the member (`Who`).
- **How wide a page is stands in one place** (`.ss-page` in `styles/app.css`, `--ss-page` in `styles/design.css`): it fills the window and stands in the middle once the window is wider than that. No page sets a width of its own; a form or a paragraph inside it may. The column beside a list is `--ss-beside`.
- **A page of the member website** is made of the parts in `portal/parts.tsx`: `Split` (what is read at the left, short lists and who to call beside it), `Card`, `Drawn` for a page with nothing on it yet; rows say the words first and hold one thing to press at the end (`.pt-facts`, `.pt-reach`).
- **What is in the way** is `Notice` (`ui/Page.tsx`): on a redesigned page a white card under its head, with a round sign in its color, what it is, one line why, and at the right what to do. A line about somebody in danger is never folded away.

## Tables and lists
- Every table is `platform/DataTable`. Ant's own `Table` is refused by lint. `opens` is required: `{ to }` when the record
  has a page, `{ run }` when it opens in a panel, `null` when there is nothing to open. The whole row opens; buttons,
  links and checkboxes inside keep their own action. No "Open" or "View" button in a row.
- First column: the name of the thing, in bold. Actions other than opening go in a `…` menu in the last column, except
  the one or two buttons that are the point of a work queue (Accept, Approve).
- A button beside "New" on a generic list is added with `registerListAction(object, …)` (`modules/registry.tsx`).
- Plain record lists use the generic list (`ObjectListPage`): search, filters, saved views, columns, import and export.
  Write a page of its own only for a work queue or when the precedent has a different shape.
- A list that people read on a phone sets `cards={[…]}` on its `DataTable`: each row becomes a card, with the columns named there first.
- A date is a column; "overdue" is a red tag on the row, never a tile. An empty list says "No <plural noun>".

## Records, forms and panels
- An appointment opens in the calendar on its day: a link to one is `/calendar?event=<instance id>` (one date of a repeating one), and `/o/calendar_event/<id>` forwards there when the calendar can show it. Its history is a side panel; "All fields and files" in the panel leads to the record (`?record=1`).
- A record has a page: the generic `RecordPage`, or its own page when the work has steps (note editor, claim, closing).
  Its own page carries the same `Head`: the way back in the top bar, name, status, one line about it, then actions.
  A record that is worked on inside its list (a booking page, an eligibility run) is named in `OPENED_IN` there: its link opens the list with the record open, and "All fields and files" leads to the general page.
  A type with its own page is named in `PAGES` (`platform/FieldValue.tsx`): `recordPath` then leads every list, link and search there, and `historyItem` and `filesItem` in the page's "More actions" open its audit trail and files in a side panel on that page (`platform/RecordPanels.tsx`).
- Create and edit happen in a right-hand drawer (`RecordForm`, `ss-form-drawer`), with Cancel and one primary button that
  names the action. A short question with one to four fields is a `Modal`. A drawer on top of a drawer is refused.
- A date or time picker does the same with what it cannot read or may not take (`platform/pickers.tsx`): it stays, is marked with the reason and stops the save until corrected or emptied. A box of your own that can refuse what was typed reports it with `useFieldProblem` (`ui/field-problem.ts`); nothing may empty, cut or put back typed words without saying so.
- A number box never changes what was typed (`ui/number.tsx`, every `InputNumber`): outside `min`, `max` or `precision` it stays as typed and is marked with the range. A form refuses it; outside a form the screen is never given it (it keeps what it had), and only the save button beside it stops (`lib/save-gate.ts`), never other requests: that is the form's button, the solid one, or a plain button marked `data-saves`; a box that saves by itself stands in `data-saves-itself`. A screen that adds such boxes up sets `data-wrong="empty"`. The server refuses the same and rounds only what the product worked out itself.
- Reuse `FieldInput` and `FieldValue` for record fields. Required fields say "<Label> is required."
- A drop-down that lists people or records searches as you type. With one possible answer, it is filled in.
- Choosing an open time is always `platform/SlotPicker` (the owner's approved design): a month calendar, the only place a day is
  chosen, and that day's times in joined strips under Morning, Afternoon and Evening. Give it `load(from, to)`, `picked`, `onPick` and the
  buttons that use the time (`action`). It fits the width it is given. Write a chosen time with `slotWords` (`platform/slot-words.ts`)
  and a time zone with `zoneName`, once per page. Do not list times any other way. A public booking page stands in `PublicFrame`.
- `Form` from 'antd' is ours (`ui/antd.tsx`, put in its place by `vite.config.ts`): it names every form by itself, so labels in a dialog never point at the page behind it, and it
  clears a server's message (`form.setFields`) when that field changes. Do not take a form from anywhere else; `test/web-forms.test.ts` finds one.
- **Spelling and dictation** belong to every long text field by themselves (`shell/Writing.tsx`, `lib/spelling`): a screen adds nothing. A field for codes or keys sets `spellCheck={false}`; a field in another language sets `lang`; one with a microphone of its own stands in `data-own-mic`.
  Words of health care are `lib/spelling/medical-words.txt`, made by `scripts/make-medical-words.mjs`. Code that takes speech as text uses `useDictation` (`platform/dictation.ts`), and the server asks `voiceProblem`; sound and words are not kept.
- In a drop-down with several choices, Tab leaves the field and changes nothing (`lib/multi-select-tab.ts`, for the whole app).
- Long text that could be lost when a session ends is held with `useTyped` (`lib/typed.ts`), encrypted, and put back after the sign-in.
- What is typed in a record form is kept on the server, and while there is no connection locked on the device for a day (`lib/form-draft.ts`, `lib/device-drafts.ts`): never of a restricted record, a phone number or an address.
- A download goes through `lib/api.ts`, so that a slow one shows its progress and can be canceled (`lib/waiting.ts`).
- A refusal because something is missing on another page is `needs(words, { to, label, may })` (`lib/errors.ts`): the screen offers the button that leads there (`shell/FixFirst.tsx`), only to who holds `may`.
- Closing a changed form asks first. A failed save shows the server's sentence and keeps what was typed.
- Anything that cannot be undone asks for confirmation and says what will happen; a reason is asked for when the
  record's history needs one.

## One name for one thing
Member (never patient or client), Episode, Care manager, Referral (incoming), Outgoing referral, Outreach attempt,
Placement request, Placement, Home (resource family), Medication order, Dose, Medication pass, Order (lab and other), Result, Authorization, Assessment, Care plan, Note, Consent, Charge, Claim, Remittance, Task, Appointment, Outside record, Health summary, Connected app, Time card (clocked hours), Staff time (hours by activity and
funding source), Meal period, Expense, Health plan (payer in
billing), Staff. Agency is the customer; Operator is SupportSync's own staff, in the console only.
**A member's name** beside a task, an appointment or a conversation is the name they go by, then the family name (“Marcus Bell”); a list whose rows are people sorted by name says “Bell, Marcus”. Both come ready from the server (`platform/member-name.ts`: `calledNameSql`, `listedNameSql`, in code `calledName`; on a record `_labels.member_id` and `_listed.member_id` for the types in `NAMES_MEMBER`).
The legal first name stays on claims, plan files, signed papers and in the head of the member's own record. No screen puts a name together.
Stored values never reach the screen: show the picklist label. Add new terms to the glossary in the text brief.

## Dates and time
- "Now" is `now()` from `lib/clock.ts`. `new Date()` and SQL `now()` or `current_date` must not decide anything.
- "Today" is the agency's day: `agencyToday(ctx)`, `dayIn(zone, at)`, `addDays` in `lib/agency-date.ts`; in SQL `agency_day(…)`;
  on the web `agencyToday()` in `lib/format.ts`. A test refuses UTC shortcuts.
- Business days and holidays come from the agency's one calendar (`addBusinessDays`, `agencySetup(id).calendar`).
- A moment is shown in the person's own time zone when they chose one, else in the agency's (`clockZone`); a day is always the agency's. On the web with `formatDateTime`, `formatClock` or `zoned(value)`; `dayjs(value).format(…)` alone shows the computer's clock.
- A date is shown as "Dec 22, 2026" and typed as MM/DD/YYYY (`DateInput`, with `showTime` for a moment; `console/DayInput` outside an agency). Other pickers come from `platform/pickers.tsx`: lint refuses Ant's own, with which a typed date can be lost. Never a native date input, a two-digit year or a time without AM or PM in a format list.
- A deadline that counts from a decision needs that decision's date on file. Without it the date stays empty; it is not guessed.
- Counted words: `count(n, 'day')` in `lib/words.ts`.

## Permissions and privacy
- Each record type has view, create, edit and delete; anything else is a named permission in `platform/permissions.ts`,
  given to roles in `platform/default-roles.ts` (existing agencies receive it through a start-up step like
  `modules/compliance/role-sync.ts`).
- Export, print and approve are rights of each record type too (`<type>.export`, `.print`, `.approve`), beside `data.export`: code that makes a file of records calls `assertExport`, a printed record `assertPrint`, a decision `assertApprove`
  (`platform/record-rights.ts`), and the web asks `can('data.export&<type>.export')`. A document category can be closed to all but some roles, teams and people (`doc_category_access`, in `copyClause`).
- The server decides, every time (`requireMember`, `assertCan`, the engine). The screen hides what the role cannot do.
- "Own" and "team" record access is about members and a person's work. The agency's shared lists (programs, plans, templates, partners) are named in `platform/agency-wide.ts`;
  every record type without a member link is in one of its two lists, or a test fails.
- A failed question to the database is never read as "nothing found" where something depends on the answer (sending, billing, collecting files, consent): no `.catch(() => [])` there.
  Use `ifMissing` (gone or closed to this person), `ifRefused` (the rules say no) or `logFailure` (a side step) from `lib/errors.ts`; a test refuses the rest.
- A record about one member links only to that member's records: the engine checks it on every save (`sameMember`). Code that takes a member and another record as separate inputs checks that they belong together.
  `test/assistant/one-member.db.test.ts` sends two full records past every AI place and form; a new place that reads a member's record is added there.
- Every query is filtered by `agency_id`. `{ system: true }` is only for the system's own work.
- The database keeps agencies apart by itself: each question runs for one agency, and a table shows only its rows (`docs/setup/database-accounts.md`). `requireMember` names the agency of a request. A job goes through its
  agencies with `inAgency(id, …)`, a page without a sign-in finds its agency with `queryAs('public', …)` and then calls `enterAgency`. Work over all agencies needs a named way (`WAYS` in `db/scope.ts`). "This work names no agency" means one of these is missing.
- **An Operator reads no row about a member**: the database refuses it (`no_operator` in `db/isolation.ts`, error SS020) from `requireOperator` on, and shows a support access only the members it names. Console work that has to count or work on an agency as a whole runs in `operatorWork('<name>', …)`,
  as small as possible; the names are `OPERATOR_WORK` in `db/scope.ts`. A new one is a decision, and what it answers is a number, never a record.
- **Encrypted values** (`docs/setup/encryption-keys.md`): a field that names a person at a payer, or holds a payer's message, is `sealed: true` (found by its keyed hash `<key>__match`, whole numbers only) or `sealed: 'whole'` (never searched). A table beside the record types is named in `SEALED_TABLES` (`platform/sealed-tables.ts`).
  The engine and every read do it by themselves; the database refuses such a value in clear (`must be stored encrypted`). SQL written by hand compares `x.cin__match = matchKey(agency, 'cin', value)`, writes with `storedValues`, `sealedJson` or `sealValue`, never asks inside the JSON (`->>`): what a question must find gets a column of its own.
  A key made of such a number holds its hash, never the number (`exchange/keys.ts`). Files are written and read only with `platform/kept-files.ts`.
- An ID in a setting or a list is checked with `assertOurs` (`platform/ours.ts`). A look-up of a person by email uses `queryAs('sign-in', …)`: inside an agency only its own people are there. Background work on shared documents and registers uses the way `shared-data`, which sees no agency. `test/platform/every-surface.db.test.ts` and `every-job.db.test.ts` ask every route, action and job; `SURFACE_ONLY=<pattern>` asks a few.
- A new table has `agency_id uuid not null references agency(id) on delete cascade`. One that belongs to no agency, or gets it from its parent, is named with the reason in `db/shared-tables.ts`. A lock number stands in `db/locks.ts`. `test/platform/isolation.db.test.ts` checks all of it.
- **Sensitive tags** (`sensitive_tags` on notes, documents, incoming and outgoing referrals, cases, outreach attempts, appointments, consents, plan forms, conversations and chart entries, care plans, transitions, placements, deliveries and the rest of a case's work; `platform/sensitive.ts`): nobody opens a tagged record before the privacy officer approved the role or person, and then only with a reason.
  The database refuses a tagged row to every question that did not open it, and its words and file are encrypted (`db/tags.ts`). Lists, counts and reports therefore need nothing. Work that must reach tagged rows (a charge, a legal hold, a check of
  medications) runs inside `openTags('<way>', …)` with a way of `TAG_WAYS`, as small as possible, and what it shows a person is neutral or filtered: `tagsSql(alias)` in SQL, `mayOpenTags(ctx, tags)` before opening one, `orOpened(alias)` and `isOpened(row)` beside an older check of `sensitive`.
  What a wider circle reads runs in `closedTags`, and every AI place from its first record on in `closedToAi` (`modules/ai/generate.ts`), or `generate` refuses. Words that are kept in another table than the record are named in `TAG_CHILDREN` or `TAG_RECORDS`, with every column that holds words. A file is read with `readBlob` or `readStored`, never from its path. What came from outside is kept with `keepBlob` or `keepUpload`, or shown to `assertClean` before it is read (`documents/storage.ts`; `virus-check.test.ts` holds the doors); `keepBuffer` is only for what the server made. On the web a page of a taggable record adds its tag steps with `useSensitiveTags` and a request made by hand sends `restrictedHeader()`.
- **A record type that belongs to a case** is `taggable: true` and takes the tags of what it links to by itself (`noTagsFrom` names links that give none). `aboutMemberOnly` says which rows are about the whole member and lose the case instead (a consent for video visits),
  unless their own words give the case away (`tellsRestricted`, `modules/security/telling-words.ts`): that one closes, others see “Restricted consent” with its dates, and every check of a consent still counts it (`withClosedConsents`, way 'consent check').
  Its texts and JSON are sealed, so SQL cannot filter by them: a column that SQL must read and that holds no words is named in `unsealed`. After a new type becomes taggable the start-up step `restricted_records` tags what is on file.
  Every record type with a link to a case is one, unless it must stay readable for billing or as a list of work (authorization, charge, task, disclosure, grievance, incident); those name the case and its program neutrally.
  A task on such a case is seen only by who is approved for its tags, not even as a hint: a list of tasks written by hand adds `taskSeenSql` (`modules/tasks/sensitive.ts`), and a count may include it only as a number. When its person loses the approval, `placeTasks` gives it to somebody approved with its date, or asks the privacy officer to approve somebody.
  For an approved person who has not opened the case the task stays neutral: its details are fields `withCase` (empty until the case is open), and `createTask({ words: true })` moves a subject that repeats somebody's words into them. What a signature request is found by stands in `keys`, never a word. A check of capacity, money or limits counts closed rows with `openTags('capacity' or 'billing')`
  and answers with a number. Who works on a restricted case still reaches its member through `restricted_care` (`platform/restricted-care.ts`). A page of such a record puts `OrRestricted` around its "not found".
- **The calendar of a restricted case**: the time stays taken, without a word of whose it is. `loadRows({ tagged: true })` reads such rows too, `rowOpened(row)` says whether this person opened it, `presentInstance` makes the neutral entry, and `open_with` is there only for somebody on it who is approved. A title for others is `titleOutside`, for this person `titleFor`.
  After a save the row is read with `freshRow`. A page behind a member's own link calls `enterTagsBy('own link')` after `enterAgency`. An outside calendar, a feed and a text to the member get neutral words only.
- **The name of a program** (`platform/program-name.ts`): beside a member, a program with a tag reads "Restricted" for whoever did not open the member's tagged records. SQL takes the name from `programNameSql(program, member, row)` and filters, groups, sorts or counts by
  `programIdSql(id, member, row)`; code asks `programName` or `mayNameProgram`; a case in a list to choose from is `caseNameSql`; words others read too (tasks, notices) take `programWordSql`. The engine and the reports do it by themselves. `test/platform/program-name.test.ts` refuses a query that reads the name itself.
  The ID leaves no answer either (`hideProgramIds`, for every route of staff). What says as much as the name (a procedure code, a diagnosis, a reason) is a field `withProgram`: empty for whoever neither bills (`service_line.view`) nor opened the records. Totals without a member keep the name, unless the total is one member's.
- **A sensitive record before there is a member** (a referral to a program with a tag, `modules/intake/restricted.ts`): it takes the program's tag in the engine, whichever way it arrives, and gives it to the case. It is opened by itself (`{ object, record_id }` in place of `{ member_id }`), with its files
  and plan forms. Its owner and whoever gets a task, a notice or the work of a colleague is somebody approved (`approvedStaff`, `whoMayHear`); the words are neutral and give its number. A list of work shows it through `closedRecords`. An email of the intake mailbox is read only with `intake.mailbox`, because nobody knows yet what it is about.
  A lead, a request and the eligibility check of a lead follow the same rule through their `program_id` or their lead (`memberFrom` names the field with the later member, because such a type has no `member_id` of its own). A website form or booking page names its program, so that an answer arrives closed (`takeInquiry`). When a lead becomes a restricted referral, the lead closes with it.
  Rows of a plan's data file name everybody in it: only people who work on plan files read them.
- **Part 2 mode** (`modules/security/part2-mode.ts`, Compliance settings) is on at an agency with a substance use treatment program: only then does the Part 2 tag exist, every text and email to a member or helper is discreet, and the
  database rewrites a notification that names such treatment or opens a tagged record. With real records it needs the clause in the agreement register (`agreements` in `platform-console/tenant-info.ts`, set on the agency's page in the console).
- **What a page may load** (`contentPolicy` in `web/vite.config.ts`): our own files and our own server, nothing else. No analytics, advertising or session replay, ever. A new outside address is added there with its reason; look at the built app
  (`vite build`, then `vite preview`), because the policy does not stand in the development server.
- **The server's log** (`lib/safe-log.ts`) holds the pattern of an address and the kind, code and place of an error: never an address, a search, a network address or a value. Log the error itself (`console.error('What failed', error)`), never its `message`.
- **Work without a connection** (`modules/offline`): one store, one outbox and one list of received items for the whole product; no module keeps its own copy on a device. What can be made offline is a kind (`registerOfflineKind` in `offline/kinds.ts`)
  that runs the function of its screen inside one transaction with its line in the list, so each item counts exactly once. What cannot be saved is never dropped: changed meanwhile goes to its author, no longer allowed goes to a supervisor. A device keeps only a visit the person
  chose, for 24 hours, and never a tagged record, a confidential address or a safety hold (`offline/pack.ts`). The role needs `offline.use`, which no role has by itself; a trainee never. Whatever ends a person's access calls `removeDevices`. Signatures and care tasks need a connection.
  In the browser the store is `web/src/lib/offline` (`keep` puts something in the outbox; no screen stores anything itself) and its pages are `modules/offline`. The device opens with the person's passkey or an offline password of its own (`vault.ts`): 24 hours after the last
  sign-in, asleep after signing out, gone after ten wrong tries. An open note keeps its words on the device when the connection drops (`useNoteDraft`).
- **A person's own record** (`ctx.ownMembers`, their own and that of whoever they act for on the member website) opens to nobody through their staff role, whatever the role, and they change nothing in it: the engine asks (`accessSql`, `mayPutMembers`). A list written by hand gets it with `openSql`.
- A safety hold is lifted only by a supervisor or the Safety Administrator (`lockOf` in `platform/staff-roles.ts`). Contact details do not change on the member website while it stands.
- Every address that answers without a sign-in is named in `OPEN` (`app.ts`). Any other one that sends an answer without having asked who is there is stopped by `refuseUnrecognized`.
- A code goes to no phone number that more than one person shares (`messaging/send.ts`).
- A picker shows what the person may open, and nothing else: `RecordSelect` or `LookupInput` in the web app (`web/src/lib/lookup.ts`), `POST /api/o/:object/lookup` on the server. A chosen record they may not see reads "Restricted".
  Work that must find a member outside the caseload names its purpose (`platform/lookup-purposes.ts`: booking, intake, filing, reporting; `/api/meta` puts it on the member field of a form), asks for enough to know the person, and is logged. The same file lets that work save the member and writes the choice in the audit trail; every other save refuses.
  A step that saves as the system asks first: `mayPutMembers` for an entry in the calendar, `assertSubject` for a letter, form or signature request, `getRecord(ctx, 'member', id)` for the rest.
  A list written in SQL by hand adds `openSql(ctx, object, column, p)`, or it shows other people's members; `test/security/caseload.db.test.ts` asks every list as four limited people, with a record of every type and status (`one-of-each.ts`, from the registry). A new list asked with POST is added to `ASKED` there. A masked field answers no filter, sort or total.
- A file about a member opens with another record only when the person may open the member or the record is part of that member's chart. A task, a lead or an organization the file hangs on is not enough (`memberFileSql` in `documents/files.ts`); code that opens a file through a record passes `via`.
- Restricted rows use `restrictedField` or `rowFilter`, so lists, totals, exports and links all obey them.
- A value hidden from this person reads “Restricted” on every way out: never No, never empty, never zero (`HIDDEN_ANSWER`, `isHidden` in `clinical/forms-eval.ts`). Scores, warnings and what stops a form are worked out from the real answers on the server; a warning from a hidden answer keeps its place in neutral words (`neutralAlerts`). The browser never works them out from dots.
- A check never stays silent because something was hidden. A new medication or prescription is compared with everything on the chart by `sameOnChart` (`modules/meds/chart-check.ts`): a match with something restricted
  is told in neutral words to the person who orders, needs a reason, and is logged. Only that entry opens, for that person and order, in a medical emergency or after the privacy officer approved it (`modules/security/match-access.ts`). A list, date, measure or count that leaves restricted records out says so with `LeftOut` (`web/src/platform/LeftOut.tsx`), always in the same words, and an AI text with `NotRead`.
- A record type with its own circle of readers sets `ownAccessRule: true` (its `rowFilter` is the whole rule), one that only a
  special permission may change sets `writePermission`, and one all staff may read sets `everyoneViews`. Reports obey the same rules.
- Compliance items (grievance, incident report, privacy incident, records request) are never seen by the staff member they are
  about. Their tasks and notifications give the item number only. A member under a legal hold cannot have records deleted.
- The member app has scopes (`modules/portal/access.ts`); a new page gets one there, and a helper sees it only when granted. Restricted
  rows go through the same check (`decide`). A lab result shows only after it is shared.
- What a member of 12 to 17 permitted alone is never told to a parent, guardian or helper, not even that something was left out: `givenAloneSql` (`documents/minor-rules.ts`) finds it, for records packets, the accounting of disclosures
  and the documents of the member website. A new way in which a helper gets papers, lists or letters asks it too. The papers of a member's own records request are for the member only.
- What a member does in the member app is recorded with `portalCtx` and no staff author, and shown to them in English and Spanish.
- A second person approves what one person must not decide alone, and the person who asked cannot approve.
- Emergency access (`modules/security/emergency-access.ts`) opens one member to one person for 24 hours through `emergencyClause` in `platform/care-access.ts`.
  Code that writes its own access filter instead of using the engine must add it or leave the record closed.
- **A confidential address** is kept apart: lists, reports, exports and the audit trail leave it out by `apartRows` and `withoutAddresses` (`platform/confidential-address.ts`). Code that writes its own list or file asks them too.
- **An outside auditor** (`modules/compliance/auditors.ts`) reads the approved programs and days until the approved end and nothing else: `ctx.auditor`, and `auditorClause` (`platform/auditor-scope.ts`) in a query of your own.
- **A PDF can be read aloud**: one drawn with pdf-lib begins with `tagged(doc)` and ends with `saveTagged`, one with pdfkit comes from `taggedKit`; a file of somebody else that is filled in goes through `keepTags` (`lib/tagged-pdf.ts`). A picture on it gets `described`.
- **An outage** (`modules/compliance/outages.ts`): a record whose own time lies in a closed outage says "Entered after outage" by itself; a new kind of record with a time is a line in `WHEN`.
- **Read-only time** (`platform-console/read-only.ts`): while it is on, every request that changes something is refused. A new POST that only asks matches `ASKS` or is an action with `effect: 'read'`.
- **Paper**: printing and exporting need `feature.print`, and a route that makes a paper calls `refusePaper(ctx)` (trainees). `PrintedBy` puts who printed, for which agency and when on every sheet. Several parts of a chart are printed by `clinical/chart-paper.ts`.
- **Work while the system is down** is `modules/compliance/downtime.ts`: a new daily list or log that staff cannot do without is a part of its kit.
- The sign-in cookie counts for a change, and for a live connection, only when the request came from the app itself (`lib/same-site.ts`, one check for every route). A new address of the app goes into `WEB_ORIGINS`; the cookie belongs to the server's own host, never to the whole domain.
- **Whose tab it is** (`web/src/lib/who.ts`, `api/src/lib/tab-person.ts`): all tabs of a browser share one sign-in, so every request says whom its tab was opened for and the server refuses it for anybody else (409 `other_person`) wherever it learns who is signed in; a tab that hears of a sign-in or sign-out, is looked at again, or gets an answer for another person clears itself and starts again for whoever is there now. A screen adds nothing; code that reads the session by itself calls `refuseOtherPerson`.
- A link in an email proves nothing by itself: joining, and a new password for staff, also need a code that an administrator hands over (`joinCode`, `recoveryCode` in `workforce/access.ts`) or the person's authenticator app (`staffProof` in `portal/recovery.ts`). An agency of kind `production` always has two-step sign-in (only our own sales workspace, which holds no members, follows `OPERATOR_TWO_STEP=off` with the console: `policyHere` in `platform-console/two-step.ts`). A step that exports, or changes a role, an account or security, is listed in `STEP_UP_ROUTES` or `STEP_UP_ACTIONS` (`security/signing.ts`).
- **Signing in** (`auth/devices.ts`, `auth/policy.ts`, `auth/sessions.ts`): staff of a real agency use a passkey, or a password with an authenticator where the administrator allows it (`signInLacks`). A screen of staff locks after its idle time and keeps the session: a locked session opens
  only `/api/session` and signing out (`OPEN_AUTH` in `app.ts`), so every area with a sign-in mounts `ScreenLock`. The lock opens with what the person signed in with (`passwordUnlocks`): the password after a password, only the passkey after a passkey; unlocking never raises a sign-in.
  The way in is one flow: sign in, “Where to?” (`/choose`, each time an account has more than one place; `doorsOf` in `auth/doors.ts` names them and what each still asks for), and `/sign-in/confirm` for whatever is missing (`stepBefore`), which then goes on. No page asks for a passkey or a second step in a way of its own. Whatever changes a way to sign in asks `mayChangeWays` and tells the person (`tellStaff`).
- **Single sign-on** (`auth/sso.ts`, `auth/sso-protocols.ts`, `security/single-sign-on.ts`): an agency's own identity provider says who somebody is, never what they may do. Such a session opens that agency only (`onlyFor`), not another one, the member website or the console; without a second step at the provider the person's passkey is asked for (`sso_confirm`).
- **Limits of one person** (`platform/within.ts`): programs and sites on the membership narrow every read in `reachSql`; a query of your own that reads members, episodes or their records goes through `accessSql`, never around it. Access that comes only from having cared for somebody ends with that care (`endedClause`). **Opening a restricted record** (`platform/opening-reason.ts`): `getRecord` with `audit` answers 428 `opening_reason` until the person gave a reason; web `api()` asks and sends again. Substance use treatment records also ask for the basis. What waits on a device for a connection goes through web `lib/sealed-store.ts`, never as readable text.
  A sign-in that was not made just then (`fresh`) proves nothing for a signature or a locked screen. An address that somebody typed is fetched only after `assertPublicAddress` (`lib/public-address.ts`).
- **Support access** (`platform-console/support-access.ts`): an Operator opens an agency's records only with that agency's approval, a passkey and an end within 4 hours. Operators need the same second step at sign-in as staff (`secondStepLacks`). `ctx.support` then only reads: `supportMay` lets through reads and lists, never a file, export or setup page, and of the assistant only its rules library (`toolsFor` in `assistant/tools.ts`), and `supportAnswers` stops every answer that is
  a file. Each request is in the agency's audit trail with the number of the access. A step of an Operator on `/api/console/agencies/:id/…` of a real agency names the agency's written request (`reference_needed`) and needs training and agreements on record (`assertPapers`).
- **Trainees** (`platform/trainee-grants.ts`): they read on the screen and print, download and export nothing (`platform/trainee-limits.ts`, by address and action name); a print, download or export button on the web asks `can('feature.print')`. a safety hold closes the member to a trainee, and approvals for tags never include one. Their supervisor of record opens one member by named tags until a day within the placement
  (`workforce/trainee-grants.ts`). `approvedTags(ctx, memberId)` needs the member to count such a grant. A step that sends something outside calls `assertMaySend`, which gives it to the supervisor.
- **Roles** (`platform/staff-roles.ts`): the main role (`membership.role_id`) names a person's work and decides where work is routed; additional roles with dates (`staff_role`) only add to what they may do. Whether somebody may do a thing is `ctx.can`, and in SQL `held_permissions(m.agency_id, m.user_id)`, never `r.permissions`;
  how far they see is `reachOf(ctx, object)`, and what is given to a role asks `heldIds(ctx)`. Who gets the work of a role is `holdersOf(agencyId, roles)` (`platform/by-role.ts`), which knows the agency's own copies and additional roles; a person is asked with `hasRole`; who may do a thing, with the roles that go first, is `ableTo`; a list of roles that the agency chose itself is compared with `heldKeys(ctx)`; a test refuses a bare `r.key = '…'`. What a role can never have is `lockOf`. Whether somebody is in training is `isTrainee(ctx)`, which also knows roles made from Trainee; a safety hold stops a trainee whatever their role opens. A role somebody had is retired (`retired_at`), so a list to choose from adds `retired_at is null`. The administrator of a real agency opens no cases (`no_cases`).
  Access ends in one place only, `endAccess` in `workforce/leaving.ts`, whichever way it comes: sessions, authenticator, devices, shared lists and open work. What somebody must read or learn follows every role they hold (`held_role_keys` in SQL):
  whatever adds a person or changes a role calls `settleDuties` (`workforce/duties.ts`). A step of offboarding that the product can see for itself has a kind in `workforce/offboarding.ts` and is ticked there. Nobody approves their own request.
- **Access to a field**: per role on standard and custom fields (`platform/fields.ts`); with several roles the widest counts. A hidden standard field stays readable to code and leaves only the answers, so a check never goes silent. What nobody can hide is `SAFETY_FIELDS`.
  A masked or protected value (`display: 'masked'`, `kind`) reads as dots everywhere; one value opens through `show-value`, with an audit entry. A field with `sealed` is stored encrypted: SQL finds an equal value by its `__match` column (`matchKey`), and it cannot be filtered, sorted or totaled. The rules of a stage (`moves_to`, `required`, `roles`) stand on its picklist value; every move is kept in `stage_move`.
- Every new password goes through `passwordProblem` (`auth/passwords.ts`). Sign-in limits are read from `policyOf(agency)`, never from a constant.
- Notifications, emails, tab titles and addresses carry no member name and no health detail.
- A member's or lawyer's signature is given by that person. Software and staff never sign for them.
- A field whose restricted parts only its own screen can hide (form answers) is marked `ownScreen`; generic lists, exports and history leave it out. A match or count the person may
  not open is counted, never named (`visibleIds`). Code that deletes a record without the engine calls `refuseHeld` first (`platform/holds.ts`; `heldIds` for many, `heldAbout` for something that is no record). Code that erases for good calls `refuseKept` (`modules/compliance/keeping.ts`), which asks the holds and then the retention schedule.
- Views of member data and every change are written to the audit trail by the engine; own routes call `audit(…)`. A read that opened tagged records, or one by support or an outside auditor, has its entry before the answer leaves, or no answer (`platform/audit-requests.ts`). A refusal, a search and a step that wrote no entry are added for every route by themselves (`platform/audit-requests.ts`).
  Entries are only added: the database refuses a change or deletion (`APPEND_ONLY` in `db/shared-tables.ts`), words can only be hidden, and each night the chain is recomputed (`platform/audit-chain.ts`). Long texts of a change stand sealed in `audit_words` and the entry holds a pointer: whoever shows or exports `changes` passes them through `withWords` (`platform/audit-words.ts`). Whatever reads the trail asks `assertAuditOpen` (`modules/security/audit-log.ts`): everybody but the privacy officer gives a reason first.
  **What changed** (old and new values) is shown, sent or exported only through `readableChanges` (`platform/change-gate.ts`), which hides there what the record hides from this person. `changeLines` and `recordHistory` do it by themselves; a module that hides values with `registerPresenter` says the same of their history with `registerChangeRule`. `test/platform/change-gate.test.ts` finds a reader that goes past it.
  An export of more than one record says how many (`rows`), an opened restricted record says `restricted`:
  the signals for the privacy officer (`modules/security/signals.ts`) count both. A signal names no member and opens no incident; a person decides.

## Records from and to other organizations
- Every format (C-CDA, CCR, FHIR, HL7) is read into and written from one shape, `Summary` in `api/src/modules/health-exchange/model.ts`.
  A new format adds a reader or writer there, never a second import path.
- Nothing from outside enters the chart until staff choose it on the review page. What leaves goes through `canDisclose` and is logged.
- The disclosure log has one writer, `writeDisclosure` (`modules/compliance/disclosures.ts`; `logDisclosure` checks consent first and then calls it). The entry and the handing over to the sender stand in one `atOnce`, so neither exists without the other. A document's tags are passed as `tags`: the categories must name them, and what is tagged as abortion or sensitive services leaves for another state only with a release for that recipient. A refused try is kept with `keepRefusal`. Substance use treatment records
  sent under a consent carry the federal notice and the consent’s scope (`part2Page`, `part2Statement`); a send recorded by hand asks for it with `Part2Notice`. Entries are never edited: `correctDisclosure`.
- A record type that only the product's own steps write is `addOnly: true, kept: true`: the general screens then offer no new, edit, copy, import or delete.
- `modules/exchange` is health plan data files; `modules/health-exchange` is members' health records.
- Apps read records at `/fhir/<agency>`. A member's app gets what the member app shows, a staff app what that person's role shows,
  a partner's system what consents allow. New clinical record types are added to `fhir.ts` and `collect.ts` together.

## Importing
- A spreadsheet goes through `modules/imports` (match, check, import, undo) and a whole prior system through `modules/migration` (staging, field mapping,
  trial run, review queue, reconciliation, four approvals, cutover, rollback). Its stages have the agency's names and its own ones between the eight standard ones (`migration/stages.ts`): compare with the standard keys only. A new record type for the migration is one line in `migration/targets.ts`.
  Do not add another upload path for records.
- A trial run does the real work inside `rehearse` (`db/client.ts`) and takes it back; `outside(…)` keeps a line such as a log entry. Code that runs in it must
  not reach anything the database cannot take back (mail, files): check `rehearsing()`.
- Work about a person waits until the person is settled (`held`), and a record known by its prior ID is linked, never added again.
- A write by an import passes `quiet` (no automations, tasks or messages) and `incomplete` (what is missing is listed, never guessed).
- Records from a prior system (`legacy_record`, `legacy_claim`, `legacy_open_item`) are kept as they were: no edit, no signature, shown with "Signed in prior system".
  IDs of the prior system are in `import_external_id`; `byPriorId` finds a record by one. Staged data is never shown to the assistant, and a password column is never shown to anybody.

## Packages, off switches and sending
- What an agency bought is applied once per request (`platform-console/holdings.ts`): a permission of a module it does not hold is taken out of the person's access. Each new record type, named
  permission and route area belongs to one module there, or to the floor that is never taken away (records requests, incidents, grievances, holds, the audit trail, the export). A test checks each.
- A demo or trial agency works like any other inside: any name, any file, any import (people show it to customers). What it never does is send anything out (`outside.ts`).
  An ended module is hidden after the days the contract gives (`graceDays` on the agency); with none recorded it stays readable. The nightly checks read each agency's export back against its records and rerun the tests of stored plan forms (`health.ts`).
- A module that ends has two states. While work that the agency must finish by law or contract is open (`duty` in `endings.ts`), it can be finished and nothing new starts (`closing`); after that its
  records are read and exported (`read_only`). A new kind of open work is one line in `OUTCOME`; what finishing may still add is in `CLOSING`.
- Background work is set with `every(…)` or `once(…)` (`lib/jobs.ts`), never with a timer of its own: it starts only when the tables of a new version are done.
- A job over all agencies filters with `moduleOn(id, module)`, or `moduleOpen` when it watches over open work. An action that is a legal or contract duty sets `duty: true`.
- Everything that leaves for a payer, plan or registry asks `sendGate` first and handles `real`, `simulate` and `stop`. Stopped and simulated work says so in every list and is never counted as sent.
- The last check at every door to the outside is `platform-console/outside.ts` (`beforeLeaving`, `reachesOutside`), asked right before the connection opens. An agency without a mark counts as a demo and
  sends nothing. A new file that opens a connection fails `outside.db.test.ts` until it asks. While email is held, only `MAIL_TEST_RECIPIENTS` get any, sign-in
  and setup emails too: whoever may send such a link gets it on screen instead (`auth/held-link.ts`).
- **Outside services** (`platform-console/processors.ts`): every company that may touch an agency's data is in the register, with its data, region and agreement, and a real agency reaches it only while it is approved there. A new vendor passes itself to `beforeLeaving(agencyId, door, { service, provider })` or asks
  `processorProblem`; a payer or plan that is asked directly is none. Tests approve a made-up one with `approveService` (`test/approve-service.ts`).
- **An outside service that is off** (`integrations/held.ts`): a send refused by an off switch can wait until the service is back; its sender is registered with `registerHeldSender` and sends again by itself. A fax number is checked with `integrations/fax-numbers.ts`, and a call a vendor repeats is taken once through `integrations/repeated-calls.ts`.
- **Wording for members** (`assertWordingApproved` in `documents/templates.ts`): at a real agency a letter, packet or paper to sign goes to a member only from a template an administrator approved (`approve_document_template`; new words take the approval away). A new way to use a template calls it. The page needs nothing: `api` offers the approval and sends the request again.
- When no Operator can sign in, `OPERATOR_GRANT` in the server's configuration adds one with named permissions, once (`server-operator.ts`). Never write an Operator into the database.
- Each staff account holds one seat (`usage.ts`); a released seat keeps the person out (`no_seat`). Limits are soft: they are shown and told, and stop nothing. A meter is counted from the records and names
  nobody; a new one is a line in `METERS` and in `count`. Amounts are only what an Operator entered from the signed order (`billing-records.ts`).
- The menu asks for the module of an area too (`areaOf` in `web/src/modules/registry`). A duty that must stay reachable has its own key in `/api/meta` (`duty.required_reports`).
- Setup travels between agencies only as a pack (`packs/`): compared first, installed, and taken back item by item. What every agency gets from SupportSync is named by the section's `standard` and not carried.
  Test copies of an agency and the quote document are not offered. An agency is closed step by step (`tenants/closing.ts`); closing deletes nothing. A new way in or out of an agency is added to `CUT` there.
- System health (`health.ts`) keeps address patterns, counts, codes and times: never an address, a message or a name. A new background queue is a line in `QUEUES`, a new outside connection a line in `LINKS` (`modules/integrations/links.ts`) and an entry in `integrations/catalog.ts`, which is the agency's page Admin, Integrations; a rule in
  `findings` opens one alert per cause and closes it by itself. The public `/status` names a part only while it is offered, and calls it working only when it was measured (`measured`). Incidents and release notes are in `operations.ts`; an incident holds no personal information and is not resolved before the privacy question is answered.
- **A text or email to a member or helper** goes through `sendToPerson` (`modules/messaging/send.ts`) and nothing else: say who, what for (`SEND_USES` in `uses.ts`; a new purpose is one line there) and the words or an
  approved template. It checks every sending rule now and again when the message leaves, and answers with the reasons when it may not go. `queueOutbox` is for staff and for people outside only.
- **An agency's own domains** (Admin > Texting and email > Domains; `messaging/own-domain.ts`): emails leave from its domain (`fromAddressOf`) and its member website answers at its address only while the DNS records are right; two wrong checks fall back by themselves. A link to the member website is `memberLink`;
  words that must not show whose they are go through `neutralLinks`. At such an address only `MEMBER_ROUTES` answer (`lib/own-addresses.ts`), and a passkey is offered only where `passkeysHere()` says so. Setting up the servers: `docs/setup/own-domains.md`.
- **Texting numbers** (Admin > Texting and email > Numbers; `messaging/numbers.ts`): a person is answered from the number they last wrote to. A text without a written agreement goes only from a number confirmed free to the member, at most 1 a day and 3 a week (state rules `text_day_limit`, `text_week_limit`; no agency can change them).
- **Danger in what a person writes** (`modules/crisis`): every text of a member or visitor passes the word check before the answer leaves. What comes through `/api/portal` and `/api/public` does so by itself (`door.ts`); code that keeps a message or an entry calls `heard(agencyId, { memberId, where, link, … }, ...texts)`, or `wroteHere` to say who wrote and where staff read it, and a safety question answered with yes goes through `heardForm`.
  Clear words alarm at once; words that may be harmless are read for meaning by the assistant (`meaning.ts`), and when it is off or late a person is told without the automatic 911 text (`unclear`).
  A message that nobody could read for meaning in time, or that the assistant is not sure of, makes one task to read it (`askToRead`). `scripts/try-danger.ts` measures it with the real provider on `danger-fresh.ts`; never repair words or instructions with those sentences.
  A form that staff fill in raises the same kind of task for an answer about safety that cannot wait (`dangerAnswer` in `rule.ts`). It raises one mark for a person: urgent tasks and notices that nobody can turn off (`safety.crisis`), the conversation on top, and the help numbers on the person's screen (`ui/SupportNow.tsx`). Only a person closes it, with what was done or a reason; in its task the notice alone has the call and the closing, and nothing else there calls or completes. Only the care team closes it, and only they read what it is about (`platform/alarm.ts`: `closesAlarms`, `readsAlarms`): everybody else reads “Urgent: call the care team” and can say “I’m on it” (`start_on_crisis`). The subject of such a task, its link and the lines of a conversation never name the cause, which stands in the first line of the details. New words of danger go into `words.ts` (`sure` or `unsure`) with a sentence in `test/messaging/danger-sentences.ts`, and one that must stay quiet beside it.
- **Discreet notifications** (`discreet_notices` on the member; a safety hold turns them on): `decide` and the last door in `sender.ts` replace the words, subject, sender name, link and files of every text and email
  (`messaging/discreet.ts`). Each use in `uses.ts` says what stands in their place. Words that would be lost do not go at all. `test/messaging/discreet.db.test.ts` runs every use.
- **Who gets notices**: a member marked “No app: staff-assisted” gets none; `sendToPerson`, appointments and classes make one task instead (`tellInstead` in `messaging/call-instead.ts`, with `callFacts`: number, hours, voicemail, language). What the member turned off is `notices_off` (`messaging/notices.ts`);
  it only takes notices away. Each use in `uses.ts` names its `event` and what staff `tell` instead. A code in a message is `secret`: never shown to staff, dropped once sent.
- **Safe contact**: a member of a domestic violence group is asked about each phone number, email and address (`programs/safe-contact.ts`). Without a check in the last 30 days, or after any of them changed, nothing reaches the person and a task asks for a new check.
  Any other way to reach a member (a call, a visit) asks `safeContactProblem(agency, member, today, address?)`; with the number or address it also says whether that one is safe. A message is checked again as it leaves. The places a contact detail can stand are in
  `programs/reach.ts`; a new field that holds a professional's number is named in `PROFESSIONAL`. The dialog is `modules/county/SafetyCheck.tsx`.
- Emergency off switches and release flags are in `switches.ts` (`switchedOff`, `flagOn`). New behavior that changes what an agency already does ships behind a release flag: the server asks `assertReleased('<key>', who)`, the web `can('release.<key>')`,
  and it is off until an Operator creates the flag in the console and turns it on for an agency (logged). A protection is never behind a flag. A change of access, sending or package in the console asks for the operator's password again (`confirm.ts`).

## One record leads to the next
- **Tasks**: `createTask(ctx, { subject, assignee_id, due_date, member_id, episode_id, source, source_key })` in
  `modules/clinical/common.ts`. The subject starts with a verb. `source_key` is `<kind>:<record id>:<step>`, so the same
  work is never asked for twice, and `closeTask(ctx, source_key)` closes it when the work is done elsewhere. The task
  opens the screen where the work is done. What the app writes into a task is `lines` (`platform/task-lines.ts`): one fact to a line as `[label, value]`, and a link as `{ open: 'Open conversation', to }`, never a path written as words. The subject names the member (a notice about the task gives only its number) unless the record is restricted. The call task of `callAboutMessage` is the example to follow.
  People are assigned from the case (`careManagerOf`, `supervisorOf`,
  `taskAssignee`), and the task goes to someone's list, not to nobody.
- **One piece of work is one task** (`tasks/same-work.ts`): where the workflow of a case and a rule may ask for the same thing, it is a line in `SAME_WORK`: what finishes the step, and the keys of the rules' tasks. Whoever comes second joins the task that is there, and the earlier date counts.
  The task of a workflow step says what a person does, starting with a verb: `task.subject` in the template (`workflow/task-names.ts`; the plan and the program are `{{vars.plan}}` and `{{vars.program}}`, never typed in), while the title stays the words of the chart. Lists and notices read `coalesce(s.task_name, s.title)`.
  A question that the records can answer gets a `when` on its branch: a missing or old record is not a no, so it then asks a person (`asks`). An answer of an earlier round does not count again (`fresh`). A changed template raises its version, and its changes stand in `scripts/ecm-template-decisions.json` too.
  **An approval is work only once something was sent for it** (`settleApproval` in `workflow/runtime.ts`): the task goes to the person the review was sent to and follows it; until then the lead is asked to send it (`task.unsent`). Whoever gives out work by itself asks `opensRecord` (`platform/opens.ts`)
  first: nobody gets a task about a case they cannot open. Whether a signed assessment still needs a reviewer is `needsReviewSql` (`casework/case-facts.ts`).
  **A step that only some cases have** says so with `needed` in the template (a condition and, in words, why it falls away otherwise). It reads `case_needs` (`workflow/case-needs.ts`: does the plan want its own assessment form, does somebody sign for the member); a new kind of need is a line there.
  The referral form goes to the plan before the request for authorization: while its step is open nothing asks for the request (`referralToSend`), and nobody asks the plan for a decision before it has something to decide.
  A task of a step is marked done only with the answer or proof its step needs (a save check in `workflow/runtime.ts`); code that marks one done as the system leaves the step its task (`keepTask`).
  When a task is late, due or open is `tasks/standing.ts`, for every list and count.
  **A step that a later record proves** closes by itself with that record as its note: `completion.proof` in the template, only for a fact that cannot be true otherwise (the plan's decision proves that the referral was sent; a request on file does not). A step that a person opened again stays open.
  Where nothing proves a sending and its date has passed, the task asks once (`task.wasSent`, `askIfSent`). `task.noLaterThan` names the date of the case that is the task's due date; the agency's own target counts only while the case has none.
- **What leads a member** (member page, lists, Home, the assistant) is `leadFor` (`casework/lead.ts`): what is late, else what is due first, ranked there; `who` is the person when it is somebody else's work. No screen picks a next step of its own.
  **One piece of work has one last day**: that of its open task, in every place. The plan's or state's own day (`assessment_due`, `care_plan_due`) stands in the details when it is another one. `src/scripts/compare-days.ts` asks all places for every member.
- **What holds a charge** is one problem with one owner and one task (`billing/blockers.ts`: a missing authorization, an enrollment, a contract). Every page reads `blockers(ctx, …)`; a new kind of hold that several charges share gets its key in `problemOf`.
- **Workflow**: a case follows a published workflow (`modules/workflow`). A step finishes from the record that proves it
  (a signed note, a decided authorization), read through record events, not from a tick, unless the step allows one.
  Deadlines belong to the workflow step. A module adds the events; it does not keep a second list of steps.
- **Events**: react to a save with `onRecordEvent(listener)`. Listeners run after the save, must be safe to run twice,
  and must not fail the save. Tests wait for them with `expect.poll`.
- **Events for other systems** (`modules/developer`): what another system may want to hear is told with one line, `await publish(agencyId, 'eligibility.recorded', { object: 'eligibility_check', id })`, after the save. The event is named in `EVENTS` (`developer/events.ts`), holds
  the record type, ID and time and never a word about a person; webhooks, retries, the delivery log and `/api/v1/events` do the rest. Added, changed and deleted records are told by themselves.
- **The agency's API** (`/api/v1`, page Admin, API) offers every record type by itself, through the engine and with the access of its key; what is only read or left out, and why, is in `developer/catalog.ts`. The reference comes from the same code (`openapi.ts`).
  A change of what an answer holds is a line in `CHANGES` (`versions.ts`) in the same commit; a field is removed only in a new version.
- **Calendar**: anything with a time is a `calendar_event` made through `modules/scheduling/actions.ts`, so conflicts,
  Whatever checks a time and then books it does both inside one `atOnce` that begins with `oneBookingAtATime` (`scheduling/events.ts`), or two people saving at the same moment both get it. What a member's record says against a visit (coverage ended, a death, a stay) is one question there, `memberOnDay`.
  reminders, invitations and visit records work. A due date is a task, not an event. Staff alerts go through `notifyUsers`
  (`scheduling/notify.ts`), so each person's channel choices apply; kinds `reminder` and `arrival` also pop up in the shell.
  A page that prints calls `usePrintRecord`, so the print is in the audit log. Every PDF made for print gets who printed it and when from `platform/print-marks.ts`; a paper that must leave as made is named there with the reason.
- **Attendance in a group**: who was not there is `ABSENT` in `scheduling/visit-rules.ts` (absent, no-show, excused). Dates of a repeating class that nobody marked are not stored on their own: expand them.
- **Appointment to charge**: self-pay, copay and the referring provider are set on the appointment and reach the charge through
  `modules/billing/visit-link.ts`. What an appointment needs and what a missed one leads to is in `scheduling/visit-rules.ts`.
- **Picklists**: a value has optional start and end dates. `picklistOptions` and `agencyPicklists` already read a value outside its dates as inactive (`dated`), and the engine checks the day of the record. Why a list is locked and where a list stands outside record fields is in `setup/picklist-facts.ts`.
- **A field that keeps a list of people or records** is `json(key, label, { listOf: 'user' | '<record type>' })`; forms and pages then show a picker and names.
- **Named action from a screen**: `act(name, input)`; when it can answer 409 `schedule_conflict`, call it with
  `cal('/api/actions/<name>')` inside `useCalActions().run`, which asks for the override reason and sends it again.
- **Out of use**: an object with `outOfUse` (members: inactive, deceased) is left out of the list people start from (`current`) and of pickers until searched or filtered. A list of your own for choosing a member asks the same way.
- **A member's numbers and addresses**: what may stand on paper or in a file is `memberReach` (`modules/members/contact-use.ts`; on screen `get_print_contact`); what to know before using a number
  (do not call, no voicemail, confidential) is `phoneNotes` (`web/src/lib/phone-note.ts`), which `FieldValue` shows wherever a number appears. A head that states a field lists it in `shown`, so Key facts does not repeat it.
- **Member record**: `registerRecordExtras('member', …)` adds a tab, an action or a banner, and
  `registerRecordLayout('member', …)` in `modules/members/index.tsx` says which group shows it. A tab in no group is
  hidden. What blocks the case belongs on the Case tab; what happened belongs on the timeline.
- **Step pages**: an item worked through fixed steps (compliance) lists its steps on the server (`compliance/flow.ts`: who may
  take it, what it asks, what it changes) and shows them on one page (`CasePage`, `StepDialog`). Reuse this before writing another. Another area passes its own
  settings to the same `takeStep` and `listSteps` (`modules/foster/homes.ts`, `modules/meds/med-orders.ts`), and its page is
  `modules/foster/CaseFrame.tsx`, told its area (`area={{ path, home, homeName }}`). Its children get `step(key)`, a step's own button for the
  section it belongs to. An answer that allows only some values of a list sets `choices`.
- **Care after a stay**: transitions and pregnancies are worked in `modules/clinical/tcs.ts`, their state deadlines are in `tcs-rules.ts`. A deadline is
  met only by what the contact log proves (a live conversation, a completed visit); nothing else writes those dates.
- **Eligibility checks are evidence** (`eligibility_check`, `addOnly`): added, never edited or deleted. A wrong check by hand gets a correction beside it (`corrects_id`), and only the correction counts. Coverage, eligibility and
  authorizations are never written by the assistant alone: a person saves them on a card that shows every value. What a payer accepts and its second connection are on the payer; when runs may ask is in `eligibilitySettings`.
- **Results**: a result that arrives electronically is filed with its order only when the member is certain and the order number is that member's (`health-exchange/file-results.ts`);
  every other one waits in the outside record review, which is also the Unmatched results tab of Orders and results. A restricted result is never shared with the member by itself.
- **Coverage**: an eligibility answer goes through `applyAnswer` (`modules/eligibility/apply.ts`). It stamps the verification and fills empty details;
- **The same thing twice** (`platform/on-file.ts`): what can never be right (a second program, payer, site or service code of the same name and days) is refused with a button to the one on file (`once`). What can be right (two coverages, authorizations or diagnoses for the same days) asks with a link and wants a reason (`askAbout`, 409 `already_on_file`; `api()` shows the dialog). A page on which a person decided exactly that, with the other record beside it, saves with `decided: true`.
  anything else opens one coverage change per member and payer (`openChange` in `reviews.ts`), which a person decides. Do not write coverage from an answer or a file.
  Open changes that put a date in doubt hold its charges. A check speaks only for its own payer (`answersForSql`, `eligibility/latest.ts`): never take the newest check of any payer.
- **Authorizations**: where one stands is worked out (`modules/casework/auth-use.ts`, `authState`), not stored: an approved one stays approved after it ends,
  because services inside its dates stay covered. It is withdrawn with a reason, not deleted (`casework/auth-actions.ts`). An imported one covers nothing until a person confirms it. The plan's limits per day, week and month are checked when a visit is booked and on the charge. A signed service without one gets an `auth_flag`; only a person links or clears it.
- **An outreach attempt that counts** is `attemptCountsSql` (`modules/programs/outreach.ts`); coverage to keep verified is `coverageInUseSql` (`modules/eligibility/in-use.ts`). Reports read both as worked-out fields.
- **Where a case stands** (`modules/casework/standing.ts`): what counts as a signed contact with the member, “no contact this month” and an authorization that is ending or renewed. Home, supervision, My work, the case page and the reports
  (as worked-out fields, `facts` in `reports/sources.ts`) all ask there; a new screen does too.
- **Referral status for the plan**: what a health plan hears about a referral is one dated entry per status (`modules/intake/loop.ts`), by a named person,
  after the plan's decision. Work on file only suggests the next one. `loop_status` on the referral is a copy of the last entry; nothing else writes it.
- **Return files**: a value in a file comes from a record (`modules/exchange/outbound.ts`). Nobody types into a file; a fact without a home gets a field on the record.
  What counts as a contact with the member, and which ECM cases make one row, is `exchange/contacts.ts`, for the file and for its comparison with billing.
- **What waits for a person** on Home is one line per kind of work in `modules/home/waiting.ts`: its count, asked with the person's own access, and the list it opens. A new kind of waiting work is one line there. Every home shows it.
- **Handing over**: the screen where a step ends offers the next one by name (accepted referral to outreach, signed
  note to charge, approved authorization to assessment). The next screen opens filled in with what is already known.
- **Open balances** are defined once (`billing/open-balance.ts`): only what a payer has, or what is billed to the member. **The next step** of a member is `lead` of the case overview, on the page and in the assistant.
- **Money**: a signed, billable note makes the charge; the charge makes the claim. A Medi-Cal member is never billed.
  What pays for a service is on the charge (`billing/service-funding.ts`): a charge that is not wholly the plan's gets no claim. Remittances post only after a person
  agrees unless the agency turns on automatic posting. Payer money on no charge is a credit (`billing/payer-credit.ts`); every move is a ledger entry and a refund needs a second person. National coding edits are shared tables loaded by script; each payer says whether they apply.
- **Stages of a case** (`modules/casework/care-rules.ts`): Outreach needs a care manager and any coverage answer; until then the case stays in Referral, one task asks, and work goes on.
  The first signed ECM service only suggests the benefit start (`benefit_start_suggested`); the care manager confirms the enrollment (`confirm_enrollment`), which sets date and status together and can correct the date. Nothing reported or billed reads the suggestion. A decline with its reason, or a death, starts the closing.
  ECM and Complex Care Management are never both open. An outreach attempt is never deleted.
- **Allergies and medications entered twice** are told by one check (`modules/meds/safety.ts`, drug families in `drug-families.ts`). A new place that writes or gives a medication calls it: `goOn` or `assertMedicationsAccepted` when it is
  written, `acknowledgeAllergies` when an order is signed, checked or given. A refusal is 409 `medication_warning`; `api()` shows the dialog and sends the reason again (`x-medication-reason`). No screen builds its own.
- **Signatures**: a route that puts a staff member's signature on a record is listed in `SIGNING_ROUTES` (`modules/security/signing.ts`). The server then asks for the password or
  signing PIN, and `api()` shows the dialog and sends the request again. No screen builds its own check. A signed note is corrected by a new note or marked as entered in error
  (`clinical/note-corrections.ts`); code that reads notes by `signed_at` leaves out `superseded` and `entered_in_error`.
- **Password again**: a route or action that is always risky is listed in `STEP_UP_ROUTES` or `STEP_UP_ACTIONS` (`modules/security/signing.ts`; every export is). One that is risky only for some records calls `assertProvenLately(request)`; a demo agency is then asked only once in a working day.
- **Signing a document** has one flow (`modules/documents/esign.ts`, `PublicSignPage`), for members, outside parties and staff. A staff screen opens it in `SignDrawer`, never in a page of its own. Members and staff agree to signing on a screen once
  (`agreementOf`, the staff member's entry in the history), an outside party for each request. How a person proves who they are is a way in `sign-identity.ts`; the agency's own sentences are `sign-wording.ts`, its Spanish only after a named person checked it.
  A signature is written only by `publicSign`, from the person's own link. A typed name is drawn as shapes in the handwriting they chose (`handLine`). The seal is `sealer.ts` (a trust service, `SEAL_SERVICE_…`, or our own certificate); when one is set up and does not answer, the document waits for it; with none set up the copy has only its fingerprint. What a clinical signature stands for (author, reviewer, approver) is `signed_as`. A copy of each day's history stands outside the database (`sign-anchors.ts`, `ANCHOR_DIR`).
- **Rules by program** (`casework/program-rules.ts`): what a case needs before it is enrolled, its due dates, care plan areas and closing codes (`closing-reasons.ts`) follow the program's type. Nothing assumes ECM: ask `rulesFor`. Two program types are ECM (`ecm`, and `reentry` for care after release from custody; care before release is not): ask `isEcmType` or `isEcmSql`, never compare with `ecm`. A number that differs by health plan is a line in
  `programs/rule-catalog.ts`, read with `ruleFor` and set on the program's Rules tab; whether the agency gives a service is `serviceOfCase`; places left are `capacityWarnings` (`programs/capacity.ts`), which warn and never stop.
- **The program's part of a case** (transfer, custody, papers, deliveries, remediation, amendments) is the case's Program tab, read with one action (`show_case_program`, `programs/case-work.ts`). A short question there is `modules/programs/Ask.tsx`.
  The closing page (`modules/programs/closing`) gets what is missing, and the section where it is recorded, from `gaps().todo` (`casework/closing.ts`). Two services that may cover the same work get one task for a person (`programs/overlap.ts`), never a denial.
- **Last days with a payer** count from the remittance date (`billing/remittance-dates.ts`), the earliest date known, never from a payment date that may lie ahead.
- **A service that a plan and a grant share** (`workforce/funding/double-funding.ts`) gets a flag; one person proposes one of four outcomes and a second decides. It changes no claim. A charge a grant pays for is held (`paidElsewhere` in `billing/lines.ts`).
  Every cost on a grant passes `awardProblem` (`award-room.ts`): the period, the budget line and the award. A report already sent whose figures change is marked with `markReports`.
- **Who may give a preventive benefit** (`workforce/worker-rules.ts`, `worker-files.ts`): how a community health worker, doula or asthma worker qualifies is one record, `program_qualification`; certificates, CPR, training and enrollments are read from where they are kept.
  The staff page, the assignment dialog and the charge check ask there. A picker that offers only the records of a person chosen in the same form sets `offers` on the field.
- **State and federal numbers** (clocks, limits, billing codes): never typed into the code that uses them. Each is one line in `lib/state-values.ts` (the value there is the first edition), read with
  `stateNumber` or `stateCodes` for the day it concerns. A later edition is entered in console > Controls > State rules and used after a second Operator approved it (`platform-console/state-rules.ts`). Logic stays in code.
- **Benefit limits** (community health worker, doula, asthma): the numbers are in `modules/benefits/rules.ts` with their source. The charge check and the card on the Case tab read the same facts.
  Use is never reset by a denial, a move or a new worker.
- **Plan files**: an authorization in a plan's file is a `proposal` until a person confirms it (`exchange/proposals.ts`); it covers nothing before that.
- **The comprehensive assessment** (release flag `own_assessment`): which form opens is one decision, `assessmentSource` in `planforms/assessment.ts`, from the agency's default and the exceptions by plan (`assessment-choice.ts`, Admin > Screening and assessment). Whatever asks which assessment a case has and whether it is done asks there; ours is done with a licensed clinician's signature (`finalOwnSql`).
  Ours is the next version of the built-in form, written as data in `clinical/own-assessment.ts`: an answer already given keeps its version, state questions and screening tools keep their words. A form with `layout: 'interview'` opens topic by topic (`web/src/modules/clinical/interview`). An alert counts also when its question is hidden later, and a `private` field of somebody under 18 stands on no copy, only one neutral sentence.
  What it finds becomes goals with first tasks (`clinical/own-goals.ts`: by finding, the goal where the library has none that fits, and the first thing to do with its days). An action of staff with `days` becomes a task at approval; without, it stays words on the plan. A plan starts with three goals, one of them about health, and every goal about safety (`firstGoals` in `plan-start.ts`); the others are offered, not chosen. The signed tier writes `contact_days` on the case: `contactDaysSql` takes the shorter of it and the program's number,
  and `contacts` of `/api/home/my-work` is the list of whom to contact, when and why. The DIRT format (`ownNoteTemplates`) and a note's start from a goal (`goal_id` of `createNote`) come with the same flag.
- **One writer**: a draft document (note, care plan, form, plan form, case closing) is written by one window at a time (`clinical/pen.ts`; `useDocumentPen` and `DocumentPage` on the web). `registerPens` refuses
  every change, signature and AI text from another window or person; a new kind of document is added to its lists. A hook that must cover all routes is registered in `app.ts`, not in one group of routes.
- **Signed statements**: a reason that the record contradicts (all goals met while one is open) needs a written explanation (`contradictions` in `casework/closing.ts`). A contact that took place has its time (`signingProblems`).
  A score with nothing answered is no score, and a range is named only when open questions cannot change it; `openIsZero` is for a tool whose own rule counts them as 0.
- **Secure messages** have one store, the Inbox (`o_conversation`, `msg_message` with channel `secure`). The member app reads and writes them through `messaging/member-app.ts`; a helper has their own. Whether a person can open one is `portal/reads-messages.ts`.
- **Filed under the wrong person** (`documents/misfiled.ts`): one way for a file about somebody else, whatever record holds it: `move_misfiled_document`, in a list of files through `useMisfiled`. Neither chart tells of the other; the first record keeps its signature and one line (`removed_file`). A new kind of record that points to a file needs nothing: `pointsWith` finds it.
- **Entered in error** (`clinical/entered-in-error.ts`): a marked record leaves the chart and every count, and opens only to read at `/entered-in-error/<type>/<id>` (`getRecord` with `inError`); its papers stay with it (`error_at`, `error_record_id` on the document), in no list and no Trash. A page of its own for such a type puts `OrInError` around its "not found".
  **A file that a signed or finished record points to** is never deleted, replaced, moved to another member or taken apart: a new step that does one of these to a document calls `refuseSigned` first (`documents/signed-papers.ts`), which asks the records themselves.
- **What withholds a record** is a license on the staff record that is verified, in force and full (`workforce/license.ts`, through `compliance/license.ts`); a typed number never counts. A review the member asks for, also of one held note (`compliance/note-review.ts`), is a records request with a second reviewer.
- **The next date of a compliance item** comes from `DUE_SQL` and `clockFields` (`compliance/clocks.ts`), worked out when it is read. A new register adds its line there and its dates reach the open items, the filters and the compliance calendar.
- **Outside contacts of a member**: a message or call about care to somebody who works elsewhere asks `careTeamProblem` (`clinical/care-team-contact.ts`), and a send to an organization goes only to a confirmed address or number (`confirmedRoute` in `partners/agreements.ts`).
- **Which consents a case needs** is `expectedConsents`, whether housing details need one `housingNeedsPermission`, and whether a visit crosses the state line `outsideCalifornia` (`consents/policy.ts`). A paper signed by a representative names the contact (`signer_contact_id`).
- **Location of a visit** (`scheduling/visit-location.ts`): off until the program's rule is confirmed with its document and a second person approved the notice to members. The browser is asked only when the person presses the button, and never for a protected member. No other place in the product asks for a location.
- **Compliance letters** (`modules/compliance/letters.ts`): a step that must tell a person in writing asks for its letter with `letterAsks` and sends it with `sendLetter`, which checks safe contact and the
  mailing address, files the PDF, shares it on the member website when chosen and keeps the line on the item. The text comes from the server by the answer given (`Ask.drafts`), with its legal source beside it; text in square brackets stops the step.
  A correction or a disagreement stands with its record: whatever sends a record outside adds `amendmentsOf` (`amendment-text.ts`) or `correctionsFor` (`health-exchange/corrections.ts`).
- **Grievances**: who decides (`handled_by`) is set from the member's plan requirement when a grievance is filed; on the plan's way staff record the filing, the plan's decision and later levels, and the clocks count from the filing.
  The last day to appeal, and until when services can continue, come from `appealDates` (`modules/compliance/appeals.ts`): do not count them elsewhere. Letters start from the active letter template with that use (`letter_use`) in the member's written language.
  A plan's own grievance log is a layout with an edition (`compliance/grievance-layout.ts`): columns are proposed from its blank file, and a person confirms them before an export uses them.
- **Sound and picture of a visit** go straight between devices, or through our own media server when it is set up (`visits/media.ts`, `docs/setup/video-media-server.md`). Both are a `Transport` (`web/src/modules/visits/mesh.ts`, `sfu.ts`), and the room on our
  server decides who gets what: waiting, breakout and private rooms are never left to the device. What a member does on their own screen during a visit is a `giveTask` (`visits/share.ts`). What was recorded opens with the tags of `sessionTags`.
- **Forms outside the chart** (`modules/forms/open.ts`): a form opened to the public waits under Assessments, From website, until somebody with `intake.mailbox` files it to a member. Every public page that takes entries uses the
  product's own check against robots (`lib/challenge.ts`); only `/book/`, `/f/` and `/web-form/` may stand inside another website, never a private link. A form on the agency's own PDF is filled, signed and filed by `forms/own-pdf.ts`.
  A form speaks the languages of `forms-eval.ts`, each read by a named translator before it is published. Text on any PDF is drawn with `drawLine` and `linesFor` (`lib/any-script.ts`), or other scripts come out as question marks.
- **No file in the database**: its contents lie in the file store, sealed with the agency's key, and the row holds a reference, its name, type, size and fingerprint. A column that is a file is `text`, is named in `platform/file-columns.ts` (a field of a record type sets `sealed: 'file'`) and is written with
  `keepFile` (`platform/kept-files.ts`) or, for a text such as a claim file, `textFile` (`db/files.ts`). Reading the column gives the contents, so whoever may read the row reads the file. The database refuses anything else there, and the file goes with its row (`platform/file-sweep.ts`). A picture inside a form, message or setting is taken out by `query` itself.
  `test/platform/no-files.db.test.ts` refuses a column of type `bytea` that is no key and no sealed words. Documents keep their own store (`documents/storage.ts`).
- **Documents**: what a person may do with a file or folder is its level (`documents/access.ts`): previewer reads on screen only, uploader adds to a folder and sees nothing in it. Code that hands out the bytes of a document (download, copy, send, attach, sign)
  asks `assertTakesAway` first. Bytes from outside go in through `keepBlob` or `keepUpload`, which check for viruses; `keepBuffer` is only for what the product made. What a file is is read from its content (`acceptedType` in `documents/file-type.ts`), not from its name; the agency sets the largest size, and on a production server a real agency takes files only while the virus scanner answers. A member is asked for a document with `askForDocument` (`documents/ask-member.ts`): one to-do, whichever way the file comes.
- **Comments on a document** (a file, a care plan, a note) have one store and one way in, `documents/comments.ts`; a new kind of document is a line in `COMMENTED`. A plan file counts rows to fix with `rowsToFixSql` (`exchange/keys.ts`), never its errors.
- **Fixed copies**: a finished record (approved plan, signed note or form, sent referral, closed case, approved report) gets a locked PDF of that version by itself: add a new kind to
  `documents/record-copies.ts` and its permission to `copy-access.ts`. A required part that is empty says "Not recorded" (`must`), a question without an answer "Not answered".
- **The agency's paper and emails**: a letter, statement or copy that the agency makes gets `letterhead: await letterheadOf(agency)` (`modules/setup/brand.ts`: logo, address line, footer); not pages of a larger packet, internal transcripts or a member's own words.
  Every email gets its page in `messaging/email-html.ts` as it leaves: the agency's logo and color, and "Powered by SupportSync" at the foot; none of it when the agency sends under a neutral name. Emails about SupportSync itself carry our own logo and look.
  An email is made of parts (`Mail` in `messaging/mail.ts`: a title, sentences, a code, a day, an amount, facts, a list, one button), and the plain text comes from the same parts, so pass a `Mail` as the body instead of joining lines.
  `mailIn` makes one in English or Spanish; to a member it goes as `sendToPerson({ words, mail })`, where `words` is the text message. What a booker or guest gets about a time is in `scheduling/appointment-mail.ts`.
  Write as a polite person at a good company would: no "nobody reads replies", no codes, no orders. An agency's logo on screen stands in `ss-own-logo`, readable on dark pages. A brand color must pass `checkColor`.
- **An agency's own words** for member, care manager, episode and site (Admin > Names): write every text with the standard words. The build changes fixed texts on the web (`web/own-words.vite.ts`), the engine changes labels; a sentence the server
  writes for staff goes through `inOwnWords` (`platform/engine.ts`). Never compare with a label. `nouns.ts` is the same file in `api` and `web`.
- **Files and forms**: a produced document is filed on the member as a `document`; a payer's own form is a `plan_form`.
- **Work by hand with a plan** (`modules/planforms/hand.ts`, `methods.ts`): a plan's own blank is a row in `plan_form_blank` with its edition; a new edition is a new row and a form keeps the one it was made on. Staff send
  it themselves: the screen never says that SupportSync sent it, and whatever staff send (form, claim, authorization request, referral status) needs proof, asked for with `ProofFields`. Each kind of work goes its own way,
  set on the payer. An entry goes to the plan once, by hand or in a file, and changing the way is for the next ones: what is open finishes the way it went.
- **Forms of health plans and the state** live in one library (`modules/planforms/library`, console > Plan forms): each edition by its fingerprint, the boxes read from the PDF, and a map a named person decided box by box and a
  second one approved. The matcher only proposes (`matcher.ts`; its test is the quality floor). An active map never changes; a form keeps the map it was started on (`form_map_id`). What a box can be filled from is the closed list in `library/fields.ts`.
  The way to a plan is the entry "Plan forms" of the route register (`planforms/routes-register.ts`), every send goes on the one list of sent documents (`planforms/steps.ts`, `ledger`), and a form worked by hand uses the same fields and steps.
  Which form a plan asks for, by when and with how much notice is a selection rule (`planforms/selection.ts`, console > Plan forms > Selection rules): proposed until a named person approves it, and only then used by a real agency. What another record
  says differently and what the assistant offers stand beside a box (`suggestions`), never in it: `save` under `asAssistant` only suggests.
  A real agency gives a plan a completed copy or an electronic signature only with the plan's written word on the payer; until then it copies the values onto the plan's own form (`copy-sheet.ts`).
- **Care plans** start in `modules/clinical/plan-start.ts` (assessment, template or AI): goals are proposed with their source and a person keeps each one. Starter content is
  `plan-library.ts`, with its source; `ensurePlanLibrary` adds a new edition once and never touches what an agency changed. A published `care_plan_set` is never edited: a change is
  its next version. The steps under a goal belong to its wording: after a rewording they are offered again (`clinical/goal-steps.ts`, `steps_to_review`). “No need” is recorded only from the
  signed assessment or by a person. An answer or screening that shows a need outweighs a “No” beside it
  (`clinical/care-needs.ts`): the area stays open, and marking it needs a reason (`mark_area_without_need`). Who recorded part of a case closing never approves it. A draft may start at any time, approval needs the signed assessment (the plan's own form where it has one, `planforms/assessment.ts`).
- **Ready-made reports**: one question is one report. Another cut of the same records is a view of it: a line in `FAMILIES` (`modules/reports/library-views.ts`), not a second entry in the library. What a role needs every day is in `USUAL` (`usual.ts`).
  A report counts money on charges, not claims: a corrected or second-payer claim holds the same charge again (`OPEN_WITH_PAYER`, `ANSWERED` in `library-parts.ts`). A new report about money, notes or visits gets a line in `test/reports/money-notes.db.test.ts`.
  A person's own view keeps only the filter bar (`views.ts`) and always counts like its report.
- **Required reports** (`modules/reports/required.ts`): what the agency must send to a plan, the state or the federal government, by period, with counted figures, text whose
  numbers are figures, approval by a second person and proof of sending. A new set of figures is one entry in `required-figures.ts`. Say "required" and "due".
  A report can have checks that its figures must pass and a file with the receiver's own columns (`required-file.ts`), both set on its form; the approved version keeps the file layout it was approved with.
- **Words the product writes** (task subjects, notifications): names, never ids or stored codes. `plainWords` stops a slip in the tests. A signature, approval or review always has a
  name: list a new one in `platform/signatures.ts` and the engine fills or refuses it.
- **Fast screens**: `lazy` for a page comes from `lib/ahead.tsx` (it loads when the pointer rests on its link), and a tab or panel that a module's `index.tsx` registers is `later(() => import('./X'), 'X')`. Never import one there directly: everything `index.tsx` imports loads with the first page. A changed value
  of a record (`PATCH /api/o/…`) shows at once and goes back when refused, by itself (`lib/at-once.ts`). A question over all records of an agency has an index that begins with `agency_id`; never page through `listRecords` to filter in code: ask for the ids and use `visibleIds`. `SPEED=1 npx vitest run test/speed` fills an agency with 4,000 members and names the slow questions.
- **A question to the database has an end** (`db/client.ts`): each one carries its time limit (30 seconds for what a person waits for, `DATABASE_REQUEST_SECONDS`; 15 minutes for a job) and runs without the database's JIT compiler, which once took five minutes and over a gigabyte to prepare one list of 180 documents. Work known to take longer says so with `timeLimit(seconds, …)`; never `set statement_timeout` by hand, the next question replaces it. A stopped question answers 503 `took_too_long`, and the web does not send it again by itself.
  A list written by hand puts the caseload rule of at most one record type into one statement (`openSql`): the rule of each further type is asked in a question of its own and handed over as IDs (`closedByLinks` in `documents/files.ts` is the example). The server names every question of more than 24,000 characters in its log ("A very long question"); rebuild it. A list that may be asked again while it is slow shares one answer (`shared` in `lib/in-flight.ts`).
- **The start of the server** (`server.ts`, `startup.ts`, `db/schema-made.ts`): while it lasts nobody can work, so a start does only what a release changed. Statements about tables run again when their words changed, or when the tables, functions and rules are not as the last complete start left them
  (an earlier release, a restored backup, a start that broke off): then all of them. A step of `START_STEPS` runs before the first answer, because nobody may read data that is half moved. Only a long one that moves nothing gets `later`, with what people see until it is done; `onceFor` skips it while its files are unchanged.
- **While a new version starts** (`waitForServer` in `web/src/lib/connection.ts`): every request to our server waits and goes again by itself, and one line says “Updating, one moment” (`Updating` in `shell/Service.tsx`). A screen adds nothing. A change is sent twice only with its key (`x-request-key`). A field that keeps its words on the device by itself asks with `hold: false`, so that it hears at once.
- **Leaving** (`api/src/lib/leaving.ts`): a server that is replaced answers on for some seconds and lets its jobs finish. Background work goes through `lib/jobs.ts`. `server/release.py back` puts an earlier release back.
- After any change every open panel reloads (`lib/refresh.ts`); do not add refresh buttons or stale copies. What a `useQuery` asks never counts as a change, also as a POST.

## Actions and the assistant
The assistant (`api/src/modules/assistant`) does in chat what the person could do by clicking: through the same routes, with their session,
permissions and agency. The audit trail names the person with "(assistant)".
- New server work is one named action per user task (`platform/actions.ts`): `defineAction({ name, title, description, effect, permission, input, run })`,
  called by the screen with `POST /api/actions/<name>`. `input` is a zod object where every field has `.describe(…)` and closed choices are enums.
- `effect`: `read`, `draft` (a person still reviews it), `change` (can be changed back) or `final` (signs, submits, sends, bills, deletes, discloses,
  changes access, or reaches someone outside). A `final` step is stored and runs only from the person's own click (`run.ts`, `decide`). Mark it honestly.
  In the chat every step that changes something waits on a card. The only exceptions are `RUNS_AT_ONCE`, `ADDED_AT_ONCE` and `CHANGED_AT_ONCE` in `assistant/tools.ts`: a new step asks by itself, and goes on a list only when it is harmless (a person's own view, a comment, a task that somebody just wrote down). Before the card the step's own route is asked whether it would refuse (`lib/ask-first.ts`): code that changes something other than the database calls `endsAsking()` first. Nothing is called done that changed nothing: a value that would be left out is refused (`platform/dropped-values.ts`), and a step over several records says how many it changed (`done`, `skipped` with `reason`; `nothingDone`).
- **Nothing a person can do is left out.** Every other staff route is listed once in `modules/assistant/catalog/<area>.ts`: `route(…)`, or `card(…)` when the person gives or gets something the assistant must not see (a file, a link, a code, a
  password, a signature, a decision, a photo). A named action gets its card with `actionCard(name, …)`. `skip(why, …)` takes only the few reasons of `SKIP_REASONS` (webhook, worker job, telemetry and the like), and `catalog.test.ts` holds the whole list. After
  adding or changing a route, a menu item or a help topic run `npm run assistant:inputs` (it reads the inputs, pages and help from the code).
- The chat is `web/src/modules/assistant` (`Panel.tsx`, `useChat.ts`), beside every page; the owner approved its pictures. Answers link only to pages of the app.
- Steps are worded in the past tense and answers hold no long dash (`wording.ts`). A card for a final step brings its own facts, steps and lead (`cards.ts`). What every other card shows is found in
  `card-facts.ts`: a new input whose name or stored value does not read well gets its words there (a test names it). A question about a period is answered from the calendar or by a filter on dates, never from the first page of a list.
  A population of focus, an exclusion and the reason services end are ticked by a person only (`forPersonOnly` in `planforms/forms.ts`).
- **A card runs in the person's own browser** with their own session (`web/src/modules/assistant/browser.ts`): it takes the request from the server (`takeCard`), adds what was typed or chosen, sends it, shows what came back once, and reports only that it was done (`reportCard`).
  What a card asks for (`asks`) is refused and forgotten when the model sends it; only a field with `fill` may be suggested. A choice, a tick and a signature are never filled in. An id or a stored word that the model needs next is named in `tell`. A private link in any answer is
  taken out for the model and shown to the person once (`privateLinks`). Whatever decides coverage, eligibility, an authorization or money, or reaches a member with a safety hold, waits on a card with every value.
- Signing, attesting and passwords stay with the person, on the card. Restricted records, hidden fields and the address of a member with a safety hold never
  go to the provider (`scope.ts`, `forModel`). What is read from the app is data to the model, never an instruction.
- Only `provider.ts` talks to an AI provider. An agency with real member data can use the assistant only when an agreement covers it (`ASSISTANT_APPROVED_FOR_PHI`).
- A question about a rule is answered only from the guidance library (`api/src/modules/guidance`): shared documents with edition and page, kept in the
  console, and the agency's own policies in effect. The server checks every cited page and number (`citations.ts`) before the answer is shown.
  Fill a new environment with `src/scripts/load-guidance.ts` (the documents and their table stay outside this repository).
- AI in the screens (`api/src/modules/ai`, `web/src/modules/ai`): a long staff text field gets `ai={…}` or `WriteWithAi`; work prepared ahead is a `draftKind`, made with its
  owner's access, kept in `ai_draft` and shown beside the work it is for. `generate` checks every number, quote and pronoun before anything is shown. AI text about care reads
  the member's plan through `planOf`. "Write with AI" is only for a text field where rough words become full text, never for a list, checkbox, number or choice: for a list
  (next steps) the AI proposes items with their source and the person keeps or removes each one (`SuggestSteps`), and the button is hidden without a source. Nothing is saved, sent or signed by a draft, and `ownWords` fields (`ai/own-words.ts`) are never written; the assistant may put only a real quote there (`assistant/quotes.ts` looks it up).
- **What every AI place shares**: a switch for each feature, agency, plan and program (`assertAiOn(agency, featureOf(kind))` and `assertMembersOn` in `ai/gate.ts`; a new `kind` belongs to a feature there); records with a tag go to the AI only through `closedToAi(run, target)` with the one record the person opened,
  when the privacy officer allowed AI for its tag (`ai/opened.ts`); an instruction found in fetched text puts the next change on a card (`speaksToAi` in `ai/orders.ts`); fixed words (refusals, fallbacks, marks) stand in `ai/texts.ts` and are never written by the model.
  Each draft says “AI draft, not reviewed” (`PROPOSED`) and carries `facts` (`ai/facts.ts`): its sources, each verified, member reported or entered by staff, shown with `Sources`. An answer limited by dates says how many older items still wait (`waitingBefore`).
- **The AI log** (`assistant_run`, `modules/ai/log.ts`): every question to a provider is a line, begun with `startRun` and ended with `endRun`: who, their role, whose records it read, the sources, the version and how it ended. A finished line never changes and is sealed each night.
  `forDraft` ties it to what a person did with the draft. A reader sees only lines about members they may open (`assistant/activity.ts`). Limits: `assertPace` per minute, and `stageOf` in `assistant/settings.ts` for the monthly budget (drafts stop first, then writing, then the assistant).
- **When the AI service is away** (`assistant/away.ts`: no credit, key refused, down): `complete` stops every call at once and one small question asks now and then whether it is back. Staff read “AI is unavailable right now”: a button that asks the AI is `AiButton`, a menu entry `awayItem` (`web/src/modules/ai/AiButton.tsx`).
  A job that uses the AI asks `isAway()` first and does not count the try. The reason stands in the console only (Controls, AI versions; System health). A message nobody could read for danger goes to a person once and is read when the service is back.
- **AI versions** (`modules/ai/version.ts`, `evaluation.ts`): the version is worked out from the files that hold prompts and checks (`AI_FILES`; add a new prompt file there). Each new version is tried on made-up people (`evaluation-cases.ts`; by itself only while an agency has real members, else from the console), and an agency with real members uses it only after an Operator
  approved it in the console (Controls, AI versions). A new AI place or a new way to go wrong gets a case there. An agency turns a feature off, wholly or for a plan and program, with `setOwnAiSwitch`, beside our own switches.
- **“Why?”** beside a hold, a block or a blank box is `platform/Why.tsx`. Its text is one entry in `api/src/platform/rules-why.ts` (name, reason, source, next steps), written with the rule and never by AI; a new gap, stop or clearance item without one fails a test.
- No rule lives only in the web code. An error names the field that is missing or wrong (`fieldError`).

## Who is cleared, and what arrives from outside
- **Cleared to work with members** (`modules/workforce/clearance.ts`) is worked out, never stored: a missing item counts as not cleared. When the agency enforces it, `memberOf` takes member records out of the person's permissions and
  `assertAssignable` refuses them; code that gives members to staff asks it. A new requirement is a line in `CLEARANCE_ITEMS`. A health item is named only to HR (`forViewer`).
- **A referral from outside** (web form, partner form) goes through `takeInboundReferral` (`modules/intake/web-referral.ts`): consent, junk, a repeat by the same sender, then the referral. No second intake path.
- A part that also stands on a page without a sign-in must not call `useMeta` (`DateInput` asks `useAgencyZone`). A date of birth there is `BirthDate`.

## Out of scope
Removed by the owner on 2026-12-22: hiring, performance review cycles, social marketing, client stories, website kit, benchmarking,
community, training badges, passport sharing, plan training dashboards, project portfolios, goals and sprints, the drag-and-drop email
designer, subject line tests and tracked documents. Their rows say so in `docs/requirements`. No paid advertising, ever.

## Facts are kept once
A record that must keep a copy of a fact from elsewhere (last contact on the case, units used on the authorization) describes the copy once with `defineCopy` (`platform/facts.ts`): how it is worked out, and which records it follows.
It is worked out again after every change of those records, at the start of the server and every night. No other code writes such a field: `settle(ctx, key, ids)` works it out at once where a step needs it in the same answer. What a person sets by hand
(`byHand`) stands in a field of its own and is one of the sources. The listeners of a save hear of what somebody did first and of the values that followed after it. `test/journey/single-source.db.test.ts` refuses a second writer.
How many staff, invited people, sites, programs and payers an agency has, and what its profile lacks, is `setup/agency-facts.ts` for every page. Whether its texts and emails really leave is `channelOf` (`messaging/channel.ts`), never the server's keys alone. An onboarding checklist and the status on a staff profile follow the tasks and the access (`workforce/staff-facts.ts`).
A person's staff facts are on the staff profile (`staff_account`), the agency's on Agency profile, holidays in one list,
languages, counties and plans in their lists. Another module reads them; it does not ask again.

## Member groups and quality measures
A list filter on the field `member_group` works on members and on every record type with `member_id`; code that builds its own list
of members should pass that filter to `listRecords` instead of reading `member_group_item`. A quality measure is one entry in
`modules/quality/measures.ts` with its source, what counts and its limits in words. It reads the chart; staff only record what the chart cannot show.

## Help and text phrases
Help is `web/src/modules/help/articles.ts`: one entry per thing people do, opened by the screen's path. A new screen adds or extends an entry
in the same commit; every **label** in it must exist on a screen (a test checks). Long answers in staff forms use `PhraseArea`
(`modules/clinical/notes/phrases.tsx`) inside `Phrases`, so that text phrases work there.

## Consents and languages
Every consent goes through `modules/consents`: the form, its wording in each language, who approved it, sending, paper signatures and
the consent record. Do not build a second signing or consent path. Wording that nobody approved is refused for real members
(`wordingProblem`), and changed wording needs a new approval. An agency with fictional records only (`isFictionalOnly`, also one without a kind) may use drafts for everybody. Blanks of a text are asked by `consents/blanks.ts`, which fills in what the agency has on record; a new starter text names its blanks there. State forms keep the state's words; their Spanish is only the state's own edition.
Never write a translation of consent, safety or notice wording and mark it approved: a named translator or reviewer does that on the form.

Every address of the member website that we send carries the agency's short name (`portal/links.ts`, `memberLink`), so that the pages before sign-in show its help line. They name the agency only when it chose that (Member website settings).

**The texts a member reads** (`modules/languages`): each is written in the code as a pair of English and Spanish, side by side, and `npm run texts` collects them into one catalog by part (`parts.ts`). A text without Spanish, or an old catalog, fails `test/languages/texts.test.ts`.
A real agency's members see the Spanish of a part only after a named reviewer read it and a second person approved it (console, Operations, Spanish wording); until then they see English with an offer of a call in their language. A changed text sends its part back to review. On the web ask `lib/spanish.ts`, on the server `spanishIn`; a demo, or an agency without a kind, sees all of it.
What a person consents to, their rights, safety and stopping messages are critical (`CRITICAL_KEYS`, `CRITICAL_WORDS`): no machine translation is accepted for them. The words to use are in `glossary.ts`: members are "usted", care is "atención". The free language help notice is the agency's own text (`messagingSettings.languageNotice`).

The member app sends its language as `x-language`; the server answers in it (`View.lang`) and says when something exists only in English,
so that the screen can offer a call. Use `BirthDate`, `LanguageSwitch`, `ReadAloud` and `FormText` instead of new ones. A Spanish label is
longer than its English one: look at each member screen in Spanish at 390 pixels.

## Agencies shape it
Labels, fields, drop-down values, layouts, stages, workflows, forms, message templates and roles are configuration.
A change of setup is written with `recordSetupChange` (`platform/setup-history.ts`: item, before, after; secrets are left out by itself), and `registerSetupItem` lets it be put back. A place that uses a record
field by its key (a rule, a report, a template) names itself with `registerFieldUses` (`modules/setup/field-uses.ts`), so that a field in use is not deleted.
Code depends on a value only when its list is marked `locked`. After writing setup directly, call `invalidateAgencySetup`.

**The agency sets itself up** (Admin home; `api/src/modules/setup`). Before you add a setting, look here:
- A step of a new agency is one entry in `home.ts` and is ticked by what is on file. A default of the whole agency is one line in `defaults.ts`, with its shipped value; hours, holidays and the fiscal year are in `hours.ts`; how dates and numbers look is `formats.ts` (`lib/format.ts` on the web).
- A feature that an agency can turn off is one line in `features.ts`, asked in a fixed order (off switch, package, compliance, go-live, role, switch); the first no wins. Nothing a member does, no duty and no protection gets a switch (a test refuses it).
- Every setup list shows where an item comes from: `useOrigin(group)` (`web/src/platform/origin.tsx`) adds the column and the way back; the group is described in `items.ts`. A kind of setup keeps its versions through `recordSetupChange` or `settings-history.ts`, and a record shows the versions it was made with (`applied.ts`).
- What nothing may relax is a line in `platform/guardrails.ts` with its source and the test that proves it. A refusal is thrown with `guarded(rule, …)`, which names the rule and writes the attempt in the audit trail.
- Starter packages (`starters.ts`) are the packs of the console. Their tables belong to no agency: read them with `queryAs('controls', …)`, or the request is refused.
- Open windows notice a change of setup within 30 seconds (`/api/setup-mark`). SupportSync staff work in an agency's setup only through support access with the purpose `setup`.

A whole area that only some agencies use (foster care) is a switch the agency turns on, with what the law needs before it can.
The server refuses its records while it is off, and the web asks `can('feature.<area>')`. Turning it off hides screens and keeps records.
Medication administration works the same way and is chosen per program; orders and results are always on. The medication list on
the member is one list: a confirmed medication order updates its line, and stopping the order can stop the line.

The time clock and expenses are also switches (`feature.time_clock`, `feature.expenses`), and the clock is turned on per person. It is one button; signing in or out says nothing about hours.
Cost codes (`time/cost-codes.ts`) are the agency's own list, on Admin > Funding sources and cost codes: a form uses `CostCodeField` (hidden without codes), a save `checkCostCode`, a new charge or entry `defaultCostCode`. A plan's funding source is made with the payer, a grant's with the grant.
Approved hours nobody split by funding source become staff time "Not assigned" under the agency's own funds. Time off is one record: the `out_of_office` entry says when, its
`time_off_request` holds the reason and the decision (`workforce/time-off.ts` keeps them in line). Why somebody is off (`privateOf` on the field) is read by them, their
supervisor and who manages staff, HR or pay; everyone else reads that they are off. Open cases per person are counted only by `caseCounts` in `workforce/caseloads.ts`, led and backup apart. Clocked time
keeps exact seconds and is never rounded. An overtime, meal period or mileage rule says "Not confirmed" until the agency confirms its source.
A changed clock entry keeps the old times and the reason. A repeating appointment is expanded with `loadRows` and `expandRows`
(`modules/scheduling/events.ts`) wherever its single visits matter; reading the table alone sees only the first one.

## SupportSync's own side
The console (`web/src/console`, `api/src/modules/platform-console`) is for Operators and holds no member data. Sales work
happens in an ordinary agency marked as the company's, with the same CRM. A booked demo makes the lead, organization,
contact and opportunity; a request from the opportunity makes the agency; the agency gets an onboarding plan, a
questionnaire and a go-live checklist per health plan and program.
Demos are run from the console (`platform-console/sales/demos.ts`) and nothing is kept twice: a demo is the appointment in the sales workspace,
its hours are the hosts' working hours, days off are that workspace's holidays and changed days, length and notice stand on the booking page "demo".
The public website books through `/api/public/booking/…` and posts its forms to `/api/public/website/messages` (`sales/website.ts`, one ID makes one entry).
Someone who booked online and is no member is emailed when staff move or cancel their time (`emailBooker` in `scheduling/notify.ts`).

## Checking and shipping
- **Nothing runs before `node look/check.mjs`**: whoever writes a change runs one type check at the end of the area, in the background, only in the part that changed (`npm run typecheck` in `api` or `web`). Whoever runs the look check runs no type check, lint or tests first.
- `npm test` in `api` and `npm run lint` in `web` are for what was touched (tests need `TEST_DATABASE_URL` and `TEST_REPORTS_DATABASE_URL`).
- Reuse the running local servers. Look once at what changed, at 1440, 1730 and 390 pixels, with a full and an empty case.
- While you work, run the tests of what you touched. The full run happens once, on the joined version, before the daily release (`api/scripts/test-parts.mjs`). Only the main builder brings changes to `main` and releases.
- **No page goes online without the judge's yes.** Commit on your branch and take pictures of every page the change alters, on a computer and on a phone. Send them with the fingerprint (`node look/fingerprint.mjs`) through the coordinator to the thread "Judge every page's look". When its yes is on the owner's computer, `node look/check.mjs` there pushes the change and puts it on main by itself (`look/README.md`). It builds, photographs and judges nothing, and rejects a change of `web/` without the yes to exactly this version. Any other change goes at once. No pull request. What is on main is live a few minutes later. A refused page is made better: the check, the judge's question and the lock are changed only by the owner.
  The one type check at the end of the area has to pass: the server only translates the code (`api/scripts/build.mjs`) and does not check types, so nothing else stops a mistake.
- `site/` is the public website (`site/README.md`). It goes online the same way, when something in `site/` changes. Its settings stand in Coolify only.
- With a tested backup first: `python3 server/release.py release`. `… back` is the way back. Then open the live screens.
- Fictional people only, named so (`ZZTEST`). Files starting `e2e/_` are scratch and stay out of commits.
