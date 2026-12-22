import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fromCompletion, toCompletionBody } from '../src/core/openai.ts';
import { Store, throughStore } from '../src/core/store.ts';
import type { Boundary, ModelAnswer, ModelRequest } from '../src/core/types.ts';

/**
 * Where the model is. Workers AI over REST when CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are set,
 * else MODEL_URL (a small local worker with an AI binding). Models without the @cf prefix go to Ollama:
 * OLLAMA_URL, by default http://localhost:11434.
 */
function endpoint(model: string): { url: string; headers: Record<string, string> } {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (!model.startsWith('@cf/')) return { url: `${process.env.OLLAMA_URL ?? 'http://localhost:11434'}/v1/chat/completions`, headers };
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env;
  if (account && token) {
    return { url: `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1/chat/completions`, headers: { ...headers, authorization: `Bearer ${token}` } };
  }
  return { url: process.env.MODEL_URL ?? 'http://localhost:8790', headers };
}

/** Options some models need to answer without a hidden reasoning phase. Kept out of the request, so written in DATA.md. */
const extras = (model: string) => (/qwen|glm/.test(model) ? { chat_template_kwargs: { enable_thinking: false }, reasoning_effort: 'none' } : {});

export async function askModel(request: ModelRequest): Promise<ModelAnswer> {
  const { url, headers } = endpoint(request.model);
  for (let attempt = 1; ; attempt += 1) {
    try {
      const started = performance.now();
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...toCompletionBody(request), ...extras(request.model) }),
        signal: AbortSignal.timeout(request.model.startsWith('@cf/') ? 60_000 : 600_000),
      });
      return fromCompletion(await response.json(), request, Math.round(performance.now() - started));
    } catch (error) {
      if (attempt === 4) throw error;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

/** A store on disk. Each new answer is appended at once, so an interrupted sweep resumes for free. */
export function openStore(file: string): { model: Pick<Boundary, 'model'>; store: Store; spent: () => number } {
  mkdirSync('results', { recursive: true });
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
  const store = new Store(lines.map((l) => JSON.parse(l) as [string, ModelAnswer]));
  let neurons = 0;
  const model = throughStore({ model: askModel }, store, (key, answer) => {
    neurons += answer.usage?.neurons ?? 0;
    appendFileSync(file, `${JSON.stringify([key, answer])}\n`);
  });
  return { model, store, spent: () => Math.round(neurons * 10) / 10 };
}

export async function pool<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]!);
    }
  }));
  return out;
}

/** 2.0 to 14.0 without floating point dust. */
export const range = (from: number, to: number, step: number): number[] =>
  Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => Math.round((from + i * step) * 10) / 10);

export function save(name: string, data: unknown): void {
  writeFileSync(`results/${name}.json`, `${JSON.stringify(data, null, 1)}\n`);
  console.log(`results/${name}.json`);
}
