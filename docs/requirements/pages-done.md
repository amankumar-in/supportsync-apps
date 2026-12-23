# Pages finished by the design rules

A page stands here only when it and everything that opens on it follow `docs/design-rules.md`, on web and phone, in light and dark. "Opened" is what
`e2e/open-all.mjs` opened on it at web and phone width. One line per page, added in the commit that finishes it.

| Page | Finished | Opened (web, phone) | Notes |
| --- | --- | --- | --- |
| `/eligibility` (Check, Coverage changes, Many members, All checks) | 2026-12-23 | web 7, 4, 9, 12; phone 7, 4, 9, 11 | Answers for active, not active, not found, by hand, corrected; dark looked at for the check and one check. |
| `/o/member/:id?tab=eligibility` | 2026-12-23 | web 20, phone 20 | Coverage only; the other panels on it belong to the member record |
| `/o/payer/:id?tab=eligibility` | 2026-12-23 | web 9, phone 6 | |
| `/authorizations` | 2026-12-23 | web 2, phone 2 | |
| `/o/authorization/:id` | 2026-12-23 | web 5, phone 5 | Dark looked at |
| `/eligibility/changes/:id` | 2026-12-23 | web 1, phone 1 | Dark looked at |
| `/o/program/:id` (tabs Rules, Services, Capacity) | 2026-12-23 | 2026-12-23 | With the rule panel and its past, the service panel (new and existing), Set capacity for the program and a site |
| `/care-plans/:id` (draft, approved, returned, reading along) | 2026-12-23 | 29 on web, 30 on phone, and 11 dialogs in both themes | Word selection, comments and accents also on an iPhone in the simulator. A real phone and a screen reader are not tried yet. |
| `/notes/:id` (draft with and without a template, returned, waiting for co-signature, signed, amended) | 2026-12-23 | 26 on phone, the same on web, and 30 steps by hand in both themes | The filed PDF has the same look. AI answers were tried with made-up ones, because no key is on this computer. A real phone and a screen reader are not tried yet. |
| `/care-plans/:id/thread` | 2026-12-23 | nothing opens on it | |
| `/care-plans/library`, both tabs | 2026-12-23 | 14 and 5 on phone | |
| Charges `/billing/charges` with its tabs, charge panel, correction, entry, step dialogs | 2026-12-23 | 16, 21 | tabs To approve, Ready, On hold, Missing, Filing deadline, On claim, Finished, Not billable, All |
| Enter charges, Charge batches, Holds on groups, Staff service review, Billing rules (`/billing/charges?tab=…`) | 2026-12-23 | holds 6, rules 11 on web; the rest looked at by hand on web and phone | |
| My billing fixes `/billing/fixes` | 2026-12-23 | nothing opens on it; looked at on web and phone | |
| Claims `/billing/claims` with its tabs, filter, check results and rebilling panel | 2026-12-23 | looked at by hand on web, tablet and phone | |
| Claim `/billing/claims/:id` with its tabs and dialogs | 2026-12-23 | paper and website claim walked to the payer's answer on web; tablet and phone looked at | the UB-04 section and the attachment dialogs not yet looked at |
| Batches `/billing/batches` with its tabs, batch `/billing/batches/:id` with its menu, dialogs and file panel | 2026-12-23 | every dialog opened on web; an answer imported to the end; web, tablet, phone, light and dark | A batch that goes by a connection was walked to the refusal only: no connection sends from a demo |
| Payer files `/billing/files`, a file, Import acknowledgment | 2026-12-23 | looked at on web, tablet and phone, light and dark | |
| Print claims `/billing/claims/print` | 2026-12-23 | looked at on web and phone | |
| `/plan-forms/:id` (completed on the screen) | 2026-12-23 | 1 menu, 9 dialogs by a walk from draft to rejection | `e2e/open-all.mjs` opens only what the state offers; the dialogs were opened one by one |
| `/plan-forms/for`, the list of plan forms on a case and a referral | 2026-12-23 | 1 menu, 1 folded list | |
| `/console/plan-forms`, `/console/plan-forms/:id` | 2026-12-23 | 1 menu, 2 side panels, 2 dialogs | Boxes are decided on web and tablet; a phone only reads |
| Documents (`/documents`, list, grid, Unfiled, Trash) | Dec 23, 2026 | Filter, New, row menus, Share, Details, dialogs, preview, page tools, scan (web, phone; dark on web) | Files list, folders, and sharing |
| Admin, Document settings (`/admin/documents`) | Dec 23, 2026 | Drop-downs and category panel (web, phone) | |
| Document templates (`/documents/templates` and one template) | Dec 23, 2026 | New template, field menu, PDF field mapping (web, phone list) | Template editor seen on web only |
| `/forms` (Due, Assigned, Time points), `/forms/packets` | 2026-12-23 | Menus, assign panel, start dialog, new and edit packet; a packet saved with time points (web, phone; light, dark) | Forms tab not looked at |
| `/forms/responses`, one form’s responses and summary | 2026-12-23 | Drop-downs, Filter, export menu, columns, calendar (web, phone; light, dark) | |
| One completed or draft form, and its print view | 2026-12-23 | Check answers, comment, correct, history, send with QR, delete, signed copy; restricted answer as two roles (web) | The check dialog and History show raw values |
| `/setup/forms` and the form builder | 2026-12-23 | All six tabs with real rules and two versions; dragging, question library, templates; date limit and check; second-person approval; import CSV, XLSX, PDF (web, phone) | |
| `/form/:token` (a member’s private link and a handed-over device) | 2026-12-23 | Every question kind to a typed signature; offline and back; files; wrong dates, expired, closed, already sent; hand-over list and return (web, phone, dark) | Access code not used; recording audio only as a file |
| `/my` to-do list and `/my/forms/:id` | 2026-12-23 | Signed in, opened, carried answers marked, sent (phone; web and dark earlier) | |
| Member, Care, Assessments | 2026-12-23 | Assigned by hand, by booking and by time point; three groups (web light, phone dark) | |
| `/county-referrals`, `/county-referrals/:id` | 2026-12-23 | 2026-12-23 | With New referral, verifying beside the document, the safety check (also on the group roster), record contact, extension, answer, new version, closing, county reports |
| `/reports/schedules` (Schedules, Run history), `/reports/runs/:id`, the Schedule panel on a report and a dashboard | 2026-12-23 | Set up, run and opened from start to end on web; list looked at on phone in dark | |
| `/reports/required` (Due, Sent, All reports), `/reports/required/:id` in progress, waiting for approval and sent, `/reports/ecm-summary` | 2026-12-23 | 2026-12-23 | Add report panel with the one-time period, download of the approved copy; web, phone, dark | Return, Record as sent and the format dialog not looked at after the change |
| `/documents/signing` | 2026-12-23 | Menu, send to many, my signature, settings, request signature and their drop-downs (web, phone) | Dark seen on the phone list only |
| `/documents/signing/:id`, draft and sent | 2026-12-23 | Menus, recipient and record-paper panels, drop-downs, refusal details (web, phone) | Correct-fields canvas, void, transfer, verbal and verify dialogs not looked at after the last change |
| `/documents/signing/reports` | 2026-12-23 | Dates (web, phone) | |
| `/sign/:token`, handed-over device | 2026-12-23 | Hand-over, consent, explain, text, choice, tap, done, unlock (phone, Spanish and English) | Code, birth date and password checks, approver, witness, attachments, questions and the open link not looked at |
| Form dialogs: new, clone, import, questions import, assign, packet, form settings, start; side-by-side canvas and builder menu | 2026-12-23 | Opened on web and phone (scratchpad/shots/forms_final.png) | |
| `/compliance/records/:id`: copies, inspection, correction, accounting, third party; the member website’s Request my records | 2026-12-23 | Every step dialog, letter editor, menu, item menu, reviewer’s Withhold, Files, History (web light, phone dark; member website in English and Spanish on a phone) | The list `/compliance?tab=records` gets its new frame with the compliance home |
| `/compliance/disclosures` (Disclosures, Refused), one entry (`/o/disclosure/:id`), Member > Documents > Consents and disclosures: the disclosures part | 2026-12-23 | Log disclosure, discard question, Correct entry, Leave out of accounting, Request accounting, menu (web light, phone dark) | The consent parts of the member tab are the consents area’s |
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
| Member, Care, Health record | 2026-12-23 | Entry panel, education material, stop medication, add problem, reconcile, vital sign chart (web light, phone dark) | Record as given, no medications and no known allergies dialogs seen in tests only; tablet |
| Member, Overview, Health summary | 2026-12-23 | nothing opens on it (web light) | |
| `/setup/health-record`, all three tabs | 2026-12-23 | web light, phone dark | Add material panel is the shared form |
| Object manager: `/setup/objects`, `/setup/objects/:object` with Fields, Page layout, List columns, Labels | 2026-12-23 | New and changed fields, formula test, total, dependent values, access by role, where used, change type, delete, restore, drag by mouse and keyboard, publish (web); every tab and the new field panel (phone); light and dark | Dragging by touch not tried on a real phone |
| `/orders` (To sign, Open, Results to review, Unmatched results, Overdue, Closed) and the new order panel | 2026-12-23 | Real rows; panel and its drop-downs (web, phone); no access; tablet and dark for the Open and Unmatched lists | My orders and search not pressed |
| `/orders/:id`: waiting for signature, ordered, overdue, to collect, critical, corrected, electronic result, equipment, canceled, completed, outside provider | 2026-12-23 | Sent, result, review and provider review saved; dialogs and panels (web, phone); tablet and dark | Signing and printing the requisition and labels not pressed in the browser |
| `/medications` (pass, orders, stored, counts, to confirm, reports) | 2026-12-23 | Dose dialogs, paper log, effect, receive, count, confirm question (web, phone; pages in dark); a dose refused for a missing reason | Count with a difference, resolving it and confirming as the second person not pressed |
| `/medications/orders/:id` and `/medications/stored/:id` | 2026-12-23 | Change, hold, stop and resume dialogs, record entry menu, dose detail (web, phone, dark) | Steps not saved |
| `/admin/medications` (General, Labs, Order sets) | 2026-12-23 | Release rule and a lab agreement with its file saved; new order set dialog (web, phone, dark) | Monitoring rules and Order list tabs are the shared list, not looked at |
| Member, Care, Medication record and Orders and results | 2026-12-23 | Month grid, a cell, print menu, orders list (web, phone; grid in dark) | New order and new medication order from the member not opened |
| One completed or draft form, and its print view | 2026-12-23 | Menu, sign confirmation, send dialog with QR (web, phone) | Print view looked at in light only |
| `/setup/forms` and the form builder | 2026-12-23 | Menus, new form, form settings, question library, import, publish, field panels, all six tabs (web, phone) | Scoring, Logic, and Versions seen with no rules or one version |
| `/form/:token` (a member’s private link and a handed-over device) | 2026-12-23 | List to Thank you, return to staff (phone) | The page keeps the light look on a dark device |
| `/my` to-do list and `/my/forms/:id` | 2026-12-23 | The list and the form (web, phone; light, dark) | Sending from the member website not walked in a browser |
| Member, Care, Assessments | 2026-12-23 | Assigned forms and grouped lists (web light, phone dark) | |
| `/county-referrals`, `/county-referrals/:id` | 2026-12-23 | 2026-12-23 | With New referral, verifying beside the document, the safety check (also on the group roster), record contact, extension, answer, new version, closing, county reports |
| `/workforce/time` (My time card, Team, Staff time, Reports, Payroll files) | 2026-12-23 | Walked by hand: a day, add hours, add a row; web, phone, dark | The clock is one button, also on a phone |
| `/workforce/time-off` with its five tabs | 2026-12-23 | Walked by hand: request, decide; web, phone, dark | |
| `/supervision`: Supervisees, Sessions, Hours, Caseloads | 2026-12-23 | Walked by hand as supervisor, administrator and supervisee: correct, approve with password, return, submit, versions, session for several, acknowledge, substitute, export (web); looked at on phone and dark | Review queue and Documentation due are the design thread’s |
| `/admin/time-cards` (General, Staff) | 2026-12-23 | Web, phone | The other three tabs restyled, not looked at |
| `/o/episode/:id`, Program tab | 2026-12-23 | ECM, Community Supports and asthma cases; custody and release, transfer, delivery, remediation and amendment dialogs (web, tablet, phone; light, phone dark) | Reentry program case seen only through its custody parts |
| `/closing/:episode` | 2026-12-23 | From the decision to the closed case with a second person approving; discussion, reasons, handoff, reassign, short notice, plan's response, amendment (web, tablet, phone; light, phone dark) | Walked to the end with the plan's Form E, short notice, and a made-up answer; closed on its end date |
| Setup history `/setup/history` | 2026-12-23 | List, filters, a change, compare, undo, export (web); list and a change (phone) | |
| Picklists `/setup/lists`, `/setup/lists/:key` | 2026-12-23 | Add, change with color and start date, drag, delete, locked list, history (web); both pages (phone, dark) | Deactivate by hand in the browser (tested on the server) | `/` for a supervisor | 2026-12-23 | cases, open referrals, plan forms, workload, deadlines; web and phone, light and dark | Lists behind the counts opened in the browser; a page with forms, claims and deadlines on hold (counted in the test) |
| `/admin/integrations` | 2026-12-23 | In use, Not connected, side panel of a connection with check and errors (web, phone) | |
| Agency profile `/setup/agency`, sign-in page with the agency's logo | 2026-12-23 | Wrong values, logo upload, color that is hard to read, letter and email preview, save, history (web); phone and dark | An email in a real mail program (sending is off) |
| `/compliance/grievances`, `/compliance/grievances/:id` on both ways (health plan decides, agency decides), new form, letters, grievance report and log, Add grievance to the records | 2026-12-23 | Every step dialog, menu and letter on web light and phone dark; the member website’s grievance card and letter in English and Spanish | The compliance home around the list, and the Reports page frame, come with the compliance home. |
| `/billing/follow-up`, all tabs, the panel of a rejection and its results | 2026-12-23 | Assign, filter, row selection, return to draft (web, phone; tablet, dark) | Save view and bulk note not opened after the last change |
| `/billing/follow-up/:id` and `/:id/letter` | 2026-12-23 | More menu, add note, record as sent, decision, correct claim, close item (web, phone; tablet, dark) | Acknowledgment, amendment and reopen dialogs not opened in the browser |
| `/billing/playbook` | 2026-12-23 | New and existing entry (web, phone) | Delete question not opened |
| `/billing/balances` (Not paid, To approve) | 2026-12-23 | Request write-off, approve as a second person (web, phone) | Deny dialog not opened |
| `/billing/overpayments`, `/billing/overpayments/:id` | 2026-12-23 | New, edit, notice, both approvals, record return with missing fields (web, tablet, phone in dark) | |
| Object manager: `/setup/objects`, `/setup/objects/:object` with Fields, Page layout, List columns, Labels | 2026-12-23 | New and changed fields, formula test, total, dependent values, access by role, where used, change type, delete, restore, drag by mouse and keyboard, publish (web); every tab and the new field panel (phone); light and dark | Dragging by touch not tried on a real phone |
| Remittances `/billing/remittances` with its tabs, Add remittance (file, text, by hand, roster) | 2026-12-23 | every way opened; entry by hand, file and roster saved on web; web, phone, tablet, dark | |
| `/billing/remittances/:id` | 2026-12-23 | difference, match, post, deposit, reverse, hold money (web; phone and tablet looked at, dark) | Move takeback not opened by hand |
| Unapplied money, Payment batches, Bank deposits, Posted payments, Posting rules, each with its item page or panel | 2026-12-23 | every dialog but Return refund (web; phone and tablet looked at, dark) | As biller and administrator |
| `/billing/member-accounts` (Balances, Statements, Receipts, Card payments, Refunds, Till) with its panels | 2026-12-23 | Make statements, take payment, decide refund, count and close (web; phone and tablet looked at, dark) | Mail file and card refund not opened |
| `/billing/member-accounts/:id` | 2026-12-23 | Sliding fee, payment, take payment off, refund credit, hold and release, card, plan, payment link (web; phone and tablet looked at, dark) | Transfer credit not opened |
| `/billing/setup?tab=member` with sliding fee scales | 2026-12-23 | Turned on, saved, scale added and changed (web) | |
| `/billing`: Work queues, Revenue, ECM encounters | 2026-12-24 | Three tabs on web, tablet and phone, light and dark; every queue, step and measure opens its list or report | |
| Billing setup and rates `/billing/setup` with its pages: Contracts and `/:id` (Rates, Terms, Payer rules, Documents), Billing providers, Payer rules, Service codes, Fee schedule, Code tables, Denial causes, Routes and `/:id`, Templates, Rate changes and `/:id` | 2026-12-24 | Every page on web, tablet, phone, light and dark; add rate, due dates, payer rule, fee, denial causes, code lookup and add contract opened on phone; a past-dated rate asked, approved by a second person, one sent charge left and one corrected | Not saved by hand: a template, a route approval, a coding release, a rates import, bill again, exception for one person |
| Statement, superbill and receipt as PDF | 2026-12-24 | Statement and superbill of a self-pay member printed and read | |
| `/pay/:token` | 2026-12-23 | Date of birth to paid, English and Spanish (phone) | Decline and closed link not opened |
| Billing tab of a member, Contracts and rates of a payer, Requests to the plan of an authorization | 2026-12-23 | Looked at on web, phone and tablet, light and dark | The electronic request dialog not opened |
