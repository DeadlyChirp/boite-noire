import { fork } from './fork.ts';
import { wilson, type Rate } from './stats.ts';
import type { Intervention, Tape } from './tape.ts';
import type { Agent, Boundary } from './types.ts';

export interface Variant<C> { label: string; change: Intervention; config?: C }
export interface BlameRun { label: string; action: string; tape: Tape }
export interface Blame { changed: Rate; endings: Record<string, number>; runs: BlameRun[] }

export function endingOf(tape: Tape): string {
  const last = tape.at(-1);
  if (last?.kind !== 'run.end') throw new Error('unfinished run');
  return last.data.action;
}

/** Of all the variants of one step, how many change the ending? Each variant is a run, not an opinion. */
export async function blame<C>(agent: Agent<C>, config: C, parent: Tape, variants: Variant<C>[], live: (v: Variant<C>) => Boundary): Promise<Blame> {
  const before = endingOf(parent);
  const runs = await Promise.all(variants.map(async (v) => {
    const tape = await fork(agent, v.config ?? config, parent, v.change, live(v));
    return { label: v.label, action: endingOf(tape), tape };
  }));
  const endings: Record<string, number> = {};
  for (const { action } of runs) endings[action] = (endings[action] ?? 0) + 1;
  return { changed: wilson(runs.filter((r) => r.action !== before).length, runs.length), endings, runs };
}
