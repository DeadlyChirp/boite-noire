import { fly } from './recorder.ts';
import { append, type EventData, type Kind, type Tape } from './tape.ts';
import type { Agent, Boundary, ModelAnswer, ModelRequest, ToolAnswer, ToolCall } from './types.ts';

/** The agent asked for something the tape does not hold: its code, its prompt or its tools have changed. */
export class Divergence extends Error {
  readonly at: number;
  readonly path: string;
  readonly recorded: unknown;
  readonly asked: unknown;
  constructor(at: number, path: string, recorded: unknown, asked: unknown) {
    super(`event ${at} diverges at ${path}: recorded ${show(recorded)}, asked ${show(asked)}`);
    this.name = 'Divergence';
    this.at = at;
    this.path = path;
    this.recorded = recorded;
    this.asked = asked;
  }
}

const show = (v: unknown): string => {
  const text = JSON.stringify(v) ?? 'nothing';
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
};

export interface Served { model: number; tool: number; clock: number }

/** Answers from the tape. It has no reference to a model or a tool, so it cannot call one. */
export class Player implements Boundary {
  readonly served: Served = { model: 0, tool: 0, clock: 0 };
  readonly #recorded: Tape;
  readonly #out: Tape;
  #at = 0;

  constructor(recorded: Tape, out: Tape) {
    this.#recorded = recorded;
    this.#out = out;
  }

  /** Fork marks are part of the tape but not of the agent, so the player writes them back itself. */
  async copyForks(): Promise<void> {
    for (let e = this.#recorded[this.#at]; e?.kind === 'fork'; e = this.#recorded[this.#at]) {
      await append(this.#out, 'fork', e.data);
      this.#at += 1;
    }
  }

  async take<K extends Kind>(kind: K, asked?: EventData[K]): Promise<EventData[K]> {
    await this.copyForks();
    const at = this.#at;
    const event = this.#recorded[at];
    if (!event) throw new Divergence(at, '(end of tape)', undefined, kind);
    if (event.kind !== kind) throw new Divergence(at, 'kind', event.kind, kind);
    if (asked !== undefined) {
      const gap = firstDifference(event.data, asked);
      if (gap) throw new Divergence(at, gap.path, gap.a, gap.b);
    }
    this.#at += 1;
    return event.data as EventData[K];
  }

  async clock(): Promise<string> {
    const { now } = await this.take('clock');
    this.served.clock += 1;
    return now;
  }

  async model(request: ModelRequest): Promise<ModelAnswer> {
    await this.take('llm.request', request);
    const answer = await this.take('llm.response');
    this.served.model += 1;
    return answer;
  }

  async tool(call: ToolCall): Promise<ToolAnswer> {
    await this.take('tool.call', call);
    const { content, ms } = await this.take('tool.result');
    this.served.tool += 1;
    return { content, ms };
  }
}

export async function replay<C>(agent: Agent<C>, config: C, recorded: Tape): Promise<{ tape: Tape; served: Served }> {
  const tape: Tape = [];
  const player = new Player(recorded, tape);
  await player.copyForks();
  const start = await player.take('run.start');
  await fly(agent, config, player, tape, start.note);
  const end = tape.at(-1);
  if (end?.kind === 'run.end') await player.take('run.end', end.data);
  return { tape, served: player.served };
}

interface Gap { path: string; a: unknown; b: unknown }

export function firstDifference(a: unknown, b: unknown, path = ''): Gap | null {
  if (Object.is(a, b)) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return { path, a, b };
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const next = Array.isArray(a) ? `${path}[${key}]` : path ? `${path}.${key}` : key;
    const gap = firstDifference(left[key], right[key], next);
    if (gap) return gap;
  }
  return null;
}
