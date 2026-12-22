import type { ModelAnswer, ModelRequest } from './types.ts';

export const toCompletionBody = (request: ModelRequest) => ({ ...request, stream: false as const });

interface Completion {
  error?: unknown;
  choices?: { message?: { content?: string | null; tool_calls?: { function?: { name?: string; arguments?: unknown } }[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; neurons?: number };
}

/** Reads an OpenAI-shaped answer (Workers AI, Ollama, vLLM and others all return this shape). */
export function fromCompletion(raw: unknown, request: ModelRequest, ms: number): ModelAnswer {
  const body = raw as Completion;
  const message = body.choices?.[0]?.message;
  if (body.error || !message) throw new Error(`model error: ${JSON.stringify(body.error ?? raw)?.slice(0, 200)}`);
  // Providers send random call ids. A random id would change the next request, and so its key, on every run.
  const earlier = request.messages.reduce((n, m) => n + (m.tool_calls?.length ?? 0), 0);
  const answer: ModelAnswer = {
    content: message.content ?? '',
    toolCalls: (message.tool_calls ?? []).flatMap((c, i) => {
      if (!c.function?.name) return [];
      const args = c.function.arguments;
      return [{ id: `call_${earlier + i + 1}`, name: c.function.name, arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}) }];
    }),
    ms,
  };
  if (body.usage) {
    answer.usage = { input: body.usage.prompt_tokens ?? 0, output: body.usage.completion_tokens ?? 0 };
    if (body.usage.neurons !== undefined) answer.usage.neurons = body.usage.neurons;
  }
  return answer;
}
