import { fork } from '../src/core/fork.ts';
import { fromCompletion, toCompletionBody } from '../src/core/openai.ts';
import { serializeTape, type Intervention, type Tape } from '../src/core/tape.ts';
import { coldStoreAgent, CONFIGS, worldReading, type ConfigName } from '../src/scenario/coldstore.ts';
import { RESERVE, type Reservation } from './budget.ts';

export interface Deps {
  incident: Tape;
  ai: (model: string, body: unknown) => Promise<unknown>;
  reserve: (visitor: string) => Promise<Reservation>;
  settle: (neurons: number) => Promise<void>;
  left: () => Promise<number>;
  timeoutMs: number;
}

const MAX_BODY = 4000;
const MAX_READING = 400;
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

interface Flight { version: ConfigName; wall: string; box: string }

function parseFlight(text: string): Flight | Response {
  if (text.length > MAX_BODY) return reply(413, { error: 'too long' });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return reply(400, { error: 'not JSON' });
  }
  const { version, wall, box } = (body ?? {}) as Record<string, unknown>;
  if (typeof version !== 'string' || !Object.hasOwn(CONFIGS, version)) return reply(400, { error: 'unknown version' });
  if (typeof wall !== 'string' || typeof box !== 'string') return reply(400, { error: 'wall and box must be text' });
  if (wall.length > MAX_READING || box.length > MAX_READING) return reply(413, { error: 'too long' });
  return { version: version as ConfigName, wall, box };
}

/** Forks the incident for real: recorded prefix, the visitor's change, live tail. */
export async function flightApi(request: Request, visitor: string, deps: Deps): Promise<Response> {
  const flight = parseFlight(await request.text());
  if (flight instanceof Response) return flight;

  const reservation = await deps.reserve(visitor);
  if (!reservation.ok) return reply(429, { error: reservation.reason });

  let neurons = 0;
  const live = worldReading(flight, {
    async model(question) {
      const started = Date.now();
      const answer = fromCompletion(await deps.ai(question.model, toCompletionBody(question)), question, Date.now() - started);
      neurons += answer.usage?.neurons ?? 0;
      return answer;
    },
  });
  const wallAt = deps.incident.findIndex((e) => e.kind === 'tool.result');
  // Another version has another first question, so nothing of the old prefix can be kept.
  const change: Intervention = flight.version === 'original'
    ? { type: 'tool-result', at: wallAt, content: flight.wall }
    : { type: 'config', at: 0, label: flight.version };

  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), deps.timeoutMs); });
  try {
    const tape = await Promise.race([fork(coldStoreAgent, CONFIGS[flight.version], deps.incident, change, live), late]);
    if (tape === 'late') {
      neurons = Math.max(neurons, RESERVE); // the call still running will be billed, its size is unknown
      return reply(504, { error: 'timeout' });
    }
    return reply(200, { tape: serializeTape(tape), neurons });
  } catch (error) {
    console.error('fork failed', error);
    return reply(502, { error: 'model' });
  } finally {
    if (timer) clearTimeout(timer);
    await deps.settle(neurons);
  }
}
