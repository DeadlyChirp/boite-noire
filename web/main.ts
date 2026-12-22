import '@fontsource/big-shoulders-stencil/latin-800.css';
import '@fontsource/b612/latin-400.css';
import '@fontsource/b612/latin-700.css';
import '@fontsource/b612-mono/latin-400.css';
import './style.css';
import { Divergence, replay } from '../src/core/player.ts';
import { head, serializeTape, verify, type Tape } from '../src/core/tape.ts';
import { toOtlp } from '../src/otel/otlp.ts';
import { coldStoreAgent, type ColdStoreConfig } from '../src/scenario/coldstore.ts';
import { FLOOR, LIMIT, type Action } from '../src/scenario/rule.ts';
import { renderBlame } from './blame-view.ts';
import { Dial } from './dial.ts';
import { Doses } from './doses.ts';
import { FlightView } from './flight-view.ts';
import { dial as recording, reasonOf, runAt, tapeAt, type DialRun } from './flights.ts';
import { chooseLang, currentLang, day, num, switchLang, t } from './i18n.ts';
import { MapView } from './map-view.ts';
import { TapeView } from './tape-view.ts';

const $ = <E extends HTMLElement>(selector: string): E => document.querySelector<E>(selector)!;

let run: DialRun = runAt(recording.incident.wall);
let touched = false;
/** Kept as a function, so that the sentence follows the language. */
let which = () => t().which.dial(num(run.wall));

const doses = new Doses($<HTMLCanvasElement>('#doses'), run.action as Action);
const tapeView = new TapeView($('#tape'));

function why({ wall, action, verdict }: DialRun): string {
  const w = t().why;
  if (action === 'destroy_lot') return wall > LIMIT ? w.destroyedAbove : wall === LIMIT ? w.destroyedLimit : w.destroyedBelow;
  if (action === 'call_pharmacist') return verdict !== 'right' ? w.calledNeedless : wall > recording.incident.wall ? w.calledHotter : w.called;
  return w.released;
}

function paint(): void {
  const action = run.action as Action;
  $('#headline').textContent = t().headline[action];
  $('#cause').textContent = touched ? t().causeThen : t().causeFirst;
  $('#value').textContent = `${num(run.wall)}\u00a0°C`;
  $('#f-end').textContent = t().ending[action];
  $('#why').textContent = why(run);
  $('#words').textContent = reasonOf(run.detail);
  $('#proof').textContent = [touched && t().traceKey, t().proof(recording.n, day(recording.recordedOn))].filter(Boolean).join(' ');
  $('#doses').setAttribute('aria-label', t().doses[action]);
  document.body.classList.toggle('touched', touched);
}

/** The frames after the changed one are printed again: they were re-run, the ones before were not. */
function reprint(): void {
  for (const frame of document.querySelectorAll('.frame.after')) {
    frame.getAnimations().forEach((a) => a.cancel());
    frame.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
}

async function load(tape: Tape, sentence: () => string, scroll: boolean): Promise<void> {
  which = sentence;
  $('#which').textContent = which();
  $('#verdict').textContent = '';
  const broken = await tapeView.show(tape);
  if (broken !== null) $('#verdict').textContent = t().broken(broken);
  if (scroll) $('#tape-section').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

let settle = 0;
const dial = new Dial(recording.forks, run.wall, (next, byHand) => {
  const changed = next.action !== run.action;
  run = next;
  touched ||= byHand;
  paint();
  if (changed) {
    doses.show(next.action as Action, dial.position);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) reprint();
  }
  // The number that moves on its own as an invitation comes back to where it was: the tape stays.
  if (!byHand) return;
  clearTimeout(settle);
  settle = window.setTimeout(async () => {
    const { wall } = run;
    const tape = await tapeAt(wall);
    if (wall === run.wall) await load(tape, () => t().which.dial(num(wall)), false);
  }, 180);
});

const mapView = new MapView($('#map'), async (map, version, wall, box) => {
  await load(await map.tape(version, wall, box), () => t().which.map(num(wall), num(box), t().version[version].tab.toLowerCase()), true);
});
const flightView = new FlightView($('#flight'), (tape, source) => {
  void load(tape, () => ('file' in source ? t().which.file(source.file) : t().which.live), true);
});

$('#replay').addEventListener('click', async () => {
  tapeView.restore();
  const tape = tapeView.tape;
  const start = tape.find((e) => e.kind === 'run.start');
  const config = start?.data.config as ColdStoreConfig | undefined;
  const verdict = $('#verdict');
  if (typeof config?.system !== 'string' || typeof config.alarm !== 'string') {
    verdict.textContent = t().foreignTape;
    return;
  }
  try {
    const again = await replay(coldStoreAgent, config, tape);
    if (head(again.tape) !== head(tape)) throw new Error(`${head(again.tape).slice(0, 8)} ≠ ${head(tape).slice(0, 8)}`);
    await tapeView.light();
    verdict.textContent = t().replayed(again.tape.length, again.served.model, `${head(again.tape).slice(0, 12)}…`);
  } catch (error) {
    verdict.textContent = t().replayFailed(error instanceof Divergence || error instanceof Error ? error.message : String(error));
  }
});

$('#tamper').addEventListener('click', async () => {
  const copy = structuredClone(tapeView.tape);
  const target = copy.find((e) => e.kind === 'tool.result' && /\d/.test(e.data.content.split('temp_')[1] ?? ''));
  if (target?.kind !== 'tool.result') return;
  const [, digits] = /temp_\w+": (-?[\d.]+)/.exec(target.data.content) ?? [];
  if (!digits) return;
  const forged = (Number(digits) - 0.1).toFixed(1);
  target.data.content = target.data.content.replace(digits, forged);
  const verdict = await verify(copy);
  if (verdict.ok) return;
  tapeView.showForged(copy, verdict.at);
  $('#verdict').textContent = t().tampered(num(Number(digits)), num(Number(forged)), verdict.at);
});

function download(name: string, text: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}
const fileName = () => `boite-noire-${head(tapeView.tape).slice(0, 8)}`;
$('#save-tape').addEventListener('click', () => download(`${fileName()}.jsonl`, serializeTape(tapeView.tape)));
$('#save-otel').addEventListener('click', async () =>
  download(`${fileName()}.otlp.json`, JSON.stringify(await toOtlp(tapeView.tape, { startedAt: Date.parse(`${recording.recordedOn}T00:00:00Z`) }), null, 2)));

function translate(): void {
  document.documentElement.lang = currentLang();
  for (const node of document.querySelectorAll<HTMLElement>('[data-t]')) {
    const text = (t() as unknown as Record<string, unknown>)[node.dataset.t!];
    if (typeof text === 'string') node.textContent = text;
  }
  $('#lang').textContent = t().langButton;
  $('#lang').setAttribute('aria-label', t().langLabel);
  $('#lang').lang = currentLang() === 'fr' ? 'en' : 'fr';
  $('#f-alarm').textContent = currentLang() === 'fr' ? recording.clock.replace(':', '\u00a0h\u00a0') : `${recording.clock.replace(/^0/, '')}\u00a0am`;
  $('#f-box').textContent = `${num(recording.incident.box)}\u00a0°C`;
  $('#footer').textContent = t().footer;
  $('#which').textContent = which();
  $('#verdict').textContent = '';
  const last = recording.forks.at(-1)!.wall;
  $('#ticks').replaceChildren(...Array.from({ length: last - FLOOR + 1 }, (_, i) => {
    const tick = document.createElement('span');
    tick.style.left = `${((i * 10 + 0.5) / recording.n) * 100}%`;
    tick.textContent = String(FLOOR + i);
    if (FLOOR + i === LIMIT) {
      tick.className = 'limit';
      tick.dataset.name = t().limit;
    }
    return tick;
  }));
  dial.refresh();
  paint();
  tapeView.restore();
  renderBlame($('#blame'), $('#blame-note'));
  mapView.render();
  flightView.render();
}

$('#lang').addEventListener('click', () => { switchLang(); translate(); });
chooseLang();
translate();
void tapeAt(run.wall).then((tape) => load(tape, () => t().which.dial(num(recording.incident.wall)), false));
