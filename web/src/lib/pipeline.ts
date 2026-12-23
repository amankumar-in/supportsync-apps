import type { PicklistOption } from './types';

/** True when a stage belongs to a process: the pipeline of an opportunity, the type of a lead. A stage with no processes of its own belongs to all of them. */
export const inProcess = (option: PicklistOption, process: unknown): boolean => !option.pipelines?.length || !process || option.pipelines.includes(String(process));
export const stageCategory = (o: PicklistOption | undefined): 'open' | 'won' | 'lost' | 'closed' => o?.outcome ?? (o?.closed ? 'closed' : 'open');
