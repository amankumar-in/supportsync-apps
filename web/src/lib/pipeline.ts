import type { PicklistOption } from './types';

/** True when a stage belongs to a process: the pipeline of an opportunity, the type of a lead. A stage with no processes of its own belongs to all of them. */
export const inProcess = (option: PicklistOption, process: unknown): boolean => !option.pipelines?.length || !process || option.pipelines.includes(String(process));
/** The values that can be chosen in a stage of the case, or null when none belongs to a stage. */
export const inStage = (options: PicklistOption[] | undefined, stage: unknown): string[] | null => (options?.some((o) => o.in_stage) && stage ? options.filter((o) => !o.in_stage || o.in_stage === stage).map((o) => o.value) : null);
/** Whether a record may go from one stage to the other by the rules of the stage it is in. */
export const mayGo = (from: PicklistOption | undefined, to: PicklistOption): boolean => !from?.moves_to?.length || from.value === to.value || from.moves_to.includes(to.value);
/** What the server keeps as the result of a lead or an opportunity in this stage. */
export const resultOf = (o: PicklistOption | undefined): 'open' | 'won' | 'lost' => o?.outcome ?? (o?.closed ? 'lost' : 'open');
export const stageCategory = (o: PicklistOption | undefined): 'open' | 'won' | 'lost' | 'closed' => o?.outcome ?? (o?.closed ? 'closed' : 'open');
