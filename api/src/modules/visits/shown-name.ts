// What one person in a group video visit reads as another person's name (TELE-036). Staff see everyone. A member or a guest of
// a member sees staff by name, and other members and their guests by first name only or not at all, as the agency chose.
// Precedents: participant privacy in Zoom for Healthcare and SimplePractice group telehealth.
export interface NameRules { group: boolean; firstNames: boolean; hideList: boolean }
export interface Person { id: string; name: string; role: string }
export const HIDDEN_NAME = 'Participant';

const staff = (p: Person) => p.role === 'host' || p.role === 'staff';
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? '';

export function shownName(rules: NameRules, viewer: Person, subject: Person): string {
  if (!rules.group || staff(viewer) || staff(subject) || viewer.id === subject.id) return subject.name;
  if (rules.hideList) return HIDDEN_NAME;
  return rules.firstNames ? firstName(subject.name) : subject.name;
}
