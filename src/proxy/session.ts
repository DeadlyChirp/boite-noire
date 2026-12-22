import { canonical, sha256 } from '../core/canonical.ts';
import { firstDifference } from '../core/player.ts';
import { append, head, type EventData, type Tape } from '../core/tape.ts';
import type { Message, ModelRequest, ToolCall } from '../core/types.ts';
import { summarize } from './wire.ts';

export interface Raw { status: number; type: string; body: string }
export type Upstream = (body: string) => Promise<Raw>;

interface Options {
  command: string;
  /** Tape to answer from. Without it, everything is live. */
  parent?: Tape;
  /** Live model for what the parent does not hold. Without it, an unknown question is a divergence. */
  upstream?: Upstream;
  /** Tool answers to rewrite on the way to the model: call id to new content. */
  changes?: Map<string, string>;
}

/** One agent run seen from its model endpoint. Any language, any framework: the proxy only sees the HTTP side. */
export class Session {
  readonly tape: Tape = [];
  readonly live = { calls: 0 };
  readonly #options: Options;
  readonly #recorded = new Map<string, EventData['llm.response'][]>();
  readonly #questions: ModelRequest[] = [];
  readonly #toolsSeen = new Set<string>();
  #served = 0;
  #forked = false;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: Options) {
    this.#options = options;
  }

  async start(): Promise<void> {
    let question: ModelRequest | undefined;
    for (const e of this.#options.parent ?? []) {
      if (e.kind === 'llm.request') question = e.data;
      if (e.kind === 'llm.response' && question) {
        const key = await sha256(canonical(question));
        this.#recorded.set(key, [...(this.#recorded.get(key) ?? []), e.data]);
        this.#questions.push(question);
      }
    }
    await append(this.tape, 'run.start', { config: { recorder: 'proxy', command: this.#options.command } });
  }

  /** One at a time, even if the agent sends requests in parallel: a tape has one order. */
  handle(text: string): Promise<Raw> {
    const turn = this.#queue.then(() => this.#answer(text));
    this.#queue = turn.catch(() => undefined);
    return turn;
  }

  async #answer(text: string): Promise<Raw> {
    const body = JSON.parse(text) as ModelRequest;
    if (!Array.isArray(body.messages)) throw new Error('not a chat completion request');
    await this.#writeTools(body.messages);
    await append(this.tape, 'llm.request', body);

    const known = this.#recorded.get(await sha256(canonical(body)))?.shift();
    if (known?.raw) {
      this.#served += 1;
      await append(this.tape, 'llm.response', known);
      return known.raw;
    }
    if (!this.#options.upstream) throw new Error(this.#explain(body));
    this.live.calls += 1;
    const started = performance.now();
    const raw = await this.#options.upstream(JSON.stringify(body));
    await append(this.tape, 'llm.response', { ...summarize(raw), ms: Math.round(performance.now() - started), raw });
    return raw;
  }

  /** The proxy never sees a tool run, but the next question carries its answer. */
  async #writeTools(messages: Message[]): Promise<void> {
    const calls = new Map<string, ToolCall>();
    for (const m of messages) {
      for (const c of m.tool_calls ?? []) calls.set(c.id, { id: c.id, name: c.function.name, arguments: c.function.arguments });
      if (m.role !== 'tool' || !m.tool_call_id) continue;
      const id = m.tool_call_id;
      const changed = this.#options.changes?.get(id);
      if (!this.#toolsSeen.has(id)) {
        this.#toolsSeen.add(id);
        await append(this.tape, 'tool.call', calls.get(id) ?? { id, name: '(unknown)', arguments: '{}' });
        if (changed !== undefined) {
          this.#forked = true;
          await append(this.tape, 'fork', { parent: head(this.#options.parent ?? []), intervention: { type: 'tool-result', at: this.tape.length, content: changed } });
        }
        await append(this.tape, 'tool.result', { id, content: changed ?? m.content, ms: 0 });
      }
      if (changed !== undefined) m.content = changed;
    }
  }

  #explain(body: ModelRequest): string {
    const next = this.#questions[this.#served];
    if (!next) return `the agent asked question ${this.#served + 1}, the tape holds ${this.#questions.length}`;
    const gap = firstDifference(next, body);
    return gap ? `question ${this.#served + 1} diverges at ${gap.path}: recorded ${JSON.stringify(gap.a)}, asked ${JSON.stringify(gap.b)}` : 'answer already used';
  }

  async end(code: number | null): Promise<void> {
    await this.#queue;
    await append(this.tape, 'run.end', { action: 'exit', detail: `code ${code ?? 'unknown'}` });
  }

  get missedChange(): boolean {
    return (this.#options.changes?.size ?? 0) > 0 && !this.#forked;
  }
}
