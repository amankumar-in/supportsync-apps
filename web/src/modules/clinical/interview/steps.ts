// The steps of an assessment held as a conversation: what is asked now, and how far each topic is. One place for the conversation itself and for the card that leads to it.
import { answeredByIdeas, isEmpty, isInput, unanswered, type FormDefinition, type FormEvaluation, type FormField, type FormPage, type FormSection } from '../forms-eval';

export interface Step { key: string; page: FormPage; section: FormSection; fields: FormField[] }

export const stepsOf = (def: FormDefinition, evaluation: FormEvaluation): Step[] => def.pages.filter((page) => evaluation.pages.find((x) => x.key === page.key)?.visible !== false)
  .flatMap((page) => page.sections.map((section) => ({ key: `${page.key}.${section.key}`, page, section, fields: section.fields.filter((f) => evaluation.visible[f.key] !== false) })))
  .filter((s) => s.fields.some((f) => isInput(f) && !f.readOnly));

export const pagesOf = (steps: Step[]) => [...new Map(steps.map((s) => [s.page.key, s.page])).values()];

/** What must be answered on a topic, and whether all of it, or any of it, is. */
export function topicState(steps: Step[], page: string, evaluation: FormEvaluation) {
  const fields = steps.filter((s) => s.page.key === page).flatMap((s) => s.fields.filter((f) => isInput(f) && !f.readOnly));
  const asked = fields.filter((f) => !f.optional); const ideas = answeredByIdeas(fields, evaluation.values);
  return { asked, full: asked.every((f) => ideas.has(f.key) || !unanswered(f, evaluation.values[f.key])), any: fields.some((f) => !isEmpty(evaluation.values[f.key])) };
}
