import type { Action } from '../src/scenario/rule.ts';

const COUNT = 1200;
const WAVE = 380;
const FLIP = 160;

/**
 * One mark per dose, 1,200 of them. Full: kept. Hollow: waiting for a human. Struck out: destroyed.
 * A change of ending runs through the crates as a wave, and can be interrupted by the next one.
 */
export class Doses {
  readonly #canvas: HTMLCanvasElement;
  readonly #ink: CanvasRenderingContext2D;
  readonly #calm = matchMedia('(prefers-reduced-motion: reduce)');
  #from: Action;
  #to: Action;
  #started = -Infinity;
  #origin = 0.5;
  #frame = 0;
  #columns = 60;

  constructor(canvas: HTMLCanvasElement, first: Action) {
    this.#canvas = canvas;
    this.#ink = canvas.getContext('2d')!;
    this.#from = first;
    this.#to = first;
    new ResizeObserver(() => this.#resize()).observe(canvas);
  }

  /** `origin` is where the visitor's hand is, from 0 to 1: the wave starts there. */
  show(ending: Action, origin: number): void {
    if (ending === this.#to) return;
    this.#from = this.#to;
    this.#to = ending;
    this.#origin = origin;
    this.#started = this.#calm.matches ? -Infinity : performance.now();
    this.#request();
  }

  #request(): void {
    if (!this.#frame) this.#frame = requestAnimationFrame((now) => { this.#frame = 0; this.#draw(now); });
  }

  #resize(): void {
    const { width, height } = this.#canvas.getBoundingClientRect();
    const density = Math.min(devicePixelRatio, 2);
    this.#canvas.width = Math.round(width * density);
    this.#canvas.height = Math.round(height * density);
    // The number of columns, among the divisors of 1,200, that gives marks closest to the shape of a vial (1 to 1.7).
    let best = Infinity;
    for (const columns of [24, 25, 30, 40, 48, 50, 60, 75, 80, 100, 120]) {
      const gap = Math.abs(Math.log((height / (COUNT / columns)) / (width / columns) / 1.7));
      if (gap < best) { best = gap; this.#columns = columns; }
    }
    this.#request();
  }

  #draw(now: number): void {
    const { width, height } = this.#canvas;
    const rows = COUNT / this.#columns;
    const cellW = width / this.#columns;
    const cellH = height / rows;
    const age = now - this.#started;
    const g = this.#ink;
    g.clearRect(0, 0, width, height);
    for (let i = 0; i < COUNT; i += 1) {
      const column = i % this.#columns;
      const row = Math.floor(i / this.#columns);
      const distance = Math.hypot((column + 0.5) / this.#columns - this.#origin, (1 - (row + 0.5) / rows) * 0.35);
      const turn = Math.min(1, Math.max(0, (age - distance * WAVE) / FLIP));
      const ending = turn < 0.5 ? this.#from : this.#to;
      const squash = turn > 0 && turn < 1 ? Math.abs(turn * 2 - 1) : 1;
      this.#vial((column + 0.5) * cellW, (row + 0.5) * cellH, cellW * 0.52 * squash, cellH * 0.74, ending);
    }
    if (age < WAVE * 1.2 + FLIP) this.#request();
  }

  #vial(x: number, y: number, w: number, h: number, ending: Action): void {
    const g = this.#ink;
    const left = x - w / 2;
    const top = y - h / 2;
    const cap = h * 0.2;
    if (ending === 'destroy_lot') {
      g.strokeStyle = '#17120e';
      g.lineWidth = Math.max(1, h * 0.09);
      g.beginPath();
      g.moveTo(left, top);
      g.lineTo(left + w, top + h);
      g.moveTo(left + w, top);
      g.lineTo(left, top + h);
      g.stroke();
      return;
    }
    if (ending === 'release_lot') {
      g.fillStyle = '#fffdf7';
      g.fillRect(left, top + cap * 1.3, w, h - cap * 1.3);
      g.fillRect(left + w * 0.2, top, w * 0.6, cap);
      return;
    }
    const line = Math.max(1, h * 0.08);
    g.strokeStyle = '#fffdf7';
    g.lineWidth = line;
    g.strokeRect(left + line / 2, top + cap * 1.3 + line / 2, Math.max(0, w - line), h - cap * 1.3 - line);
    g.fillStyle = '#fffdf7';
    g.fillRect(left + w * 0.2, top, w * 0.6, cap);
  }
}
