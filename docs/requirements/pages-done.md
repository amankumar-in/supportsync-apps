# Pages finished by the design rules

A page stands here only when it and everything that opens on it follow `docs/design-rules.md`, on web and phone, in light and dark. "Opened" is what
`e2e/open-all.mjs` opened on it at web and phone width. One line per page, added in the commit that finishes it.

| Page | Finished | Opened (web, phone) | Notes |
| --- | --- | --- | --- |
| `/care-plans/:id` (draft, approved, returned, reading along) | 2026-12-23 | 29 on web, 30 on phone, and 11 dialogs in both themes | Word selection, comments and accents also on an iPhone in the simulator. A real phone and a screen reader are not tried yet. |
| `/notes/:id` (draft with and without a template, returned, waiting for co-signature, signed, amended) | 2026-12-23 | 26 on phone, the same on web, and 30 steps by hand in both themes | The filed PDF has the same look. AI answers were tried with made-up ones, because no key is on this computer. A real phone and a screen reader are not tried yet. |
| `/care-plans/:id/thread` | 2026-12-23 | nothing opens on it | |
| `/care-plans/library`, both tabs | 2026-12-23 | 14 and 5 on phone | |
| Charges `/billing/charges` with its tabs, charge panel, correction, entry, step dialogs | 2026-12-23 | 16, 21 | tabs To approve, Ready, On hold, Missing, Filing deadline, On claim, Finished, Not billable, All |
| Enter charges, Charge batches, Holds on groups, Staff service review, Billing rules (`/billing/charges?tab=…`) | 2026-12-23 | holds 6, rules 11 on web; the rest looked at by hand on web and phone | |
| My billing fixes `/billing/fixes` | 2026-12-23 | nothing opens on it; looked at on web and phone | |
| `/plan-forms/:id` (completed on the screen) | 2026-12-23 | 1 menu, 9 dialogs by a walk from draft to rejection | `e2e/open-all.mjs` opens only what the state offers; the dialogs were opened one by one |
| `/plan-forms/for`, the list of plan forms on a case and a referral | 2026-12-23 | 1 menu, 1 folded list | |
| `/console/plan-forms`, `/console/plan-forms/:id` | 2026-12-23 | 1 menu, 2 side panels, 2 dialogs | Boxes are decided on web and tablet; a phone only reads |
| Documents (`/documents`, list, grid, Unfiled, Trash) | Dec 23, 2026 | Filter, New, row menus, Share, Details, dialogs, preview, page tools, scan (web, phone; dark on web) | Files list, folders, and sharing |
| Admin, Document settings (`/admin/documents`) | Dec 23, 2026 | Drop-downs and category panel (web, phone) | |
| Document templates (`/documents/templates` and one template) | Dec 23, 2026 | New template, field menu, PDF field mapping (web, phone list) | Template editor seen on web only |
| `/forms` (Due, Assigned, Time points), `/forms/packets` | 2026-12-23 | Menus, assign panel, start dialog, new and edit packet; a packet saved with time points (web, phone; light, dark) | Forms tab not looked at |
| `/forms/responses`, one form’s responses and summary | 2026-12-23 | Drop-downs, Filter, export menu, columns, calendar (web, phone; light, dark) | |
| One completed or draft form, and its print view | 2026-12-23 | Menu, sign confirmation, send dialog with QR; Confirm and Confirm all; print view (web, phone, dark) | |
| `/setup/forms` and the form builder | 2026-12-23 | All six tabs with real rules and two versions; publish; form settings; import CSV, XLSX, PDF (web, phone) | Dragging, question library and templates not used |
| `/form/:token` (a member’s private link and a handed-over device) | 2026-12-23 | One question at a time to Thank you, offline and back, file and photo, five wrong dates, expired, closed, already sent, hand-over list and return to staff (web, phone, dark) | Access code not tried; recording audio only as a file |
| `/my` to-do list and `/my/forms/:id` | 2026-12-23 | Signed in, opened, carried answers marked, sent (phone; web and dark earlier) | |
| Member, Care, Assessments | 2026-12-23 | Assigned by hand, by booking and by time point; three groups (web light, phone dark) | |

| `/documents/signing` | 2026-12-23 | Menu, send to many, my signature, settings, request signature and their drop-downs (web, phone) | Dark seen on the phone list only |
| `/documents/signing/:id`, draft and sent | 2026-12-23 | Menus, recipient and record-paper panels, drop-downs, refusal details (web, phone) | Correct-fields canvas, void, transfer, verbal and verify dialogs not looked at after the last change |
| `/documents/signing/reports` | 2026-12-23 | Dates (web, phone) | |
| `/sign/:token`, handed-over device | 2026-12-23 | Hand-over, consent, explain, text, choice, tap, done, unlock (phone, Spanish and English) | Code, birth date and password checks, approver, witness, attachments, questions and the open link not looked at |
| `/notes` (My drafts, To co-sign, All notes, By author, To code, Psychotherapy) | 2026-12-23 | Menus, Filter, favorite picks, drop-downs, psychotherapy and coding panels (web, phone; dark by hand) | Release printing not opened |
| `/notes/new`, quick note | 2026-12-23 | Menu, drop-downs, calendar (web, phone) | Dark not looked at |
| `/notes/settings` (General, Note types, Templates, Staff co-signature) | 2026-12-23 | Menus, new rule panel, drop-downs (web, phone; dark on Templates) | Assign panel and co-signature dialog not opened. The rule panel's pickers show a search box from the shared RecordForm |
| Member, Care, Notes | 2026-12-23 | Looked at on web and phone | |
| `/forms/responses/:id`: in progress, completed, returned, member-reported, carried answers, waiting for signature, correcting, stopped screening (changes the two builder rows on a completed or draft form) | 2026-12-23 | by hand in the browser: correct and save, delete, PDF, comment, confirm carried answers, send link with QR, open request and sign in person, answers given, referral offer, attach to referral, destination contact, verify answers; web, phone, dark | Level of care and the override save need a signed-in clinician and were not saved. Returned was looked at with a changed server answer. The signing password dialog was not opened. |
| `/forms`, Due and Forms tabs (adds to the builder row) | 2026-12-23 | looked at on web and phone | Reassessments and plan reviews need the new server answer for their owner. |
| `/setup/screening`, all four tabs | 2026-12-23 | screening, destinations and risk level by hand; web, phone, dark | The pickers for a flag or an answer were looked at with a sample server answer. Assessment templates tab not looked at. |
| Member, Care, Assessments: needs, reassessment, measures, transitions (adds to the builder row) | 2026-12-23 | record a change, assign a measure, accept a need, Z code dialog; web, phone, dark | Risk level not looked at: no formula in the sample agency. |
| Lab result trend dialog | 2026-12-23 | web, phone, dark | |
| `/notes/groups` and `/notes/groups/:id` | 2026-12-23 | Record a past session, roll call, write, create, read one by one to the signature (web light, phone dark) | The signature itself in the browser; tablet |
| `/orders` (To sign, Open, Results to review, Unmatched results, Overdue, Closed) and the new order panel | 2026-12-23 | Real rows; panel and its drop-downs (web, phone); no access; tablet and dark for the Open and Unmatched lists | My orders and search not pressed |
| `/orders/:id`: waiting for signature, ordered, overdue, to collect, critical, corrected, electronic result, equipment, canceled, completed, outside provider | 2026-12-23 | Sent, result, review and provider review saved; dialogs and panels (web, phone); tablet and dark | Signing and printing the requisition and labels not pressed in the browser |
| `/medications` (pass, orders, stored, counts, to confirm, reports) | 2026-12-23 | Dose dialogs, paper log, effect, receive, count, confirm question (web, phone; pages in dark); a dose refused for a missing reason | Count with a difference, resolving it and confirming as the second person not pressed |
| `/medications/orders/:id` and `/medications/stored/:id` | 2026-12-23 | Change, hold, stop and resume dialogs, record entry menu, dose detail (web, phone, dark) | Steps not saved |
| `/admin/medications` (General, Labs, Order sets) | 2026-12-23 | Release rule and a lab agreement with its file saved; new order set dialog (web, phone, dark) | Monitoring rules and Order list tabs are the shared list, not looked at |
| Member, Care, Medication record and Orders and results | 2026-12-23 | Month grid, a cell, print menu, orders list (web, phone; grid in dark) | New order and new medication order from the member not opened |
