import { DurableObject } from 'cloudflare:workers';
import incidentText from '../results/incident.jsonl';
import { sha256 } from '../src/core/canonical.ts';
import { parseTape } from '../src/core/tape.ts';
import { Budget, type Reservation } from './budget.ts';
import { flightApi } from './flight.ts';

interface Env {
  AI: Ai;
  ASSETS: Fetcher;
  BUDGET: DurableObjectNamespace<BudgetObject>;
  DAILY_NEURONS: string;
  FLIGHTS_PER_VISITOR: string;
}

export class BudgetObject extends DurableObject<Env> {
  readonly #budget: Budget;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#budget = new Budget(ctx.storage, { cap: Number(env.DAILY_NEURONS), perVisitor: Number(env.FLIGHTS_PER_VISITOR) });
  }
  reserve(visitor: string): Promise<Reservation> {
    return this.#budget.reserve(visitor, Date.now());
  }
  settle(neurons: number): Promise<void> {
    return this.#budget.settle(neurons, Date.now());
  }
  left(): Promise<number> {
    return this.#budget.left(Date.now());
  }
}

const incident = parseTape(incidentText);

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const budget = env.BUDGET.get(env.BUDGET.idFromName('site'));
    if (pathname === '/api/budget' && request.method === 'GET') {
      return Response.json({ left: await budget.left(), cap: Number(env.DAILY_NEURONS) }, { headers: { 'cache-control': 'no-store' } });
    }
    if (pathname === '/api/fork' && request.method === 'POST') {
      // Hashed with the day, so the counter never holds an address and yesterday cannot be linked to today.
      const visitor = (await sha256(`${new Date().toISOString().slice(0, 10)} ${request.headers.get('cf-connecting-ip') ?? 'local'}`)).slice(0, 16);
      return flightApi(request, visitor, {
        incident,
        ai: (model, body) => env.AI.run(model as Parameters<Ai['run']>[0], body as never),
        reserve: (v) => budget.reserve(v),
        settle: (n) => budget.settle(n),
        left: () => budget.left(),
        timeoutMs: 30_000,
      });
    }
    return Response.json({ error: 'not found' }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
