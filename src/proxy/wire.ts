import type { ToolCall, Usage } from '../core/types.ts';
import type { Raw } from './session.ts';

interface WireCall { index?: number; id?: string; function?: { name?: string; arguments?: string } }
interface WireBody {
  choices?: { message?: { content?: string | null; tool_calls?: WireCall[] }; delta?: { content?: string | null; tool_calls?: WireCall[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}

/** What was said, for people who read the tape. The exact bytes are kept next to it for the replay. */
export function summarize(raw: Raw): { content: string; toolCalls: ToolCall[]; usage?: Usage } {
  const bodies = raw.type.includes('event-stream') ? events(raw.body) : [parse(raw.body)];
  let content = '';
  let usage: Usage | undefined;
  const calls = new Map<number, ToolCall>();
  for (const body of bodies) {
    if (body?.usage) usage = { input: body.usage.prompt_tokens ?? 0, output: body.usage.completion_tokens ?? 0 };
    const part = body?.choices?.[0]?.message ?? body?.choices?.[0]?.delta;
    content += part?.content ?? '';
    for (const [i, c] of (part?.tool_calls ?? []).entries()) {
      const at = c.index ?? i;
      const call = calls.get(at) ?? { id: '', name: '', arguments: '' };
      calls.set(at, {
        id: call.id + (c.id ?? ''),
        name: call.name + (c.function?.name ?? ''),
        arguments: call.arguments + (c.function?.arguments ?? ''),
      });
    }
  }
  return { content, toolCalls: [...calls.values()], ...(usage && { usage }) };
}

function parse(text: string): WireBody | null {
  try {
    return JSON.parse(text) as WireBody;
  } catch {
    return null;
  }
}

const events = (stream: string): (WireBody | null)[] =>
  stream.split('\n').filter((l) => l.startsWith('data: ') && !l.includes('[DONE]')).map((l) => parse(l.slice(6)));
