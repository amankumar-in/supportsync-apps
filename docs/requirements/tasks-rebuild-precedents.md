# Tasks rebuild: where each part comes from

Written before the rebuild, 20 December 2026. Every element names the product it copies and the requirement it meets. Anything with no precedent says so. This replaces the earlier Tasks page, whose left list ("My work / Other people's work", "Everything I can see", "I assigned to others") followed no product (screen-precedents.md, Tasks row).

Sources:
- Requirements 07 (`07-tasks-and-work-management.md`), which names Asana as the primary benchmark.
- The precedent audit (`screen-precedents.md`).
- Asana's own guide to My Tasks (asana.com/resources/asana-tips-my-tasks) and the Asana My Tasks feature page (asana.com/features/project-management/my-tasks).
- Salesforce queue behavior, as described by Salesforce Ben (salesforceben.com, "Everything you need to know about Salesforce queues").
- The benchmark EHR's To Do configuration (parity check M-217) and patient To Dos (manual topics "To Do Configuration" and "To Dos").
- Epic In Basket. I am citing this from general knowledge of the product. I did not read an Epic source for it, so it is marked that way below.

## Page structure

| Element | Precedent | Requirement |
|---|---|---|
| Left list with three entries: My tasks, Team queues, Workload (supervisors). Approvals stays as its own tab. Recently deleted is a small link at the bottom. | Asana's sidebar (My tasks, then team and portfolio views; Workload is its own view) | TASK-055, TASK-078, TASK-023 |
| No "Following", "Everything I can see" or "I assigned to others" entries | Asana: followed tasks reach you through the inbox, not a list in My tasks | TASK-057 (inbox is module 10's Notifications) |
| One line under the title saying what the open view holds | Our own wording rule (each screen states its purpose). No product precedent. | None |

## My tasks (only the signed-in person's tasks)

| Element | Precedent | Requirement |
|---|---|---|
| Shows only tasks assigned to me, from every source: people, workflow steps, rules, plan files | Asana My Tasks: "everything assigned to you" | TASK-055 |
| Four built-in sections: Recently assigned, Today, Upcoming, Later | Asana My Tasks built-in sections (Asana tips guide) | TASK-056 |
| A new assignment lands in Recently assigned until I move it | Asana: new assignments land in Recently Assigned (feature page) | TASK-056 |
| Tasks move up by date: to Upcoming 7 days before the due (or start) date, to Today 1 day before. A task with no date stays where I put it. | Asana auto-promotion: one week and one day out; start dates count; undated tasks are not moved (Asana tips guide) | TASK-056 |
| I can add, rename, reorder and delete my own sections, which sit alongside the built-in ones | Asana: custom sections in My Tasks | TASK-041 |
| I can drag a task between sections and reorder it within one; a menu does the same without dragging | Asana list and board drag; menu alternative for accessibility | TASK-040, TASK-122 |
| Views: List (sections as groups), Board (sections as columns), Calendar (month grid by due date; dragging a task to another day changes its due date) | Asana My Tasks views: list, board, calendar | TASK-055, TASK-042, TASK-044 |
| Filter: Incomplete (default), Completed, All. Sort: due date, priority, alphabetical, manual. | Asana My Tasks filter and sort menu | TASK-048, TASK-049 |
| Row: checkbox to complete with Undo, title, member, due date (red when overdue), priority, category color | Asana task row; complete-with-undo | TASK-013, TASK-040 |
| Quick add at the top of each section (typed dates, @person, !priority, #label) | Todoist quick add; Asana adds a row by Enter | TASK-001, TASK-002 |
| Clicking a row opens the existing task drawer on the right | Asana task detail pane | TASK-003, TASK-103 |

## Team queues

| Element | Precedent | Requirement |
|---|---|---|
| A queue is a named list owned by a team, not by a person; its members see every task in it | Salesforce queues: the queue owns the record until someone works it (Salesforce Ben); the benchmark EHR's to-do groups | TASK-012 |
| Each queue shows its count beside its name in the left list | Epic In Basket folders with counts (general knowledge, not from a source read); Gmail and Front side lists (audit, repeating-pattern row 1) | TASK-012 |
| "Take it" (one task) and "Take selected" (several): the task becomes mine and leaves the queue | Salesforce "Accept" on a queue list view, one or many (Salesforce Ben) | TASK-012 |
| Unassigned: tasks with no person and no queue, for supervisors to route | Salesforce queue list views; Linear's triage queue | TASK-061 |
| Admins create queues and choose members (Admin > Task queues) | Salesforce Setup > Queues | TASK-012 |

## Workload (supervisors)

| Element | Precedent | Requirement |
|---|---|---|
| One row per person: open, overdue, due today, done in 7 days. Opening a row lists that person's tasks; reassign from there. | Asana Workload (people rows with their load) | TASK-078, TASK-236 |

## To Do setup (Admin > To Do setup)

| Element | Precedent | Requirement |
|---|---|---|
| Statuses: an agency adds its own statuses. Each maps to one of the five fixed categories (open, in progress, waiting, done, cancelled), and any status can be made inactive. | Benchmark EHR To Do Configuration, Status tab: "configure new To Do status ... after mapping it with any of the pre-defined status"; Jira status categories | TASK-005, M-217 |
| Categories with a color shown on each task row | Benchmark EHR To Do Configuration, Category tab: "define color for each category" | TASK-007, M-217 |
| Templates: a saved title, description, category, priority, checklist and due offset to start a task from | Benchmark EHR To Do Configuration, Template tab; Asana task templates | TASK-074, M-217 |
| Subjects: the agency's list of standard task titles to pick from when creating a task | Benchmark EHR To Do Configuration, Subject tab | TASK-028, M-217 |
| Per category: "must be linked to a member" | Benchmark EHR To Do Configuration (Other tab) | TASK-008 |

## Member To Dos

| Element | Precedent | Requirement |
|---|---|---|
| A To Dos button in the member's header shows the count of that member's open tasks and opens a side panel listing them, with quick add already linked to the member | Benchmark EHR: patient-specific To Dos open from the Patient Ribbon icon (manual topic "To Dos") | TASK-006, M-016 |

## Not in this rebuild (still open in requirements 07)

Projects, portfolios, timeline view, goals, cycles, intake forms, task rules beyond date moves, the structured query language, offline mode and live co-editing (TASK-045, TASK-069 to TASK-081, TASK-087, TASK-115, TASK-118, TASK-121). My Work, the home page for care staff (TASK-221 to TASK-232), is part of the Home rebuild.
