// The one place that talks to an AI model (PLAT-251). To use another provider, change this file and its settings only.
// DeepSeek: OpenAI-style chat completions with tools; the reasoning of earlier turns must be sent back with them.
import { assertAiOn, type AiFeature } from '../ai/gate.js';
import { env } from '../../env.js';

export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; reasoning_content?: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
export interface ToolSpec { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }
export interface Usage { input: number; cached: number; output: number }
export interface Reply { message: Extract<ChatMessage, { role: 'assistant' }>; usage: Usage; model: string; finish: string | null }

/** Who processes the text, and whether an agreement allows real member data to be sent there (PLAT-272, PLAT-273). */
export const processor = () => ({ name: 'DeepSeek', model: env.ASSISTANT_MODEL, region: 'China', approvedForMemberData: env.ASSISTANT_APPROVED_FOR_PHI });
export const providerReady = (): boolean => Boolean(env.DEEPSEEK_API_KEY) && env.ASSISTANT_ON;

export class ProviderError extends Error { constructor(message: string, public readonly retry: boolean) { super(message); } }

type Fetch = typeof fetch; let send: Fetch = (...a) => fetch(...a);
/** Tests put their own model here. */
export const setProviderFetch = (f: Fetch | null): void => { send = f ?? ((...a) => fetch(...a)); };

export async function complete(input: { agencyId: string; /** What the call is for: each feature has its own switch. */ feature: AiFeature; messages: ChatMessage[]; tools: ToolSpec[]; userKey: string; signal: AbortSignal; onText?: (delta: string) => void }): Promise<Reply> {
  await assertAiOn(input.agencyId, input.feature);
  for (let attempt = 0; ; attempt++) {
    let started = false;
    try { return await once({ ...input, onText: (d) => { started = true; input.onText?.(d); } }); }
    catch (error) {
      if (input.signal.aborted) throw error;
      // Once words are on the screen a second try would repeat them.
      if (attempt >= 2 || started || !(error instanceof ProviderError ? error.retry : true)) throw error instanceof ProviderError ? error : new ProviderError(`The AI service could not be reached: ${(error as Error).message}`, true);
      await new Promise((r) => { setTimeout(r, 600 * (attempt + 1) ** 2); });
    }
  }
}

async function once(input: Parameters<typeof complete>[0]): Promise<Reply> {
  // Silence for 90 seconds means the answer is not coming.
  const quiet = new AbortController(); let timer = setTimeout(() => quiet.abort(), 90_000); const alive = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(), 90_000); };
  try {
    const response = await send(`${env.DEEPSEEK_BASE_URL}/chat/completions`, {
      method: 'POST', signal: AbortSignal.any([input.signal, quiet.signal]), headers: { authorization: `Bearer ${env.DEEPSEEK_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: env.ASSISTANT_MODEL, messages: input.messages, tools: input.tools, stream: true, stream_options: { include_usage: true }, thinking: { type: 'enabled' }, reasoning_effort: 'low', user_id: input.userKey }),
    });
    if (!response.ok || !response.body) { const text = (await response.text().catch(() => '')).slice(0, 300); throw new ProviderError(`The AI service answered ${response.status}: ${text}`, response.status === 429 || response.status >= 500); }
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
        for (const t of choice.delta?.tool_calls ?? []) { const c = (calls[t.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } }); if (t.id) c.id = t.id; if (t.function?.name) c.function.name += t.function.name; if (t.function?.arguments) c.function.arguments += t.function.arguments; }
      }
    }
    if (!out.finish) throw new ProviderError('The AI service stopped in the middle of an answer.', true);
    if (calls.length) out.message.tool_calls = calls.filter(Boolean); return out;
  } finally { clearTimeout(timer); }
}
