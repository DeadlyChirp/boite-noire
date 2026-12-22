import { verify, type Tape, type TapeEvent } from '../src/core/tape.ts';
import { parseReading } from '../src/scenario/coldstore.ts';
import { reasonOf } from './flights.ts';
import { num, t, type Ending } from './i18n.ts';

const LANE = { 'run.start': 0, clock: 0, 'run.end': 0, fork: 0, 'llm.request': 1, 'llm.response': 1, 'tool.call': 2, 'tool.result': 2 } as const;

const short = (hash: string) => (hash ? `${hash.slice(0, 8)}…${hash.slice(-4)}` : '∅');

/** What a person would say about this event, in a few words. */
function gist(e: TapeEvent): string {
  switch (e.kind) {
    case 'run.start':
      return '';
    case 'clock':
      return e.data.now;
    case 'llm.request':
      return `${e.data.messages.length} messages`;
    case 'llm.response': {
      const name = e.data.toolCalls[0]?.name;
      return name ? (t().toolName[name] ?? name) : e.data.content.slice(0, 24);
    }
    case 'tool.call':
      return t().toolName[e.data.name] ?? e.data.name;
    case 'tool.result': {
      const reading = parseReading(e.data.content);
      return reading ? `${num(reading.temp)} °C` : e.data.content.slice(0, 18);
    }
    case 'fork':
      return '';
    case 'run.end':
      return t().toolName[e.data.action] ?? t().done[e.data.action as Ending] ?? e.data.action;
  }
}

/** The raw content, in the order a reader needs it: what was said first, the parameters after. */
function raw(e: TapeEvent): string {
  if (e.kind === 'run.start') {
    const { system, ...rest } = (e.data.config ?? {}) as { system?: string };
    return `${system ?? ''}\n\n${JSON.stringify(rest, null, 2)}`.trim();
  }
  if (e.kind === 'llm.request') {
    const { messages, tools, ...rest } = e.data;
    const said = messages.map((m) => `[${m.role}] ${m.content}${(m.tool_calls ?? []).map((c) => `→ ${c.function.name} ${c.function.arguments}`).join('')}`);
    return [...said, `[tools] ${tools.map((x) => x.function.name).join(', ')}`, JSON.stringify(rest)].join('\n\n');
  }
  if (e.kind === 'tool.result') return e.data.content;
  if (e.kind === 'run.end') return `${e.data.action}\n${reasonOf(e.data.detail)}`;
  return JSON.stringify(e.data, null, 2);
}

/** The tape itself: three lanes, one pen line, one button per event. */
export class TapeView {
  readonly #root: HTMLElement;
  #tape: Tape = [];
  #open = 0;
  #broken: number | null = null;
  /** An altered copy, on display only: replaying and saving still use the real tape. */
  #forged: { tape: Tape; at: number } | null = null;

  constructor(root: HTMLElement) {
    this.#root = root;
    root.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step || !(e.target as HTMLElement).matches('.event')) return;
      e.preventDefault();
      this.open(Math.min(this.#tape.length - 1, Math.max(0, this.#open + step)));
      this.#root.querySelector<HTMLElement>('.event[aria-pressed="true"]')?.focus();
    });
  }

  get tape(): Tape {
    return this.#tape;
  }

  /** Opens on what the visitor cares about: the changed event, else the last one read before the decision. */
  async show(tape: Tape): Promise<number | null> {
    this.#tape = tape;
    this.#forged = null;
    const verdict = await verify(tape);
    this.#broken = verdict.ok ? null : verdict.at;
    const fork = tape.findLastIndex((e) => e.kind === 'fork');
    this.#open = this.#broken ?? (fork >= 0 ? fork + 1 : tape.findLastIndex((e) => e.kind === 'run.end'));
    this.render();
    return this.#broken;
  }

  showForged(tape: Tape, at: number): void {
    this.#forged = { tape, at };
    this.open(at);
  }

  restore(): void {
    this.#forged = null;
    this.render();
  }

  open(at: number): void {
    this.#open = at;
    this.render();
  }

  /** Lights the events one by one, at the pace of the replay. */
  async light(): Promise<void> {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const event of this.#root.querySelectorAll<HTMLElement>('.event')) {
      event.classList.add('lit');
      await new Promise((r) => setTimeout(r, 45));
    }
    setTimeout(() => this.#root.querySelectorAll('.lit').forEach((e) => e.classList.remove('lit')), 500);
  }

  render(): void {
    const tape = this.#forged?.tape ?? this.#tape;
    const broken = this.#forged?.at ?? this.#broken;
    const n = tape.length;
    if (!n) return;
    const pen = tape.map((e, i) => ({ x: i + 0.5, y: LANE[e.kind] + 0.5 }));
    const across = pen.map((p, i) => `${i ? `H${p.x}` : `M${p.x}`} ${i ? `V${p.y}` : p.y}`).join('');
    const down = pen.map((p, i) => (i ? `V${p.x}H${p.y}` : `M${p.y} ${p.x}`)).join('');
    const line = (cls: string, path: string, w: number, h: number) =>
      `<svg class="pen ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${path}"/></svg>`;

    const film = document.createElement('div');
    film.className = 'film';
    film.style.setProperty('--n', String(n));
    film.innerHTML = line('across', across, n, 3) + line('down', down, 3, n);
    t().lanes.forEach((name, i) => {
      const label = document.createElement('span');
      label.className = 'lane';
      label.style.setProperty('--lane', String(i + 1));
      label.textContent = name;
      film.append(label);
    });
    tape.forEach((e, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `event k-${e.kind.replace('.', '-')}`;
      button.style.setProperty('--i', String(i + 1));
      button.style.setProperty('--lane', String(LANE[e.kind] + 1));
      button.setAttribute('aria-pressed', String(i === this.#open));
      button.tabIndex = i === this.#open ? 0 : -1;
      if (broken !== null && i >= broken) button.classList.add(i === broken ? 'break' : 'broken');
      const name = document.createElement('span');
      name.textContent = t().event[e.kind];
      const said = document.createElement('b');
      said.textContent = gist(e);
      button.append(name, said);
      button.addEventListener('click', () => this.open(i));
      film.append(button);
    });

    const e = tape[this.#open]!;
    const detail = document.createElement('div');
    detail.className = 'detail';
    const title = document.createElement('h3');
    title.textContent = `${e.seq}. ${t().event[e.kind]}`;
    const time = document.createElement('span');
    time.textContent = `+${num(e.t / 1000, 2)} s`;
    title.append(' ', time);
    const text = document.createElement('pre');
    text.lang = 'en';
    text.tabIndex = 0;
    text.textContent = raw(e);
    const prints = document.createElement('p');
    prints.className = 'prints';
    for (const [name, hash] of [[t().hash, e.hash], [t().previous, e.prev]] as const) {
      const code = document.createElement('code');
      code.textContent = short(hash);
      code.title = hash;
      const item = document.createElement('span');
      item.append(`${name} `, code);
      prints.append(item);
    }
    detail.append(title, text, prints);
    const focused = this.#root.contains(document.activeElement) && document.activeElement?.matches('.event');
    this.#root.replaceChildren(film, detail);
    if (focused) film.querySelector<HTMLElement>('.event[aria-pressed="true"]')?.focus();
  }
}
