/** One line of a task template's subtasks. "Call the plan, 3 days" is due 3 days after the task is made (TASK-074; Asana's relative dates in templates). */
export function templateSubtask(line: string): { subject: string; days: number | null } {
  const found = /^(.*\S)\s*,\s*(\d{1,3})\s*days?\s*$/i.exec(line);
  return found ? { subject: found[1]!.trim(), days: Number(found[2]) } : { subject: line.trim(), days: null };
}
