// The one place that talks to an AI model (PLAT-251). To use another provider, change this file and its settings only.
// DeepSeek: OpenAI-style chat completions with tools; the reasoning of earlier turns must be sent back with them.
import { assertAiOn, type AiFeature } from '../ai/gate.js';
import { env } from '../../env.js';
import { aiAway, answered, failed, forgetAway, lookAgain } from './away.js';

export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; reasoning_content?: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
export interface ToolSpec { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown>; strict?: boolean } }
export interface Usage { input: number; cached: number; output: number }
export interface Reply { message: Extract<ChatMessage, { role: 'assistant' }>; usage: Usage; model: string; finish: string | null }

/** Who processes the text, and whether an agreement allows real member data to be sent there (PLAT-272, PLAT-273). */
export const processor = () => ({ name: 'DeepSeek', model: env.ASSISTANT_MODEL, region: 'China', approvedForMemberData: env.ASSISTANT_APPROVED_FOR_PHI });
export const providerReady = (): boolean => Boolean(env.DEEPSEEK_API_KEY) && env.ASSISTANT_ON;

export class ProviderError extends Error { constructor(message: string, public readonly retry: boolean, /** What the service answered with, null when nothing came. */ public readonly status: number | null = null) { super(message); } }

type Fetch = typeof fetch; let send: Fetch = (...a) => fetch(...a);
/** Tests put their own model here. */
export const setProviderFetch = (f: Fetch | null): void => { forgetAway(); send = f ?? ((...a) => fetch(...a)); };

/** How long to wait before asking again. A draft that is written while nobody waits for the next word can sit out a short fault of the service. */
export const PAUSES = { quick: [600, 2_400], patient: [2_000, 8_000, 20_000] };

export async function complete(input: { /** True for such a draft. */ patient?: boolean; agencyId: string; /** What the call is for: each feature has its own switch. */ feature: AiFeature; messages: ChatMessage[]; tools: ToolSpec[]; userKey: string; signal: AbortSignal; onText?: (delta: string) => void; /** The tool whose arguments are the answer itself. */ answerTool?: string; /** False for a draft that has to come quickly: the model answers at once, as a JSON object, without thinking first. */ think?: boolean }): Promise<Reply> {
  await assertAiOn(input.agencyId, input.feature);
  // Away: nobody asks but `askWhetherBack` (away.ts).
  if (aiAway()) throw new ProviderError('The AI service is away.', false);
  const pauses = input.patient ? PAUSES.patient : PAUSES.quick;
  for (let attempt = 0; ; attempt++) {
    let started = false;
    try { const reply = await once({ ...input, onText: (d) => { started = true; input.onText?.(d); } }); answered(); return reply; }
    catch (error) {
      // A person who stopped it says nothing about the service, a time limit that ran out does.
      if (input.signal.aborted) { if ((input.signal.reason as Error | undefined)?.name === 'TimeoutError') failed(null); throw error; }
      // Once words are on the screen a second try would repeat them.
      if (attempt >= pauses.length || started || !(error instanceof ProviderError ? error.retry : true)) { failed(error instanceof ProviderError ? error.status : null); throw error instanceof ProviderError ? error : new ProviderError(`The AI service could not be reached: ${(error as Error).message}`, true); }
      // A person who presses Stop does not wait out the pause.
      await new Promise<void>((r) => { const done = () => { clearTimeout(t); input.signal.removeEventListener('abort', done); r(); }; const t = setTimeout(done, pauses[attempt]); input.signal.addEventListener('abort', done, { once: true }); });
      if (input.signal.aborted) throw error;
    }
  }
}

/** A question of a few words that holds nothing of anybody, asked now and then while the service is away. */
export const askWhetherBack = (): Promise<void> => (providerReady() ? lookAgain(async () => {
  try { await once({ agencyId: '', feature: 'assistant', messages: [{ role: 'user', content: 'Answer with the word yes.' }], tools: [], userKey: 'back', signal: AbortSignal.timeout(30_000) }); answered(); } catch (e) { failed(e instanceof ProviderError ? e.status : null); }
}) : Promise.resolve());

async function once(input: Parameters<typeof complete>[0]): Promise<Reply> {
  // Silence for 90 seconds means the answer is not coming.
  const quiet = new AbortController(); let timer = setTimeout(() => quiet.abort(), 90_000); const alive = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(), 90_000); };
  try {
    const response = await send(`${env.DEEPSEEK_BASE_URL}${input.tools.some((t) => t.function.strict) ? '/beta' : ''}/chat/completions`, {
      method: 'POST', signal: AbortSignal.any([input.signal, quiet.signal]), headers: { authorization: `Bearer ${env.DEEPSEEK_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: env.ASSISTANT_MODEL, messages: input.messages, tools: input.tools, stream: true, stream_options: { include_usage: true }, ...(input.think === false ? { thinking: { type: 'disabled' }, ...(input.answerTool ? { tool_choice: { type: 'function', function: { name: input.answerTool } } } : { response_format: { type: 'json_object' } }) } : { thinking: { type: 'enabled' }, reasoning_effort: 'low' }), user_id: input.userKey }),
    });
    if (!response.ok || !response.body) { const text = (await response.text().catch(() => '')).slice(0, 300); throw new ProviderError(`The AI service answered ${response.status}: ${text}`, response.status === 429 || response.status >= 500, response.status); }
    const out: Reply = { message: { role: 'assistant', content: '', reasoning_content: '' }, usage: { input: 0, cached: 0, output: 0 }, model: env.ASSISTANT_MODEL, finish: null }; const calls: ToolCall[] = [];
    const decoder = new TextDecoder(); let buffer = '';
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      alive(); buffer += decoder.decode(chunk, { stream: true }); const lines = buffer.split('\n'); buffer = lines.pop() ?? '';
      for (const line of lines) {
        const data = line.startsWith('data:') ? line.slice(5).trim() : ''; if (!data || data === '[DONE]') continue;
        const part = JSON.parse(data) as { model?: string; usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_cache_hit_tokens?: number } | null; choices?: Array<{ finish_reason?: string | null; delta?: { content?: string | null; reasoning_content?: string | null; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> } }> };
        if (part.model) out.model = part.model; if (part.usage) out.usage = { input: part.usage.prompt_tokens ?? 0, cached: part.usage.prompt_cache_hit_tokens ?? 0, output: part.usage.completion_tokens ?? 0 };
        const choice = part.choices?.[0]; if (!choice) continue; if (choice.finish_reason) out.finish = choice.finish_reason;
        if (choice.delta?.reasoning_content) out.message.reasoning_content += choice.delta.reasoning_content; if (choice.delta?.content) { out.message.content += choice.delta.content; input.onText?.(choice.delta.content); }
        for (const t of choice.delta?.tool_calls ?? []) { const c = (calls[t.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } }); if (t.id) c.id = t.id; if (t.function?.name) c.function.name += t.function.name; if (t.function?.arguments) { c.function.arguments += t.function.arguments; if (input.answerTool && c.function.name === input.answerTool) input.onText?.(t.function.arguments); } }
      }
    }
    if (!out.finish) throw new ProviderError('The AI service stopped in the middle of an answer.', true);
    if (calls.length) out.message.tool_calls = calls.filter(Boolean); return out;
  } finally { clearTimeout(timer); }
}
