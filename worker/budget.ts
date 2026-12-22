/** Neurons kept aside for a run before it starts: more than the longest run seen in the recordings. */
export const RESERVE = 15;

export interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
}

interface Day { date: string; spent: number; flying: number; visitors: Record<string, number> }
export type Reservation = { ok: true } | { ok: false; reason: 'budget' | 'visitor' };

/** One counter for the whole site, in a Durable Object, so two visitors cannot spend the same neuron. */
export class Budget {
  readonly #storage: Storage;
  readonly #limits: { cap: number; perVisitor: number };

  constructor(storage: Storage, limits: { cap: number; perVisitor: number }) {
    this.#storage = storage;
    this.#limits = limits;
  }

  /** Workers AI counts by UTC day, so this does too. */
  async #today(now: number): Promise<Day> {
    const date = new Date(now).toISOString().slice(0, 10);
    const day = await this.#storage.get<Day>('day');
    return day?.date === date ? day : { date, spent: 0, flying: 0, visitors: {} };
  }

  async reserve(visitor: string, now: number): Promise<Reservation> {
    const day = await this.#today(now);
    const flights = day.visitors[visitor] ?? 0;
    if (flights >= this.#limits.perVisitor) return { ok: false, reason: 'visitor' };
    if (day.spent + (day.flying + 1) * RESERVE > this.#limits.cap) return { ok: false, reason: 'budget' };
    day.visitors[visitor] = flights + 1;
    day.flying += 1;
    await this.#storage.put('day', day);
    return { ok: true };
  }

  async settle(neurons: number, now: number): Promise<void> {
    const day = await this.#today(now);
    day.flying = Math.max(0, day.flying - 1);
    day.spent += neurons;
    await this.#storage.put('day', day);
  }

  async left(now: number): Promise<number> {
    const day = await this.#today(now);
    return Math.max(0, Math.round((this.#limits.cap - day.spent - day.flying * RESERVE) * 10) / 10);
  }
}
