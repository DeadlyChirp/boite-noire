import type { DialRun } from './flights.ts';
import { num, t } from './i18n.ts';

const INK = { destroy_lot: '#17120e', release_lot: '#fffdf7', call_pharmacist: '#ff4f00', none: '#8a8178' } as const;

/**
 * One number, three ways to move it: drag the digits, drag the slider, press the arrow keys.
 * The strip behind the slider prints the ending of each value already visited, like a pen on recorder paper.
 */
export class Dial {
  readonly #input: HTMLInputElement;
  readonly #trace: HTMLCanvasElement;
  readonly #runs: readonly DialRun[];
  readonly #seen: Set<number>;
  readonly #onChange: (run: DialRun, byHand: boolean) => void;
  #index: number;
  #touched = false;

  constructor(runs: readonly DialRun[], start: number, onChange: (run: DialRun, byHand: boolean) => void) {
    this.#input = document.querySelector<HTMLInputElement>('#dial')!;
    this.#trace = document.querySelector<HTMLCanvasElement>('#trace')!;
    this.#runs = runs;
    this.#index = runs.findIndex((r) => r.wall === start);
    this.#seen = new Set([this.#index]);
    this.#onChange = onChange;

    this.#input.addEventListener('input', () => {
      this.#touched = true;
      this.#go(Math.round((Number(this.#input.value) - runs[0]!.wall) * 10), true);
    });
    this.#dragDigits(document.querySelector<HTMLElement>('#number')!);
    new ResizeObserver(() => this.#print()).observe(this.#trace);
    this.refresh();
    this.#invite();
  }

  get position(): number {
    return this.#index / (this.#runs.length - 1);
  }

  refresh(): void {
    const run = this.#runs[this.#index]!;
    this.#input.setAttribute('aria-valuetext', t().sliderText(num(run.wall), t().done[run.action]));
    this.#print();
  }

  #go(index: number, byHand: boolean): void {
    const next = Math.min(this.#runs.length - 1, Math.max(0, index));
    if (next === this.#index) return;
    // A fast drag skips values: print them too, the pen does not jump.
    for (let i = Math.min(next, this.#index); i <= Math.max(next, this.#index); i += 1) this.#seen.add(i);
    this.#index = next;
    const run = this.#runs[next]!;
    this.#input.value = String(run.wall);
    this.refresh();
    this.#onChange(run, byHand);
  }

  #dragDigits(digits: HTMLElement): void {
    let startX = 0;
    let startIndex = 0;
    digits.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      startX = e.clientX;
      startIndex = this.#index;
      digits.setPointerCapture(e.pointerId);
      digits.classList.add('held');
    });
    digits.addEventListener('pointermove', (e) => {
      if (!digits.hasPointerCapture(e.pointerId)) return;
      this.#touched = true;
      this.#go(startIndex + Math.round((e.clientX - startX) / 7), true);
    });
    const release = () => digits.classList.remove('held');
    digits.addEventListener('pointerup', () => { release(); this.#input.focus({ preventScroll: true }); });
    digits.addEventListener('pointercancel', release);
  }

  /** Once, the number moves a little on its own, to show that it can. It stays inside values with the same ending. */
  #invite(): void {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const home = this.#index;
    [1, 2, 3, 4, 3, 2, 1, 0].forEach((offset, i) => setTimeout(() => { if (!this.#touched) this.#go(home + offset, false); }, 1100 + i * 85));
  }

  #print(): void {
    const { width, height } = this.#trace.getBoundingClientRect();
    const density = Math.min(devicePixelRatio, 2);
    this.#trace.width = Math.round(width * density);
    this.#trace.height = Math.round(height * density);
    const g = this.#trace.getContext('2d')!;
    g.scale(density, density);
    const cell = width / this.#runs.length;
    for (const i of this.#seen) {
      g.fillStyle = INK[this.#runs[i]!.action];
      const left = Math.floor(i * cell);
      g.fillRect(left, 0, Math.ceil((i + 1) * cell) - left, height);
    }
  }
}
