import type { PicklistOption } from './types';

/** True when a stage can be used in a sales pipeline. A stage with no pipelines of its own belongs to all of them. */
export const inPipeline = (option: PicklistOption, pipeline: unknown): boolean => !option.pipelines?.length || !pipeline || option.pipelines.includes(String(pipeline));
