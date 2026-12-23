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
| `/documents/signing` | 2026-12-23 | Menu, send to many, my signature, settings, request signature and their drop-downs (web, phone) | Dark seen on the phone list only |
| `/documents/signing/:id`, draft and sent | 2026-12-23 | Menus, recipient and record-paper panels, drop-downs, refusal details (web, phone) | Correct-fields canvas, void, transfer, verbal and verify dialogs not looked at after the last change |
| `/documents/signing/reports` | 2026-12-23 | Dates (web, phone) | |
| `/sign/:token`, handed-over device | 2026-12-23 | Hand-over, consent, explain, text, choice, tap, done, unlock (phone, Spanish and English) | Code, birth date and password checks, approver, witness, attachments, questions and the open link not looked at |
| Object manager: `/setup/objects`, `/setup/objects/:object` with Fields, Page layout, List columns, Labels | 2026-12-23 | New and changed fields, formula test, total, dependent values, access by role, where used, change type, delete, restore, drag by mouse and keyboard, publish (web); every tab and the new field panel (phone); light and dark | Dragging by touch not tried on a real phone |
| Setup history `/setup/history` | 2026-12-23 | List, filters, a change, compare, undo, export (web); list and a change (phone) | |
