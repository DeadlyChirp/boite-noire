import { blame } from './flights.ts';
import { num, percent, t, type Ending } from './i18n.ts';

const ORDER = ['wall', 'box', 'alarm', 'rule'] as const;

export function renderBlame(root: HTMLElement, note: HTMLElement): void {
  root.replaceChildren(...ORDER.map((name) => {
    const step = blame.steps[name];
    const row = document.createElement('div');
    row.className = 'suspect';
    const title = document.createElement('h3');
    title.textContent = t().blameRow[name];
    const cells = document.createElement('ul');
    cells.className = 'cells';
    for (const run of step.runs) {
      const cell = document.createElement('li');
      cell.className = `cell ${run.action}`;
      const value = Number(run.label);
      const label = Number.isNaN(value) ? run.label : `${num(value)} °C`;
      cell.title = `${label} : ${t().done[run.action as Ending]}`;
      const spoken = document.createElement('span');
      spoken.className = 'sr';
      spoken.textContent = cell.title;
      cell.append(spoken);
      cells.append(cell);
    }
    const count = document.createElement('p');
    const strong = document.createElement('b');
    strong.textContent = t().blameCount(step.changed.k, step.changed.n);
    count.append(strong, ' ', t().interval(percent(step.changed.low), percent(step.changed.high)));
    row.append(title, cells, count);
    return row;
  }));
  const { k, n } = blame.steps.alarm.changed;
  note.textContent = t().blameNote(k, n, blame.model);
}
