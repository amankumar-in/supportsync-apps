# UI text rewrite: brief for every pass

## Why
The product owner rejected this helper sentence in the app:

> A call with a member is logged as a contact attempt, with what happened and when to try again.

His verdict: nobody in the industry writes like this. Product UI copy must read like Salesforce Health Cloud, Epic, athenaOne and Tebra: short standard labels ("Log a call", "Outcome", "Next attempt"), not sentences that explain a feature and not plain-English paraphrases of a field ("What happened", "Where you met", "Try again on").

## The rules
1. **Labels are standard nouns or verb phrases in sentence case.** Field labels, column headers, tab names, card titles, button text, menu items, dialog titles, placeholders. Use the term a billing specialist, care manager or scheduler already knows from those products. Never a question or a clause as a field label ("Did the member agree…?", "What happened, in a sentence", "Where the proof is kept").
2. **Delete explanatory sentences.** A page subtitle (`about=`), a card intro, an Alert, a `Typography.Paragraph type="secondary"`, a form `extra`/`help`, or a tooltip that only describes what the feature is or does gets removed, not reworded. A screen with good labels needs no narration. When removing an `about` prop or an Alert leaves an unused import or variable, clean that up.
3. **Keep a sentence only when the user needs it to act and cannot infer it from the labels:** a legal or payer constraint, an irreversible consequence, a required format, why an action is blocked or disabled, what a destructive confirm will do. A kept sentence must: name who acts, use active voice, use the exact term shown on the screen (the same word as the field label), and give concrete values where there are any. Example of an acceptable sentence: "When staff call a member, the app saves the call as an outreach attempt, with its outcome (reached, no answer, left a voicemail) and the date to try again." Prefer cutting to rewriting.
4. **Empty states** are "No <plural noun>" or "No <plural noun> yet". No advice paragraphs.
5. **Validation messages** shown under a field: "<Field label> is required." or "Enter a valid <thing>."
6. **Status and choice values** use the standard value names ("Reached", "No answer", "Left voicemail", "Pending", "Approved", "Denied", "Posted", "Voided").
7. **One term per thing.** If a field label changes, change every place that names it (column header, filter, aria-label, a sentence that mentions it) in the files you own. Use the glossary below; add a line to it for every new mapping you choose so later passes stay consistent.
8. Keep the product's own nouns: Member (not Patient), Care manager, Episode, Outreach attempt, Charge, Claim, Remittance, Receipt, Statement, Authorization, Referral, Care plan, Note.
9. Keep safety and compliance facts, shortened to one line each (for example: Medi-Cal members cannot be billed; test processor moves no money; a confidential address is never printed).

## Style mechanics (Microsoft Writing Style Guide), applied to every string
- Sentence-style capitalization everywhere: only the first word and proper nouns ("Log a call", not "Log a Call").
- Verbs first on buttons and menu items, with an object where the bare verb is ambiguous: "Log a call", "Write note", "Set outcome", "Add provider". Check every button: could a new staff member tell what it acts on?
- Input-neutral verbs: select (not click or tap), enter (typed values), turn on / turn off (toggles), clear (checkboxes), go to (tabs, menus).
- Contractions are fine (can't, don't, it's). Don't mix "can't" and "cannot".
- Address the reader as "you" only where a sentence stays; never "we".
- Oxford comma in any list of three or more.
- No period at the end of a label, heading, tooltip fragment or empty state. A full sentence that stays ends with a period.
- Errors and warnings: say what happened and what to do, in two short sentences at most. No "Oops", no blame.
- Use the picklist's label, never a raw stored value ("Checked in", not "checked_in" or "checked in").
- Status lines are compact facts joined by " · ": "Outcome: Completed · Avery Admin · Dec 21, 2026 9:26 AM". Not "Chosen by Avery Admin on ...".
- A rule the software enforces is not narrated on the screen ("An outcome never creates a charge..." is a developer note: delete it). The rule shows up only when it blocks something, as the error at that moment.
- Read each screen as the staff member who uses it: write labels as a separate pass over the whole screen, so the same thing has the same name in the title, the button, the column and the message.

## Do not touch
- Logic, props other than text, keys, values, option `value`s, API paths, query keys, CSS class names, file names.
- No inline styles. No new components. No new dependencies.
- Text thrown by the API server as an error (`badRequest(...)`, `forbidden(...)`) unless the pass you were given says so.
- Test files (`*.test.ts`) and `e2e/` scripts. Report label changes instead (see below).
- Do not commit, push or deploy.

## When you finish
- Run in `product/web`: `npx tsc --noEmit -p tsconfig.app.json` and `npx eslint <the folders you edited>`; fix what you broke. For server passes run `npx tsc --noEmit -p .` in `product/api`.
- Reply with: (a) the files changed, (b) a table of every label, button, tab or title renamed, old text then new text, (c) every sentence you KEPT and why, (d) anything you were unsure about. Do not paste diffs.

## Glossary (old wording, then the standard term)
- Complaint → Grievance; asking again after its result → Appeal; event report → Incident report; data breach report → Privacy incident
- Records of a member given to the member or someone else → Records request; the finished file → Records packet; the day it left → Date released
- Foster home, caregiver home → Home (resource family in full titles); placement search → Placement request; county worker → Placement worker; county → Placement agency
- CCD, C-CDA, transition of care document that someone sent us → Outside record; the file we make → Health summary; reconcile → Review; reject → Leave out; third-party or SMART app → Connected app
- MAR, eMAR → Medication record (the month) and Medication pass (the day); medication given → Dose; PRN → As needed; narcotic count → Count; bottle or blister pack → Container; destroyed → Disposed
- Lab request → Order; the form sent to the lab → Requisition; released to the member → Shared with the member
- OCR, extracted data, card capture → Scan card, then Review insurance card or Review ID card; a doubtful reading → Check; the photo on the coverage → Card photo
- Timesheet, punches, attendance record → Time card; hours by activity and funding → Staff time; lunch → Meal period; fix a punch → Correction; reimbursement claim → Expense; days allowed off → Allowance
- What happened → Outcome
- How (contact) → Contact method
- When → Date and time
- Where you met → Place of service
- Try again on → Next attempt
- What happened, in a sentence → Comments
- Why? (kept in the history) → Reason
- Number or address used → Contact used
- Log a contact attempt → Log outreach attempt
- Log this call → Log a call
- Paid by → Payment method
- Taken by → Received by
- Credit not applied / Not applied to a charge → Unapplied credit
- Where the money goes / went → Payment allocation
- Given to the member (receipt) → Issued
- Still needed → Missing
- How it travels → Submission method
- Ready to bill? → Billing readiness
- Things to do → To do
- Who you spoke with and the result → Subject
- Log a contact attempt / Log a contact attempt: <name> → Log outreach attempt (members pass)
- Log this call/text/email/meeting → Log a call / Log a text / Log an email / Log a visit
- Try again (button) → Retry
- Why / What needs to change / Why it is cancelled (note boxes) → Reason / Comments / Cancellation reason
- Sent through / Date sent → Submission method / Date submitted
- Plan's number → Plan reference; Approved for → Approved period; Decided → Decision date
- Waiting for the reviewer → Pending review
- Nobody (assignee) → Unassigned; Given to → Assigned to; Take it → Take
- Reviewer sentences: Approve the packet/closure → Approve; Return it for changes → Return
- Go home → Home; Choose … placeholder → Select
- Filter ops: is filled in → is not empty; is exactly → equals; is not → does not equal
- Make a copy → Clone; Customise → Customize; Change a field → Edit field
- Prefers → Preferred contact method; Where to find them → Location notes
- Last contacts → Recent contacts; Next tasks → Tasks; Lead Care Manager → Care manager
- (clinical pass) How / Type of note / Did the contact happen? / What happened / Who took part / The member took part → Contact method / Note type / Encounter status / Narrative / Participants / Member present
- (clinical pass) Minutes → Duration (minutes); Written by → Author; Start (time) → Start time; Staff member (supervision) → Supervisee
- (clinical pass) Waiting for co-signature / Waiting for approval / Waiting for review → Pending co-signature / Pending approval / Pending review
- (clinical pass) Returned for changes → Returned; Sent for review → Submitted for review; Review and sign → Sign note; Approve and co-sign → Co-sign
- (clinical pass) Area of need → Care domain; Actions (care plan) → Interventions; In the member’s own words → Member’s words; Who is responsible → Responsible party; How often → Frequency
- (clinical pass) Referred to → Organization; Sent (date) → Date sent; Basis for sharing → Sharing basis; Given (assessment date) → Date administered; Completed forms → Form responses
- (sign-in pass) Use face or fingerprint, and two-step where a passkey is meant → Passkey, for staff everywhere; Switch agency, SupportSync console and Member website in the account menu → one list, Go to
- (clinical pass) Amendment buttons: Add an amendment → Amend note; Start a form → Start form; Start a new version → Create new version; Go back to this version → Restore version
- (clinical pass) Empty states used: "No notes", "No tasks", "No care team members", "No unsigned notes" (no "yet", no advice)
- (clinical pass) Validation: "<Field label> is required." everywhere; "Choose X" / "Enter X" / "Say what" messages removed
- (clinical pass) Select placeholders: "Choose" → "Select"; filter placeholders "Any status" → "Status", "Any type" → "Note type"
- (docs pass) Plan form: Make a correction → Correct form; Record sending → Record submission; Record the plan’s confirmation → Record plan acknowledgment; Bring in the care plan → Import care plan goals; Send for review → Submit for review; Return for changes → Return; Clear the hold → Clear hold; Review or print → Preview or print; Open the final copy → Open final copy
- (docs pass) Plan form status: Final, not sent → Final; Sent, waiting for confirmation → Submitted; Plan confirmed receipt → Acknowledged; Replaced by a correction → Superseded; Still needed → Missing; Attested by a person → Attestations
- (docs pass) Plan form fields: Sent through → Submission method; When (sent) → Date submitted; When the plan confirmed → Acknowledgment date; Who signed → Signed by; Name as signed → Signer name; How it was signed → Signature method; Confirmation or reference shown when sending → Confirmation number
- (docs pass) Intake: Unclaimed → Unassigned (inbox view); I am backup → My backup; Waiting on information → Pending information; Person (column) → Name; Came from → Origin; Ask for information → Request information; Accept and open the case → Accept referral; Open the case → Open episode; Who is this person? → Link member; Create or choose the member → Link member
- (docs pass) Documents: file(s) → document(s) in UI text; Agency files → Agency documents; All files → All documents; Added by me → My documents; Attach a file already here / Attach to a record → Link existing document / Link to record; Trashed / Modified (columns) → Date deleted / Date modified; Move to the trash → Move to trash; Upload (button) → Upload document; Colour → Color
- (docs pass) E-sign: New signature request → Request signature; Cancel request → Void request; Read and sign → Review and sign; Waiting for my signature → To sign; Waiting on others → Pending others; Finish and send → Edit draft; Who signs → Signers; How it is signed → Settings; Where each person signs → Signature fields; Check for tampering → Verify integrity; What happened (e-sign events) → Audit trail; Send a reminder → Send reminder; Sign in person on this device → Sign in person; I explained it → Record explanation
- (calendar/visits/messaging pass) Open the chart → Open chart; Choose/Change the outcome → Set outcome / Change outcome; Start the visit / Join the visit → Start visit / Join visit; Send by text/email → Send text / Send email; Make a task → Create task; Write the note → Write note
- Tell the member … → Notify member; Choose a … (placeholder) → Select …; Nobody / Nobody yet → None / No <plural noun>; With (staff) → Staff; Where → Location; When → Date and time
- Waiting for approval → Pending approval; Remove the sensitive mark → Clear sensitive mark; Delete for good → Delete permanently; Take off the board → Remove from board
- Who the member is → Identity; Where the member is right now → Member location; Number to call if the visit drops → Callback number; Start-of-visit checks → Visit checks
- Everyone (filter) → All; Stopped attempts → Blocked attempts; What is allowed → Permissions; Who gets new conversations → Assignment rules
- (reports/crm/workforce/workflow/setup pass) Menus: Record types and fields → Object manager; Dropdown lists → Picklists; Audit trail (admin) → Audit log; Lead capture forms → Web-to-lead forms; Texting and email → SMS and email providers; Goal and action library → Goal and intervention library; Task settings → Task settings; Completed forms → Form responses; Files (documents area) → Documents; Sent → Sent documents; Posts → Marketing posts; Agency → Agency profile; Automation → Automation rules; Approval rules → Approval processes
- (pass) Reports: Make a copy → Clone; Only me → Private; Everything → All; Only mine → Created by me; No folder → Unfiled; Recently opened → Recent; Single number → Metric; Number of records / Number of different values / Total / Lowest / Highest → Record count / Unique count / Sum / Minimum / Maximum; Waiting for approval (release) → Pending approval; Declined → Denied; Out of date → Expired; Who can open it → Visibility; Send on a schedule → Schedule; How often → Frequency; Send to → Recipients; When (run history) → Date and time; Result → Status
- (pass) Setup: Retired / In use (picklist, queue, status) → Inactive / Active; Kind of rule → Category; What it is for → Description; Kind of record → Record type; Names (object) → Labels; Name shown / Kind (field) → Label / Type; Switch on / Switch off (field) → Activate / Deactivate; Invite a person → Invite user; People (tab) → Users; Reactivate → Activate; Staff type → Staff classification; Taken back / Take back → Recalled / Recall (approvals; Approved/Rejected kept: Salesforce standard); Sent for approval → Submitted for approval
- (pass) Workflow: Running cases → Active cases; Who does what → Responsibilities; Starting points → Start rules; Problems → Issues; Runs on → Record type; Whose (deadline) → Responsible party (Agency / Plan / State); Standing routine → Ongoing; Can repeat → Repeatable; Waiting for → Pending; Give to someone else → Reassign; Nobody yet → Unassigned; Ready-made rules → Starter rules; Messages waiting → Prepared messages; Held back / Ready to send → Held / Queued; Text message → SMS; Not confirmed with the plan → Not confirmed
- (pass) Member app tab (staff): Things the member was asked to do → To do; Ask the member something → New to-do; Take back access / Stop → Revoke access / Revoke; See what the member sees → Preview member app; Waiting for the member / Answered: check it / Checked → Pending member / Pending review / Verified
- (pass) Condition ops: is / is not / is more than / is at least / is at most / is filled in → equals / does not equal / is greater than / is greater than or equal to / is less than or equal to / is not empty
- (pass) Access-denied pages: title "Access denied" with the one-line reason, button "Home"
- (record types pass) Field labels: Prefers → Preferred contact method; Goes by → Preferred name; Lead care manager → Care manager; Best time to reach → Best time to contact; Order billed → Payer order; Starts/Ends → Effective date/End date (coverage) or Start date/End date; Sent through / Send this claim by / How it travels / How it was sent / How files travel → Submission method; Fingerprint / checksum → hash (SHA-256 hash, File hash, Signature hash); Why it was voided / cancelled / ended → Void reason / Cancellation reason / End reason; Decided → Decision date; Approved/Completed/Signed (timestamps) → Approval date / Completion date / Signed date; Sent by (claim) → Submitted by; Where the award says this → Source clause
- (record types pass) Members/care: Member owes → Member responsibility; Needs identified → Needs; Reason for referral → Referral reason; Came from → Origin; Referring person → Referring contact; Reason services ended → Closure reason; Counts toward billing → Billable; Why it does not count → Non-billable reason; Number or address used → Contact used; Method → Contact method; Units asked for → Units requested; Reason denied → Denial reason; Urgent request → Expedited
- (record types pass) Documents/e-sign: Starts/Ends → Start date and time / End date and time; Colour → Color; Licence → License; Who may fill it in → Completed by; What belongs here → Description; Replaced by → Superseded by; Where it came from → Source
- (record types pass) Dropdown labels: Waiting for approval/review/verification/information/co-signature/decision → Pending …; Waiting on member → Pending member; Left message → Left voicemail; Reached member → Reached; Taken back (consent) → Revoked; Text message (message channel) → SMS; Only me → Private; Someone picks them up / Take turns / Whoever has the fewest open → Manual / Round robin / Least busy; By hand on the payer's portal → Payer portal (manual); On the payer's website → Payer portal; Not confirmed yet → Not confirmed; Waiting to start → Queued; Sent, waiting for confirmation (plan form) → Submitted; (document send) → Sent; Receipt confirmed → Acknowledged
- (record types pass) Object descriptions are short noun phrases ("Payer bill", "Care plan goal"); sections: How to reach them → Contact details; What they need → Needs; Where they live → Address; Why → Reason; People (related) → Contacts; Referrals from/to them → Inbound/Outbound referrals
- (billing/eligibility/exchange pass) Take a payment / Record the payment → Take payment / Record payment; Open a payment page for $X → Create payment link; Text a link to pay → Text payment link; Keep a card on file → Add card on file; Set up a payment plan → Set up payment plan; Owes → Amount due; Member's share → Member responsibility; Superbill okText Open the superbill → Open superbill; Close the till → Close till; Count the till… → Close till
- Facility claim, hospital claim → Institutional claim (Billing type: Professional or Institutional); its values → Institutional details; the national terms stay as printed: Type of bill, Point of origin, Patient discharge status, Occurrence code, Value code, Revenue code
- Build claims / Prepare a batch → Create claims / Create batch; Check (scrub) / Check again → Scrub / Recheck; Ask the payer for status → Check claim status; Sent (claim/batch) → Submitted; File by → Filing deadline; Staff (charge/claim) → Rendering provider; Place → Place of service; Minutes → Duration (minutes); Kind → Type; Bring in a 999 or 277CA → Import acknowledgment; Batches and payer files → Batches; Claim rules → Claim settings
- Not billable on claim: Take off → Remove; Why? (kept in the history) → Reason; Note for the approver → Note to approver; Ask to write off → Request write-off; Send for approval → Submit for approval; Do not approve → Deny; Waiting for approval → Pending approval; Waiting for a match → Unmatched lines; To post → Unposted; Not matched to a deposit → Unreconciled; Undo (posting) → Reverse; Undo this match → Unmatch deposit
- Cannot be billed (verdict) → Blocked; Needs a fix → Hold; Accept with a reason → Override; Accepted by a person → Overridden; Clean → Passed; Not checked yet → Not scrubbed; Sure/Likely match → Exact/Probable match
- Any payer / Any status / Any program … → Payer / Status / Program (filter placeholders); Reload / Reload the list → Refresh; Next page → Next; Choose … / Chosen → Select … / selected; Clear the choice → Clear selection
- Phone or video → Telehealth; Most units a day/month → Maximum units per day/month; Billed charge → Charge amount; In force / Starts later → Current / Future; From / To (rate dates) → Effective from / Effective to; Where the contract says so → Contract clause; How minutes become units → Unit rule; Filing deadline (contract) → Timely filing limit
- Eligibility: Check coverage (tab/card/button) → Check eligibility; Check many members → Batch checks / Start batch; Read a pasted message → Parse message; Not active → Inactive; Could not be confirmed → Unconfirmed; By hand → Manual; Record a check made by hand → Record manual check
- Exchange: Receive a file / Send a file → Receive file / Send file; Make the file → Generate file; Leave this row out → Exclude row; Set a value by hand → Override value; Plan confirms → Plan acknowledges; Kind of file → File type; Plan that sent it → Health plan; Left blank → Blank
- (staff/funding/marketing second read) Staff: Counts until → Valid until; Completed (training) → Completion date; Checked → Date checked; Submitted (enrollment) → Date submitted; Required for access / Required before member access → Blocks access / Blocks member access; Approve blocking / Remove blocking → Approve access block / Remove access block; Still needed → Missing; Open file → Open certificate; Certificate file → Certificate; Waiting for verification → Pending verification; Pending decision → Pending; Declined (time off) → Denied; To decide → Pending requests; Time off requests to decide → Pending time off requests; Leaving / Former (employment status) → Offboarding / Inactive; Sent for approval (hours) → Submitted; Not accepted / Corrected by a newer entry → Rejected / Superseded; Hours log (link) → Supervision hours; Assign lead care manager → Assign care manager; Reassign → Reassign care manager; Anchor date / Steps (checklist) → Start date / Items; Kind (checklist, asset, consent) → Type; Days a pending certificate keeps access open → Grace period for pending certificates (days); Block both → Block scheduling and signing; Person (compliance CSV) → Staff member
- (staff/funding/marketing second read) Funding: Ahead of time / Behind time → Overspending / Underspending; Deliverables due next → Upcoming deliverables; No longer applies (flag) → Cleared; Sent to the funder / Being prepared → Submitted / In progress; Typed by a person / A saved report / Imported from a file → Manual / Report / Import; Import file → Import spending; Assigned to (document) → Owner; Mark declined → Decline; Finished (filter) → Closed; Raised → Raised date
- (staff/funding/marketing second read) Marketing: Planned date → Scheduled date; Request number (column) → Subject; Changes needed / Decided by and reason → Comments / Reason; Copy as new post → Clone post; Returned for changes (history) → Returned; Choose file → Select file; Image description → Image alt text; Image has no description → Image has no alt text
- (staff/funding/marketing second read) Server messages: "X needs the Y permission" → "You need the Y permission to X"; "Someone else has to …" → "You can’t … your own …. Another staff member must …."; "Say / Write / Give / Choose / Enter …" → "<Field label> is required."; "Workforce" (in a billing message) → "Staff"; sent for approval / waiting for → submitted for approval / pending
- (care plan as a document, 2026-12-23) From the pictures the owner approved: Interventions (care plan) → Actions; Member’s words → In my own words, on the plan’s page.
- (messaging/migration read by a second reader, 2026-12-24) Messaging: Waiting for reply → Waiting for their reply; Who gets it (broadcast) → Filters; steps Recipients, Message, Review; Agreement to texts → Text consent, written agreement → written consent; Practice mode → Not connected; Goes to (assignment rule) → Action; Message figures → Messaging metrics; Conversations escalated → Overdue conversations; Without hours → If no hours are set.
- (messaging/migration read by a second reader, 2026-12-24) Migration: stages Planning, Inventory, Mapping, Trial run, Reconciliation, Sign-off, Cutover; Uncertain identity → Possible duplicate; Attachment without owner → Unlinked attachment; Inaccessible record → Member not found; Mark as needed → Mark as required; Values not matched → Unmatched values; Records are kept for → Retention period; Daily jobs → Workflow tests; Changed in prior system → Last modified in prior system.
- (messaging/migration read by a second reader, 2026-12-24) Member website settings: Names of sections → Section names; Sections left out for a program → Hidden sections by program; Kinds of note not shown → Hidden note types; Days after signing before a note is shown → Delay after signing; Days a device is remembered → Remember device (days).
- (comprehensive assessment, 2026-12-27) How often to contact them: the health plan’s contact tier, chosen by staff from suggested reasons (Tier 1 High, 2 Moderate, 3 Low acuity). A topic and its parts are named so that a new staff member knows what they ask: Check their details, not Check what we know; Care wishes, not Serious illness. “Save and finish later” leaves an open assessment. Topic: a part of the assessment. Needs help with: needs named by the answers. Clinician: the licensed person who signs the assessment last.
- (Members redo, 2026-12-28) Medication record / Medications on a member → Medicines; Referrals (sent) → Referrals out; Immunization (on a member) → Vaccine; Contact attempt → Contact; Book appointment / New appointment → Book visit / New visit, as on Home; Pending review, Pending co-signature on a member's page → Waiting for <the person's name>, because the next question is always who. One sentence of help per place is kept on purpose, behind the round help button.
