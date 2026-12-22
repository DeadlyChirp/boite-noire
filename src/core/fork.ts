import { Player } from './player.ts';
import { fly } from './recorder.ts';
import { append, head, type Intervention, type Tape } from './tape.ts';
import type { Agent, Boundary, ModelRequest, ToolCall } from './types.ts';

const TARGET = { 'tool-result': 'tool.result', 'model-call': 'llm.response' } as const;

/**
 * Same run up to event `at`, one change there, then the rest for real.
 * Before `at` everything comes from the parent tape, so the prefix costs nothing and is identical.
 */
export async function fork<C>(agent: Agent<C>, config: C, parent: Tape, change: Intervention, live: Boundary): Promise<Tape> {
  const tape: Tape = [];
  const mark = { parent: head(parent), intervention: change };
  if (change.type === 'config') {
    await append(tape, 'fork', mark);
    await fly(agent, config, live, tape);
    return tape;
  }

  const target = parent[change.at];
  if (target?.kind !== TARGET[change.type]) {
    throw new Error(`cannot apply ${change.type} at event ${change.at}: expected ${TARGET[change.type]}, found ${target?.kind ?? 'nothing'}`);
  }

  const player = new Player(parent, tape);
  /** Checks the question against the parent, then says where its answer falls relative to the fork point. */
  const side = async (kind: 'llm.request' | 'tool.call', asked: ModelRequest | ToolCall): Promise<'before' | 'here' | 'after'> => {
    if (tape.length > change.at) return 'after';
    await player.take(kind, asked);
    await player.copyForks();
    return tape.length < change.at ? 'before' : 'here';
  };

  await player.copyForks();
  const start = await player.take('run.start');
  await fly(agent, config, {
    clock: () => (tape.length <= change.at ? player.clock() : live.clock()),
    model: async (request) => {
      const where = await side('llm.request', request);
      if (where === 'before') return player.take('llm.response');
      if (where === 'after') return live.model(request);
      await append(tape, 'fork', mark);
      if (change.type !== 'model-call') throw new Error('unreachable: target kind was checked');
      return { content: '', toolCalls: [change.call], ms: 0 };
    },
    tool: async (call) => {
      const where = await side('tool.call', call);
      if (where === 'before') return player.take('tool.result');
      if (where === 'after') return live.tool(call);
      await append(tape, 'fork', mark);
      if (change.type !== 'tool-result') throw new Error('unreachable: target kind was checked');
      return { content: change.content, ms: 0 };
    },
  }, tape, start.note);
  return tape;
}
