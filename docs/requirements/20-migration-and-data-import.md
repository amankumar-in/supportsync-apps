# 20 Migration and data import

## What this module is

This module moves an agency out of the system it uses today and into SupportSync, and it also covers the everyday job of loading a spreadsheet into the product. An "agency" is a community care organization that serves members of Medicaid (called Medi-Cal in California) or Medicare. A "member" is a person the agency serves.

A migration is a controlled project, not a one-click upload. The agency obtains its own export from its current system and uploads it to a "staging area" (a locked, encrypted holding space that only named people can open). The product lists what arrived in a "manifest" (an inventory with a fingerprint, called a hash, for every file), maps old fields to SupportSync fields with a "field mapping" that is versioned, rehearses the import in a "dry run" (a trial that creates no live records), and puts anything doubtful into a "quarantine queue" (a holding list where a named person decides what happens). Signed notes and documents are kept as untouched originals. A "reconciliation report" proves that what came out of the old system equals what went in. Four owners at the agency (clinical, billing, privacy and the agency owner) sign off before "cutover" (the day staff stop working in the old system and start working in SupportSync). Later exports add only what changed (a "delta import"), a run can be reversed ("rollback"), old records stay readable in a "legacy archive viewer", and the temporary copies are destroyed on a schedule.

The second part is the general import wizard. Any user with permission can load a spreadsheet of members, contacts, leads, appointments, charges or other records, match columns to fields, see errors before anything is saved, handle duplicates, and undo the batch afterwards. The wizard and the migration tools write through the same per-record-type import service that the product engine already exposes, so the same permission checks, validation rules and history apply to both.

The third part is a reusable toolkit, so the next client coming from any EHR (electronic health record system) is faster to onboard: templates per source system, remembered mappings, standard health-data file formats, bulk attachments, a cutover checklist and an optional parallel-run period.

Hard rules that shape everything here: the product never signs or re-signs anything for a person; it never invents a missing value; it never logs in to or scrapes another vendor's system; agencies are fully separated; and only fictional data is used until the agency's written approval and the required agreements are on file.

## Walk-through

### Workflow 1: migrating an agency from its current system

The fictional agency "ZZTEST Community Care" is moving to SupportSync. ZZTEST Maria Lopez is the migration lead. ZZTEST Dr. Alan Reyes is the clinical owner, ZZTEST Priya Shah the billing owner, ZZTEST Tom Becker the privacy officer and ZZTEST Grace Kim the agency owner.

```
 Written approval      Upload export        Manifest and          Field mapping
 and export rights --> to encrypted     --> category coverage --> (versioned)
 recorded              staging              (gaps = exceptions)        |
                                                                       v
 Sign-off by four  <-- Reconciliation  <--  Quarantine queue  <--  Dry run in
 owners                report               (a person decides)     rehearsal space
      |
      v
 Real import --> Delta import --> Cutover checklist --> Legacy archive --> Disposal of
 (repeatable)    (changes only)   and go-live           viewer             staging copies
                      ^
                      |__ Rollback of a run is possible at any point before retirement
```

1. Grace records who may approve moving records, attaches a reference to the written approval, and confirms the agency has the right to export from its current system. Until this is done the product does not open an upload area.
2. Maria creates the migration project and names the people allowed into staging. Tom, as privacy approver, confirms the list. Everyone else is refused and the refusal is logged.
3. The agency obtains its export through the methods its current vendor documents. Maria uploads the spreadsheets, PDFs and a zip file of per-client documents. The product scans each file, computes its hash, counts rows and guesses the record type.
4. The manifest shows eleven inventory categories (people and cases, appointments, open tasks, restricted note classes, signed notes and documents, consents and restrictions, billing, identifiers, staff assignments, timestamps, attachments). "Consents" shows as Missing, so the product opens an exception and Maria assigns it to Tom.
5. Maria maps columns to SupportSync fields. The product suggests matches, shows source and target side by side, and asks her to map each dropdown value (for example the old status "Inactive - moved" to the Episode closure reason "Moved out of area"). She publishes mapping version 1.
6. Maria starts a dry run. Nothing is created in live records. The results report shows 1,204 members ready, 31 rows in quarantine and 6 failed rows with reasons.
7. In the quarantine queue, Maria sees "ZZTEST John Avila, born 1980" twice with different addresses. The product does not merge them on name and date of birth alone. She compares them side by side and chooses "create two members".
8. Tom opens the items quarantined for "uncertain restriction label". He tags three notes as substance-use records, so they go to the segregated store before any other staff can see them.
9. A signed progress note from 2024 arrives as a PDF. The product stores it read-only with its hash, author and signed date, and shows the badge "Signed in prior system". It is not re-signed and its text is not retyped.
10. Maria fixes a date-format transform, which creates mapping version 2, and reruns the dry run. Then she runs the real import. She runs it a second time to prove that no duplicate member, document, appointment or claim appears.
11. Priya reviews the legacy claims. They are read-only, each with its status and balance at cutover. Open visits, open claims, denials and balances appear in one "Legacy open items" queue as Follow-up items. Totals by payer match the old system's report.
12. The reconciliation report shows counts by record type and by member, originals checked against the manifest, and balances. Alan, Priya and Tom each review a random sample side by side and mark pass or fail.
13. Each of the four owners approves from their own account. The product stores the sign-off read-only together with the report version, the mapping version and the exception list.
14. Two days before go-live the agency exports again. The delta import adds 14 new appointments and 9 changed records, and the exception manifest lists two rows the export left out.
15. On cutover day Maria works through the cutover checklist: old system set to read-only by agency policy, final delta run, fallback readers named, each daily job (schedule, document, amend, supervise, report, bill, reconcile) tested by a named person.
16. A month later, a care manager opens a member's chart, picks the "Prior system records" tab and reads a 2023 assessment without any login to the old system. The view is logged.
17. Thirty days after sign-off the product warns the owners, then securely removes the staging copies and writes a disposition record. Preserved originals and imported records stay.

### Workflow 2: importing a spreadsheet with the wizard

1. ZZTEST Dana Ortiz, an outreach coordinator, opens the Leads list and chooses Import. She downloads the template, which lists every field, marks the required ones and shows allowed dropdown values.
2. She uploads an XLSX file of 240 leads from a health fair (or pastes the rows straight from her spreadsheet).
3. The product maps columns to fields automatically. Dana corrects one ("Cell" to "Mobile phone") and saves the mapping as "Health fair sheet".
4. She chooses "create or update" and picks email as the match key.
5. The product detects that dates are written day-first and asks her to confirm. It asks her to map "Span." to the language value "Spanish".
6. The preview shows 228 rows ready, 7 rows with errors (bad phone numbers) and 5 possible duplicates. Dana fixes four phone numbers in the preview and downloads an error file for the other three.
7. For the possible duplicates she compares each pair and chooses skip for three and merge for two.
8. She starts the import. It runs in the background with a progress bar and she keeps working. A notice tells her when it is finished; the notice contains no personal details.
9. The results report shows 223 created, 9 updated, 3 failed. The batch appears in import history with her name, the file name and the counts.
10. Dana notices she picked the wrong campaign for the whole sheet. She opens import history and chooses Undo. The product removes the records it created and restores the ones it updated, and lists two records it left alone because a colleague had already edited them.

## Requirements

### Approval, scope and separation

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-001 | A migration project cannot open an upload area until the agency has recorded who approves moving records into SupportSync, with a reference to the written approval, and has confirmed its right to export from its current system. Without both, upload is refused with a plain message. | None (internal control) | digest 03 §3.16 step 1; digest 05 Q28, G14; MIG-01 | SupportSync design | Not assessed |
| MIGR-002 | A migration project record holds the source system name, the planned cutover date, the four named approvers (clinical, billing, privacy, agency owner), the people allowed into staging and a stage (Planned, Inventory, Mapping, Rehearsal, Reconciling, Signed off, Cut over, Closed). The stage list is editable per agency. | None (internal control) | PL-S-30; digest 05 Q26, Q28 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-003 | The product offers no feature that signs in to, scrapes or automates another vendor's system, and no feature that gets around that system's permissions or anti-automation controls. Migration accepts only files that the agency obtained through authorized, documented methods and uploaded itself. | None (internal control) | MIG-02; digest 03 §3.16 step 3 | SupportSync design | Not assessed |
| MIGR-004 | A project is marked either "fictional rehearsal" or "real data". Switching to "real data" is refused until the written migration approval and the required data-protection agreement are recorded as on file. | None (internal control) | digest 05 Q28, G14; PL-221 | SupportSync design | Not assessed |
| MIGR-005 | Uploaded files, staging data, mappings, quarantine items, reports and logs of one agency cannot be opened, searched or exported by a user of another agency, and a refusal does not reveal that the record exists. | Salesforce: ADM-053 | PL-R-15; PL-002 | SupportSync design | Not assessed |
| MIGR-006 | A migration does not depend on the source system having an API (a programming interface). Spreadsheet exports, per-client files and PDFs are enough to complete every step in this module. | None (internal control) | MIG-02 | SupportSync design | Not assessed |

### Source inventory and manifest

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-007 | On upload the product records, for every file, a SHA-256 hash (a fingerprint that changes if the file changes), size, detected record type and row count (page count for documents), and adds one line per file to the project manifest. | None (internal control) | PL-220 | SupportSync design | Not assessed |
| MIGR-008 | Each manifest line is assigned to one inventory category: people and cases (active and inactive), appointments, open tasks, restricted note classes, signed notes and documents with amendments, consents and access restrictions, billing with claims and receivables, identifiers, staff assignments, timestamps, attachments. | None (internal control) | PL-220; MIG-01; digest 03 §3.16 step 2 | SupportSync design | Not assessed |
| MIGR-009 | A coverage view shows every inventory category as Present, Missing or Not applicable (with the reason and the person who decided). A Missing category creates an exception with an owner; sign-off is refused while an exception has no owner or decision. | None (internal control) | PL-220; MIG-04 | SupportSync design | Not assessed |
| MIGR-010 | A file uploaded again with the same hash is recognized and not staged twice. A changed file with the same name becomes a new manifest version and the earlier version stays listed. | None (internal control) | PL-220; PL-223 | SupportSync design | Not assessed |
| MIGR-011 | The product profiles each tabular file: column names, detected data type, share of filled cells, distinct values and detected date format. Sample values are shown only to people named on the project. | Airtable: UXG-065 | digest 03 §3.16 step 5 | SupportSync design | Not assessed |
| MIGR-012 | Staging accepts CSV, XLSX, PDF, common image formats and zip archives of per-client files. A file that is corrupt, password-protected or of an unsupported type is quarantined as "unreadable file" and the rest of the upload continues. | None (internal control) | MIG-02; PL-224 | SupportSync design | Not assessed |
| MIGR-013 | Every uploaded file is scanned for malware before anyone can open or import it; a file that fails is blocked and the uploader and privacy approver are told. | None (internal control) | None (new) | Owner direction 20 Dec 2026 | Not assessed |

### Encrypted staging

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-014 | Real source data is held only inside the production security boundary, encrypted in transit and at rest. The product provides no way to copy it to a development or test environment or to send it by email. | None (internal control) | PL-221; MIG-03 | SupportSync design | Not assessed |
| MIGR-015 | Staging access is granted to people by name, not by role alone. Adding a person needs the privacy approver's approval, and the current list is visible on the project. | None (internal control) | PL-221; digest 03 §3.16 step 4 | SupportSync design | Not assessed |
| MIGR-016 | Every upload, view, preview, download and deletion in staging is logged with user, time, file and action. The privacy approver can search and export this log. | Salesforce: ADM-039..040 | PL-221; MIG-03 | SupportSync design | Not assessed |
| MIGR-017 | Downloading a staged source file is off by default. Turning it on for one download needs a fresh sign-in check (step-up authentication) and a typed reason, and it is logged. | Salesforce: ADM-031, ADM-045 | PL-221 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-018 | Staged and quarantined data never appears in global search, reports, dashboards, AI features or notification text. Notices about a migration carry counts and links only, never member details. | None (internal control) | PL-R-15; PL-221 | SupportSync design | Not assessed |

### Versioned field mapping

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-019 | A mapping editor lets the migration lead map each source column to a target record type and field, with transforms (split or join, trim, date format, lookup, default value, skip). On desktop, source and target are previewed side by side with real sample rows. | Airtable: UXG-061, UXG-065 | PL-222; PL-S-30 | SupportSync design | Not assessed |
| MIGR-020 | Any change to a published mapping creates a new numbered version with author, time and reason. Earlier versions stay readable and cannot be edited. | None (internal control) | PL-222 | SupportSync design | Not assessed |
| MIGR-021 | Every imported record stores the mapping version, the import run, the source file's manifest line and the record's identifier in the source system. A user can see these on the record's history as "Imported from prior system". | None (internal control) | PL-222; MIG-03 | SupportSync design | Not assessed |
| MIGR-022 | For a first migration from a system, the mapping is built only from the columns found in the agency's actual export; nothing is assumed about that system's field names. A source column with no mapping is listed as "not imported" with a recorded decision and is never dropped silently. | None (internal control) | PL-222 | SupportSync design | Not assessed |
| MIGR-023 | Source dropdown values are mapped one by one to SupportSync values (for example status, program, language, note type, appointment status). An unmapped value stops the row or sends it to quarantine, as the project setting says; the product never guesses. | Airtable: UXG-065 | PL-222; PL-224 | SupportSync design | Not assessed |
| MIGR-024 | When a source field has no matching field, a user with the customization permission can create an agency custom field from the mapping screen and map to it (see module 02). | Salesforce: UXG-061 | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-025 | Source staff are mapped to SupportSync users. A person who no longer works at the agency becomes a historical staff record that cannot sign in, so the author of old notes and appointments is preserved by name. | None (internal control) | MIG-01; MIG-03 | SupportSync design | Not assessed |
| MIGR-026 | The source system's identifiers for people, cases, documents, appointments and claims are kept as searchable external identifiers on the imported records. | None (internal control) | MIG-03 | SupportSync design | Not assessed |
| MIGR-027 | Original created, modified, service and signed dates are stored as source dates, separate from the import time. The project states the source time zone, and no original date is replaced by the import date. | None (internal control) | MIG-01; MIG-03 | SupportSync design | Not assessed |

### Dry run and import runs

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-028 | A dry run imports into a rehearsal space that is separate from the agency's live records and produces the same results report as a real run. No live record, task, message or claim is created by a dry run. | Salesforce: UXG-063 | digest 03 §3.16 step 5; PL-S-30 | SupportSync design | Not assessed |
| MIGR-029 | A run loads record types in dependency order (staff, Members, Family or helper, Coverage, Episodes, appointments, Notes and documents, Authorizations, Charges, Claims). A row whose parent failed or is quarantined is held with that reason and is not created as an orphan. | None (internal control) | PL-223; PL-224 | SupportSync design | Not assessed |
| MIGR-030 | Importing the same export twice creates no second person, document, appointment or claim. The second run reports the records as "unchanged". | None (internal control) | PL-223; MIG-03; digest 03 §3.16 step 8 | SupportSync design | Not assessed |
| MIGR-031 | A run works in the background with progress, pause, resume and cancel. On completion it gives a results report with created, updated, unchanged, quarantined and failed counts per record type and a downloadable error file. | Salesforce: UXG-066; CRM-116 | PL-S-30 | SupportSync design | Not assessed |
| MIGR-032 | Run history lists every run with who started it, when, the files and their hashes, mapping version, mode (dry, real or delta), counts, status and a link to roll it back. | Salesforce: UXG-068 | PL-S-30; PL-222 | SupportSync design | Not assessed |
| MIGR-033 | Importing historical records triggers no live automation: no reminder, message, portal invitation, task, deadline timer, claim or plan submission is produced by an imported past appointment, note, referral or charge. | None (internal control) | PL-229; REQ-24-3 | SupportSync design | Not assessed |
| MIGR-034 | A closed or signed historical record that lacks a field SupportSync now requires is still imported and flagged "incomplete legacy data"; the product does not fill the gap with an invented value. Active records with gaps appear on a data-completion list for staff. | None (internal control) | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-035 | Migration runs write through the same per-record-type import service as the import wizard and the public API, so permission checks, validation, history and audit entries are the same whichever path is used. | None (internal control) | engineering guide (per-record-type import and export endpoints) | Owner direction 20 Dec 2026 | Not assessed |

### Identity matching and the quarantine queue

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-036 | A source item is placed in quarantine, not imported, when it has an uncertain identity match, a missing signed note, an attachment with no owner record, an unreadable file, an inaccessible record or an uncertain restriction label. Each item shows its reason, a link to the source row, an owner, a decision field and its age. | None (internal control) | PL-224; MIG-03; digest 03 §3.16 step 6 | SupportSync design | Not assessed |
| MIGR-037 | The product never merges or links two people automatically because their name or date of birth match. Automatic linking needs a strong key set on the project (configurable; no research default; for example a source identifier already linked, or Medi-Cal ID together with date of birth); every other possible match is shown side by side for a person to decide. | Salesforce: CRM-106..108 | PL-224; REQ-04-1 | SupportSync design | Not assessed |
| MIGR-038 | The owner of a quarantined item can decide: link to an existing record, create a new record, skip with a reason, or request a new export. The decision stores who, when and why, and every skipped record appears on the exception list with an owner. | None (internal control) | PL-224; REQ-24-4 | SupportSync design | Not assessed |
| MIGR-039 | A quarantined item is not visible in charts, search or reports until it is released. Opening the queue needs project membership, and items of a restricted class are visible only to people who hold that access. | None (internal control) | PL-224; PL-226 | SupportSync design | Not assessed |
| MIGR-040 | The queue can be filtered by reason, owner and age and supports bulk assignment and bulk decisions on a filtered set with a preview count. Open counts show on the migration console, and items marked critical block sign-off. | Salesforce: CRM-108, CRM-114 | PL-S-30; PL-224 | SupportSync design | Not assessed |
| MIGR-041 | Duplicate people discovered after import are merged with the standard merge tool (module 04), which keeps both source identifiers and both sets of originals and can be undone within the agency's set period. | Salesforce: CRM-109..110 | PL-224; MIG-03 | SupportSync design | Not assessed |

### Signed originals and documents

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-042 | Each signed note or document from the source is stored as its original file, read-only, with its hash, author, service date, signed date and the signature evidence exactly as exported. | None (internal control) | PL-225; PL-R-88; MIG-03 | SupportSync design | Not assessed |
| MIGR-043 | The product never re-signs an imported record, never rebuilds a signature image or typed signature, and never shows an imported note as signed inside SupportSync. Imported signed items carry the label "Signed in prior system". | None (internal control) | PL-225; PL-R-88; PL-R-89; FM-061 | SupportSync design | Not assessed |
| MIGR-044 | When an original cannot be converted safely into structured fields, it is kept as-is with index fields only (member, date, type, author). No note text is retyped, summarized or generated to stand in for it. | None (internal control) | PL-225; MIG-03 | SupportSync design | Not assessed |
| MIGR-045 | Amendments made in the source are imported in order and linked to their original. A correction made after migration is a new signed addendum in SupportSync linked to the original; the original file does not change. | None (internal control) | MIG-01; PL-225; MIG-T4 (digest 08 §3.5) | SupportSync design | Not assessed |
| MIGR-046 | A user with access can run "verify original", which recomputes the file's hash and compares it with the manifest. A mismatch is shown and raises an alert to the privacy approver. | None (internal control) | PL-225; PL-227 | SupportSync design | Not assessed |
| MIGR-047 | Where the source shows that a signed note existed (for example an appointment marked documented or billed) but the export holds no original, the item is quarantined as "missing signed note". No blank placeholder note is created. | None (internal control) | PL-224; MIG-T1 (digest 08 §3.5) | SupportSync design | Not assessed |

### Restrictions, sensitive tags, consents and accounts

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-048 | A record that the source marks restricted or sensitive is placed in the segregated store with the nearest SupportSync sensitivity tag before anyone outside the restricted group can see it. The original source label is kept beside the new tag. | None (internal control) | PL-226; MIG-03 | SupportSync design | Not assessed |
| MIGR-049 | Imported substance-use-disorder records and imported records about abortion, contraception or gender-affirming care follow the same segregation, consent and out-of-state blocking rules as records created in SupportSync, from the moment of import. | None (regulatory) | digest 09 §8 (42 CFR Part 2; California Civil Code 56.101, AB 352); MB-112 | Law/DHCS | Not assessed |
| MIGR-050 | A record whose sensitivity class is unclear is quarantined as "uncertain restriction label". Only the privacy approver can release it, and "unrestricted" is never applied as an automatic default. | None (internal control) | PL-226; PL-224 | SupportSync design | Not assessed |
| MIGR-051 | Legacy consents and access restrictions are imported as historical records with their original dates and document. A legacy consent is flagged "needs review" and does not switch on any new sharing in SupportSync until a person confirms it. | None (regulatory) | MIG-01; digest 09 §1.8 | Unconfirmed: needs contract or counsel | Not assessed |
| MIGR-052 | No legacy portal credential (user name, password, security answer) is imported; the importer refuses a mapping to any credential field. Members and their helpers enroll again through the normal sign-up. | None (internal control) | PL-226; PL-021 | SupportSync design | Not assessed |
| MIGR-053 | A helper (proxy) who acted for a member in the old system has no access in SupportSync until a grant is recorded in SupportSync. Old proxy links are imported only as contact relationships. | None (internal control) | PL-226 | SupportSync design | Not assessed |
| MIGR-054 | Contact permissions (for example permission to text or leave voicemail) are imported only when the source holds an explicit value. Otherwise they are set to "unknown", and "unknown" blocks automated contact. | None (internal control) | None (new) | Owner direction 20 Dec 2026 | Not assessed |

### Billing history and legacy open claims

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-055 | Legacy claim records are imported only after the billing approver approves the import. Each is stored read-only with its status and balance as of the cutover date and the payer's claim number where the export has it. | None (internal control) | BL-094 | SupportSync design | Not assessed |
| MIGR-056 | Legacy submitted claims take part in duplicate detection: a new Charge with the same member, date of service, code, modifiers and performing staff as a legacy claim is held as a possible duplicate and shown beside the legacy record. | None (internal control) | BL-094; BL-023; BL-R58 | SupportSync design | Not assessed |
| MIGR-057 | Importing a legacy claim never sends it. A legacy claim can be corrected from SupportSync only by a person starting a correction, replacement or void that cites the payer's original claim number, on a route the agency has confirmed. | None (internal control) | BL-094; BL-R58; REQ-24-3; BL-Q12 | Unconfirmed: needs contract or counsel | Not assessed |
| MIGR-058 | Open visits not yet billed, open claims, denials and unpaid balances at cutover arrive in one "Legacy open items" queue, each as a Follow-up item linked to its legacy record. Totals and identifiers match the source and no item appears twice. | None (internal control) | BL-094; MIG-T3 (digest 08 §3.5) | SupportSync design | Not assessed |
| MIGR-059 | The cutover billing reconciliation compares counts and balances by payer and age with the source totals entered or uploaded by the billing approver. Each difference is listed line by line, and the billing approver cannot sign while a difference is unexplained. | None (internal control) | BL-094; PL-227; MIG-04 | SupportSync design | Not assessed |
| MIGR-060 | Member balances and unapplied credits are imported as opening Ledger entries labelled "opening balance from prior system" with a source reference. They cannot be edited; later changes are made with normal adjustments. | None (internal control) | MIG-01; BL-094; BL-Q12 | Unconfirmed: needs contract or counsel | Not assessed |
| MIGR-061 | The project records, per payer, which system bills services dated before cutover. The product refuses to create a Claim for a service marked "billed in prior system" and says why. | None (internal control) | BL-094; BL-Q12; BL-R58 | Unconfirmed: needs contract or counsel | Not assessed |
| MIGR-062 | Active Authorizations are imported with start date, end date, authorized units and units used to date, so that remaining units are right on the first day. Used units are part of the reconciliation report. | None (internal control) | MIG-01; digest 08 §3.4 G9 | SupportSync design | Not assessed |

### Reconciliation

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-063 | The reconciliation report shows, per record type, the count in the source manifest and the counts imported, unchanged, quarantined, skipped and failed. The parts must add up to the source count, and any gap is flagged. | None (internal control) | PL-227; MIG-04 | SupportSync design | Not assessed |
| MIGR-064 | The report also reconciles by case: for each member it compares the number of notes, documents and appointments in the source with the number imported and lists every member with a difference. | None (internal control) | PL-227; MIG-T1 (digest 08 §3.5) | SupportSync design | Not assessed |
| MIGR-065 | The report checks every stored original against the manifest hash and lists any original that is missing or does not match. | None (internal control) | PL-227; PL-225 | SupportSync design | Not assessed |
| MIGR-066 | The product draws a random sample per record type for each reviewer role (sample size configurable; no research default). The reviewer compares source and imported record side by side, records pass or fail with a comment, and a fail reopens the item. Reviewers also confirm that restricted records are hidden from roles that should not see them. | None (internal control) | PL-227; MIG-04; MIG-T1 (digest 08 §3.5) | SupportSync design | Not assessed |
| MIGR-067 | Each reconciliation report is saved as a numbered snapshot that cannot be changed and can be exported to PDF and CSV. The export is logged with user, time and row count. | Salesforce: RPT-050, RPT-053 | PL-227; PL-230 | SupportSync design | Not assessed |
| MIGR-068 | Sign-off is refused, with the blocking items listed, while a required record category is missing or an essential workflow is marked unsupported ("no-go"). | None (internal control) | MIG-04; digest 03 §3.16 step 12 | SupportSync design | Not assessed |

### Delta import and rollback

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-069 | A delta import from a later export adds only new and changed source records. Records that did not change are left untouched and counted as unchanged. | None (internal control) | PL-228; MIG-T2 (digest 08 §3.5) | SupportSync design | Not assessed |
| MIGR-070 | Every run produces an exception manifest listing each source record that was left out (partial export, duplicate row, late change, skipped) with the reason and an owner. | None (internal control) | PL-228; REQ-24-4 | SupportSync design | Not assessed |
| MIGR-071 | When a source record changed after staff already edited its imported copy in SupportSync, the delta import does not overwrite the edit. Both versions go to a review list for a person to choose. | Salesforce: UXG-062 | PL-228 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-072 | When a signed original changed in the source, the delta import stores the new file as a further version or amendment. The original already stored is never replaced. | None (internal control) | PL-228; PL-225 | SupportSync design | Not assessed |
| MIGR-073 | A user with the rollback permission can reverse an import run with a typed reason. The rollback removes or reverts what that run created and leaves untouched every record created in SupportSync since; imported records that staff have since changed are listed for a decision and not removed silently. | Salesforce: UXG-067 | PL-229; REQ-24-3 | SupportSync design | Not assessed |
| MIGR-074 | A rollback, and a re-import after it, can never cause a claim or form to be submitted twice. A record that already has a submission keeps its submission record, is excluded from removal and is listed. | None (internal control) | PL-229; REQ-24-3; BL-R58 | SupportSync design | Not assessed |
| MIGR-075 | After a rollback the reconciliation report shows zero records for that run, and after the final delta it reconciles again to the source. A restore from a backup taken after import also reconciles to the same counts (backups: see module 21). | None (internal control) | PL-229; MIG-04; MIG-T2 (digest 08 §3.5) | SupportSync design | Not assessed |

### Sign-off, cutover and retirement of the old system

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-076 | The clinical, billing, privacy and agency owners each approve the migration from their own signed-in account. One person cannot fill two approver slots unless the agency owner records an exception, and SupportSync staff cannot approve for the agency. | None (internal control) | PL-230; MIG-04; digest 03 §3.16 step 9 | SupportSync design | Not assessed |
| MIGR-077 | The sign-off record is read-only and stores the reconciliation snapshot, exception list, mapping version, manifest hashes, approver names and times. The agency go-live checklist item for migration links to it. | None (internal control) | PL-230; digest 05 G14 | SupportSync design | Not assessed |
| MIGR-078 | A cutover checklist (a template the agency can edit) covers at least: old system set to read-only by agency policy, final delta import run, legacy open items reviewed, fallback readers named, staff start date. Each line has an owner, a due date and a done mark with time. | None (internal control) | digest 03 §3.16 step 10; MIG-04 | SupportSync design | Not assessed |
| MIGR-079 | The cutover gate lists each daily job (schedule, document, amend, supervise, report, bill, reconcile) with a named tester and a result. Cutover cannot be marked complete until each job is passed without use of the old system. | None (internal control) | digest 08 §3.5 cutover gate; MIG-T4 (digest 08 §3.5); digest 05 decision 11 | SupportSync design | Not assessed |
| MIGR-080 | The project records who has approved temporary read-only access to the old system after cutover and until what date. The fallback ends when the owners certify the migration. | None (internal control) | MIG-04; digest 03 §3.16 step 10 | SupportSync design | Not assessed |
| MIGR-081 | A project can include an optional parallel-run period (length configurable; no research default) in which the old system stays available for reading and the product shows a daily comparison checklist. Staff are not asked to enter clinical or billing records in both systems. | None (internal control) | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-082 | A migration can be split into waves by program or site, each with its own cutover date, reconciliation and sign-off, and each wave can be rolled back on its own. | None (internal control) | REQ-24-3; digest 08 §3.5 | SupportSync design | Not assessed |
| MIGR-083 | The project can be marked "old system may be retired" only when all critical exceptions are closed, legacy records are readable without an old-system login, the retention arrangement is recorded and the cutover gate is passed. | None (internal control) | digest 03 §3.16 step 12; PL-231 | SupportSync design | Not assessed |
| MIGR-084 | Imported records keep their original dates for record-retention counting, and legal holds apply to them as to any other record. The retention period used is an agency setting marked "not confirmed" until the agency's obligations are verified. | None (regulatory) | MIG-01; PL-086 | Unconfirmed: needs contract or counsel | Not assessed |

### Legacy archive viewer

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-085 | Legacy originals can be read inside SupportSync with no login to the old system. A member's chart has a "Prior system records" view listing them by date, type and author. | None (internal control) | PL-231; MIG-T3 (digest 08 §3.5) | SupportSync design | Not assessed |
| MIGR-086 | The archive follows the same access rules as live records (role, care-team link, sensitivity tag, emergency access), and every view, print and download is logged. | None (internal control) | PL-231; PL-226; PL-002 | SupportSync design | Not assessed |
| MIGR-087 | A user can filter the archive by member, date range, document type, author and source identifier, and can search the text of documents that have a text layer, within what they are allowed to see. | None (internal control) | PL-231 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-088 | Archive items cannot be edited or deleted outside the retention process. They can be included in a records-request export, which applies redaction of restricted items and logs the disclosure (see modules 08 and 19). | Benchmark EHR: parity M-043; CLN-092 | PL-231; PL-225 | SupportSync design | Not assessed |

### Disposal of temporary copies

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-089 | Staging copies are securely removed after sign-off once a set period has passed (configurable per agency; research default 30 days). Preserved originals and imported records are not affected. | None (internal control) | PL-232; REQ-24-4; digest 03 §3.16 step 11 | SupportSync design | Not assessed |
| MIGR-090 | Each disposal writes a read-only disposition record: which manifest lines and hashes were removed, when, by which person or job, and by what method. | None (internal control) | PL-232; REQ-24-4 | SupportSync design | Not assessed |
| MIGR-091 | The project owners are warned before disposal (lead time configurable; no research default). Only the privacy approver can postpone it, with a reason and a new date, and a legal hold blocks it. | None (internal control) | PL-232 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-092 | Disposal also covers the rehearsal space, error files and results files that contain source rows. Backup copies age out under the backup policy (module 21), and the disposition record says so. | None (internal control) | PL-232; PL-086 | SupportSync design | Not assessed |

### Migration console

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-093 | One migration console shows the upload area, manifest, mapping versions, run history, quarantine queue with owners, reconciliation report and sign-off panel, and offers the actions upload, dry run, resolve quarantine, approve and roll back. | None (internal control) | PL-S-30 | SupportSync design | Not assessed |
| MIGR-094 | On a phone the console is read-and-approve only. Upload and mapping need a tablet-size screen or larger, and the side-by-side source and target preview appears on desktop. | None (internal control) | PL-S-30 | SupportSync design | Not assessed |

### General import wizard (spreadsheets)

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-095 | From the list view of a record type, a user with import permission can upload a CSV or XLSX file or paste rows from a spreadsheet. A downloadable template per record type lists every importable field, including the agency's custom fields, marks required ones and shows allowed dropdown values. | Airtable and Salesforce: UXG-060; CRM-151 | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-096 | The wizard is available at least for Members, Family or helper contacts, leads, Referrals, appointments, Charges, tasks, users, Rates and Service codes, and for any other record type for which the engine exposes import. | Salesforce: ADM-101, ADM-003; CRM-057; CAL-067; TSK-068; RCM-006 | engineering guide (per-record-type import and export endpoints) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-097 | Columns are matched to fields automatically by name, and the user can override each match. A mapping can be saved under a name and reused on the next file. | Airtable: UXG-061; CRM-115 | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-098 | The user chooses create only, update only, or create-or-update with a match key. The match key must be a field that is unique for that record type, and rows matching more than one record are reported as errors. | Salesforce: UXG-062; CRM-115 | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-099 | Before anything is saved, a preview shows errors and warnings per row and per cell. The user can fix cells in the preview or download an error file. | Salesforce: UXG-063; CRM-115 | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-100 | Imported rows pass the same rules as manual entry: required, unique and read-only fields, validation rules, and format checks for phone, email and address. A row cannot enter by import in a state that the form would refuse. | Salesforce: CRM-111..113 | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-101 | During import the product flags possible duplicates using the agency's matching rules and lets the user skip, merge or create anyway, per row or for all. For Members it never merges on name and date of birth alone. | Salesforce and HubSpot: UXG-064; CRM-106..107 | REQ-04-1; PL-224 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-102 | The wizard maps spreadsheet values to dropdown values and detects date formats. An ambiguous date (for example 03/04/2026) makes the product ask the user which format applies instead of guessing. | Airtable: UXG-065 | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-103 | Imports run in the background with a progress display. The user gets an in-app and email notice on completion that contains counts only, and a results report. | Salesforce: UXG-066 | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-104 | An import batch can be undone within a set period (configurable; no research default). Undo removes records the batch created and restores prior values of records it updated; records that users changed afterwards, or that have signed or submitted items attached, are left in place and listed. | Salesforce: UXG-067; CRM-115, CRM-110 | PL-229 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-105 | Import history lists every batch with user, file name, time, record type, mode, counts created, updated and failed, status and a download of the error file. | Salesforce: UXG-068; CRM-116 | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-106 | Import is a separate permission per record type. A user can import only into fields they may edit and only into their own agency, and every batch is written to the audit log. | Salesforce: RPT-054; ADM-039 | PL-002 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-107 | Imported Charges go through the normal billing checks and are never created as submitted Claims. Imported appointments in the past send nothing, and future ones send reminders or invitations only if the user opts in on the wizard. | Google Calendar: CAL-067 | BL-R58; PL-229 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-108 | A user with permission can use an update-only import as a mass update on a filtered set. The wizard shows how many records will change before the user confirms. | Salesforce: CRM-114 | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-109 | Every wizard import can also be done through the API endpoint of that record type, with the same validation and an option to validate without saving (dry run). | Salesforce: UXG-063; ADM-101 | engineering guide (per-record-type import and export endpoints) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-110 | A file exported from a list view (CSV or XLSX) can be edited and imported back with the same column headings, without manual re-mapping. | Airtable: UXG-057; CRM-044 | engineering guide (per-record-type import and export endpoints) | Owner direction 20 Dec 2026 | Not assessed |

### Reusable toolkit for future clients

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| MIGR-111 | A migration template per source system stores the inventory checklist, field mapping, value maps and notes on known export quirks. Starting a new project from a template pre-fills them, and a template holds no member data. | None (internal control) | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-112 | The mapping editor suggests mappings remembered from earlier projects and templates. Only column names and field choices are remembered; no data value from one agency is ever shown to another. | Airtable: UXG-061 | PL-R-15 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-113 | Where a source offers them, the product imports C-CDA or CCD documents (standard clinical summary files): demographics, problems, medications, allergies and care plans become structured entries flagged "imported, not yet reconciled", and the original document is kept. A clinician accepts or rejects each entry. | Epic: CLN-093 | digest 09 §8 (C-CDA parts kept to 1 Jan 2030) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-114 | Where a source offers them, the product imports FHIR US Core files (a standard format for exchanging health records in bulk) for patients, coverage, encounters, conditions and documents, through the same manifest, mapping, quarantine and reconciliation steps. | Epic: CLN-093 | digest 09 §8; digest 09 Recommended decision 16 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-115 | The product accepts, as a source, the single-patient and all-patient electronic health information export that certified EHRs must provide, when its documented format is supplied with it. | Benchmark EHR: parity P-05 | digest 06 (certification criteria, EHI export) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-116 | Attachments can be uploaded in bulk as a folder or zip file with an index file (or a file-name pattern) that links each file to a member, date and document type. A file that cannot be linked is quarantined as an orphan attachment. | Google Drive: DOC-022 | PL-224 | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-117 | Before real data is loaded, the standard migration tests run on a fictional export shaped like the source: mixed active and inactive cases with a protected attachment; partial export with duplicates and a late change; open visit, claim, denial and balance; new role with a discontinued legacy workflow. Results are stored with the project. | None (internal control) | MIG-T1..T4 (digest 08 §3.5) | SupportSync design | Not assessed |
| MIGR-118 | The onboarding team sees all migration projects they are assigned to with stage, open exceptions, quarantine counts and planned cutover date, without seeing member data unless they are named on that project. | None (internal control) | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| MIGR-119 | The full agency export that SupportSync produces (structured files, readable originals, manifest with hashes; owned by module 01) can be loaded into an empty agency with this module's tools and reconciles to the same counts. This round trip is a release test. | Salesforce: ADM-101 | PL-087; MIG-05 | SupportSync design | Not assessed |

## Conflicts and open decisions

### Conflicts between sources

| # | Side A | Side B | What the evidence supports | Default until decided (not approved) |
|---|---|---|---|---|
| 1 | Research (digest 05 decision 11; digest 08 §3.5): full replacement of the agency's current system, not coexistence. | Owner direction 20 Dec 2026: the reusable toolkit should include a parallel-run period. | Both can hold if "parallel run" means read access to the old system, not double entry. | Parallel run is optional and off by default. When on, the old system is read-only reference and staff enter records only in SupportSync (MIGR-081). |
| 2 | Research (MIG-02): do not depend on an API; import spreadsheets, per-client files and PDFs. | Owner direction: add C-CDA/CCD and FHIR import where practical. | File import is the only path proven to be available; standard-format import depends on what each source can produce. | Files are the primary path. C-CDA and FHIR import are optional extras and never a precondition (MIGR-006, MIGR-113, MIGR-114). |
| 3 | Research: fixed roles; sign-off by "clinical, billing, privacy and agency owners". | Owner direction: agencies can reshape roles. | Owner direction wins as the default. | Sign-off uses four approver slots filled by named people, whatever the agency's roles are called (MIGR-076). |
| 4 | Research (PL-222): field names of the current system are not in the project; mapping is built from the real export, never guessed. | Owner direction: templates per source system for future clients. | No conflict once a first real export exists; a template can only be created from a completed, verified mapping. | No template ships for a source system until one migration from it has been reconciled and signed off (MIGR-022, MIGR-111). |
| 5 | Research (PL-232): staging copies removed 30 days after sign-off, or a period the agency sets. | The agency's agreements and retention duties, which research says are not yet verified (MIG-01). | Unknown until the agency's agreements are read. | 30 days as a setting marked "not confirmed"; legal hold and privacy-approver postponement override it (MIGR-089, MIGR-091). |
| 6 | Research (BL-094): import legacy open claims and reconcile balances. | Research (BL-Q12): where the pilot agency bills this benefit today is not established, so there may be no electronic claim history to import. | Unknown. | Legacy claims import is built but stays off until the billing approver confirms a source and approves it; opening balances and the "who bills pre-cutover services" setting are marked not confirmed (MIGR-057, MIGR-060, MIGR-061). |
| 7 | Older digests use "presumptive authorization". | Digest 09 (newest): the September 2026 state policy guide renamed it "streamlined authorization". | Digest 09. | Legacy values are mapped to the current term through value mapping; the original wording stays visible on the preserved original (MIGR-023). |
| 8 | Research (MIG-01): import legacy consents. | Digest 09 §1.8: the state's standard data-sharing consent form becomes mandatory for plans and contracted partners on 1 Jan 2027. | Whether a consent captured on an older form still supports sharing is a legal question the research does not answer. | Legacy consents are historical records flagged "needs review" and authorize nothing new until a person confirms (MIGR-051). Counsel to decide. |
| 9 | Research: migration is "Must for the first release only if the pilot agency approves a migration; otherwise next release". | Owner direction: every module targets best in class; clients arrive from other systems as a normal part of onboarding. | Owner direction. | The import wizard and migration console are built as standard product; use for the pilot still waits for the written approval (MIGR-001). |
| 10 | Digest 09: certification is deferred and several certification criteria were removed in late 2026. | Owner direction: C-CDA and FHIR import; benchmark EHR is certified for health-information export (parity P-05). | Digest 09 says C-CDA requirements stay until 2030 and FHIR remains; information-blocking rules still bind the agencies. | Build standard-format import as an optional toolkit item without pursuing certification; never block an agency's own export (MIGR-113..115, MIGR-119). |

### Open decisions

| Decision | Who must decide | What happens meanwhile |
|---|---|---|
| Who approves the migration in writing, and does the agency have the right to a full export? (digest 05 Q28, G14) | The pilot agency | No real data is uploaded; rehearsals use fictional data only. |
| Which features of its current system the agency uses and what that system can export (digest 05 open item N5, Q26). Nobody has yet requested an export. | The pilot agency, with the owner | Inventory categories stay "unknown"; no cutover date is treated as a commitment. |
| Strong key for automatic identity linking (MIGR-037) and whether any automatic linking is allowed at all. | Privacy and clinical owners at the agency | No automatic linking; every match is decided by a person. |
| Sample sizes for fidelity checks, undo window for wizard imports, disposal warning lead time, parallel-run length. Research gives no values. | The owner | Shown as required settings with no preset; the feature cannot be switched on until a value is entered. |
| Retention period for legacy records and for the sign-off and disposition records. | The pilot agency with counsel | Nothing imported is deleted; retention setting marked "not confirmed". |
| Where pre-cutover services are billed, and whether legacy claims and balances are imported at all (BL-Q12). | Billing owner at the agency | Legacy claims import off; "Legacy open items" queue receives only open visits. |
| How sensitivity classes in the old system map to SupportSync tags when the old system has no label for substance-use or sensitive-service records. | Privacy officer with counsel | Unlabelled records of note types the privacy officer lists as possibly sensitive are quarantined. |
| Whether former staff must be created as historical staff records or may be stored as plain author names. | The owner | Historical staff records that cannot sign in (MIGR-025). |
