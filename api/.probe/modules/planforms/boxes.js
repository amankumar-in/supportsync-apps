// A plan form as a list of boxes to fill, for work that does not look at the page: the goal rows with their area, then every other
// box with its printed label, choices and value. Where a box stands on the page is left out.
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { rowsByArea } from './careplan.js';
import { forPersonOnly, load, view } from './forms.js';
defineAction({
    name: 'get_plan_form_boxes', title: 'Read a plan form', effect: 'read', permission: ['plan_form.view'], description: 'Every box of a health plan form with its label, page, choices and value, and for a care plan form the goal rows by area. Fill them with save_plan_form_entries.',
    input: z.object({ id: z.uuid('Form is required.').describe('The plan form.') }),
    run: async (ctx, i) => {
        const v = await view(ctx, i.id);
        const { form } = await load(ctx, i.id);
        const rows = rowsByArea(form);
        const inRow = new Set(rows.flatMap((r) => [r.goal, r.action, r.date, ...r.boxes.map((b) => b.name)]));
        const text = (name) => String(v.controls.find((c) => c.name === name)?.text ?? '');
        const max = (name) => v.limits[name]?.maxLength;
        const chosen = (name) => v.controls.find((c) => c.name === name && c.checked)?.on ?? null;
        const person = new Map();
        const boxes = new Map();
        for (const c of v.controls) {
            if (c.mode === 'never' || inRow.has(c.name))
                continue;
            if (forPersonOnly(form, c)) {
                person.set(c.name, (c.label ?? '').trim());
                continue;
            }
            const b = boxes.get(c.name) ?? { box: c.name, page: c.page, label: (c.label ?? '').trim(), ...(c.mode === 'record' ? { from_records: true } : {}) };
            if (c.type === 'check') {
                (b.choices ??= []).push({ value: c.on ?? 'Yes', label: (c.label ?? '').trim() });
                if (c.checked)
                    b.value = c.on ?? 'Yes';
            }
            else {
                if (c.text)
                    b.value = String(c.text);
                const m = max(c.name);
                if (m !== undefined)
                    b.max = m;
            }
            boxes.set(c.name, b);
        }
        return {
            id: v.id, number: v.number, version: v.version, status: v.status, form: v.form.title, member: v.member, episode: v.episode, answers: v.answers, holds: v.holds.map((h) => ({ reason: h.reason, clears_when: h.clearsWhen })), missing: v.todo.map((t) => t.label),
            goal_rows: rows.map((r) => ({ area: r.area, goal: { box: r.goal, value: text(r.goal), max: max(r.goal) }, action: { box: r.action, value: text(r.action), max: max(r.action) }, date: { box: r.date, value: text(r.date) }, progress: { chosen: r.boxes.find((b) => chosen(b.name) === b.on)?.on ?? null, in_progress: r.boxes[0], declined: r.boxes[1], completed: r.boxes[2] } })),
            boxes: [...boxes.values()].map((b) => (b.choices?.length === 1 ? { box: b.box, page: b.page, tick_if: b.label || 'no label printed: leave empty', tick_value: b.choices[0].value, ...(b.value ? { ticked: true } : {}) } : b)),
            only_a_person_may_tick: [...person.values()].filter(Boolean),
            note: 'A box with no label has a meaning you cannot know: leave it empty.',
        };
    },
});
