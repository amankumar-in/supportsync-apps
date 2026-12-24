// How staff screens say what a member answered, the same words on the member's record and in the review queue.
export interface StaffTodo {
  id: string; kind: string; title: string; question: string | null; due_on: string | null; status: string;
  response: { text?: string; choice?: string; category?: string; file?: { name: string; document_id?: string | null }; method?: 'in_person' | 'phone'; present?: string } | null;
  responded_at: string | null; responded_name: string | null; responded_as: string | null; call_requested_at: string | null;
}
const CHOICES: Record<string, string> = { correct: 'Correct', needs_change: 'Needs change', read: 'Read', yes: 'Yes', no: 'No', change: 'Asks to change' };
const CATEGORIES: Record<string, string> = { id: 'ID', insurance: 'Insurance card', income: 'Proof of income', other: 'Other' };
export const todoAnswer = (t: Pick<StaffTodo, 'response'>): string => (t.response ? [CHOICES[t.response.choice ?? ''], t.response.text, t.response.file ? `File: ${t.response.file.name}` : null, CATEGORIES[t.response.category ?? ''], t.response.method ? `With the member ${t.response.method === 'phone' ? 'by phone' : 'in person'}. Present: ${t.response.present}` : null].filter(Boolean).join(' · ') : '');
