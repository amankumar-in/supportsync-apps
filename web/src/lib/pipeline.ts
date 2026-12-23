import type { PicklistOption } from './types';

/** True when a stage belongs to a process: the pipeline of an opportunity, the type of a lead. A stage with no processes of its own belongs to all of them. */
export const inProcess = (option: PicklistOption, process: unknown): boolean => !option.pipelines?.length || !process || option.pipelines.includes(String(process));
/** What the server keeps as the result of a lead or an opportunity in this stage. */
export const resultOf = (o: PicklistOption | undefined): 'open' | 'won' | 'lost' => o?.outcome ?? (o?.closed ? 'lost' : 'open');
export const stageCategory = (o: PicklistOption | undefined): 'open' | 'won' | 'lost' | 'closed' => o?.outcome ?? (o?.closed ? 'closed' : 'open');
