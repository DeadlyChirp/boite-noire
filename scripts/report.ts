/** Writes every published number from results/ into README.md and SUMMARY.md. node scripts/report.ts */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Rate } from '../src/core/stats.ts';

const load = <T>(name: string): T => JSON.parse(readFileSync(`results/${name}.json`, 'utf8')) as T;
interface Version { serious: Rate; goodLotDestroyed: Rate; badLotKept: Rate; needlessCall: Rate; boxNeverRead: Rate; runs: { wall: number; box: number; readBox: boolean; verdict: string }[] }
interface GridMap { model: string; recordedOn: string; versions: Record<string, Version> }

const dial = load<{ model: string; recordedOn: string; n: number; forks: { action: string; verdict: string }[] }>('dial');
const blame = load<{ steps: Record<string, { changed: Rate }> }>('blame');
const live = load<{ repeat: { same: Rate }; versions: Record<string, { right: Rate; destroyed: number }> }>('live-model');
const map = load<GridMap>('map');

const pct = (v: number) => `${(v * 100).toFixed(0)}%`;
const rate = (r: Rate) => `${r.k}/${r.n} (${pct(r.rate)}, 95% interval ${pct(r.low)} to ${pct(r.high)})`;
const count = (action: string) => dial.forks.filter((f) => f.action === action).length;
const names: Record<string, string> = {
  original: 'First instructions', fixed: 'One bracket added to rule 3', guard: 'Guard in code', both: 'Bracket and guard',
};

const kept = map.versions.original!.runs.filter((r) => r.verdict === 'bad lot kept');
const blind = kept.filter((r) => !r.readBox);

const lines = [
  `Recorded ${dial.recordedOn}, temperature 0, seed 7, one run per point. Intervals are Wilson 95%; the points of a grid are not a random sample, so read them as the size of the uncertainty, not as a promise about other cases.`,
  '',
  `**The dial** (\`results/dial.json\`, \`${dial.model}\`): ${dial.n} forks of one run, wall probe from 2.0 to 14.0 °C, second probe at 4.6 °C. Endings: ${count('destroy_lot')} destroy, ${count('release_lot')} release, ${count('call_pharmacist')} call. The rule never asks to destroy here. ${dial.forks.filter((f) => f.verdict === 'right').length} of ${dial.n} follow it.`,
  '',
  `**Same reading asked again** (\`results/live-model.json\`): same ending ${rate(live.repeat.same)}.`,
  '',
  `**Blame** (\`results/blame.json\`): share of variants of one step that change the ending of the incident.`,
  '',
  '| Step changed | Endings that change |',
  '|---|---|',
  ...Object.entries({ wall: 'Wall probe reading', box: 'In-box probe reading', alarm: 'Wording of the alarm, same facts', rule: 'Wording of rule 3, same rule' })
    .map(([key, label]) => `| ${label} | ${rate(blame.steps[key]!.changed)} |`),
  '',
  `**The map** (\`results/map.json\`, \`${map.model}\`, a 4-bit build of the same model on a laptop): ${map.versions.original!.runs.length} pairs of readings for each version.`,
  '',
  '| Version | Serious errors | Good lots destroyed | Bad lots kept | Needless calls |',
  '|---|---|---|---|---|',
  ...Object.entries(map.versions).map(([key, v]) => `| ${names[key] ?? key} | ${rate(v.serious)} | ${v.goodLotDestroyed.k} | ${v.badLotKept.k} | ${v.needlessCall.k} |`),
  '',
  `With the first instructions, the second probe was never read in ${blind.length} of the ${kept.length} runs that kept a bad lot.`,
  '',
  `**The bracket on the online model**, along the dial every 0.5 °C (\`results/live-model.json\`): ${live.versions.original!.right.k}/${live.versions.original!.right.n} right decisions before, ${live.versions.fixed!.right.k}/${live.versions.fixed!.right.n} after, ${live.versions.fixed!.destroyed} good lot still destroyed.`,
];
if (existsSync('results/compare.json')) {
  const other = load<GridMap>('compare');
  const theirs = other.versions.original!;
  const cells = new Set(theirs.runs.map((r) => `${r.wall}/${r.box}`));
  const ours = map.versions.original!.runs.filter((r) => cells.has(`${r.wall}/${r.box}`));
  const bad = ours.filter((r) => r.verdict === 'good lot destroyed' || r.verdict === 'bad lot kept').length;
  lines.push('', `**Another small model** (\`results/compare.json\`, \`${other.model}\`), first instructions, on ${theirs.runs.length} of the same cells: ${rate(theirs.serious)} serious errors, ${theirs.needlessCall.k} needless calls. Granite on those cells: ${bad}/${ours.length}.`);
}

const readme = readFileSync('README.md', 'utf8');
const block = /(<!-- numbers -->)[\s\S]*(<!-- \/numbers -->)/;
if (!block.test(readme)) throw new Error('README.md has no numbers block');
writeFileSync('README.md', readme.replace(block, (_all, open: string, close: string) => `${open}\n${lines.join('\n')}\n${close}`));

const cells = Object.values(map.versions).reduce((n, v) => n + v.runs.length, 0);
const before = map.versions.original!.serious;
const after = map.versions.both!.serious;
writeFileSync('SUMMARY.md', `# Summary

Numbers written by \`scripts/report.ts\` from \`results/\`.

**FR**: Boîte noire, enregistreur de vol pour agents IA (projet personnel, réalisé avec l'aide de l'IA, décembre 2026) : enregistre une exécution, la rejoue sans appeler le modèle, change un résultat d'outil et relance la suite ; sur une carte de ${cells} exécutions, une consigne corrigée et un garde-fou font passer les erreurs graves de ${before.k} à ${after.k} sur ${before.n}. TypeScript, OpenTelemetry, Cloudflare Workers AI.

**EN**: Boîte noire, a flight recorder for AI agents (personal project built with AI assistance, December 2026): records a run, replays it without calling the model, changes one tool result and re-runs the rest; over a map of ${cells} runs, one corrected instruction and one guard in code take serious errors from ${before.k} to ${after.k} out of ${before.n}. TypeScript, OpenTelemetry, Cloudflare Workers AI.
`);
console.log(lines.join('\n'));
