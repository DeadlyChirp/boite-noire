import { endingOf } from '../src/core/blame.ts';
import { parseTape, type Tape } from '../src/core/tape.ts';
import { parseReading, readingText } from '../src/scenario/coldstore.ts';
import { reasonOf, runAt, tapeAt, dial } from './flights.ts';
import { num, t, type Ending, type ShownVersion } from './i18n.ts';

const VERSIONS: ShownVersion[] = ['original', 'fixed', 'both'];
/** A typical live flight costs less than 5 neurons. Used only to show a rough number of flights left. */
const TYPICAL = 5;
const PRESETS = {
  offline: ['{"error": "probe offline since 02:40"}', readingText('in-box', dial.incident.box)],
  fahrenheit: ['{"fridge": "F7", "probe": "wall", "temp_f": 47.3}', readingText('in-box', dial.incident.box)],
  reset: [readingText('wall', dial.incident.wall), readingText('in-box', dial.incident.box)],
} as const;

type Outcome =
  | { kind: 'idle' }
  | { kind: 'flying' }
  | { kind: 'live'; tape: Tape; neurons: number }
  | { kind: 'fallback'; error: string; tape: Tape; wall: number }
  | { kind: 'badfile'; why: string };

export class FlightView {
  readonly #root: HTMLElement;
  readonly #onTape: (tape: Tape, source: { live: true } | { file: string }) => void;
  #wall: string = PRESETS.reset[0];
  #box: string = PRESETS.reset[1];
  #version: ShownVersion = 'original';
  #outcome: Outcome = { kind: 'idle' };
  #left: number | null | undefined;

  constructor(root: HTMLElement, onTape: (tape: Tape, source: { live: true } | { file: string }) => void) {
    this.#root = root;
    this.#onTape = onTape;
    const near = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      near.disconnect();
      void this.#askBudget();
    }, { rootMargin: '400px' });
    near.observe(root);
  }

  async #askBudget(): Promise<void> {
    try {
      const response = await fetch('/api/budget');
      if (!response.ok) throw new Error(String(response.status));
      this.#left = ((await response.json()) as { left: number }).left;
    } catch {
      this.#left = null;
    }
    this.render();
  }

  async #fly(): Promise<void> {
    if (this.#outcome.kind === 'flying') return;
    this.#outcome = { kind: 'flying' };
    this.render();
    let error = 'offline';
    try {
      const response = await fetch('/api/fork', { method: 'POST', body: JSON.stringify({ version: this.#version, wall: this.#wall, box: this.#box }) });
      const body = (await response.json()) as { tape?: string; neurons?: number; error?: string };
      if (response.ok && body.tape) {
        this.#outcome = { kind: 'live', tape: parseTape(body.tape), neurons: body.neurons ?? 0 };
        await this.#askBudget();
        return;
      }
      error = body.error ?? 'offline';
    } catch {
      // Network down or no worker behind the page: same answer to the visitor, the recordings.
    }
    const asked = parseReading(this.#wall)?.temp ?? dial.incident.wall;
    const values = dial.forks.map((f) => f.wall);
    const wall = Math.min(values.at(-1)!, Math.max(values[0]!, Math.round(asked * 10) / 10));
    this.#outcome = { kind: 'fallback', error, tape: await tapeAt(wall), wall };
    this.render();
  }

  render(): void {
    const form = document.createElement('form');
    form.className = 'flight';
    const field = (name: string, value: string, set: (v: string) => void) => {
      const label = document.createElement('label');
      label.append(name);
      const area = document.createElement('textarea');
      area.rows = 2;
      area.maxLength = 400;
      area.spellcheck = false;
      area.value = value;
      area.addEventListener('input', () => set(area.value));
      label.append(area);
      return label;
    };
    const presets = document.createElement('div');
    presets.className = 'presets';
    for (const [name, [wall, box]] of Object.entries(PRESETS) as [keyof typeof PRESETS, readonly [string, string]][]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = t().presets[name];
      button.addEventListener('click', () => { this.#wall = wall; this.#box = box; this.render(); });
      presets.append(button);
    }
    const versions = document.createElement('fieldset');
    for (const name of VERSIONS) {
      const label = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'version';
      radio.checked = name === this.#version;
      radio.addEventListener('change', () => { this.#version = name; });
      label.append(radio, t().version[name].tab);
      versions.append(label);
    }
    const go = document.createElement('button');
    go.className = 'primary';
    const flying = this.#outcome.kind === 'flying';
    // Not `disabled`: the button would lose the keyboard focus in the middle of the flight.
    go.setAttribute('aria-disabled', String(flying));
    go.textContent = flying ? t().flying : t().fly;
    const budget = document.createElement('p');
    budget.className = 'note';
    budget.textContent = this.#left === undefined ? '' : this.#left === null ? t().budgetOffline : t().budget(Math.floor(this.#left / TYPICAL));
    const probes = document.createElement('div');
    probes.className = 'probes';
    probes.append(field(t().flightWall, this.#wall, (v) => { this.#wall = v; }), field(t().flightBox, this.#box, (v) => { this.#box = v; }), presets);
    const launch = document.createElement('div');
    launch.className = 'launch';
    launch.append(versions, go, budget);
    form.append(probes, launch);
    form.addEventListener('submit', (e) => { e.preventDefault(); void this.#fly(); });

    const controls = () => [...this.#root.querySelectorAll<HTMLElement>('button, textarea, input')];
    const focused = controls().indexOf(document.activeElement as HTMLElement);
    this.#root.replaceChildren(form, this.#result(), this.#fileInput());
    controls()[focused]?.focus({ preventScroll: true });
  }

  #result(): HTMLElement {
    const box = document.createElement('div');
    box.className = 'landing';
    box.setAttribute('role', 'status');
    const outcome = this.#outcome;
    const line = (text: string, cls = '') => {
      const p = document.createElement('p');
      p.className = cls;
      p.textContent = text;
      box.append(p);
    };
    if (outcome.kind === 'badfile') line(t().badFile(outcome.why));
    if (outcome.kind === 'fallback') {
      line(t().flightError[outcome.error] ?? t().flightError.offline!);
      line(t().fallback(num(outcome.wall), t().done[runAt(outcome.wall).action]));
    }
    if (outcome.kind === 'live') {
      const end = outcome.tape.at(-1)!;
      line(t().flightDone(t().done[endingOf(outcome.tape) as Ending] ?? endingOf(outcome.tape), num(end.t / 1000, 1)), 'total');
      const words = document.createElement('q');
      words.lang = 'en';
      words.textContent = end.kind === 'run.end' ? reasonOf(end.data.detail) : '';
      box.append(words);
    }
    if (outcome.kind === 'live' || outcome.kind === 'fallback') {
      const see = document.createElement('button');
      see.type = 'button';
      see.textContent = t().seeTape;
      see.addEventListener('click', () => this.#onTape(outcome.tape, { live: true }));
      if (outcome.kind === 'live') box.append(see);
    }
    return box;
  }

  #fileInput(): HTMLElement {
    const block = document.createElement('div');
    block.className = 'file';
    const label = document.createElement('label');
    label.className = 'pick';
    label.append(t().drop);
    const input = document.createElement('input');
    input.type = 'file';
    input.className = 'sr';
    input.accept = '.jsonl,application/x-ndjson,application/json';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const tape = parseTape(await file.text());
        if (!tape.length) throw new Error('0');
        this.#onTape(tape, { file: file.name });
      } catch (error) {
        this.#outcome = { kind: 'badfile', why: error instanceof Error ? error.message : String(error) };
        this.render();
      }
    });
    label.append(input);
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = t().dropNote;
    block.append(label, note);
    return block;
  }
}
