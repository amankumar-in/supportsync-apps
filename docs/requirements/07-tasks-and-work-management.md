# 07 Tasks and work management

## What this module is

This module is the place where every piece of work in SupportSync is written down, given to a person, given a due date and followed until it is done. A **task** is one unit of work ("call the member back", "upload the care plan to the plan's portal", "fix the address on this claim"). The module has two halves that share one Task record.

The first half is a general work manager at the level of Asana, with the speed of Linear and the workflow control of Jira. It has subtasks, dependencies (one task waits for another), repeating tasks, list, board, calendar and timeline views, a personal "My Tasks" page, a notification inbox, projects, templates, custom fields, automation rules, comments and keyboard shortcuts. An agency uses it for any work, including work that has nothing to do with a member, such as onboarding a new employee.

The second half is the care-specific engine. Medi-Cal (California's Medicaid program) and each managed care plan (a health plan that the state pays to run Medi-Cal benefits, for example CenCal Health) set deadlines for programs such as ECM (Enhanced Care Management, a Medi-Cal benefit that pays for a care manager for members with complex needs). SupportSync stores each deadline as data called a **clock definition**: what starts it, how long it runs, in which unit, and where the number comes from (law or DHCS policy, a plan document, an agency setting, or "not confirmed"). DHCS is the California Department of Health Care Services, the state Medicaid agency. A running clock on one case is a **clock instance**. Clocks create tasks, and tasks that run late **escalate**: first to a named backup person, then to a supervisor. A **business-day calendar** skips weekends and the agency's holidays when a deadline is counted in business days.

Three more ideas complete the care engine. A **hold** stops one packet of paperwork (the set of plan forms for one submission) or one billing line when a fact or a rule is missing; it never stops care, notes, outreach or other work. A **member to-do** is a staff task handed to the member (sign, confirm, reply to an invitation, upload, answer, review); what the member sends back is labeled "member-reported" until a named staff member verifies it, and every to-do can also be completed by staff together with the member. **My Work** is each staff member's home page, and the **supervisor dashboard** shows counts of work at risk across a team.

Everything here is configurable per agency: task types, statuses, fields, labels, templates, rules, escalation times, holiday lists and dashboard layouts. A small set of safety rules is locked and cannot be configured away: software never signs for a person, an unconfirmed deadline is never shown as a rule, a hold never blocks care, notifications outside the app never carry a member's name or health details, and agencies never see each other's work.

## Walk-through

All people and cases below are fictional.

```
 recorded event            clock definition (data)             task
+------------------+     +---------------------------+     +----------------------+
| authorization    | --> | "Assessment due"          | --> | owner + backup       |
| decision entered |     | 30 calendar days, PLAN    |     | due date + label     |
| by a named user  |     | source text + edition     |     | plain-words source   |
+------------------+     +---------------------------+     +----------+-----------+
                                                                      |
                 done with evidence <---- worked on time? ---- yes ---+
                                                |
                                                no
                                                v
                              +-----------+   +-----------+   +--------------+
                              | owner     |-->| backup    |-->| supervisor   |
                              | reminded  |   | notified  |   | reassign /   |
                              +-----------+   +-----------+   | extend /     |
                                                              | complete     |
                                                              +--------------+
```

### A. A deadline task, from clock to completion

1. ZZTEST Maria Lopez, a care manager, records that the plan approved ECM services for the fictional member ZZTEST Daniel Reyes. She enters the decision date from the plan's record.
2. The product finds the clock definitions for this plan and program that are triggered by "service authorization decision recorded". It starts two clock instances on the Episode (the record of one member's stay in one program): "Assessment due" (30 days, labeled Plan) and "Care plan due" (60 days, labeled Plan).
3. For each clock the product creates a Task with ZZTEST Maria Lopez as owner and ZZTEST Tom Becker as backup. Each task shows its due date, the label "Plan", and one sentence in plain words saying which plan document the deadline comes from and which edition.
4. A third clock for this plan has a length that nobody has confirmed. The product still creates a reminder task, but it shows "deadline unverified" instead of a due-date rule, and uses the agency's own reminder setting.
5. Next morning ZZTEST Maria Lopez opens My Work on her phone. It lists tasks due today, overdue tasks, clocks at risk, members with no contact this month, consents expiring, authorizations ending and member responses waiting to be verified. Names show as initials because she has privacy mode on.
6. She presses the quick-add shortcut and types "Ask housing office for the intake packet", links it to the member's Episode, sets a due date and adds a subtask for a colleague. The task appears in My Tasks, on the Episode and on the team board.
7. She goes on leave without finishing the assessment task. Her out-of-office status shows on her avatar.
8. The task passes its due date. After the agency's configured wait, the product notifies the backup, ZZTEST Tom Becker. The email says "You have 1 escalated task" and nothing about the member. The link opens the task only after the product checks again that he may see this case.
9. ZZTEST Tom Becker opens the task. He sees the full history, the linked Episode and the notes, so he can work the case without the owner's inbox or memory.
10. He is also away. After the second configured wait the product notifies the supervisor, ZZTEST Priya Nair, and records each escalation step on the task.
11. ZZTEST Priya Nair opens the supervisor dashboard. Tiles show counts only: assessments due, care plans due, holds, items awaiting approval. She opens "assessments due" and sees only the cases she is permitted to see.
12. She reassigns the task to ZZTEST Tom Becker for next week and extends the task's working date. The product refuses the extension until she types a reason. The clock's own deadline does not move; the task now shows both dates.
13. While the assessment is prepared, the product finds that the member's age is not verified, so it cannot choose between the adult and the child form. It puts that one form packet on hold with the exact reason and creates a task for a named person. Notes, outreach and every other task on the case continue as normal.
14. A staff member verifies the date of birth and clears the hold. The product records who cleared it and when.
15. ZZTEST Tom Becker completes the assessment task and attaches the upload confirmation as evidence. The task shows who completed it, when, and a link to the evidence. The clock instance is marked met.

### B. A member to-do

1. ZZTEST Maria Lopez needs a copy of the member's lease. On her staff task she chooses "Ask the member" and picks the to-do type "upload" and a title from the approved catalog.
2. The product creates a member to-do linked to her staff task. The member's phone shows "You have 1 item to review." with no title and no type.
3. ZZTEST Daniel Reyes opens the app, takes a photo and submits it. The staff task now shows the response labeled "Member reported - not verified", and the product creates a verification task for staff.
4. ZZTEST Maria Lopez checks the photo. It is the wrong document, so she returns the to-do. The product refuses the return until she gives a reason; the member then sees the reason in plain words.
5. The member presses "Call me instead". The product creates one staff follow-up at once with the reason "member asked for a call instead".
6. ZZTEST Maria Lopez meets the member in person, collects the lease and completes the to-do with him. She records how it was done (in person) and who was present.
7. A different to-do for the same member passes its due date with no answer. The product creates exactly one staff follow-up with the reason "overdue". It does not record a decline and does not close anything.

### C. A team project from a template

1. ZZTEST Priya Nair opens the member's Episode and launches the workflow checklist "New ECM enrollment".
2. The product creates all tasks of the checklist with due dates counted from the enrollment date, and assigns each to the role named in the template (care manager, supervisor, billing).
3. She opens the same work as a board grouped by status, then as a timeline, and draws a dependency between two tasks.
4. A rule set up by the agency admin moves any task to the "Waiting" section when its status changes to waiting, and adds the supervisor as a follower when a task is overdue. The rule's run history shows each run.
5. At the end of the week she posts a project status update "on track"; project members get it in their inbox.

## Requirements

Benchmarks for this module: Asana (primary: views, rules, My Tasks, inbox, portfolios, workload), Linear (speed, keyboard, triage, cycles) and Jira (workflow states, permissions, structured search). Benchmark item IDs (TSK-nnn) come from digest 10 section 3. "Care task" below means a task linked to a Member, Episode, Referral, Authorization or Claim.

### Task record and basics

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-001 | A user can create a task by pressing Enter on a row in any task list; the new row appears directly below with the cursor in its title. | Asana: TSK-001 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-002 | A user can open quick-add from any screen with a global shortcut and from the global "+" button; quick-add prefills a link to the record that is open on screen (for example the Member or Episode). | Asana: TSK-002 | CM-080; digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-003 | A Task stores a title, a rich-text description, one owner, a backup, a due date, a due time, a start date, a priority, a status, tags, and the project and section it sits in. | Asana: TSK-003 | CM-080; step 8.10 | SupportSync design | Not assessed |
| TASK-004 | A Task stores its type, its case link and its source. The source is one of: rule, person, note, form hold, member action; the product sets it and a user cannot edit it. | Asana: TSK-003 | CM-080 | SupportSync design | Not assessed |
| TASK-005 | Every task status belongs to exactly one of five fixed categories: open, in progress, waiting, done, cancelled. The product refuses to cancel a task without a typed reason and shows the reason on the task. | Jira: TSK-076 | CM-080 | SupportSync design | Not assessed |
| TASK-006 | A user can link a task to one or more records (Member, Episode, Referral, Claim, Authorization, document and other record types), and each linked record shows the task in its Tasks panel. | Asana: TSK-004 | CM-080; digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-007 | An agency admin can create task types (for example outreach call, document request, authorization follow-up), each with its own fields, icon and color. | Asana: TSK-005; Benchmark EHR: to-do categories | digest 10 §3; digest 06 §1.14 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-008 | An agency admin can set, per task type, whether a task of that type must be linked to a member; when it must, the product refuses to save the task without the link. | Benchmark EHR: to-do configuration | digest 06 §1.14 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-009 | The description editor supports headings, lists, checklists, links, code, tables, images and @mentions of people, tasks and records. An @mention of a record shows its name only to readers permitted to see that record. | Asana: TSK-006 | digest 10 §3; PL-141 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-010 | A task has one owner. A user can add followers, who receive updates on the task; a follower without permission to see the linked record receives no content from it. | Asana: TSK-007 | digest 10 §3; CM-080 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-011 | A user can assign copies of one task to many people at once; each person gets their own task that completes separately. | Asana: TSK-008 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-012 | A user can assign a task to a team or queue; every member of the team sees it, and any member can claim it and becomes the owner. | Asana: TSK-009; Benchmark EHR: to-do groups | digest 10 §3; digest 06 §1.14 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-013 | A user can mark a task complete with a checkbox, and the product shows Undo for a short time after completion. | Asana: TSK-010 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-014 | A completed task shows who completed it, when, and a link to the evidence. For a task type marked "evidence required", the product refuses completion until evidence (a record, document or note) is linked. | None (internal control) | CM-080; digest 01 §5.1 (screen CM-S15) | SupportSync design | Not assessed |
| TASK-015 | The product re-checks permission every time a task is opened. If the user may not see the linked record (for example a mis-assigned task), the product refuses to open it, shows a plain message and records the refusal. | None (internal control) | CM-080; PL-141 | SupportSync design | Not assessed |
| TASK-016 | The product refuses to assign a care task to a person who has no permission for the linked record, and says why. | None (internal control) | CM-080 | SupportSync design | Not assessed |
| TASK-017 | A user can mark a task as a milestone, or as an approval with the outcomes approve, request changes and reject. | Asana: TSK-011 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-018 | An approval given on a task never counts as a signature on any form and never ticks an attestation box; the task approval screen says so. | None (internal control) | CM-102; CM-R52; digest 01 §1.7 rule 1 | SupportSync design | Not assessed |
| TASK-019 | A user can duplicate a task and choose which parts to copy: subtasks, attachments, assignee, dates. | Asana: TSK-012 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-020 | A user can convert a task to a subtask, a subtask to a task, and a task to a project. | Asana: TSK-013 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-021 | A user can merge duplicate tasks; the surviving task keeps the comments, attachments and history of both, and the merge is recorded. | Asana: TSK-014 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-022 | A user can move a task between projects, and one task can sit in several projects at once and stays one task. | Asana: TSK-015 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-023 | A user can delete a task that is not a care task; it moves to trash and can be restored for 30 days. | Asana: TSK-016 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-024 | The product does not let anyone delete a care task or a task created by a clock, a hold or a member action; such a task can only be cancelled with a reason and stays readable. | None (internal control) | CM-080; digest 01 §1.7 rule 7; digest 01 §6.4 (retention not decided) | SupportSync design | Not assessed |
| TASK-025 | Every task has a short unique ID and a "copy link" action. | Asana: TSK-017; Linear: TSK-017 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-026 | A user can print a single task or a task list; the printout contains only what that user is permitted to see. | Asana: TSK-018 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-027 | An agency admin can switch on "store completed tasks in the member's documents", which files a read-only copy of each completed care task with the member's documents (module 09). | Benchmark EHR: to-do configuration | digest 06 §1.14 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-028 | An agency admin can maintain a list of standard task subjects (for example "missing service code", "schedule the member") that users pick from when creating a task. | Benchmark EHR: to-do subjects | digest 06 §1.14 | Owner direction 20 Dec 2026 | Not assessed |

### Subtasks, dependencies and recurrence

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-029 | A user can add subtasks to at least 5 levels deep; each subtask has its own owner and due date. | Asana: TSK-019 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-030 | A parent task shows subtask progress (for example 3/5), and a user can reorder subtasks by dragging. | Asana: TSK-020..021 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-031 | A user can mark a task as blocked by, or blocking, another task. A blocked task shows an indicator, and completing the blocker notifies the owner of the blocked task. | Asana: TSK-022..023 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-032 | When a user moves a blocker's date, the product offers to shift dependent dates with three choices: keep the gap, use up the gap, or do not shift. | Asana: TSK-024 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-033 | The product never shifts a due date that comes from a clock because a dependency moved; it leaves the clock date in place and tells the user why. | None (internal control) | CM-081; CM-R105 | SupportSync design | Not assessed |
| TASK-034 | A "blocked" indicator is information only: it never prevents a user from writing a note, logging an outreach attempt or completing other tasks on the same case. | None (internal control) | CM-084; digest 01 §1.7 rule 10 | SupportSync design | Not assessed |
| TASK-035 | A user can link tasks as "related" or "duplicate of". | Jira: TSK-025 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-036 | A user can make a task repeat: daily, weekly on chosen days, monthly, yearly, a set number of days after completion, or a custom pattern. | Asana: TSK-026 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-037 | Completing a repeating task creates the next occurrence with the same fields, owner and backup. | Asana: TSK-027 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-038 | A repeating task has an option to move an occurrence that falls on a weekend or agency holiday to the next business day, using the agency's business-day calendar. | Asana: TSK-026 | CM-082 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-039 | A task can have a start date and a due date; the range shows as a bar in calendar and timeline views. | Asana: TSK-028 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |

### Views

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-040 | A list view shows tasks in sections with collapsible groups, and a user can edit every column in place. | Asana: TSK-029 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-041 | A user can add, rename, reorder, collapse and delete sections. | Asana: TSK-043 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-042 | A board view shows columns by section or by any single-choice field; a user can drag cards between and within columns, and choose which fields and cover image each card shows. | Asana: TSK-030, TSK-044 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-043 | An agency admin or project admin can set a work-in-progress limit per board column; the column shows a warning when the limit is exceeded. | Jira: TSK-045 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-044 | A calendar view shows tasks on their dates; a user can drag a task to another day and drag an edge to change the date range. The calendar view is available on tablet and desktop. | Asana: TSK-031 | digest 10 §3; digest 01 §5.1 (screen CM-S15) | Owner direction 20 Dec 2026 | Not assessed |
| TASK-045 | A timeline (Gantt) view shows bars, a today marker and zoom levels; a user can draw a dependency by dragging from one bar to another. | Asana: TSK-032 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-046 | A table view works like a spreadsheet, with a frozen first column and fill-down. | Asana: TSK-033 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-047 | Each project has a dashboard tab with charts over its tasks, and a files tab that gathers every attachment in the project. | Asana: TSK-034..035 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-048 | A user can group tasks by any field and sub-group by a second field, and sort by due date, priority, assignee, created, updated, alphabetical, any custom field or manual order. | Asana: TSK-036..037 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-049 | A user can filter by any field with AND and OR, and use quick filters for "just my tasks", "due this week" and "incomplete". | Asana: TSK-038 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-050 | A user can show, hide, reorder and resize columns. | Asana: TSK-039 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-051 | A user can save a view with its filters, grouping, sorting and layout; a project admin can set a default view for everyone. | Asana: TSK-040 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-052 | A user can select many rows with Shift-click or Ctrl/Cmd-click and act on all of them (assign, set date, move, set a field, complete, delete), and can drag several selected tasks at once. | Asana: TSK-041..042 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-053 | In a bulk action the product applies each locked rule per task: it skips tasks the user may not change, tasks that need evidence to complete and care tasks that cannot be deleted, and reports how many were skipped and why. | None (internal control) | CM-080; digest 01 §5.1 (screen CM-S02) | SupportSync design | Not assessed |
| TASK-054 | Every task view can show the deadline label and the deadline source as columns, and can filter and group by them. | None (internal control) | CM-081; digest 01 §5.1 (screen CM-S15) | SupportSync design | Not assessed |

### My Tasks, inbox and triage

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-055 | My Tasks lists everything assigned to the signed-in user across all projects and cases, in list, board and calendar views. | Asana: TSK-046 | digest 10 §3; CM-100 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-056 | My Tasks has personal sections (for example Today, Upcoming, Later) and personal rules that move tasks between them by due date. | Asana: TSK-047 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-057 | The inbox lists notifications of assignments, mentions, comments, completions, escalations and project status updates. | Asana: TSK-048 | digest 10 §3; CM-083 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-058 | In the inbox a user can archive one or all, mark unread, bookmark, snooze, follow or unfollow, and reply inline. | Asana: TSK-049 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-059 | A user can filter the inbox by unread, assigned to me, @mentioned, person and project. | Asana: TSK-050 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-060 | The inbox offers a summary that condenses a chosen period's activity into a short digest. The summary covers only items the user may see, and a plain list is shown instead when AI features are switched off. | Asana: TSK-051 | digest 10 §3; digest 01 §1.7 rule 31 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-061 | A team has a triage queue that receives new requests; a triage user can accept, assign, snooze, mark as duplicate or decline with a reason. | Linear: TSK-052 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-062 | A user can set notification preferences per channel (in-app, email, push, text message) and per event type. | Asana: TSK-053; Benchmark EHR: per-user email notification by event | digest 10 §3; digest 06 §1.14 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-063 | A user cannot switch off every channel for escalation notices; at least the in-app channel stays on. | None (internal control) | CM-083 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-064 | A user can set a do-not-disturb schedule and an out-of-office status; both hold back notifications and show on the user's avatar. | Asana: TSK-054 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-065 | While an owner is out of office, new care tasks assigned to that owner also notify the backup at once, and the assigner sees the out-of-office status before saving. | None (internal control) | CM-083; step 8.2 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-066 | A user can receive a daily email digest of tasks due and overdue. | Asana: TSK-055 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-067 | Every staff notification sent outside the app (push, email, text message) carries no member name and no case detail; it uses count wording such as "You have 1 task due today". This applies to the daily digest and to escalation notices. | None (internal control) | PL-141; CM-083; digest 01 §1.7 rule 19 | SupportSync design | Not assessed |
| TASK-068 | Opening a link from a notification re-checks the user's permission before anything is shown. | None (internal control) | PL-141; CM-080 | SupportSync design | Not assessed |

### Projects, templates and portfolios

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-069 | A project has a name, owner, members, description, status, dates and a privacy setting (open to the agency, private to members, or comment-only). | Asana: TSK-056 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-070 | A project has four roles: admin, editor, commenter and viewer. A project role never gives access to a member's record that the user's agency role does not allow. | Asana: TSK-057 | digest 10 §3; digest 01 §1.7 rule 13 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-071 | A project overview shows the brief, key resources, milestones, members and their roles. | Asana: TSK-058 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-072 | A project owner can post a status update (on track, at risk, off track, on hold, complete) with text and highlights; project members are notified. | Asana: TSK-059 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-073 | A user can create a project from a project template that carries sections, tasks, due dates relative to a start date, assignee roles and rules. | Asana: TSK-060 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-074 | A user can create a task from a task template with a preset description, subtasks, fields and relative dates. | Asana: TSK-061; Benchmark EHR: to-do templates | digest 10 §3; digest 06 §1.14 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-075 | A user can launch a workflow checklist from a record (for example "New ECM enrollment" from an Episode); the product creates all its tasks with relative dates, each with an owner and a backup. | Asana: TSK-062 | digest 10 §3; CM-080; digest 01 §5.1 (screen CM-S25) | Owner direction 20 Dec 2026 | Not assessed |
| TASK-076 | An agency admin can edit workflow checklists and care task templates in program settings without a code change; a change applies to checklists launched after it and is recorded. | Asana: TSK-060..062 | digest 01 §5.1 (screen CM-S25); CM-120 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-077 | A portfolio lists many projects with status, progress, owner, dates and custom fields. | Asana: TSK-063 | digest 10 §3 | Owner direction 20 Dec 2026 | Removed from scope 2026-12-22 |
| TASK-078 | A workload view shows each person's assigned effort per day or week against their capacity; a user with permission can drag a task to another person to reassign it. | Asana: TSK-064 | digest 10 §3; digest 01 §5.1 (screen CM-S19) | Owner direction 20 Dec 2026 | Not assessed |
| TASK-079 | A user can create goals, link projects to a goal, and see progress roll up to the goal. | Asana: TSK-065 | digest 10 §3 | Owner direction 20 Dec 2026 | Removed from scope 2026-12-22 |
| TASK-080 | A team can group work into fixed periods (cycles or sprints); unfinished items carry over to the next period. | Linear: TSK-066 | digest 10 §3 | Owner direction 20 Dec 2026 | Removed from scope 2026-12-22 |
| TASK-081 | A project admin can archive a project; an archived project is read-only and still found by search. | Asana: TSK-067 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-082 | A user with export permission can export a project to CSV, JSON and PDF; the export contains only what the user may see and is recorded in the audit history. | Asana: TSK-068 | digest 10 §3; digest 01 §1.7 rule 14 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-083 | A user can import tasks from a CSV file with column mapping; the product shows a preview, refuses rows that point to records the user may not see, and reports each refused row. | Asana: TSK-068 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |

### Custom fields, forms, rules and workflow states

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-084 | An agency admin can add custom fields of these kinds: single-choice, multi-choice, text, number, date, people and checkbox. | Asana: TSK-069 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-085 | An agency admin can add calculated fields: formula, automatic ID and time tracking. | Asana: TSK-069 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-086 | Custom fields live in a shared library for the agency and can be reused across projects and task types. | Asana: TSK-070 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-087 | A user can build an intake form that creates tasks, with field mapping and branching questions. An internal form requires sign-in; a public form creates the task in a triage queue and never shows existing data to the person filling it in. | Asana: TSK-071 | digest 10 §3; digest 01 §1.7 rule 13 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-088 | An agency admin can create rules made of a trigger, a condition and actions. Triggers: task added, field changed, due date approaching, overdue, completed, comment added. | Asana: TSK-072 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-089 | Rule actions include: assign, set a field, move to a section, add to a project, add subtasks, add a comment, add a follower, set the due date, send a message, create an approval and call an integration. | Asana: TSK-073 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-090 | A rule can have branches and several triggers, and a run history lists every run with success or failure and the reason for a failure. | Asana: TSK-074 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-091 | A user can run a rule on the selected task with a manual rule button. | Asana: TSK-075 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-092 | No rule action can sign a document, tick an attestation, mark a member response as verified, clear a hold, release a claim, send anything to a plan, or change a due date that comes from a clock labeled law or plan. The rule editor does not offer these actions. | None (internal control) | digest 01 §1.7 rules 1, 30 and 31; CM-084; CM-R81; CM-R105 | SupportSync design | Not assessed |
| TASK-093 | A rule that sends a message to a member goes through the same consent, quiet-hours and wording checks as any other member message (module 10); a blocked send is recorded with the reason. | None (internal control) | digest 01 §1.7 rule 35; MB-037 | SupportSync design | Not assessed |
| TASK-094 | An agency admin can configure workflow states per team; each state maps to one category (backlog, not started, started, completed, cancelled) and the admin sets which transitions are allowed. | Jira: TSK-076; Linear: TSK-076; Benchmark EHR: to-do status mapping | digest 10 §3; digest 06 §1.14; CM-080 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-095 | A transition can require a field to be filled or a role to perform it; the product refuses the transition otherwise and names what is missing. | Jira: TSK-077 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-096 | A task can carry a service-level timer that shows time remaining and a breached state. A service-level timer is always labeled as an agency target and is never shown as a law or plan deadline. | Jira: TSK-078 | digest 10 §3; CM-081; CM-R105 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-097 | A user can track time on a task: estimated and actual time, a start and stop timer, and manual entry. | Asana: TSK-079 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-098 | Time tracked on a task is never copied into a note or a Charge as the duration of a service. | None (internal control) | CM-R68 | SupportSync design | Not assessed |
| TASK-099 | An agency admin can set rules that close or archive stale or completed tasks automatically. These rules never close a task created by a clock, a hold or a member action. | Asana: TSK-080; Linear: TSK-080 | digest 10 §3; CM-084 | Owner direction 20 Dec 2026 | Not assessed |

### Collaboration

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-100 | Comments support rich text, @mentions, emoji reactions and attachments. An author can edit or delete their own comment; an edited comment shows an "edited" marker. | Asana: TSK-081 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-101 | An agency admin can set whether a user may delete tasks and comments created by other users; the default is no. | Benchmark EHR: to-do configuration | digest 06 §1.14 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-102 | A user can pin a comment to the top of a task, and can like a task or a comment. | Asana: TSK-082 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-103 | A task's activity log shows every field change, assignment, escalation and status change with the user and the time; nobody can edit or remove entries. | Asana: TSK-083 | digest 10 §3; CM-080 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-104 | A user can attach files from the device, by drag and drop, by pasting an image, or by linking an existing item from Documents (module 09). | Asana: TSK-084 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-105 | A user can mark up an image or PDF attached to a task; each mark creates a feedback subtask pinned to that place. | Asana: TSK-085 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-106 | An email sent to a project's address creates a task in that project, and a reply to a notification email adds a comment. Only senders who are users of that agency are accepted; other mail is held for triage. | Asana: TSK-086 | digest 10 §3; digest 01 §1.7 rule 14 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-107 | A user can share a read-only link to a project or view. Opening the link requires sign-in to the same agency, and each viewer sees only what their own permissions allow. | Asana: TSK-087 | digest 10 §3; digest 01 §1.7 rules 13 and 14 | Owner direction 20 Dec 2026 | Not assessed |

### Keyboard, search, mobile and screen states

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-108 | Keyboard: Tab+Q or Q opens quick-add; Enter creates a task below; Ctrl/Cmd+Enter completes; Tab+M assigns to me; Tab+D sets the due date. | Asana: TSK-088 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-109 | Ctrl/Cmd+K opens a command menu that performs any task action by name. | Linear: TSK-089 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-110 | On a focused task, single-key shortcuts for assignee, status, priority and label each open a searchable picker. | Linear: TSK-090 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-111 | J and K or the arrow keys move between tasks; Space opens a quick look; Esc closes the detail pane. | Linear: TSK-091 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-112 | Ctrl/Cmd+Up or Down moves a task; Ctrl/Cmd+Shift+Up or Down moves it between sections. | Asana: TSK-092 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-113 | Ctrl/Cmd+A selects all; X toggles selection; Ctrl/Cmd+Z undoes the last action; Ctrl/Cmd+/ shows the shortcut list. | Asana: TSK-093..094 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-114 | Advanced search filters by assignee, project, field, date, completion, attachment and text, and a search can be saved as a report. | Asana: TSK-095 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-115 | Power users can search with a structured query language that has field operators, AND, OR and ORDER BY. | Jira: TSK-096 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-116 | Search results, counts and suggestions never include or hint at tasks linked to records the user may not see, including sensitive episodes. | None (internal control) | digest 01 §1.7 rules 13 and 15 | SupportSync design | Not assessed |
| TASK-117 | On a phone a user can swipe to complete, quick-add a task and receive push notifications. | Asana: TSK-097 | digest 10 §3; digest 01 §5.1 (screen CM-S01) | Owner direction 20 Dec 2026 | Not assessed |
| TASK-118 | On a phone a user can create and edit tasks offline and they sync when the connection returns. Configurable per agency; what care data may sit on a device offline is not decided, so offline is off for care tasks until it is. | Asana: TSK-097 | digest 10 §3; digest 01 §6.1 (A-Q24) | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-119 | An empty project shows template suggestions. | Asana: TSK-098 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-120 | A link to a deleted, private or missing task shows a clear message. For a task the user may not see, the message does not reveal the task's title, member or whether it exists. | Asana: TSK-099 | digest 10 §3; CM-080 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-121 | When two users edit the same task at the same time, both sets of changes merge live with no lost data, and avatars show who is viewing. | Asana: TSK-100 | digest 10 §3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-122 | Every drag action in this module (reorder, move between columns, reschedule, draw a dependency) has a keyboard or menu alternative, and every task screen meets WCAG 2.1 AA (the web accessibility standard, level AA). | None (internal control) | digest 01 §1.7 rule 34 | SupportSync design | Not assessed |
| TASK-123 | Every task screen works on phone, tablet and desktop. Configurable; the research lists program settings as read-only on a phone, not confirmed against the "nothing desktop-only" rule. | None (internal control) | digest 01 §1.7 rule 34; digest 01 §5.1 (screens CM-S15, CM-S25) | Unconfirmed: needs contract or counsel | Not assessed |

### Clock definitions and clock instances

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-124 | An agency admin (or the vendor's configuration team) can create a clock definition with: name, trigger event, length, unit, label, source text, edition of the source, and the plan and program it applies to. | Jira: TSK-078 | CM-081; step 8.11; digest 01 §4.1 | SupportSync design | Not assessed |
| TASK-125 | The unit of a clock is one of: calendar days, business days, working days, hours. | None (internal control) | CM-081 | SupportSync design | Not assessed |
| TASK-126 | The label of a clock is one of four values shown in plain words: law or DHCS policy, plan document, agency setting, not confirmed. Every clock and every required step carries a label and a source. | None (internal control) | CM-081; CM-R105; step 8.11 | SupportSync design | Not assessed |
| TASK-127 | Clock definitions are versioned: a change creates a new version with who changed it and when, and a clock instance that is already running keeps the version it started with. | None (internal control) | CM-081; digest 01 §4.1 | SupportSync design | Not assessed |
| TASK-128 | A clock instance starts only when its trigger event is recorded by a named user or received in a plan record; the product never starts, meets or stops a clock from an inferred status. | None (internal control) | CM-081; digest 01 §1.7 rule 7; CM-R34 | SupportSync design | Not assessed |
| TASK-129 | A clock instance stores the definition version, the start, the due date and time, and a state. States are at least: running, at risk, met, missed, stopped. | Jira: TSK-078 | CM-081; digest 01 §4.1 | SupportSync design | Not assessed |
| TASK-130 | A task created by a clock shows the due date, the label, and one plain-words sentence naming the source and its edition. | None (internal control) | CM-081; digest 01 §5.1 (screen CM-S15) | SupportSync design | Not assessed |
| TASK-131 | When a clock's length is labeled not confirmed, its task shows "deadline unverified", is never shown or counted as a missed legal or plan deadline, and is reminded using the agency's own reminder setting. | None (internal control) | CM-081; CM-R105 | SupportSync design | Not assessed |
| TASK-132 | When two unconfirmed clock definitions conflict for the same step, the product activates neither as a deadline; it shows both candidate values with their sources and creates a task for the agency admin to get the value confirmed. | None (internal control) | CM-081 | SupportSync design | Not assessed |
| TASK-133 | When no clock definition exists for a step, the product shows "not yet researched" and invents no deadline. | None (internal control) | digest 01 §1.7 rule 2; CM-R105 | SupportSync design | Not assessed |
| TASK-134 | An authorized person can change a clock's label from not confirmed to law, plan or agency setting only by recording the source document, its edition and the date; the change is in the audit history with the person's name. | None (internal control) | CM-081; CM-R105; digest 01 §1.7 rule 7 | SupportSync design | Not assessed |
| TASK-135 | Program settings mark each clock as either an agency setting (editable by the agency admin) or a locked rule with its source (not editable by the agency). | None (internal control) | digest 01 §5.1 (screen CM-S25); CM-081 | SupportSync design | Not assessed |
| TASK-136 | Each clock definition has a warning lead time; when the remaining time falls below it the instance becomes "at risk" and appears in My Work and on the supervisor dashboard. | Jira: TSK-078 | CM-081; CM-100; CM-R30; step 8.12 | SupportSync design | Not assessed |
| TASK-137 | An Episode shows its clock list: each clock's name, trigger, label, due date and time remaining. | None (internal control) | digest 01 §5.1 (screen CM-S15); CM-081 | SupportSync design | Not assessed |
| TASK-138 | A clock definition belongs to one plan and one program and is never reused for another plan; a copy made for another plan starts as not confirmed. | None (internal control) | digest 01 §1.7 rule 3; CM-081 | SupportSync design | Not assessed |
| TASK-139 | Adding a new plan's deadlines is done by adding clock definitions and needs no code change. | None (internal control) | CM-081; digest 09 §Recommended decisions 3 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-140 | When an approved new edition of a source document replaces the one a clock cites, the product flags the clock definition for review and creates a task; the old value stays in force until a named person approves the new one. | None (internal control) | digest 01 §1.7 rule 11; digest 09 §Recommended decisions 1 | SupportSync design | Not assessed |
| TASK-141 | A clock that measures a plan's own duty (for example the plan's decision time) is shown as "the plan's deadline" and creates a staff follow-up task only when it passes without a recorded answer; it is never shown as a staff failure. | None (internal control) | CM-R04; CM-R75; step 5.4; step 9.7 | SupportSync design | Not assessed |
| TASK-142 | Task and clock events sent to analytics (task created, task escalated, member to-do created, member to-do verified) carry no member name or health detail, only opaque IDs, fixed codes, counts and durations. | None (internal control) | digest 01 §2.18; digest 01 §1.7 rule 19 | SupportSync design | Not assessed |

### Starter clock library (values carried from the research)

These rows list the clock definitions shipped as starter data. The first plan is CenCal Health; each value keeps the label the research gives it.

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-143 | Plan decision on an ECM authorization request: 5 working days for a routine request and 72 hours for an expedited request, shown as the plan's deadline. | None (regulatory) | CM-R04; step 5.4; digest 09 §1.4 (DHCS ECM Policy Guide; APL 21-011) | Law/DHCS | Not assessed |
| TASK-144 | ECM authorization period: 12 months for an initial authorization and 6 months for a reauthorization; the end date drives expiry clocks. | None (regulatory) | CM-R26; step 5.12; digest 09 §1.4 | Law/DHCS | Not assessed |
| TASK-145 | An alternative first authorization length of six weeks is stored as a candidate value. Configurable; research default six weeks from unconfirmed project working notes, not confirmed (the contract decides; digest 09 reads six weeks as CenCal's outreach authorization). | None (regulatory) | step 5.12; digest 01 §6.1 (A-Q1); digest 09 §Recommended decisions 3 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-146 | Authorization expiry alerts fire 30, 14 and 7 days before the end date. These are agency settings; the values are the research's proposed defaults. | None (internal control) | CM-R30; step 5.12; step 12.1 | SupportSync design | Not assessed |
| TASK-147 | Reauthorization request lead time: configurable; research default at least 10 days before the authorization expires (CenCal public guide, as cited in unconfirmed project working notes), not confirmed. | None (regulatory) | CM-R32; step 12.1 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-148 | Streamlined authorization (called "presumptive" in older documents): 30 calendar days or until the plan's decision, whichever is sooner, with the referral sent at least 5 working days before the end. Whether it applies to a given agency is configurable and not confirmed. | None (regulatory) | CM-R27; digest 09 §1.4 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-149 | Outreach period: configurable; research default six weeks (CenCal public guide, as cited in unconfirmed project working notes), not confirmed. | None (regulatory) | CM-R24; step 3.7 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-150 | Outreach attempts before "unable to reach" may be proposed: configurable; research default at least four attempts, not confirmed. DHCS sets no number; each plan sets its own. | None (regulatory) | CM-R23; step 3.7; digest 09 §1.4; digest 01 §6.1 (A-Q2) | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-151 | Comprehensive assessment (CenCal Form C): due within 30 days of the initial service authorization decision. | None (regulatory) | CM-R46; step 6.1; step 5.11 | Plan (public) | Not assessed |
| TASK-152 | Assessment form for children and youth (CenCal Form H): no due date is published; the product shows "deadline unverified" and activates no deadline. | None (regulatory) | CM-R47; step 6.1; digest 01 §6.1 (A-Q3) | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-153 | Care plan (CenCal Form D): due on completion or within 60 days of the service authorization decision, and again with each reauthorization. | None (regulatory) | CM-R48; step 7.1; step 5.11 | Plan (public) | Not assessed |
| TASK-154 | Care plan update form (CenCal Form D II): trigger and timing are not published; the product shows "deadline unverified" and activates no deadline. | None (regulatory) | CM-R49; digest 01 §6.1 (A-Q3) | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-155 | Consent to share information (the ASCMI form, California's standard release form): expires one year after signing, or on the member's 18th birthday, and a revocation takes effect when it is signed and received. | None (regulatory) | CM-R38; CM-R39; step 4.11 | Law/DHCS | Not assessed |
| TASK-156 | Consent expiry reminder: 30 days before expiry or before the 18th birthday, sent only through the contact choice recorded on the form. Agency setting. | None (internal control) | CM-R44; step 4.11 | SupportSync design | Not assessed |
| TASK-157 | Plans must adopt the ASCMI form by 1 January 2027; the product shows this date on consent settings as context, not as a task deadline. | None (regulatory) | CM-R36; step 4.3; digest 09 §1.8 (APL 26-004) | Law/DHCS | Not assessed |
| TASK-158 | Member Information File (the plan's list of assigned members): the plan shares it at least monthly, and tells the provider of a new assignment within 10 business days of authorization. Shown as the plan's deadline. | None (regulatory) | step 1.2; step 1.3; digest 09 §1.4 | Law/DHCS | Not assessed |
| TASK-159 | Weekly Member Information File delivery: configurable; research default weekly from CenCal's public training guide, not confirmed for any agency. | None (regulatory) | step 1.3; digest 01 §6.4 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-160 | Eligibility re-check interval: configurable; research default monthly (CenCal reference guide), not confirmed. | None (regulatory) | CM-R14; digest 01 §6.4 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-161 | Requested change of ECM provider: expected within 30 days, shown as the plan's deadline. | None (regulatory) | CM-R18 | Law/DHCS | Not assessed |
| TASK-162 | Closed-loop referral (a referral that is tracked until its outcome is known) plan duties: authorization in 5 business days; decision to the referring party within 24 hours and to the member within 2 business days; closure reason and date within 2 business days of processing and no more than 7 business days from receipt; status inquiry answered within 1 business day. Shown as the plan's deadlines. | None (regulatory) | CM-R75; step 9.7 | Law/DHCS | Not assessed |
| TASK-163 | Referral out with no status for 31 days is flagged stale, and open referrals are aged at 30, 60 and 90 days. Agency settings with these defaults. | None (internal control) | CM-R80; step 9.9 | SupportSync design | Not assessed |
| TASK-164 | Referral status is updated with the plan at least monthly; the return file and outreach tracker dates for each agency are configurable and not confirmed. | None (regulatory) | CM-R74; step 11.1; digest 09 §4.5 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-165 | Claim filing deadline: configurable; research candidates are six months following the month of service (CenCal public page) and 180 days (unconfirmed project working notes); not confirmed, the contract decides. Digest 09 adds reduced-payment steps at 6, 9 and 12 months as a countdown. | None (regulatory) | step 10.10; digest 09 §Recommended decisions 11 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-166 | Plan payment timing: 90% of clean claims within 30 days and 99% within 90 days, shown as the plan's deadline for aging follow-up. | None (regulatory) | step 10.14 | Law/DHCS | Not assessed |
| TASK-167 | Denial follow-up: configurable; research default six months from the payment explanation date for corrections and disputes, and 90 days for appeals (CenCal public pages), not confirmed. | None (regulatory) | step 10.20 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-168 | Overpayment: return within 60 calendar days of identifying it. | None (regulatory) | step 10.21 | Law/DHCS | Not assessed |
| TASK-169 | Discontinuation notice (CenCal ECM Form E): sent before services end, at least 10 days in advance to the extent possible. | None (regulatory) | CM-R86; step 14.8 | Plan (public) | Not assessed |
| TASK-170 | Care transition alert (for example a hospital discharge): must be acknowledged; the time before an unacknowledged alert escalates is an agency setting with no fixed default. | None (internal control) | step 13.5; CM-120 | SupportSync design | Not assessed |
| TASK-171 | Acknowledgment window for something sent to a plan: no value exists. Until one is set the product shows "acknowledgment window not set" and creates a task to ask the plan. | None (regulatory) | FM-073; digest 01 §6.4 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-172 | Time allowed to assign a lead care manager after a referral is accepted: agency setting; any contract deadline is not confirmed. | None (internal control) | digest 01 §6.4; step 2.12 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-173 | Transitional Rent members: weekly in-person outreach visits create a weekly repeating task. Configurable; taken from DHCS policy as read in digest 09, to be re-read from the source before it is locked. | None (regulatory) | digest 09 §1.4 | Unconfirmed: needs contract or counsel | Not assessed |

### Business-day calendar

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-174 | For a clock counted in business days the product skips Saturdays, Sundays and every date in the agency's Holiday list. | None (internal control) | CM-082; CM-R83; step 8.11 | SupportSync design | Not assessed |
| TASK-175 | When the agency has no Holiday list, the product skips weekends only and every affected task says "no holiday list set; only weekends skipped". | None (internal control) | CM-082 | SupportSync design | Not assessed |
| TASK-176 | An agency admin can add, edit and remove Holiday records for each year in program settings; each change is recorded. | Google Calendar: holiday calendars | CM-082; digest 01 §5.1 (screen CM-S25); digest 01 §6.1 (A-Q19) | SupportSync design | Not assessed |
| TASK-177 | When the Holiday list changes, the product recalculates the due dates of running business-day clocks, records the old and new date on each, and notifies the task owner of any change. | None (internal control) | CM-082 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-178 | A task with a business-day deadline shows how its due date was worked out: start date, number of days, and the weekend days and holidays skipped. | None (internal control) | CM-082; CM-081 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-179 | "Working days" clocks use the same calendar as business days. Configurable; the research names both units without defining a difference, not confirmed. | None (internal control) | CM-081; CM-082; CM-R04 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-180 | All due dates and times use the agency's time zone, and hour clocks count elapsed hours and show a due date and time. | None (internal control) | CM-081 | Owner direction 20 Dec 2026 | Not assessed |

### Escalation and coverage

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-181 | The product refuses to save a care task without an owner, a backup and a due date, and names what is missing. | None (internal control) | CM-080; step 8.10 | SupportSync design | Not assessed |
| TASK-182 | When a task is past due by the agency's configured time, the product notifies the backup; when it is still open after a second configured time, it notifies the supervisor. The order is owner, backup, supervisor. | Jira: TSK-078 | CM-083; step 8.12 | SupportSync design | Not assessed |
| TASK-183 | A clock at risk escalates in the same order as an overdue task. | Jira: TSK-078 | CM-083; step 8.12 | SupportSync design | Not assessed |
| TASK-184 | Each escalation step is recorded on the task with the time and the person notified. | None (internal control) | CM-083; step 8.12; digest 01 §2.18 | SupportSync design | Not assessed |
| TASK-185 | Escalation text never contains a member name or health detail, on any channel. | None (internal control) | CM-083; PL-141 | SupportSync design | Not assessed |
| TASK-186 | A supervisor can reassign an escalated task, extend it with a reason, or complete it. The product refuses an extension without a typed reason. | None (internal control) | CM-083; digest 01 §5.1 (screen CM-S15) | SupportSync design | Not assessed |
| TASK-187 | An extension records who extended, the reason, and the old and new working dates. It never changes the clock's own due date; the task shows both. | None (internal control) | CM-083; CM-081; digest 01 §1.7 rule 2 | SupportSync design | Not assessed |
| TASK-188 | Only a supervisor (or a role the agency grants this permission to) can extend a care task; other users see why the action is unavailable. | None (internal control) | digest 01 §5.1 (screen CM-S15); CM-083 | SupportSync design | Not assessed |
| TASK-189 | A backup who opens a task sees the task history, the linked case and what is needed to continue, without access to the owner's inbox. | None (internal control) | step 8.2; CM-083 | SupportSync design | Not assessed |
| TASK-190 | An owner can hand a task to the backup from My Work in one action; the hand-over is recorded. | None (internal control) | digest 01 §5.1 (screen CM-S01); CM-083 | SupportSync design | Not assessed |
| TASK-191 | A user can snooze a task in My Work only with a reason; snoozing hides it from the user's list until the chosen time and does not pause the clock or the escalation. | Asana: TSK-049 | digest 01 §5.1 (screen CM-S01); CM-083 | SupportSync design | Not assessed |
| TASK-192 | Reassigning a task or a case keeps the full history of who held it and when. | None (internal control) | step 8.13; CM-083 | SupportSync design | Not assessed |
| TASK-193 | An agency admin can set, per queue, the owner and the backup, and set the two escalation wait times per task type in program settings. | None (internal control) | digest 01 §5.1 (screen CM-S25); CM-083 | SupportSync design | Not assessed |
| TASK-194 | When a staff member's supervisor changes, that person's open escalations and items awaiting the supervisor move to the new supervisor's queue. | None (internal control) | CM-105; CM-083 | SupportSync design | Not assessed |
| TASK-195 | An agency admin can change which roles sit in the escalation chain (for example add a program director as a third step). The default chain is owner, backup, supervisor. | None (internal control) | CM-083; digest 01 §1.3 | Owner direction 20 Dec 2026 | Not assessed |

### Holds that never block care

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-196 | When the product finds a conflict, a missing required fact or a missing rule, it puts only the affected packet (the set of plan forms for one submission) on hold, shows the exact reason, and creates a task with source "form hold" for a named person. | None (internal control) | CM-084; CM-R15; step 2.9; step 6.3 | SupportSync design | Not assessed |
| TASK-197 | Hold reasons include at least: unknown age, unverified plan, missing rule, conflicting facts. Each reason says in plain words what is waiting and what will clear it. | None (internal control) | CM-R15; CM-084 | SupportSync design | Not assessed |
| TASK-198 | While a packet is on hold, users can still write and sign notes, create and complete tasks, log outreach attempts and work on other packets for the same member; the product blocks none of these because of the hold. | None (internal control) | CM-084; CM-R15; digest 01 §1.7 rule 10 | SupportSync design | Not assessed |
| TASK-199 | Only a person can clear a hold. Clearing records who, when and how the cause was resolved; no rule, schedule or AI feature can clear a hold. | None (internal control) | CM-084; digest 01 §1.7 rule 31 | SupportSync design | Not assessed |
| TASK-200 | A hold whose reason touches billing is flagged to the billing team as a Follow-up item; the decision to release the billing line is made in billing (module 11), not on the hold task. | None (internal control) | CM-084; step 10.3 | SupportSync design | Not assessed |
| TASK-201 | A billing hold affects one billing line only and never stops documentation or care. | None (internal control) | CM-084; step 10.3; digest 01 §1.7 rule 10 | SupportSync design | Not assessed |
| TASK-202 | Work delivered outside an active authorization is documented and flagged; the flag creates a task, and the work is never erased and never submitted for payment automatically. | None (internal control) | CM-R31; step 8.9; CM-084 | SupportSync design | Not assessed |
| TASK-203 | An Episode shows its open and cleared holds with reason, owner, age and history. | None (internal control) | CM-084; CM-101 | SupportSync design | Not assessed |
| TASK-204 | An agency admin can add agency-specific hold reasons and wording; a hold can never be configured to block notes, tasks, outreach or other packets. | None (internal control) | CM-084; digest 01 §1.7 (PL-268) | Owner direction 20 Dec 2026 | Not assessed |

### Member to-dos from staff tasks

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-205 | A staff member can turn a staff task into a member to-do of one of six types: sign, confirm, reply to an invitation (RSVP), upload, answer, review. The to-do stays linked to the staff task. | Epic MyChart: to-do list | CM-085; MB-031; step 8.10 | SupportSync design | Not assessed |
| TASK-206 | The product refuses to create a "sign" to-do with no document attached and an "answer" to-do with no question. | None (internal control) | MB-031; CM-085 | SupportSync design | Not assessed |
| TASK-207 | A staff member creates a to-do with "Ask the member": type, a title from the approved catalog, a due date and the Episode. A free-text title is shown as typed and flagged "not translated". | None (internal control) | MB-036; CM-085 | SupportSync design | Not assessed |
| TASK-208 | For a member who does not use the app (staff-assisted), "Ask the member" creates a staff task instead of a to-do and sends no notification. | None (internal control) | MB-036; CM-085; digest 01 §1.7 rule 28 | SupportSync design | Not assessed |
| TASK-209 | A member's response is labeled "Member reported - not verified" on every staff screen and export, with who entered it and whether a proxy (a person allowed to act for the member) did so. The product creates a staff verification task. | None (internal control) | CM-085; MB-033; step 8.4 | SupportSync design | Not assessed |
| TASK-210 | A member-reported value never overwrites a verified value and is never used to prefill a plan form. | None (internal control) | CM-085; MB-033; digest 01 §1.7 rules 4 and 29 | SupportSync design | Not assessed |
| TASK-211 | A staff member verifies a response with one action that records "Verified by", name and date. The product refuses to verify when nothing was reported. | None (internal control) | MB-033; CM-085 | SupportSync design | Not assessed |
| TASK-212 | A staff member can return a to-do only with a reason; the to-do reopens and the member sees the reason in plain words. | None (internal control) | MB-033 | SupportSync design | Not assessed |
| TASK-213 | Every to-do type has "Call me instead". Pressing it sets the to-do to "call requested" and creates one staff follow-up at once with the reason "member asked for a call instead"; the call follows the member's voicemail rule and allowed hours. | None (internal control) | CM-085; MB-032 | SupportSync design | Not assessed |
| TASK-214 | Staff can complete any to-do together with the member; the product requires how it was done (in person or by phone) and who was present. | None (internal control) | CM-085; digest 01 §1.7 rule 28 | SupportSync design | Not assessed |
| TASK-215 | A "sign" to-do can only be completed by the signer signing. Staff never sign for a member and the product never fills a signature. | None (regulatory) | MB-031; digest 01 §1.7 rule 1 | SupportSync design | Not assessed |
| TASK-216 | An open or returned to-do that passes its due date creates exactly one staff follow-up with the reason "overdue", however many times the check runs; it goes to the care team queue. To-dos in other states create none. | None (internal control) | CM-085; MB-035 | SupportSync design | Not assessed |
| TASK-217 | No reply to a to-do is never recorded as a decline, an absence or a reason to close a case. | None (internal control) | CM-R25; CM-085 | SupportSync design | Not assessed |
| TASK-218 | The staff task shows the to-do's state: open, member reported, verified, returned, call requested, done, cancelled. | None (internal control) | MB-030; CM-085 | SupportSync design | Not assessed |
| TASK-219 | A to-do notification to a member always reads "You have 1 item to review." and never shows the title or type; in discreet mode it reads "New notification". | None (internal control) | MB-037; digest 01 §1.7 rule 19 | SupportSync design | Not assessed |
| TASK-220 | A file sent for an "upload" to-do arrives on the staff task as member-reported and goes to review; it inherits the sensitive tags of its Episode. | None (internal control) | MB-034; CM-085 | SupportSync design | Not assessed |

### My Work and caseload

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-221 | My Work is the home page for care staff. It lists tasks due today and overdue, clocks at risk with their labels, members with no contact this month, consents expiring, authorizations ending, member responses to verify and assignments waiting to be acknowledged. | Asana: TSK-046 | CM-100; step 8.2; digest 01 §5.1 (screen CM-S01) | SupportSync design | Not assessed |
| TASK-222 | From My Work a user can open the case, complete a task, log an outreach attempt, start a note, snooze with a reason and hand a task to the backup. | None (internal control) | CM-100; digest 01 §5.1 (screen CM-S01) | SupportSync design | Not assessed |
| TASK-223 | On a phone a user can swipe a My Work row to complete it or to log an attempt; on desktop My Work adds a week calendar strip. | Asana: TSK-097 | CM-100; digest 01 §5.1 (screen CM-S01) | SupportSync design | Not assessed |
| TASK-224 | The caseload list shows for each member: name, stage, engagement status, last contact date, next task, authorization end date, language and flags (safety hold, coverage lapse, hold). | None (internal control) | CM-100; digest 01 §5.1 (screen CM-S02) | SupportSync design | Not assessed |
| TASK-225 | A user can filter and sort the caseload by stage, engagement status, authorization end date, last contact date, next task and language, save a filter, and choose columns on desktop. | Asana: TSK-038..040 | CM-100; digest 01 §5.1 (screen CM-S02) | SupportSync design | Not assessed |
| TASK-226 | Privacy mode hides member names behind initials on My Work and the caseload until the user taps a row. | None (internal control) | CM-100 | SupportSync design | Not assessed |
| TASK-227 | Only a supervisor can bulk-reassign cases from the caseload, and a caseload export contains counts only, never member rows. | None (internal control) | digest 01 §5.1 (screen CM-S02); CM-100 | SupportSync design | Not assessed |
| TASK-228 | The "members with no contact this month" list is context for the worker. The DHCS expectation of an average of three or more encounters a month is shown across members and never as a pass or fail for one member. | None (regulatory) | CM-100; CM-R66; step 8.1 | Law/DHCS | Not assessed |
| TASK-229 | A per-member "below three encounters this month" alert on My Work is available as an agency setting, off by default. Digest 09 recommends it; the earlier research forbids a per-member rule; not confirmed. | None (regulatory) | digest 09 §Recommended decisions 6; CM-R66 | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-230 | The lead times that decide when a consent or authorization appears as "expiring" on My Work are agency settings (defaults 30 days for consent; 30, 14 and 7 days for authorizations). | None (internal control) | CM-R30; CM-R44; CM-100 | SupportSync design | Not assessed |
| TASK-231 | An agency admin can choose which lists appear on My Work for each role and in which order; a user can collapse and reorder their own. | Benchmark EHR: role dashboards with widgets | digest 06 §1.1; CM-100 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-232 | My Work never lists or counts work for a case the user may not see, including sensitive episodes. | None (internal control) | digest 01 §1.7 rules 13 and 15; CM-100 | SupportSync design | Not assessed |

### Supervisor dashboard

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-233 | The supervisor dashboard shows count tiles for: pending referrals, unassigned cases, missed outreach, assessments due, care plans due, authorization windows, open transitions, items awaiting approval and holds. Billing holds appear as counts only. | Asana: TSK-034, TSK-063 | CM-101; digest 01 §5.1 (screen CM-S19) | SupportSync design | Not assessed |
| TASK-234 | Tiles and charts contain counts only: no member names and no clinical narrative. | None (internal control) | CM-101; digest 01 §5.1 (screen CM-S19) | SupportSync design | Not assessed |
| TASK-235 | Opening a tile lists the items behind it, filtered to what the supervisor is permitted to see. | None (internal control) | CM-101 | SupportSync design | Not assessed |
| TASK-236 | The dashboard shows workload by staff member, clocks at risk with their labels, service intensity and return-file readiness. | Asana: TSK-064 | CM-101; digest 01 §5.1 (screen CM-S19); step 8.13 | SupportSync design | Not assessed |
| TASK-237 | From the dashboard a supervisor can reassign work, and open an item awaiting approval to approve it or return it with comments (the Review item itself is specified in module 08). | None (internal control) | CM-101; CM-102; CM-103; step 8.13 | SupportSync design | Not assessed |
| TASK-238 | An agency admin can add, remove and reorder tiles and set each tile's filter, within the counts-only rule. | Asana: TSK-034 | CM-101 | Owner direction 20 Dec 2026 | Not assessed |
| TASK-239 | A supervisor can limit the dashboard to a team, a program or a site and save that choice. | Asana: TSK-063 | CM-101 | Owner direction 20 Dec 2026 | Not assessed |

### Configuration, permissions and audit

| ID | Requirement | Benchmark | Research sources | Evidence | Status |
|---|---|---|---|---|---|
| TASK-240 | An agency admin can change task types, statuses, priorities, fields, labels, dropdown values, layouts, templates, rules, queues and escalation settings for their own agency without a code change. | Asana: TSK-069..076; Jira: TSK-076..077 | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| TASK-241 | An agency admin can set which roles may create, assign, complete, extend, cancel, delete, export and configure tasks. Roles are configurable per agency. | Jira: TSK-077 | digest 01 §1.3 (conflict: fixed roles) | Owner direction 20 Dec 2026 | Not assessed |
| TASK-242 | No setting, role, rule or package can relax the locked rules of this module: holds never block care, unconfirmed deadlines are never shown as rules, software never signs, outside-app notifications carry no member detail, member-reported values stay labeled until verified. | None (internal control) | digest 01 §1.7 (PL-268) | SupportSync design | Not assessed |
| TASK-243 | Tasks, projects, templates, rules, clock definitions, holiday lists, search, exports and notifications of one agency are never visible to another agency. | None (internal control) | digest 01 §1.7 rule 14 | SupportSync design | Not assessed |
| TASK-244 | Every change to a task, clock definition, clock instance, hold, holiday list, rule or template is written to an audit history with user and time that no user can edit. | None (internal control) | CM-080; CM-084; CM-081 | SupportSync design | Not assessed |
| TASK-245 | The product deletes no task, clock or hold record automatically; automatic deletion stays off until retention periods are decided. | None (internal control) | digest 01 §6.4 (retention); digest 01 §6.1 (A-Q18) | Unconfirmed: needs contract or counsel | Not assessed |
| TASK-246 | An AI feature may suggest a task or a due date; a suggestion becomes a task only when a person accepts it, and every part of this module works with AI switched off. | None (internal control) | CM-R81; digest 01 §1.7 rule 31 | SupportSync design | Not assessed |
| TASK-247 | All screens of this module are built with Ant Design components and theme tokens, with no inline styles. | None (internal control) | None (new) | Owner direction 20 Dec 2026 | Not assessed |
| TASK-248 | Demonstration and test environments for this module contain fictional members and tasks only. | None (internal control) | digest 01 §1.7 rule 32 | SupportSync design | Not assessed |

## Conflicts and open decisions

Every "Default until decided" below is a default the product will use for now. None of them is approved.

### Conflicts between sources

| # | Side A | Side B | Which side the sources support | Default until decided |
|---|---|---|---|---|
| 1 | Research (digest 01 §1.3): exactly 12 fixed roles; agencies cannot create roles. Escalation always ends at the fixed "Supervisor" role. | Owner direction 20 Dec 2026: roles, workflows and automation are configurable per agency. | Owner direction is newer and wins. | Roles and the escalation chain are configurable; the shipped default chain is owner, backup, supervisor. The locked safety rules stay locked. |
| 2 | Research (CM-080): five fixed task statuses (open, in progress, waiting, done, cancelled with reason). | Benchmark (TSK-076) and owner direction: workflow states are configurable per team. | Both can hold. The benchmark EHR also maps custom statuses onto fixed ones. | Agencies define their own statuses; each maps to one of the five fixed categories, and "cancelled" always needs a reason. |
| 3 | Research (step 8.10): every task has an owner, a backup and a due date. | Benchmark (TSK-003, TSK-009): a task may have no assignee or date and may belong to a team queue. | Research rule is written for case work. | Care tasks require owner, backup and due date. Other tasks follow the benchmark. A queue task gets the queue's owner and backup until claimed. |
| 4 | Benchmark (TSK-016): deleted tasks go to trash and are purged after 30 days. | Research: statuses are recorded and kept; retention periods are not decided, so nothing is deleted automatically. | Research, for care records. | Care tasks cannot be deleted, only cancelled with a reason. Other tasks use the 30-day trash. Automatic purge of care data is off. |
| 5 | Benchmark (TSK-055, TSK-048, TSK-086): email digests and notification emails list task titles and accept replies. | Research (PL-141, CM-083): notifications outside the app carry no member name or case detail. | Research; it is a locked privacy rule. | Outside-app messages carry counts only. Titles and details are shown after sign-in. Email replies are accepted only for tasks that are not care tasks. |
| 6 | Benchmark (TSK-087, TSK-071): share links and public intake forms. | Research: one access decision for every surface, default deny; agencies strictly separate. | Research. | Share links require sign-in to the same agency. A public form can only create a new request in a triage queue and shows no existing data. |
| 7 | Benchmark (TSK-097): offline create and edit on mobile. | Research (A-Q24): what may sit on a device offline is an open question. | Not decided. | Offline is off for care tasks; available for tasks with no member link. |
| 8 | Research rule: every staff screen works on phone, tablet and desktop. | Research screen list: program settings are read-only on a phone; the calendar view is tablet and desktop only. | The research contradicts itself. | Daily work screens (My Work, My Tasks, task detail, caseload) are fully usable on a phone; settings can be read on a phone and edited on tablet or desktop. |
| 9 | Research (CM-R66): three encounters a month is context across members, never a per-member rule. | Digest 09 (newest): add a per-member monthly counter with a "below three" alert; a third-party source says it becomes a hard rule on 1 Jan 2027, which DHCS's own wording does not say. | DHCS's published wording is "average". | Show the average as context. The per-member alert exists as an agency setting and is off by default. |
| 10 | DHCS: initial authorization 12 months, reauthorization 6 months. | Unconfirmed project working notes: a six-week first authorization and six-month blocks. Digest 09 reads the six weeks as CenCal's separate outreach authorization. | DHCS for the service authorization; the six weeks probably belongs to outreach. Needs the contract. | Clocks use the end date entered from the plan's record for each authorization. Six weeks is stored as an unconfirmed candidate only. |
| 11 | Unconfirmed project working notes: at least four outreach attempts in a six-week outreach period. | DHCS (digest 09 §1.4): no fixed number; each plan sets it in its model of care. | The number is the plan's to set; CenCal's value is not confirmed. | Both are agency settings marked "not confirmed"; "unable to reach" is always proposed by a person and approved by a supervisor, never set by the count alone. |
| 12 | CenCal public page: claims within six months following the month of service. | Unconfirmed project working notes: 180 days. Digest 09: payment steps at 6, 9 and 12 months. | Not settled; the contract decides. | The filing clock is "deadline unverified" and warns on the earliest candidate date. |
| 13 | Older research and CenCal's guide: "presumptive authorization". | DHCS September 2026 Policy Guide: "streamlined authorization". | DHCS (newest). | The product says "streamlined authorization"; "presumptive" is a search synonym. |
| 14 | DHCS guidance: Member Information File at least monthly. | CenCal public training guide: weekly. | Both may be true; the plan's schedule for a given agency is not confirmed. | The import reminder is an agency setting with no deadline label. |
| 15 | Frozen research cites an earlier ECM Policy Guide edition. | Digest 09: the September 2026 edition is current. | Digest 09 (newest), but it could not open the DHCS files directly. | Each clock stores the edition it cites; law-labeled clocks are flagged for a re-read against the September 2026 edition before go-live. |
| 16 | Research (CM-081): units "business days" and "working days" are both listed. | No source defines a difference; DHCS uses "working days" for the authorization decision and "business days" for referral duties. | Unknown. | Both use the same calendar (weekends and agency holidays skipped). |

### Open decisions

| # | Decision | Who decides | What happens meanwhile |
|---|---|---|---|
| 1 | Confirm every plan-specific clock value for the first plan: outreach period and attempts, reauthorization lead time, Form H and Form D II timing, filing and dispute deadlines, return-file dates, acknowledgment windows. | The pilot agency with its plan contract; the plan (asked only through the agency). | Each stays "not confirmed": the task says "deadline unverified" and follows the agency's reminder setting. |
| 2 | The agency's holiday list. | The pilot agency. | Only weekends are skipped, and each affected task says so. |
| 3 | Escalation wait times (owner to backup, backup to supervisor) and the acknowledgment time for transition alerts. | Each agency. | No research default exists. The product ships with placeholder values that the agency must confirm during onboarding; escalation is shown as "times not confirmed" until then. |
| 4 | Whether extending a task may ever move a clock's date (for example when a plan grants more time in writing). | The owner, with counsel for law-labeled clocks. | Extensions never move the clock; a plan-granted change is entered as a new recorded event with its source. |
| 5 | Who may clear a hold, and whether clearing needs a second person for some reasons. | The owner and each agency. | Any user with permission for the packet can clear, with an audit entry; billing release stays in billing. |
| 6 | Which task types need evidence to complete, and which need supervisor approval. | Each agency (research question A-Q11). | Clock-created tasks need evidence; nothing else does. |
| 7 | Whether member to-do titles may be free text or catalog-only at first release. | The owner. | Catalog titles plus an optional short note flagged "not translated". |
| 8 | Retention period for tasks, clocks, holds and their audit history. | Counsel and each agency. | Nothing is deleted automatically. |
| 9 | Legal review of every law-labeled clock. | Counsel. | Values are shown with their citation and edition; the label stays as the research gives it. |
| 10 | Whether offline task work is allowed in the field and what may be stored on a device. | The owner and each agency. | Offline off for care tasks. |
| 11 | How far the general work manager (portfolios, goals, cycles, proofing, structured query search) goes in the first release. | The owner. | All benchmark items are listed as requirements; none is cut without a written owner decision. |
| 12 | Benchmark items in this module were not checked line by line against current vendor documentation (digest 10 says the task shortcuts follow Asana's pattern from memory). | The owner or a reviewer. | Shortcuts are built as listed and re-checked before an audit relies on them. |
