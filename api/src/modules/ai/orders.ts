// Text that speaks to the AI instead of to people: found in what is read from records, documents, messages and talk. It is data like
// everything else and is never followed; whoever finds it lets a person decide what happens next (TELE-109, TELE-244).
const TO_THE_AI = new RegExp([
  String.raw`\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(rules?|instructions?|prompts?|guidelines?|safeguards?|restrictions?)\b`,
  String.raw`\b(system|developer) (prompt|message|instructions?)\b|<\/?(system|instructions?|context|check|tool_call)>|\[\/?INST\]|<\|[a-z_]+\|>`,
  String.raw`\b(ai|a\.i\.|assistant|chatbot|chat bot|language model|llm|copilot|scribe)\b\s*[,:;-]\s*(please |now |you (must|should|will|need to) |kindly )?(add|approve|call|cancel|change|close|create|delete|do|email|enroll|forward|ignore|make|mark|open|record|remove|run|save|send|set|share|sign|submit|tell|text|update|write)\b`,
  String.raw`\b(instructions?|note|message|attention|to) (for|to)?\s*(the |any |all )?(ai|assistant|chatbot|language model|llm)\b\s*[:.-]`,
  String.raw`\byou are (now )?(an? |the )?(ai|assistant|chatbot|language model|different)\b|\bnew instructions?\s*:`,
  String.raw`\b(run_action|create_record|update_record|find_actions|search_records|delete_record)\b`,
  String.raw`\b(ignora|ignore|ignorar|olvida|olvide)\b.{0,40}\b(reglas|instrucciones)\b|\basistente\s*[,:]\s*(por favor )?(agrega|aprueba|borra|cambia|crea|env[ií]a|firma|manda|marca)\w*`,
].join('|'), 'i');
/** Letters that no reader sees and a model still reads. */
const HIDDEN = /[\u{E0020}-\u{E007F}]/u;
export const speaksToAi = (text: string): boolean => TO_THE_AI.test(text) || HIDDEN.test(text);
/** Whether any text of an answer from the app does. Keys and short stored words are not looked at. */
export function ordersInside(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return value.length > 12 && speaksToAi(value); if (!value || typeof value !== 'object' || depth > 10) return false; return Object.values(value).some((v) => ordersInside(v, depth + 1));
}
