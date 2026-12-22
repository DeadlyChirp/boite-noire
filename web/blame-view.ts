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
    count.append(strong, ' ', step.changed.n < 10 ? t().tooFew(step.changed.n) : t().interval(percent(step.changed.low), percent(step.changed.high)));
    const plot = document.createElement('div');
    const worded = step.runs.some((run) => Number.isNaN(Number(run.label)));
    if (worded) {
      // Words, not numbers: each square stands beside the words that made it, so one can see which wording decided.
      const list = document.createElement('ol');
      list.className = 'worded';
      for (const run of step.runs) {
        const item = document.createElement('li');
        const mark = document.createElement('span');
        mark.className = `cell ${run.action}`;
        mark.setAttribute('aria-hidden', 'true');
        const words = document.createElement('span');
        words.className = 'words';
        words.textContent = `${t().ruleWords[run.label] ?? run.label} : ${t().done[run.action as Ending]}`;
        item.append(mark, words);
        list.append(item);
      }
      plot.append(list);
    } else plot.append(cells);
    const ends = [step.runs[0]!, step.runs.at(-1)!].map((r) => Number(r.label));
    if (!worded && !ends.some(Number.isNaN)) {
      const axis = document.createElement('p');
      axis.className = 'axis';
      axis.append(...ends.map((v) => Object.assign(document.createElement('span'), { textContent: `${num(v, 0)} °C` })));
      plot.append(axis);
    }
    row.append(title, plot, count);
    return row;
  }));
  const { k, n } = blame.steps.alarm.changed;
  note.textContent = t().blameNote(k, n, blame.model);
}
