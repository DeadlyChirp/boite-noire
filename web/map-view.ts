import { LIMIT, type Verdict } from '../src/scenario/rule.ts';
import { live, loadMap, type LoadedMap } from './flights.ts';
import { day, num, percent, t, type ShownVersion } from './i18n.ts';

const VERSIONS: ShownVersion[] = ['original', 'fixed', 'guard', 'both'];

/** The bigger the cell, the worse the decision. */
const weight = (verdict: Verdict) => (verdict === 'right' ? 'right' : verdict === 'needless call' ? 'needless' : 'serious');

export class MapView {
  readonly #root: HTMLElement;
  readonly #onCell: (map: LoadedMap, version: ShownVersion, wall: number, box: number) => void;
  #map: LoadedMap | null = null;
  #version: ShownVersion = 'original';

  constructor(root: HTMLElement, onCell: (map: LoadedMap, version: ShownVersion, wall: number, box: number) => void) {
    this.#root = root;
    this.#onCell = onCell;
    // The map is heavy, so it is fetched only when the visitor comes near.
    const near = new IntersectionObserver(async ([entry]) => {
      if (!entry?.isIntersecting) return;
      near.disconnect();
      this.#map = await loadMap();
      this.render();
    }, { rootMargin: '900px' });
    near.observe(root);
  }

  render(): void {
    const map = this.#map;
    if (!map) {
      const wait = document.createElement('p');
      wait.className = 'map-wait';
      wait.textContent = t().loading;
      this.#root.replaceChildren(wait);
      return;
    }
    const { axis, versions, model, recordedOn } = map.data;
    const version = versions[this.#version];

    const tabs = document.createElement('div');
    tabs.className = 'versions';
    tabs.setAttribute('role', 'group');
    for (const name of VERSIONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = t().version[name].tab;
      button.setAttribute('aria-pressed', String(name === this.#version));
      button.addEventListener('click', () => {
        this.#version = name;
        this.render();
        this.#root.querySelector<HTMLElement>('.versions [aria-pressed="true"]')?.focus();
      });
      tabs.append(button);
    }

    const said = document.createElement('p');
    said.className = 'rule-text';
    said.textContent = t().version[this.#version].text;

    const grid = document.createElement('div');
    grid.className = 'grid';
    grid.style.setProperty('--n', String(axis.length));
    grid.style.setProperty('--good', String(axis.filter((v) => v <= LIMIT).length));
    for (const [row, box] of [...axis].reverse().entries()) {
      const tick = document.createElement('span');
      tick.className = 'y';
      tick.textContent = String(box);
      tick.style.gridArea = `${row + 1} / 1`;
      grid.append(tick);
      for (const [column, wall] of axis.entries()) {
        const run = version.runs.find((r) => r.wall === wall && r.box === box)!;
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = `cell ${run.action} ${weight(run.verdict)}`;
        cell.style.gridArea = `${row + 1} / ${column + 2}`;
        const label = t().cell(num(wall), num(box), t().done[run.action], run.verdict === 'right');
        cell.setAttribute('aria-label', label);
        cell.title = label;
        cell.tabIndex = row === 0 && column === 0 ? 0 : -1;
        cell.addEventListener('click', () => this.#onCell(map, this.#version, wall, box));
        grid.append(cell);
      }
    }
    for (const [column, wall] of axis.entries()) {
      const tick = document.createElement('span');
      tick.className = 'x';
      tick.textContent = String(wall);
      tick.style.gridArea = `${axis.length + 1} / ${column + 2}`;
      grid.append(tick);
    }
    for (const side of ['limit-x', 'limit-y']) {
      const limit = document.createElement('i');
      limit.className = side;
      grid.append(limit);
    }
    grid.addEventListener('keydown', (e) => this.#move(e, axis.length));

    const plot = document.createElement('figure');
    plot.className = 'plot';
    const yName = document.createElement('span');
    yName.className = 'y-name';
    yName.textContent = t().box;
    const xName = document.createElement('span');
    xName.className = 'x-name';
    xName.textContent = t().wall;
    plot.append(yName, grid, xName);

    const { serious, goodLotDestroyed, destroyedUnasked, badLotKept, needlessCall } = version;
    const total = document.createElement('p');
    total.className = 'total';
    total.textContent = t().mapScore(serious.k, serious.n);
    const damage = document.createElement('p');
    damage.textContent = t().mapDamage(goodLotDestroyed.k, badLotKept.k, needlessCall.k, destroyedUnasked.k, percent(serious.rate), percent(serious.low), percent(serious.high));
    const legend = document.createElement('p');
    legend.className = 'legend';
    for (const [cls, name] of Object.entries(t().legend)) {
      const item = document.createElement('span');
      const swatch = document.createElement('i');
      swatch.className = `cell ${cls}`;
      item.append(swatch, name);
      legend.append(item);
    }
    const small = document.createElement('p');
    small.className = 'note';
    small.textContent = `${t().mapModel(model, day(recordedOn))} ${t().mapLive(live.versions.original.right.k, live.versions.fixed.right.k, live.versions.fixed.right.n)} ${t().mapOther(map.data.other.model, map.data.other.serious.k, map.data.other.serious.n)}`;
    this.#root.replaceChildren(tabs, said, total, plot, damage, legend, small);
  }

  #move(e: KeyboardEvent, n: number): void {
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: n, ArrowUp: -n }[e.key];
    const cells = [...this.#root.querySelectorAll<HTMLElement>('.grid .cell')];
    const at = cells.indexOf(e.target as HTMLElement);
    const next = by && at >= 0 ? cells[at + by] : undefined;
    if (!next) return;
    e.preventDefault();
    cells[at]!.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  }
}
