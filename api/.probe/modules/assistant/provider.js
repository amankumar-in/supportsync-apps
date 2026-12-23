// The one place that talks to an AI model (PLAT-251). To use another provider, change this file and its settings only.
// DeepSeek: OpenAI-style chat completions with tools; the reasoning of earlier turns must be sent back with them.
import { assertNotOff } from '../platform-console/switches.js';
import { env } from '../../env.js';
/** Who processes the text, and whether an agreement allows real member data to be sent there (PLAT-272, PLAT-273). */
export const processor = () => ({ name: 'DeepSeek', model: env.ASSISTANT_MODEL, region: 'China', approvedForMemberData: env.ASSISTANT_APPROVED_FOR_PHI });
export const providerReady = () => Boolean(env.DEEPSEEK_API_KEY) && env.ASSISTANT_ON;
export class ProviderError extends Error {
    retry;
    constructor(message, retry) {
        super(message);
        this.retry = retry;
    }
}
let send = (...a) => fetch(...a);
/** Tests put their own model here. */
export const setProviderFetch = (f) => { send = f ?? ((...a) => fetch(...a)); };
export async function complete(input) {
    await assertNotOff('ai', input.agencyId);
    for (let attempt = 0;; attempt++) {
        let started = false;
        try {
            return await once({ ...input, onText: (d) => { started = true; input.onText?.(d); } });
        }
        catch (error) {
            if (input.signal.aborted)
                throw error;
            // Once words are on the screen a second try would repeat them.
            if (attempt >= 2 || started || !(error instanceof ProviderError ? error.retry : true))
                throw error instanceof ProviderError ? error : new ProviderError(`The AI service could not be reached: ${error.message}`, true);
            await new Promise((r) => { setTimeout(r, 600 * (attempt + 1) ** 2); });
        }
    }
}
async function once(input) {
    // Silence for 90 seconds means the answer is not coming.
    const quiet = new AbortController();
    let timer = setTimeout(() => quiet.abort(), 90_000);
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(), 90_000); };
    try {
        const response = await send(`${env.DEEPSEEK_BASE_URL}/chat/completions`, {
            method: 'POST', signal: AbortSignal.any([input.signal, quiet.signal]), headers: { authorization: `Bearer ${env.DEEPSEEK_API_KEY}`, 'content-type': 'application/json' },
            body: JSON.stringify({ model: env.ASSISTANT_MODEL, messages: input.messages, tools: input.tools, stream: true, stream_options: { include_usage: true }, thinking: { type: 'enabled' }, reasoning_effort: 'low', user_id: input.userKey }),
        });
        if (!response.ok || !response.body) {
            const text = (await response.text().catch(() => '')).slice(0, 300);
            throw new ProviderError(`The AI service answered ${response.status}: ${text}`, response.status === 429 || response.status >= 500);
        }
        const out = { message: { role: 'assistant', content: '', reasoning_content: '' }, usage: { input: 0, cached: 0, output: 0 }, model: env.ASSISTANT_MODEL, finish: null };
        const calls = [];
        const decoder = new TextDecoder();
        let buffer = '';
        for await (const chunk of response.body) {
            alive();
            buffer += decoder.decode(chunk, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
                const data = line.startsWith('data:') ? line.slice(5).trim() : '';
                if (!data || data === '[DONE]')
                    continue;
                const part = JSON.parse(data);
                if (part.model)
                    out.model = part.model;
                if (part.usage)
                    out.usage = { input: part.usage.prompt_tokens ?? 0, cached: part.usage.prompt_cache_hit_tokens ?? 0, output: part.usage.completion_tokens ?? 0 };
                const choice = part.choices?.[0];
                if (!choice)
                    continue;
                if (choice.finish_reason)
                    out.finish = choice.finish_reason;
                if (choice.delta?.reasoning_content)
                    out.message.reasoning_content += choice.delta.reasoning_content;
                if (choice.delta?.content) {
                    out.message.content += choice.delta.content;
                    input.onText?.(choice.delta.content);
                }
                for (const t of choice.delta?.tool_calls ?? []) {
                    const c = (calls[t.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
                    if (t.id)
                        c.id = t.id;
                    if (t.function?.name)
                        c.function.name += t.function.name;
                    if (t.function?.arguments)
                        c.function.arguments += t.function.arguments;
                }
            }
        }
        if (!out.finish)
            throw new ProviderError('The AI service stopped in the middle of an answer.', true);
        if (calls.length)
            out.message.tool_calls = calls.filter(Boolean);
        return out;
    }
    finally {
        clearTimeout(timer);
    }
}
