import type { Level } from '../api';

/** The levels of one document, and those that only a folder can give. */
export const FILE_LEVELS: Array<{ value: Level; label: string }> = [{ value: 'previewer', label: 'Previewer' }, { value: 'viewer', label: 'Viewer' }, { value: 'commenter', label: 'Commenter' }, { value: 'editor', label: 'Editor' }, { value: 'manager', label: 'Co-owner' }];
export const FOLDER_LEVELS: Array<{ value: Level; label: string }> = [{ value: 'uploader', label: 'Uploader' }, ...FILE_LEVELS.slice(0, 3), { value: 'viewer_uploader', label: 'Viewer and uploader' }, ...FILE_LEVELS.slice(3)];
export const levelName = (level: Level) => FOLDER_LEVELS.find((o) => o.value === level)?.label ?? level;
/** What each level allows, for the list that explains them. */
export const LEVEL_MEANS: Record<Level, string> = {
  uploader: 'Adds files, sees nothing in the folder', previewer: 'Reads on screen', viewer: 'Reads, downloads and prints', commenter: 'Reads and comments', viewer_uploader: 'Reads and adds files', editor: 'Changes and adds files', manager: 'Changes files and shares them',
};
