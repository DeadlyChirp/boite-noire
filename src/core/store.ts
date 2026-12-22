import { canonical, sha256 } from './canonical.ts';
import type { Boundary, ModelAnswer, ModelRequest } from './types.ts';

/** The key is the question itself: model, parameters, messages, tools. Same question, same recorded answer. */
export const storeKey = (request: ModelRequest): Promise<string> => sha256(canonical(request));

export class Store {
  readonly #answers = new Map<string, ModelAnswer>();
  readonly #pending = new Map<string, Promise<ModelAnswer>>();
  readonly stats = { hits: 0, misses: 0 };

  constructor(entries: Iterable<[string, ModelAnswer]> = []) {
    for (const [key, answer] of entries) this.#answers.set(key, answer);
  }

  get size(): number {
    return this.#answers.size;
  }

  peek(key: string): ModelAnswer | undefined {
    return this.#answers.get(key);
  }

  async answer(key: string, ask: () => Promise<ModelAnswer>, keep?: (key: string, answer: ModelAnswer) => void): Promise<ModelAnswer> {
    const known = this.#answers.get(key) ?? this.#pending.get(key);
    if (known) {
      this.stats.hits += 1;
      return known;
    }
    this.stats.misses += 1;
    const pending = ask();
    this.#pending.set(key, pending);
    try {
      const answer = await pending;
      this.#answers.set(key, answer);
      keep?.(key, answer);
      return answer;
    } finally {
      this.#pending.delete(key);
    }
  }
}

type ModelPort = Pick<Boundary, 'model'>;

/** `live = null` closes the store: only recorded answers, never a model. */
export function throughStore(live: ModelPort | null, store: Store, keep?: (key: string, answer: ModelAnswer) => void): ModelPort {
  return {
    async model(request) {
      const key = await storeKey(request);
      return store.answer(key, () => {
        if (!live) throw new Error(`not recorded: ${key.slice(0, 12)}`);
        return live.model(request);
      }, keep);
    },
  };
}
