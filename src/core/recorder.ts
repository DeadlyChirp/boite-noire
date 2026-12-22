import { append, type Tape } from './tape.ts';
import type { Agent, Boundary } from './types.ts';

/** Runs the agent and writes both sides of every exchange on the tape, in the order they happen. */
export async function record<C>(agent: Agent<C>, config: C, world: Boundary, note?: string): Promise<Tape> {
  const tape: Tape = [];
  await fly(agent, config, world, tape, note);
  return tape;
}

export async function fly<C>(agent: Agent<C>, config: C, world: Boundary, tape: Tape, note?: string): Promise<void> {
  await append(tape, 'run.start', { config, note });
  const end = await agent(config, {
    async clock() {
      const now = await world.clock();
      await append(tape, 'clock', { now });
      return now;
    },
    async model(request) {
      // A copy, because agents keep pushing to the same messages array.
      await append(tape, 'llm.request', structuredClone(request));
      const answer = await world.model(request);
      await append(tape, 'llm.response', answer);
      return answer;
    },
    async tool(call) {
      await append(tape, 'tool.call', call);
      const answer = await world.tool(call);
      await append(tape, 'tool.result', { id: call.id, content: answer.content, ms: answer.ms });
      return answer;
    },
  });
  await append(tape, 'run.end', end);
}
