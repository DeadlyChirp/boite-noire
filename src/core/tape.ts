import { canonical, sha256 } from './canonical.ts';
import type { ModelRequest, RunEnd, ToolCall, Usage } from './types.ts';

export type Intervention =
  | { type: 'tool-result'; at: number; content: string }
  | { type: 'model-call'; at: number; call: ToolCall }
  | { type: 'config'; at: 0; label: string };

export interface EventData {
  'run.start': { config: unknown; note?: string };
  clock: { now: string };
  'llm.request': ModelRequest;
  /** `raw` is only written by the proxy: the exact bytes to serve again, streamed or not. */
  'llm.response': { content: string; toolCalls: ToolCall[]; ms: number; usage?: Usage; raw?: { status: number; type: string; body: string } };
  'tool.call': ToolCall;
  'tool.result': { id: string; content: string; ms: number };
  fork: { parent: string; intervention: Intervention };
  'run.end': RunEnd;
}

export type Kind = keyof EventData;

export type TapeEvent = {
  [K in Kind]: { seq: number; kind: K; t: number; data: EventData[K]; prev: string; hash: string };
}[Kind];

/** Append-only: each event carries the hash of the one before it. */
export type Tape = TapeEvent[];

const KINDS: ReadonlySet<string> = new Set<Kind>([
  'run.start', 'clock', 'llm.request', 'llm.response', 'tool.call', 'tool.result', 'fork', 'run.end',
]);

export const head = (tape: Tape): string => tape.at(-1)?.hash ?? '';

const digest = (e: Omit<TapeEvent, 'hash'>): Promise<string> =>
  sha256(canonical({ seq: e.seq, kind: e.kind, t: e.t, data: e.data, prev: e.prev }));

export async function append<K extends Kind>(tape: Tape, kind: K, data: EventData[K]): Promise<void> {
  const last = tape.at(-1);
  const ms = 'ms' in data && typeof data.ms === 'number' ? data.ms : 0;
  const event = { seq: tape.length, kind, t: (last?.t ?? 0) + ms, data, prev: last?.hash ?? '' };
  tape.push({ ...event, hash: await digest(event as Omit<TapeEvent, 'hash'>) } as TapeEvent);
}

export type Verdict = { ok: true } | { ok: false; at: number; reason: 'link' | 'content' };

export async function verify(tape: Tape): Promise<Verdict> {
  let prev = '';
  for (const [at, event] of tape.entries()) {
    if (event.prev !== prev || event.seq !== at) return { ok: false, at, reason: 'link' };
    if ((await digest(event)) !== event.hash) return { ok: false, at, reason: 'content' };
    prev = event.hash;
  }
  return { ok: true };
}

export const serializeTape = (tape: Tape): string => tape.map((e) => JSON.stringify(e)).join('\n') + '\n';

export function parseTape(text: string): Tape {
  return text.split('\n').flatMap((line, i) => {
    if (!line.trim()) return [];
    let e: unknown;
    try {
      e = JSON.parse(line);
    } catch {
      throw new Error(`line ${i + 1} is not JSON`);
    }
    if (!isEvent(e)) throw new Error(`line ${i + 1} is not a tape event`);
    return [e];
  });
}

function isEvent(e: unknown): e is TapeEvent {
  if (typeof e !== 'object' || e === null) return false;
  const v = e as Record<string, unknown>;
  return (
    typeof v.seq === 'number' && typeof v.t === 'number' && typeof v.kind === 'string' && KINDS.has(v.kind) &&
    typeof v.data === 'object' && v.data !== null && typeof v.prev === 'string' && typeof v.hash === 'string'
  );
}
