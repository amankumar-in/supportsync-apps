# 21 Non-functional requirements

## What this module is

This module lists the qualities that every screen and every service in SupportSync must have, whatever the feature. A feature module says what a calendar or a claim does. This module says how all of them must behave: usable by keyboard and screen reader, readable on a phone, fast, available, backed up, usable with a weak connection, and available in Spanish.

Some terms used below. **WCAG** (Web Content Accessibility Guidelines) is the international standard for making software usable by people with disabilities; "2.2 AA" is the version and conformance level the product targets. A **design token** is a named design value (a color, a spacing step, a corner radius) that every screen reads from one place, so the look can change without editing screens. A **breakpoint** is a window width at which the layout changes. A **string catalog** is the single list of every piece of text the product shows, each with a key, so text can be translated and checked. **RTO** (recovery time objective) is how long the product may stay down after a disaster; **RPO** (recovery point objective) is how much recent data may be lost. **PITR** (point-in-time recovery) means the database can be restored to any chosen minute. **PHI** (protected health information) is any health data that identifies a person. **CI/CD** (continuous integration and continuous delivery) is the automated pipeline that tests every code change and releases it. **Coolify** is the self-hosted deployment tool the owner chose to run the product.

The module also owns the shared interface patterns that every other module reuses: the command palette, global search, navigation, the notifications center, keyboard shortcuts, tables with saved views and bulk edit, the import wizard, the activity timeline with comments and mentions, form behavior, theming and dark mode. Other modules cite these rows instead of redefining them.

The build stack is set by the owner's direction: React 19, Vite, Ant Design 6, Fastify, Postgres, deployed on Coolify. The interface is built from Ant Design components with no inline styles. Agencies can reshape labels, fields, layouts and workflows (module 02), and every requirement here must still hold after an agency has customized the product.

Many numbers in this module (speed targets, availability, recovery times) are proposals from the research that the owner has not yet approved. They are written as configurable defaults and labeled as not confirmed.

## Walk-through

### A care manager's day on three devices

The people in this example are fictional. ZZTEST Maria Lopez is a care manager. ZZTEST Ana Ruiz is a member who reads Spanish.

1. Maria opens the staff app on her desktop at 1440 px wide. The product shows the labeled left sidebar, follows her operating system into dark mode, and shows every label in the language saved on her profile.
2. She presses `Ctrl+K`. The command palette opens, lists her recent commands, and shows the shortcut beside each one. She types "ruiz" with a typo; fuzzy matching still finds ZZTEST Ana Ruiz, shown with name, date of birth and member ID.
3. She opens the member in a workspace tab and keeps her task list in another tab. The address bar holds a link she can share; a colleague who opens it gets a permission check first.
4. In the task list she hides two columns, groups by due date, filters to "this week" and saves the view as her default. She selects 12 rows and uses bulk edit; the product previews the count and the fields, then reports success or failure per row and offers Undo.
5. The bell shows three unread notifications grouped per record. One is a mention in a comment. She replies in the thread with `Ctrl+Enter`.
6. She starts a long assessment form. The product saves a draft three seconds after she stops typing. Her browser crashes; when she returns the draft is offered back.
7. She leaves for a home visit and opens the same form on her phone at 375 px. The layout is one column, the bottom bar has five items, tables show as cards, and every button is at least 44 by 44 px.
8. In the member's building the connection drops. A banner says "Offline: saved on this device" and the status indicator shows "Offline, 1 unsent". Her typing is kept in an encrypted store on the phone.
9. She switches the display language to Spanish to read a consent script aloud to Ana. Her unsaved work is kept. The script is critical text, so it is shown only because its Spanish translation is approved by a named human reviewer.
10. Back on the street the phone reconnects. The indicator shows "Syncing", then "Online". The queued draft is sent once. Another user changed the record meanwhile, so Maria's version is saved as a draft with a conflict flag and she chooses what to keep.
11. That evening Maria's phone is reported lost. An administrator removes the device; at its next contact the local data is erased and the key is withheld.
12. Ana opens the member web app with VoiceOver on. The first focus stop is "Skip to main content", every field has a spoken label, and her to-do is announced when it is marked sent.

```
 desktop 1440          phone 375                  server
+--------------+     +-----------+        +--------------------+
| sidebar      |     | card list |        | permission check   |
| palette Ctrl+K| --> | bottom bar| --+--> | validation         |
| saved views  |     | 1 column  |   |    | apply once (key)   |
+--------------+     +-----------+   |    +--------------------+
                          |          |             |
                     connection lost |        changed meanwhile?
                          v          |             v
                   encrypted local --+      draft + conflict flag
                   store + queue
```

### A release from code change to production

ZZTEST Dev Patel is a fictional engineer.

1. Dev opens a change that adds a column to a list. He works locally against fictional seed data; every person in it has a name that starts with ZZTEST.
2. He pushes the change. The pipeline runs formatting, type checks and lint. The lint step fails because a component carries an inline style. He moves the rule to a stylesheet that uses a design token and pushes again.
3. Unit tests, the ported acceptance tests, the agency-isolation suite and the sensitive-record exclusion tests run. Any failure blocks the merge.
4. The string checks run. A new label was typed directly in the code, so the build fails. Dev adds a catalog key with English text; the Spanish entry starts as "pending human".
5. The accessibility gate renders the changed screen at three sizes. A new contrast violation would fail the build; none is found.
6. Security scans run (static analysis, dependencies, secrets, container image). A signed build is produced.
7. Coolify deploys the build to staging. The database change is additive, so the previous app version keeps working.
8. End-to-end journeys run on staging at 375 by 812, 820 by 1180 and 1440 by 900, in English and Spanish, on the supported browsers. Logs are scanned for seeded fictional member values.
9. Performance tests run on fictional data. A budget is missed on one list, so the release is held until it is fixed.
10. The Spanish coverage gate checks that all critical strings and at least 98% of all strings are approved. A reviewer approves the new label.
11. The owner reads the plain-language change log and approves the production release. The approval is recorded.
12. Coolify rolls the new version out with no visible outage, runs smoke tests and keeps the previous version ready for rollback.
13. The night's backup completes. At the next quarterly restore drill the team restores to a chosen minute, measures the recovery time and data loss, and records both against the targets.

## Requirements

### Accessibility (WCAG 2.2 AA)

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-001 | Every staff screen and every member screen conforms to WCAG 2.2 Level AA. A release with a known Level AA failure is held unless a dated exception with a named owner is recorded. | WCAG 2.2 AA: UXG-095..110 as detailed in the rows below | PL-160, MB-130, PL-R-70, MB-R71, PL-NFR-15, digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-002 | The legal accessibility baseline for each agency (WCAG 2.1 AA under 45 CFR 84.84, with compliance dates of 11 May 2027 for recipients with 15 or more employees and 10 May 2028 for smaller ones) is stored as a compliance setting marked "not confirmed" until counsel confirms which date applies and whether it flows down to the product. | None (regulatory) | PL-160, PL-R-70, MB-R71 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-003 | Text has a contrast ratio of at least 4.5:1 against its background (3:1 for large text), and controls, icons and focus rings have at least 3:1, in every theme. | WCAG 2.2 AA: UXG-095 | PL-130, MB-130 | SupportSync design | Not assessed |
| NFR-004 | A user can reach and operate every control with the keyboard alone, in a logical order, and can always move focus away from any control (no keyboard trap). | WCAG 2.2 AA: UXG-096 | PL-162 | SupportSync design | Not assessed |
| NFR-005 | The focused control always shows a visible focus ring that sticky headers, footers and banners never cover. A dialog keeps focus inside it while open and returns focus to the control that opened it when closed. | WCAG 2.2 AA: UXG-097 | PL-162, MB-130 | SupportSync design | Not assessed |
| NFR-006 | Every drag action (reordering rows, moving a card, resizing a pane, moving a calendar entry) can also be done with a single click or key press, for example "Move up" and "Move to" menu items. | WCAG 2.2 AA: UXG-098 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-007 | Every pointer target is at least 24 by 24 CSS px. Primary touch targets are at least 44 by 44 CSS px with at least 8 px between neighboring targets. | WCAG 2.2 AA: UXG-099 | PL-133, MB-131, MB-R72 | SupportSync design | Not assessed |
| NFR-008 | Help is offered in the same place on every screen (the header help menu on staff screens, the same position on member screens). | WCAG 2.2 AA: UXG-100 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-009 | Within one process the product does not ask again for information the person already gave; it shows the earlier answer for confirmation or fills it in. | WCAG 2.2 AA: UXG-101 | MB-131, MB-R72 | SupportSync design | Not assessed |
| NFR-010 | Sign-in and enrollment never require a puzzle, CAPTCHA or memory test. Pasting into every sign-in field works, and password managers can fill them. | WCAG 2.2 AA: UXG-102 | MB-131, MB-R72 | SupportSync design | Not assessed |
| NFR-011 | Every web page has "Skip to main content" as its first focus stop, page landmarks, exactly one top-level heading and headings in order. The page language attribute matches the language shown. | WCAG 2.2 AA: UXG-103 | MB-130, PL-162 | SupportSync design | Not assessed |
| NFR-012 | Every input has a label that assistive technology can read, and each validation error is announced to screen readers when it appears. | WCAG 2.2 AA: UXG-104 | MB-130, PL-135 | SupportSync design | Not assessed |
| NFR-013 | Every meaningful image and icon has a text alternative, and every icon-only button has an accessible name. Decorative images are hidden from assistive technology. | WCAG 2.2 AA: UXG-105 | MB-130 | SupportSync design | Not assessed |
| NFR-014 | At 400% zoom on a 1280 px window (equal to 320 px), at 200% text size, and in both portrait and landscape, no content or function is lost and the page never needs scrolling in two directions. User text-spacing overrides do not break the layout. | WCAG 2.2 AA: UXG-106 | PL-163 | SupportSync design | Not assessed |
| NFR-015 | Status changes (saved, sent, failed, new items loaded, offline) are announced to screen readers without moving focus. | WCAG 2.2 AA: UXG-107 | MB-130, PL-158 | SupportSync design | Not assessed |
| NFR-016 | Before a session times out the product warns the user and lets them extend it with one action; unsaved input is kept as a draft if the session ends. | WCAG 2.2 AA: UXG-108 | PL-136, digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-017 | On member surfaces the largest system text size loses no content, and every pilot member flow, including signing by typing a name, can be completed with VoiceOver and with TalkBack. | Epic MyChart; WCAG 2.2 AA: UXG-096, UXG-106 | MB-130, MB-R71 | SupportSync design | Not assessed |
| NFR-018 | Before each release a person tests the changed journeys with keyboard only, NVDA and JAWS on Windows, VoiceOver and TalkBack. An accessibility test report is attached to the release record. | WCAG 2.2 AA: UXG-109 | PL-160, MB-130 | SupportSync design | Not assessed |
| NFR-019 | The pipeline runs automated accessibility checks on every screen at three sizes on every merge. Any new violation fails the build, and a release carries zero serious violations. | WCAG 2.2 AA: UXG-109 | PL-161, PL-205 | SupportSync design | Not assessed |
| NFR-020 | When the user's device asks for reduced motion, the product turns off all animation that is not needed to understand the screen. | Linear: UXG-093 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-021 | Letters, summaries and audit pages the product generates are tagged PDFs or accessible web pages. Plan and state PDFs are used as published, and each offers a field-by-field list as the accessible alternative. | None (regulatory) | PL-164, PL-137 | SupportSync design | Not assessed |
| NFR-022 | The product publishes an accessibility statement with a way to report a barrier. Each reported barrier is logged with an owner and a due date and can be tracked to closure. | None (regulatory) | PL-165 | SupportSync design | Not assessed |
| NFR-023 | An accessibility conformance report (VPAT, the standard document buyers ask for) is published and updated for each major release. | WCAG 2.2 AA: UXG-110 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-024 | An outside accessibility audit, including testing by people who use screen readers daily, is completed and its findings tracked. Timing is a setting for the owner to confirm; research default is the release after the pilot. | None (internal control) | PL-166, MB-130 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-025 | Text written for members gives one message at a time, puts the action first, and reads at about a 6th-grade level. The reading-level target is a default, not confirmed. | Epic MyChart | MB-131, MB-R72 | Unconfirmed: needs contract or counsel | Not assessed |

### Design system and theming

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-026 | Every screen is built from Ant Design 6 components. A custom component is allowed only where Ant Design has none, and it must read the same design tokens and meet the same accessibility rows. | Ant Design: UXG-090 | digest 10 §14, engineering guide | Owner direction 20 Dec 2026 | Not assessed |
| NFR-027 | The codebase contains no inline styles. A lint rule fails the build on any inline style in a component, and the pipeline cannot be merged past that failure. | Ant Design: UXG-090 | digest 10 §14, engineering guide | Owner direction 20 Dec 2026 | Not assessed |
| NFR-028 | All colors, spacing, radii and typography come from design tokens exposed as CSS variables. Stylesheets refer to the variables; a literal color value in a stylesheet fails lint. | Ant Design: UXG-090 | PL-130, engineering guide | Owner direction 20 Dec 2026 | Not assessed |
| NFR-029 | Shared components meet the size, contrast and focus rules at every breakpoint by themselves, so no screen needs its own code to pass them. | Ant Design: UXG-090 | PL-130 | SupportSync design | Not assessed |
| NFR-030 | A user can choose a light theme, a dark theme or "follow my device". The choice is saved on the user's profile and follows them to other devices. | Linear: UXG-088 | PL-143 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-031 | Dark mode covers every screen, chart, PDF preview frame, email composer and embedded third-party view, with no unreadable or unthemed area. | Linear: UXG-089 | PL-143 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-032 | A user can switch to a compact density that shows more rows per screen without dropping below the minimum target size. | Airtable: UXG-091 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-033 | An agency administrator can set brand colors and a logo. The product checks contrast automatically and refuses, with a plain message, a color that would bring text or controls below the contrast minimum. | Salesforce Lightning: UXG-092 | PL-130 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-034 | Printing a record or a list removes navigation and controls and produces a clean page with a footer showing who printed it and when. | Salesforce Lightning: UXG-094 | PL-142 | SupportSync design | Not assessed |
| NFR-035 | A printed page shows the member's designated mailing address in place of a confidential address, and the print is written to the audit log for roles whose printing is logged. | None (internal control) | PL-142, PL-076 | SupportSync design | Not assessed |
| NFR-036 | Every label and message is in plain US English with US formats, with no developer words, codes or stack traces shown to users. | Linear | engineering guide | Owner direction 20 Dec 2026 | Not assessed |
| NFR-037 | A screen is not ready to build until its specification states its phone, tablet and desktop behavior, the roles that can open it, its string catalog namespace and the events it records. | None (internal control) | PL-145 | SupportSync design | Not assessed |
| NFR-038 | Labels, fields, layouts and dropdown values that an agency customizes are rendered by the same shared components, so a customized screen still passes the accessibility, responsive and theming rows in this module (see module 02). | Salesforce Lightning | None (new) | Owner direction 20 Dec 2026 | Not assessed |

### Responsive layout and breakpoints

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-039 | Layout changes at the Ant Design grid breakpoints (below 576, 576, 768, 992, 1200 and 1600 px) and every screen has a defined layout at each. | Ant Design: UXG-111 | PL-131, digest 03 E5.1 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-040 | No screen scrolls sideways as a whole page or clips content at window widths of 320, 375, 768, 1024, 1280 and 1440 px. The minimum supported width is 320 px. | Ant Design: UXG-111 | PL-131, digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-041 | Layout is chosen by window width, not by device type. Touch behavior is chosen by pointer type, so a touch laptop gets touch targets and a narrow desktop window gets the phone layout. | Ant Design: UXG-111 | digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-042 | Staff desktop layouts are tuned for 1280 to 1920 px. On wide windows the main content is capped (research default 1320 px) and the extra width holds a side panel such as a task or message pane. | Salesforce Lightning: UXG-112 | digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-043 | Primary navigation is a bottom bar of at most five items on a phone, an icon rail with short labels on a tablet, and a labeled collapsible sidebar on a desktop. Tables stay usable on a tablet. | Salesforce Lightning: UXG-113 | PL-132, digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-044 | Navigation items and actions a user may not use are absent, not shown disabled. The five phone items depend on the user's role. | Salesforce Lightning: UXG-015 | PL-132, digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-045 | On a phone each table row becomes a card with two or three priority fields, the status and one primary action. Sort, filter and bulk actions open in a bottom sheet. | Airtable: UXG-114 | PL-134 | SupportSync design | Not assessed |
| NFR-046 | A true grid (for example a Claim batch) scrolls sideways inside its own container with the first column fixed, and offers "view as cards". | Airtable: UXG-056, UXG-114 | PL-134 | SupportSync design | Not assessed |
| NFR-047 | List and detail show one at a time on a phone, and Back returns to the same scroll position. A tablet in landscape and a desktop show two panes; a wide window may show a third. | Salesforce Lightning: UXG-021 | digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-048 | On a phone a dialog opens as a full-screen page. At any size a dialog never opens another dialog. | Linear | digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-049 | On a phone each screen has one primary action anchored at the bottom; filters open in a bottom sheet on a phone, a side sheet on a tablet and an inline bar on a desktop. | Salesforce Lightning: UXG-114 | digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-050 | On small screens a form is one column with labels above fields, the right on-screen keyboard for each field type, and errors shown beside the field and in a summary. | Airtable: UXG-079 | PL-135 | SupportSync design | Not assessed |
| NFR-051 | A long form is split into steps with a progress indicator and a "save and continue later" action. | Docusign | PL-135 | SupportSync design | Not assessed |
| NFR-052 | On a phone a document or PDF is shown page by page with pinch zoom, and a review screen offers the same content as a field-by-field list. | Docusign | PL-137 | SupportSync design | Not assessed |
| NFR-053 | On a phone a dashboard shows a short list of counts, each linking to its filtered list. Charts appear from tablet width up and always have a text table alternative. | Salesforce Lightning | PL-138 | SupportSync design | Not assessed |
| NFR-054 | On touch devices a user can swipe a row for its actions, pull down to refresh and long-press for the context menu. Each gesture also has a visible button or menu alternative. | Superhuman: UXG-115 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-055 | A user can take a photo, crop it and upload it from the app. The photo is compressed on the device, is not saved to the device photo library, and is stored once by its content hash. | Epic MyChart | PL-140 | SupportSync design | Not assessed |
| NFR-056 | Inside a member record the member header stays visible at every size, showing preferred name, age, language, plan and program and neutral flags only; a sensitive fact never appears in it (see module 04). | Salesforce Lightning | digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-057 | Staff use the responsive web app on phones, and it can be installed to the home screen. Whether a native wrapper is added later is an open decision. | None (internal control) | digest 03 E8.3 | Unconfirmed: needs contract or counsel | Not assessed |

### Command palette and global search

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-058 | Pressing `Ctrl+K` (or `Cmd+K` on a Mac) opens the command palette from any screen. It lists navigation targets, create actions, actions for the record on screen, settings and help. | Linear, GitHub: UXG-001..002 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-059 | The palette shows recent and suggested commands before the user types, matches despite typos, and shows each command's keyboard shortcut beside it. | Linear, Superhuman: UXG-003..004 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-060 | In the palette the arrow keys move, Enter runs, Esc closes, Tab steps into a nested command and Backspace steps back. | Linear: UXG-005 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-061 | Pressing `/` focuses the global search box, which searches every record type the user may access. On a phone search opens full screen from a header icon. | Salesforce Lightning: UXG-006 | digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-062 | As the user types, search shows the top results grouped by record type with identifying fields (for a Member: name, date of birth and ID). On focus it shows recent records and recent searches. | Salesforce Lightning: UXG-007, UXG-011 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-063 | A full results page offers a tab per record type, filters, sorting and a count of results. | Salesforce Lightning: UXG-008 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-064 | Search finds records by partial word, by names that sound alike, by nickname, by date of birth, by phone number, by ID number, and by an exact phrase in quotes. | Salesforce Lightning: UXG-009 | digest 03 E8.3 | SupportSync design | Not assessed |
| NFR-065 | A user can search by scanning a barcode or QR code on a member card with the device camera. | Epic MyChart: UXG-010 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-066 | Search, the palette and type-ahead never return a record outside the user's permissions or agency, and never index or return records held in the segregated sensitive store. The result count does not reveal hidden records. | Salesforce Lightning: UXG-012 | digest 03 E8.3, PL-204 | SupportSync design | Not assessed |
| NFR-067 | When a search finds nothing the product suggests spelling changes and offers to create a new record of the type searched. | Salesforce Lightning: UXG-013 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-068 | Type-ahead results return in under 300 ms at the 95th percentile, and a full ordinary search in under 1 second at the 95th percentile. Both targets are configurable defaults, not confirmed. | Linear: UXG-014 | PL-127, PL-NFR-05 | Unconfirmed: needs contract or counsel | Not assessed |

### Navigation and layout

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-069 | The left navigation collapses to icons, shows icons with labels when open, lets a user pin items, and shows a menu that depends on the user's role. | Salesforce Lightning: UXG-015 | PL-132, digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-070 | A user can keep several records open in workspace tabs, and can pin and reorder the tabs. Open tabs are restored at the next sign-in. | Salesforce Lightning: UXG-016 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-071 | Every nested page shows breadcrumbs back to its parents. | Salesforce Lightning: UXG-017 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-072 | A user can mark any record, list or report as a favorite and reach favorites from the navigation and the palette. | Salesforce Lightning: UXG-018 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-073 | The browser Back and Forward buttons work, and every screen state (record, tab, filter, view) has a stable link. Opening a link re-checks permission, and a person without access sees the refusal page, not the record. | GitHub: UXG-019 | digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-074 | Any link opens in a new browser tab with a middle click or `Ctrl+click` (`Cmd+click` on a Mac). | GitHub: UXG-020 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-075 | From a list a user can open a side panel that previews a record without leaving the list. Split panes resize by dragging or by keyboard and remember their width per user. | Linear, Notion: UXG-021..022 | digest 03 E5.1 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-076 | A global "+" menu in the header creates any record type the user may create. | Salesforce Lightning: UXG-023 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-077 | A help menu offers articles about the current screen, guided tours, the shortcut list and a way to contact support. | Salesforce Lightning: UXG-024 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-078 | A user who belongs to more than one agency, site or program can switch between them from the header; the language switch, profile and lock sit beside it (in "More" on a phone). | Salesforce Lightning: UXG-025 | digest 03 E5.1 | SupportSync design | Not assessed |
| NFR-079 | Leaving a screen with unsaved changes asks the user to save, discard or stay, unless the changes are already autosaved as a draft. | Notion: UXG-026 | PL-136 | Owner direction 20 Dec 2026 | Not assessed |

### Notifications center

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-080 | A bell with an unread count opens a panel that lists notifications newest first, with filters for all, unread, mentions, assigned, approvals and system. | Slack, Notion: UXG-027..028 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-081 | Each notification links to its record, and a user can mark it read or unread, mark all read, archive it or snooze it. Opening the link re-checks permission. | Slack: UXG-029 | PL-141 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-082 | Several notifications about the same record are grouped into one entry so a busy record cannot flood the panel. | Slack: UXG-030 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-083 | A user can choose, per event type and per channel (in-app, email, push, text), whether to be notified and whether to get it at once, hourly or as a daily digest. | Slack: UXG-031 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-084 | A user can set do-not-disturb hours. Alerts that agency policy marks urgent still come through. | Slack: UXG-032 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-085 | A user can turn on desktop browser notifications after an explained permission prompt and can turn the sound on or off. Staff notifications outside the app carry no member name or case detail. | Slack: UXG-033 | PL-141 | SupportSync design | Not assessed |
| NFR-086 | A short on-screen message confirms each action and offers Undo when the action can be reversed. Error messages stay until the user dismisses them. | Superhuman: UXG-034 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-087 | A banner across the app announces planned maintenance and current incidents to every signed-in user. | GitHub: UXG-035 | PL-128, PL-116 | SupportSync design | Not assessed |
| NFR-088 | New notifications, counts and record changes appear without a page refresh. | Slack: UXG-036 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |

### Keyboard shortcuts

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-089 | Pressing `?` opens a searchable list of every shortcut. | GitHub, Linear: UXG-037 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-090 | Pressing `g` then a letter goes to a main area (for example `g` `h` home, `g` `c` calendar, `g` `t` tasks, `g` `i` inbox). | GitHub, Linear: UXG-038 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-091 | On a list `c` creates the list's main record and `e` edits the selected one; `Ctrl+S` saves and `Esc` cancels or closes. | Linear, Superhuman: UXG-039 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-092 | On a list `j` and `k` move through rows, `x` selects a row, Shift+click selects a range and `Ctrl+A` selects all. | Superhuman, GitHub: UXG-040 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-093 | `Ctrl+Z` undoes and `Ctrl+Shift+Z` redoes the last edit or bulk action where it can be reversed. Signed, sent or submitted items are never undone this way. | Linear: UXG-041 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-094 | `Ctrl+Enter` submits the form or comment the user is typing in. | Slack, GitHub: UXG-042 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-095 | Single-key shortcuts do nothing while the user is typing in a field. A user can turn shortcuts off or change the keys. | GitHub: UXG-043 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-096 | All shortcuts are documented in one place, and none overrides a key that browsers or screen readers reserve. | GitHub: UXG-044 | PL-162 | Owner direction 20 Dec 2026 | Not assessed |

### Tables, saved views and bulk edit

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-097 | On every list a user can show, hide, reorder, resize and pin columns and choose the row density. | Airtable: UXG-045 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-098 | A user can sort by one or several columns, filter on any column, and build an advanced filter with nested AND and OR groups. | Airtable: UXG-046 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-099 | A user can group rows by a field into collapsible groups with counts and totals, and can narrow a list with quick filter chips and a quick text search. | Airtable: UXG-047..048 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-100 | A user can save a view (filters, columns, sort and grouping) as personal or shared, set it as default, and duplicate, rename or delete it. Sharing a view never widens what the other person may see. | Airtable: UXG-049 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-101 | Where the data fits, a list can also be shown as a board, calendar, timeline, map or gallery. | Airtable, Notion: UXG-050 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-102 | A user can edit a cell in place with the same validation as the full form, paste a column of values and fill a value down. | Airtable: UXG-051 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-103 | Row selection is kept when the user changes page, and the list offers "select all N matching". | Airtable: UXG-052 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-104 | Bulk edit shows the number of records and the fields that will change before it runs, then reports success or failure for each row with the reason. | Airtable: UXG-053 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-105 | A bulk action on a large set runs in the background with a progress indicator and a result log, and the user can keep working meanwhile. | Airtable, Salesforce Lightning: UXG-054 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-106 | A list handles 100,000 rows through virtual scrolling or paging with a choice of page size. Filtering or sorting a work list of 200 rows completes in under 1 second (configurable; research default, not confirmed). | Airtable: UXG-055 | PL-127, PL-NFR-04 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-107 | The table header and first column stay in place while scrolling, and sideways scrolling works with the keyboard. | Airtable: UXG-056 | PL-134 | SupportSync design | Not assessed |
| NFR-108 | A user with export permission can export the current view as CSV, XLSX or PDF and can print it. The export contains only rows and fields that user may see, and it is recorded in the audit log. | Airtable: UXG-057 | PL-142 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-109 | Each row has an actions menu, also opened by right-click, and a list can show a totals or summary row. | Airtable: UXG-058..059 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |

### Import wizard

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-110 | A user with import permission can upload a CSV or XLSX file or paste rows from a spreadsheet, and can download a template for each record type. A workbook that contains macros is refused. | Airtable, HubSpot: UXG-060 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-111 | The wizard maps columns to fields automatically, lets the user change the mapping, and lets them save a mapping for reuse. | HubSpot: UXG-061 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-112 | The user chooses whether the import only creates records, only updates them, or does both using a chosen matching field. | Salesforce: UXG-062 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-113 | Before anything is saved the wizard shows errors and warnings per row. The user can fix them in place or download a file of the failing rows. | HubSpot: UXG-063 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-114 | The wizard detects likely duplicates and lets the user skip or merge each, maps incoming dropdown values to the agency's values, and detects the date format. | HubSpot, Salesforce: UXG-064..065 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-115 | A large import runs in the background with progress, sends an email when finished (with no member detail in the email) and produces a results report. | HubSpot: UXG-066 | PL-141 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-116 | A user can roll back an import batch within a set period (configurable; no research default), and an import history lists the user, file, counts and status of every batch. | Salesforce, Airtable: UXG-067..068 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |

### Activity timeline, comments and mentions

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-117 | Every record has an activity timeline of system events and user activities that can be filtered by type, person and date. A viewer sees only the entries they are allowed to see. | Salesforce Lightning: UXG-069 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-118 | A user can comment on any record with formatted text, attachments and emoji reactions. | Notion, Slack: UXG-070 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-119 | Typing `@` offers users, teams and roles to mention. A mention notifies the person only if they have access to the record; otherwise the author is told the person cannot see it. | Slack, Notion: UXG-071 | PL-141 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-120 | Typing `#` or `[[` links another record inline, with a preview on hover that respects the viewer's permissions. | Notion, GitHub: UXG-072 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-121 | Comments support threaded replies, and a thread can be resolved and reopened. A user can edit or delete their own comment; it then shows an "edited" marker and the earlier text is kept for audit. | Slack, Notion: UXG-073..074 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-122 | A user can follow a record to be notified of changes, and the list of followers is visible to people with access to the record. | Notion, GitHub: UXG-075 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-123 | A record shows who else is viewing it, and changes by others appear without a refresh. | Notion: UXG-076 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-124 | When two users edit the same record, changes to different fields are both kept; a change to the same field shows both values and asks the second user to choose. Nothing is overwritten silently. | Airtable, Notion: UXG-077 | PL-136, PL-153 | SupportSync design | Not assessed |
| NFR-125 | The formatted-text editor is the same everywhere: one toolbar, the same markdown shortcuts, and pasted text cleaned of foreign formatting. | Notion: UXG-078 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |

### Forms and input behavior

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-126 | A field is checked when the user leaves it and shows a specific message. A summary at the top of the form lists every error and links to its field. | Airtable: UXG-079 | PL-135 | SupportSync design | Not assessed |
| NFR-127 | Required fields are marked, and help text or a tooltip is available wherever a field needs explaining. | Salesforce Lightning: UXG-080 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-128 | A draft is saved when typing stops for 3 seconds, when the screen locks and when the connection drops (on the server when online, in the encrypted local store when not), and it is offered back after a crash. | Notion: UXG-081 | PL-136 | SupportSync design | Not assessed |
| NFR-129 | When drafts of the same item exist from two devices, the product shows both and the user chooses; neither is discarded automatically. | Notion: UXG-081 | PL-136 | SupportSync design | Not assessed |
| NFR-130 | A date field accepts a typed date and shortcuts such as `t` for today and `+7` for a week ahead, as well as the picker. | Linear: UXG-082 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-131 | A lookup field suggests matches as the user types, can be operated by keyboard, and offers "create new" in place when the user may create that record type. | Salesforce Lightning: UXG-083 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-132 | Phone, money, ID and date fields format the value as it is typed and accept pasted values with or without punctuation. | Airtable: UXG-084 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-133 | Before a destructive action the product asks for confirmation in a dialog that names the item and states the consequence. | GitHub: UXG-085 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-134 | Loading content shows a skeleton of the layout. A long operation shows progress and can be cancelled. | Linear: UXG-086 | PL-144 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-135 | Pressing a submit button twice, or retrying after a timeout, creates one record and sends one message; the server applies each request once using a request key. | Linear: UXG-087 | PL-153, MB-132 | SupportSync design | Not assessed |

### Standard states and resilience

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-136 | Loading, empty, error, offline and refused states each use one shared component that shows a plain message and exactly one next step. | Linear | PL-144 | SupportSync design | Not assessed |
| NFR-137 | "No access", "not found", "something went wrong" and "under maintenance" pages explain what happened in plain words, offer a next step and show an error reference ID that support can look up. The reference contains no personal data. | GitHub: UXG-118 | PL-144 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-138 | An empty list explains what the record type is and offers its main create action when the user may create one. | Linear, Notion: UXG-119 | PL-144 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-139 | A new user sees a first-run checklist and short tips in context, and can dismiss each for good. | Notion, Asana: UXG-120 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-140 | Every time is shown in the user's time zone, and the zone is shown wherever people in different zones could read it differently (for example a telehealth visit). Stored times keep both the device time and the server time. | Google Calendar: UXG-122 | PL-153 | Owner direction 20 Dec 2026 | Not assessed |

### Performance and capacity

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-141 | Each release runs a performance test on fictional data at the volume planned for the release after the pilot. If any budget in this section is missed, the release is held. | Linear | PL-127 | SupportSync design | Not assessed |
| NFR-142 | Reading data through the API takes under 500 ms at the 95th percentile and under 1.5 seconds at the 99th (configurable; research default, not confirmed). | Linear | PL-127, PL-NFR-01 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-143 | Saving data through the API takes under 800 ms at the 95th percentile (configurable; research default, not confirmed). | Linear | PL-127, PL-NFR-02 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-144 | On a mid-range phone with a 400 kbit/s connection and 400 ms delay, a core screen is usable in under 5 seconds on the first visit and under 2 seconds on a repeat visit (configurable; research default, not confirmed). | Epic MyChart | PL-139, PL-127, PL-NFR-03 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-145 | On a slow connection images load after text and controls, and an interrupted upload resumes from where it stopped instead of starting again. | Epic MyChart | PL-139 | SupportSync design | Not assessed |
| NFR-146 | On broadband the first load shows its main content in under 2.5 seconds, and moving from page to page feels instant (a visible response in under 200 ms, with the change shown at once and corrected if the server refuses it). | Linear, Superhuman: UXG-116 | digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-147 | Filling one plan PDF on the server and reading it back to check the result takes under 5 seconds at the 95th percentile (configurable; research default, not confirmed). | Docusign | PL-127, PL-NFR-06 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-148 | Sending a day's offline queue of 50 items takes under 30 seconds on a normal mobile connection (configurable; research default, not confirmed). | None (internal control) | PL-127, PL-NFR-07, PL-153 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-149 | Ending a session, removing a user's access, or switching a feature off takes effect everywhere within 60 seconds. | None (internal control) | PL-NFR-12, digest 03 E7.3 | SupportSync design | Not assessed |
| NFR-150 | An audit event is visible to the agency within 5 seconds of the action it records. | None (internal control) | PL-NFR-13, digest 03 E7.3 | SupportSync design | Not assessed |
| NFR-151 | A load test runs before each release is tagged, and its results are compared with the previous run; a slowdown beyond an agreed margin is reviewed before release. | None (internal control) | PL-129 | SupportSync design | Not assessed |

### Availability, backups and disaster recovery

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-152 | Outside announced maintenance the product is available 99.5% of each month during the pilot and 99.9% afterwards. Both figures are configurable service targets, not confirmed, and become commitments only when written into an agency agreement. | None (internal control) | PL-128, PL-NFR-08 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-153 | Planned maintenance is announced to agency contacts and in the app at least 72 hours ahead, happens outside 7 am to 7 pm Pacific time on weekdays, and totals no more than 4 hours a month (research defaults, not confirmed). | None (internal control) | PL-128, PL-NFR-09 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-154 | A routine release causes no outage that users can see; people who are signed in keep working through it. | Linear | PL-NFR-16, PL-210 | SupportSync design | Not assessed |
| NFR-155 | A severity-1 problem (the product is down or data is at risk) is triaged by a person within 1 hour, every day of the year (research default, not confirmed). | None (internal control) | PL-NFR-14, digest 03 E7.3 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-156 | The database is backed up continuously so it can be restored to any minute in the last 35 days, and stored documents keep earlier versions. | None (regulatory) | PL-080, PL-R-40 (45 CFR 164.308(a)(7)(ii)(A)) | Law/DHCS | Not assessed |
| NFR-157 | An encrypted copy of the backups is kept in a second US location, under separate credentials that the production system cannot use to delete it. | None (regulatory) | PL-081, PL-R-40 | SupportSync design | Not assessed |
| NFR-158 | A full restore drill is run before any real data is loaded and then every quarter. The measured recovery time and data loss are recorded; a miss opens a corrective task with an owner. | None (regulatory) | PL-082, PL-R-40 | SupportSync design | Not assessed |
| NFR-159 | After a disaster the product is running again within 8 hours during the pilot and 4 hours afterwards, having lost no more than 15 minutes of data (research defaults, not confirmed). | None (internal control) | PL-082, PL-NFR-10, PL-NFR-11 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-160 | A written disaster recovery runbook exists, and each agency can print or save a "work by hand" kit for each plan and program it serves: the plan's current blank forms, a list of deadlines and a paper log sheet. | None (regulatory) | PL-083, PL-R-44, PL-R-40 | SupportSync design | Not assessed |
| NFR-161 | Work entered after an outage is marked "entered after outage" and keeps the real time of the event. No message, file or claim is transmitted twice because of the outage or the recovery. | None (internal control) | PL-083, PL-R-44 | SupportSync design | Not assessed |
| NFR-162 | Outside checks watch the product from the public internet, update a public status page and notify agency contacts when it is down. | GitHub (status page) | PL-116, PL-128 | SupportSync design | Not assessed |

### Offline and field use

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-163 | If the connection drops while a user is typing, the input on the open item is kept in an encrypted store on the device, a banner says "Offline: saved on this device", and the input is sent as a draft when the connection returns. | Notion: UXG-117 | PL-150 | SupportSync design | Not assessed |
| NFR-164 | A status indicator always shows Online, Offline or Syncing with the count of unsent items, and each change is announced to screen readers. | Notion: UXG-117 | PL-158 | SupportSync design | Not assessed |
| NFR-165 | The local store is encrypted with a key that is released only after the user verifies who they are, and the server can refuse to release it. In a browser the key is wrapped by a secret the server holds; in an installed app it is kept in the device's secure keystore. Browser storage limits are to be measured before this is relied on. | None (internal control) | PL-152 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-166 | Each queued change is applied exactly once, keeps the device time and receives the server time, and passes the same validation and permission checks as an online change. | Notion: UXG-117 | PL-153 | SupportSync design | Not assessed |
| NFR-167 | If the record changed on the server while the user was offline, the offline change is saved as a draft with a conflict flag and the user is told. An offline edit never overwrites a fact that was verified on the server. | Notion: UXG-117 | PL-153 | SupportSync design | Not assessed |
| NFR-168 | If a queued change fails the permission check at sync time (for example the member was reassigned), it is held for a supervisor to review and is not dropped. | None (internal control) | PL-153 | SupportSync design | Not assessed |
| NFR-169 | When a device is removed or a user is deactivated, the device erases its local data at its next contact with the server and the key is withheld from then on. | None (internal control) | PL-154 | SupportSync design | Not assessed |
| NFR-170 | The device never stores for offline use: a record tagged as sensitive, a real confidential address, the original of a signed copy, billing data or the audit log. | None (internal control) | PL-155 | SupportSync design | Not assessed |
| NFR-171 | Roles that only observe or operate (trainee, auditor and platform operator in the research's default role set) get no offline pack and no local drafts of member data. Because agencies can now define roles, this is a per-role permission that is off by default. | None (internal control) | PL-155 | SupportSync design | Not assessed |
| NFR-172 | A field worker can choose "Make available offline" before a visit. The device then stores only the visit pack for that visit, and the pack cannot be opened after 24 hours, sign-out, device removal or deactivation. Whether this ships for the pilot is an open decision. | None (internal control) | PL-151 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-173 | A visit pack includes the active edition of the blank forms needed for that member's plan and no other plan's forms. | None (internal control) | PL-156 | SupportSync design | Not assessed |
| NFR-174 | Photos taken offline are encrypted on the device, uploaded at sync and then removed from the device. | None (internal control) | PL-157, PL-140 | SupportSync design | Not assessed |
| NFR-175 | On a slow connection a member's to-do response, message or upload is queued, shown as pending and sent once. | Epic MyChart | MB-132, MB-R52 | SupportSync design | Not assessed |
| NFR-176 | Offline, a member can read non-sensitive lists that were already loaded, and their actions queue. Content in the most sensitive tier is never available offline or cached on the device. | Epic MyChart | MB-132, MB-R52 | SupportSync design | Not assessed |

### Languages

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-177 | Every piece of text shown to a member (app, web, text messages, push text, emails) comes from the member string catalog by key. The build fails if any member-facing text is typed directly in the code, and builds of the catalog are repeatable. | Docusign (44 signing languages) | MB-120, MB-R68 | SupportSync design | Not assessed |
| NFR-178 | Every piece of text shown to staff comes from the staff string catalog by key; text typed directly in the code fails the build. Each entry holds the English source, a note for the translator, a "critical" flag, a maximum length where needed and the screen it belongs to. | Salesforce (translation workbench) | PL-170, PL-R-73 | SupportSync design | Not assessed |
| NFR-179 | The member catalog and the staff catalog are separate but use the same format, the same translation states and the same tools. English is the source language. | None (internal control) | PL-170, MB-120, PL-R-73, digest 07 C.8 | SupportSync design | Not assessed |
| NFR-180 | Each catalog entry is flagged critical or not. Critical on the member side means consents, notices, rights, safety, records and anything a member signs or acts on legally. | None (regulatory) | MB-120, digest 07 C.8 | SupportSync design | Not assessed |
| NFR-181 | Critical on the staff side means text staff read aloud to a member, legal warnings to staff, errors that tell staff what they may not legally do, and signing or attestation wording. | None (regulatory) | PL-174 | SupportSync design | Not assessed |
| NFR-182 | Staff and member screens are available in Spanish at pilot launch. Every text with an approved Spanish translation is shown in Spanish to a person whose reading language is Spanish. | Epic MyChart | MB-121, PL-R-72, MB-R68 | SupportSync design | Not assessed |
| NFR-183 | Text without an approved translation is shown in English, left to right; an unapproved translation is never shown. On member screens a critical text in English also offers "Call me in my language". | Epic MyChart | MB-121, MB-125, PL-172, digest 07 C.8, MB-R66 | SupportSync design | Not assessed |
| NFR-184 | Member go-live is refused unless approved Spanish exists for 100% of critical keys and for every key on the pilot screens. | None (internal control) | MB-121, MB-R69 | SupportSync design | Not assessed |
| NFR-185 | A staff release is held unless 100% of critical staff strings and at least 98% of all staff strings are approved in Spanish. | None (internal control) | PL-172, PL-207 | SupportSync design | Not assessed |
| NFR-186 | A translation is in one of five states: pending human, machine assisted, draft, human reviewed, approved. The product refuses to save a translation for an unknown key or an unknown language. | None (internal control) | MB-122, PL-173, digest 07 C.8 | SupportSync design | Not assessed |
| NFR-187 | The product refuses to save a machine-assisted translation for a critical text and says that critical text is never machine-translated without qualified human review. | None (regulatory) | MB-122, PL-173, PL-R-71 (45 CFR 92.201, in-force status to be verified), MB-R66 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-188 | The product refuses to mark a translation human reviewed or approved without a named qualified reviewer, and refuses to approve a translation that was not first human reviewed. | None (regulatory) | MB-122, PL-173, MB-R69 | SupportSync design | Not assessed |
| NFR-189 | When the English source of a text changes, every translation of it drops back to draft and English is shown until it is approved again. | None (internal control) | MB-122, PL-173 | SupportSync design | Not assessed |
| NFR-190 | A glossary fixes how key terms are handled: the product name, "Medi-Cal" and "STOP" are never translated; "ECM" and "ASCMI" keep the acronym, with a translated expansion for ECM; published DHCS Spanish terms are used where they exist. | None (regulatory) | MB-124, PL-175, MB-R70, digest 07 C.8 | SupportSync design | Not assessed |
| NFR-191 | In Spanish text messages the opt-out keywords stay in English and a Spanish sentence explains them. | None (regulatory) | MB-124, MB-R70 | SupportSync design | Not assessed |
| NFR-192 | The printed text of a plan or state form stays in the language it was published in. The product never makes its own translation of an official form, and registers and uses the translated editions DHCS publishes (for example the consent-to-share forms). | None (regulatory) | PL-176 | SupportSync design | Not assessed |
| NFR-193 | Text typed by staff or members is shown as typed and is not translated automatically. Names, addresses and codes are never translated or re-spelled in another alphabet. | None (internal control) | PL-176 | SupportSync design | Not assessed |
| NFR-194 | Each person has a "language for reading" and a "language for phone calls", stored separately. A call task shows the spoken language and whether an interpreter is needed. | Epic MyChart | MB-123, MB-R68 | SupportSync design | Not assessed |
| NFR-195 | The list of spoken languages is wider than the list of written languages and is an agency setting. Its starting values are not confirmed. | None (internal control) | MB-123 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-196 | A staff user's language is stored on their profile, follows them across devices and can be switched from any screen without losing unsaved work. | Salesforce | PL-171 | SupportSync design | Not assessed |
| NFR-197 | In US Spanish, dates show as month/day/year with Spanish month and day names, times use the 12-hour clock and money shows in dollars. Dates shown to members are formatted for the member's language. | Google Calendar | PL-171 | SupportSync design | Not assessed |
| NFR-198 | The language shown to a signer is recorded with the signature event (see module 09). | Docusign | MB-121 | SupportSync design | Not assessed |
| NFR-199 | An agency's own documents (its privacy notice and consent forms) are offered in Spanish only in a version the agency's counsel has approved; the approver and date are recorded. | None (regulatory) | MB-121 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-200 | Every pilot screen mirrors correctly, with no clipped or overlapping content, in a right-to-left test build. Staff and member components use start and end spacing (not left and right) from the first release. | Docusign | MB-125, PL-178, MB-R68 | SupportSync design | Not assessed |
| NFR-201 | A language marked right-to-left in the language list shows right-to-left for its approved translations. The test-only direction switch used in prototypes does not ship. | Docusign | MB-125, digest 07 C.8 | SupportSync design | Not assessed |
| NFR-202 | The language list can hold, beyond English and Spanish: Vietnamese, Chinese (Traditional and Simplified), Armenian, Russian, Farsi, Korean, Arabic and Tagalog. Which are switched on, and when, is a setting; the research does not tie this list to any plan's or DHCS's published language list. | Docusign | MB-125, PL-178, digest 07 C.8 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-203 | With a test language that makes every text 40% longer, no screen clips or overlaps text at any breakpoint. Plurals and gendered wording use a standard message format, not text joined together in code. | None (internal control) | PL-177, PL-207 | SupportSync design | Not assessed |
| NFR-204 | A short notice that free language help is available appears on member setup, on consents and on any message that asks for a response. The legal wording and the languages required are not confirmed; until they are, the notice text is a setting with no built-in wording. | None (regulatory) | MB-126, MB-R67 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-205 | When an agency renames a label, adds a custom field or adds a dropdown value, it can enter the Spanish text beside the English. Where it does not, English is shown, and a report lists the agency's untranslated items. | Salesforce (translation workbench) | None (new) | Owner direction 20 Dec 2026 | Not assessed |

### Browser and device support

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-206 | Supported desktop browsers are the latest two versions of Chrome, Edge, Safari and Firefox. This matrix is a default, not approved. | Linear, GitHub: UXG-121 | MB-132, digest 10 §14 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-207 | Supported mobile browsers are Safari on iOS and Chrome on Android, latest two major versions. This is a default, not approved; minimum operating system versions are a setting to be confirmed by engineering and the owner. | Epic MyChart | MB-132 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-208 | A person on an unsupported browser sees a plain message naming the supported browsers before sign-in; the product does not fail silently. | GitHub | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| NFR-209 | Every release is tested on each supported browser, and a defect on any of them blocks the release like any other defect. | None (internal control) | PL-206 | SupportSync design | Not assessed |
| NFR-210 | The server works with the two most recent versions of any installed app and can require a minimum app version, showing an "update needed" screen below it. | Epic MyChart | PL-211, digest 03 E8.4 | SupportSync design | Not assessed |

### Environments, pipeline and testing gates

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-211 | Five environments exist: local, CI, development, staging and production. Each has its own accounts, keys and credentials, and none shares a database with another. | None (internal control) | PL-200, digest 03 E8.4 | SupportSync design | Not assessed |
| NFR-212 | Only production may hold real data, and only after a signed agreement with the agency and the owner's written go-ahead. Every other environment holds fictional data only. | None (regulatory) | PL-200, PL-R-30 | SupportSync design | Not assessed |
| NFR-213 | Staging uses the same configuration as production, holds a larger fictional data set, and only simulates outside sends. Production includes a practice agency that holds fictional data only. | None (internal control) | PL-200, digest 03 E8.4 | SupportSync design | Not assessed |
| NFR-214 | In every non-production environment each person's name starts with ZZTEST and identifiers follow reserved fictional patterns. | None (internal control) | PL-201 | SupportSync design | Not assessed |
| NFR-215 | The fictional seed data covers hard cases: twins, a 29 February birthday, an episode a minor consented to alone, a safety hold, a confidential address, a substance-use (42 CFR Part 2) episode and an expired helper permission. | None (internal control) | PL-201 | SupportSync design | Not assessed |
| NFR-216 | A traceability file maps each of the 244 reference tests from the research (170 state rules, 62 member rules, 12 onboarding) and each addendum check to a test in this codebase with its status and sign-off. Any of these tests failing blocks the merge. | None (internal control) | PL-202, digest 03 E8.5 | SupportSync design | Not assessed |
| NFR-217 | Each refusal in the reference rules has a negative test that expects the same reason or its mapped message key. | None (internal control) | PL-202, digest 03 E8.5 | SupportSync design | Not assessed |
| NFR-218 | Each week a mutation test plants faults in the rules code; the share of faults the tests catch must not fall below the level recorded when the tests were first ported. | None (internal control) | PL-203 | SupportSync design | Not assessed |
| NFR-219 | Permission tests cover every API route, and a cross-agency suite proves no agency can read another's data. Both run on every merge and block it on failure (see module 01). | None (internal control) | PL-204, PL-002, PL-042 | SupportSync design | Not assessed |
| NFR-220 | End-to-end tests run the critical journeys at 375 by 812, 820 by 1180 and 1440 by 900 px, on the supported browsers, in English and in Spanish. | None (internal control) | PL-206 | SupportSync design | Not assessed |
| NFR-221 | The pipeline checks text on every merge: no text typed directly in code, Spanish coverage against the gates, and the longer-text test language. | None (internal control) | PL-207, PL-172, PL-177 | SupportSync design | Not assessed |
| NFR-222 | The pipeline runs static security analysis, dependency, secret, container image and infrastructure-policy scans on every merge. | GitHub (code scanning) | PL-208 | SupportSync design | Not assessed |
| NFR-223 | Every merge runs the gates in a fixed order: format, types and lint; unit tests; ported acceptance tests; permission and cross-agency tests; sensitive-record exclusion tests; text checks; accessibility at three sizes; security scans; signed build; deploy to staging; end-to-end tests with a log scan for seeded member values; approval; production deploy with smoke tests. | GitHub | PL-205, PL-207, digest 03 E8.4 | SupportSync design | Not assessed |
| NFR-224 | No production release happens without the owner's recorded approval and a plain-language change log entry. | None (internal control) | PL-209 | SupportSync design | Not assessed |
| NFR-225 | Database changes are made so the previous app version keeps working during rollout (add first, remove later). Any new table gets its agency-isolation rule in the same change. | None (internal control) | PL-210 | SupportSync design | Not assessed |
| NFR-226 | If installed mobile apps are built, they are signed in the pipeline with keys held by the product company, and the app store accounts belong to the product company. | None (internal control) | PL-211 | SupportSync design | Not assessed |
| NFR-227 | A change to plan or state rules or forms is released as data, without a code release: the changed document is staged, compared with the current one, re-tested and approved by a named person before it becomes active. Signed copies made under the old edition never change. | None (regulatory) | PL-212 | SupportSync design | Not assessed |
| NFR-228 | Each night the pipeline re-checks every plan form against its stored fingerprint, exports and re-imports a test agency and reconciles the counts, and verifies the audit log chain. A failure opens an incident. | None (internal control) | digest 03 E8.4 | SupportSync design | Not assessed |
| NFR-229 | A feature counts as done only when its tests (including refusals) pass, it is checked at phone, tablet and desktop sizes, its accessibility is checked, its English and Spanish text is approved, no PHI appears in logs, its audit events are tested, its permission checks are tested, and it has been shown working on fictional data. | None (internal control) | digest 03 E8.4 | SupportSync design | Not assessed |
| NFR-230 | New behavior ships switched off behind a flag; switching it on for an agency is a separate, logged action. Engineers have no standing access to production data. | None (internal control) | digest 03 E8.4, digest 03 §3.12 | SupportSync design | Not assessed |
| NFR-231 | The product is built as one deployable backend with internal modules (not separate small services), on React 19, Vite, Ant Design 6, Fastify and Postgres. | None (internal control) | digest 03 E8.3, engineering guide | Owner direction 20 Dec 2026 | Not assessed |

### Deployment on Coolify

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| NFR-232 | Staging and production run on self-hosted Coolify, deployed from the repository by the pipeline; nobody deploys by hand except during an incident, and that is recorded afterwards. | None (internal control) | digest 03 E8.4 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-233 | Secrets live only in Coolify's environment settings and in local files that are excluded from the repository. A secret scan blocks any merge that contains one. | None (internal control) | PL-208, engineering guide | Owner direction 20 Dec 2026 | Not assessed |
| NFR-234 | Each service exposes a health check. Coolify starts the new version, waits for it to report healthy, then moves traffic to it, and keeps the previous version so a rollback takes one action. | None (internal control) | PL-NFR-16, PL-210 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-235 | Staging and production run on separate servers with separate databases and credentials. The database accepts connections only from the application, never from the public internet. | None (internal control) | PL-200 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-236 | All traffic uses HTTPS with certificates that renew automatically, and data is encrypted on disk and in backups. | None (regulatory) | PL-080, PL-081 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-237 | Database backups and document storage are copied, encrypted, to storage outside the Coolify server in a second US location, so that losing the server loses no more data than the recovery target allows. | None (regulatory) | PL-080, PL-081, PL-NFR-11 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-238 | Before real member data is loaded, the servers and every outside service that can touch that data are in the United States and covered by a signed business associate agreement (the HIPAA contract a vendor signs before handling health data). Until that is confirmed, production holds fictional data only. | None (regulatory) | digest 03 E8.3, PL-R-30 | Unconfirmed: needs contract or counsel | Not assessed |
| NFR-239 | Server and deployment settings are kept as files in the repository, so a new server can be rebuilt from them and the restore drill can prove it. | None (internal control) | digest 03 E8.4, PL-082 | Owner direction 20 Dec 2026 | Not assessed |
| NFR-240 | Server health, errors and deployment results raise alerts to the on-call person. Alerts, logs and metrics contain no member names or other PHI. | None (internal control) | PL-110, PL-113, PL-116 | Owner direction 20 Dec 2026 | Not assessed |

## Conflicts and open decisions

### Conflicts between sources

| # | Topic | Side A | Side B | What the sources support | Default until decided (not approved) |
|---|---|---|---|---|---|
| 1 | WCAG version | Research (PL-160, MB-130, PL-R-70, MB-R71, PL-NFR-15) sets WCAG 2.1 AA as the legal target and says "build to 2.2 where practical". | Owner direction and digest 10 §14 set WCAG 2.2 AA. | The federal rule cited in the research (45 CFR 84.84) names 2.1 AA; 2.2 AA includes everything in 2.1 AA except one retired criterion, so meeting 2.2 also meets the legal target. | Build and test to WCAG 2.2 AA (NFR-001); keep 2.1 AA recorded as the legal baseline (NFR-002). |
| 2 | Technology stack | Research proposes options (TypeScript everywhere recommended, Python or Microsoft as alternatives), a managed HIPAA cloud and a cross-platform installed member app; all marked proposed. | Owner direction: React 19, Vite, Ant Design 6, Fastify, Postgres on self-hosted Coolify. | The research itself says the owner had no preference on record and engineers decide. The owner has now decided the web stack. The installed member app is not covered by the owner's direction. | Owner's stack (NFR-231). Member experience is the responsive web app first; an installed app remains an open decision (see module 15). |
| 3 | Hosting | Research requires a HIPAA-eligible cloud with a signed agreement, US-only regions, managed database with point-in-time recovery, and a backup copy in a second region under a separate account. | Owner direction: self-hosted on Coolify. | Both can hold: Coolify can run on servers from a provider that signs the agreement. The research's backup, second-location and US-only rules still apply and must be met by configuration, not by a managed service. | Coolify, with NFR-156, NFR-157, NFR-237 and NFR-238 as conditions before any real data. |
| 4 | Dark mode | Research lists dark mode as "Could" for a much later release (PL-143). | Benchmark checklist requires light, dark and system themes on every screen (UXG-088..089). | The owner's direction makes the benchmark checklist the target. | Dark mode is in scope from the first release (NFR-030, NFR-031). |
| 5 | Breakpoints | Research defines its own bands: phone 320 to 599, tablet 600 to 1023, desktop 1024 to 1439, wide 1440 and up (digest 03 E5.1). | Benchmark checklist and the Ant Design rule use the Ant Design grid (576, 768, 992, 1200, 1600). | Owner direction requires Ant Design. | Ant Design breakpoints (NFR-039); the research's six test widths stay as the test matrix (NFR-040) and its phone, tablet and desktop navigation rules apply below 576, from 576 to 991, and from 992 up. |
| 6 | Touch target unit | Member research says 44 by 44 points (MB-131). | Staff research says 44 by 44 CSS px (PL-133); a prototype used 44 pixels. | On the web a CSS px is the right unit; points apply to installed apps. | 44 by 44 CSS px on the web and 44 by 44 points in any installed app (NFR-007). |
| 7 | Search speed | Research budget: ordinary search under 1 second at the 95th percentile (PL-NFR-05). | Benchmark: type-ahead under 300 ms at the 95th percentile (UXG-014). | They measure different things. | Both, as separate budgets (NFR-068). |
| 8 | Roles named in offline rules | Research names fixed roles (trainee, auditor, operator) that get no offline data, within a fixed set of 12 roles. | Owner direction: agencies can define roles. | Owner direction wins on roles. | Offline storage is a per-role permission, off by default, and cannot be switched on for observe-only roles (NFR-171). |
| 9 | Language-access rule | One part of the research labels 45 CFR 92.201 as law in force. | Another part (PL-R-71) marks its in-force status as to be verified. | Not settled in the research; needs counsel. | Enforce the stricter behavior (no machine translation of critical text without human review, NFR-187) and keep the legal basis marked not confirmed. |
| 10 | Staff release gate versus customization | Research gates measure the product's own catalog (100% critical, 98% overall). | Owner direction lets agencies add labels and fields the product team never sees. | Research did not foresee agency-added text. | Gates apply to the product catalog only; agency-added text falls back to English and is reported (NFR-205). |
| 11 | Reference tests | Research expects 244 reference tests to be ported with sign-off. | The build already runs on a different stack with its own record engine. | The research treats the reference as the executable specification. | Keep the traceability requirement (NFR-216); a reference test may be marked "not applicable" only with a written reason and sign-off. |

### Open decisions

| # | Decision | Who decides | What happens meanwhile |
|---|---|---|---|
| 1 | Approve or change the speed, availability and recovery targets (NFR-142..148, NFR-152..155, NFR-159). | The owner | Research defaults are used as test budgets and are not promised to any agency. |
| 2 | Where Coolify runs: which provider, which US locations, and whether the provider signs a business associate agreement. | The owner, with counsel | Production holds fictional data only (NFR-238). |
| 3 | Which accessibility compliance date applies to each agency and whether it flows down to the product by contract. | Counsel | The product is built to WCAG 2.2 AA regardless. |
| 4 | Who translates and who is the named qualified reviewer for Spanish. | The owner | Every Spanish entry stays "pending human"; launch gates NFR-184 and NFR-185 cannot pass. |
| 5 | Which spoken languages the pilot agency needs and whether it has its own interpreters. | The pilot agency | The spoken-language list is an editable agency setting with no confirmed starting values. |
| 6 | Whether the federal notice of free language help applies, in which languages, and its wording. | Counsel | No notice text is built in (NFR-204). |
| 7 | Whether the offline visit pack is needed for the pilot's field staff. | The owner and the pilot agency | Only the connection-loss safety net ships (NFR-163); the pack stays switched off. |
| 8 | Whether members get an installed iOS and Android app or the web app only, and the minimum operating system versions. | The owner and engineering | Responsive web app on the default browser matrix (NFR-206, NFR-207). |
| 9 | The supported browser matrix. | The owner | Latest two versions of Chrome, Edge, Safari and Firefox, plus Safari on iOS and Chrome on Android. |
| 10 | Timing of the outside accessibility audit and the first penetration test. | The owner | Internal manual and automated testing every release. |
| 11 | Brand assets (logo files and brand guide). | The owner | Default Ant Design theme with the product's primary color as a token. |
| 12 | Whether the research's second-location backup must stay inside California for sensitive records. | Counsel | Sensitive records and their backups stay in California; only ordinary data is copied to the second US location. |
