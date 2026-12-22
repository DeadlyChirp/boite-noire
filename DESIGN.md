# Boîte noire: design, as built

## Claim it proves
An agent failure can be investigated like an air accident: record everything the agent could not predict, replay it exactly without calling the model, change one thing, run the rest again, and find which piece of evidence caused the ending. Then fix it and test the fix on a grid of variants, not on one example.

Skills shown: agents and tool calling, observability (OpenTelemetry), deterministic replay, evaluation by counterfactual, TypeScript.

## The 10-second reveal
Night of a fictional vaccine cold store. The page opens on the ending: a field of 1,200 marks, one per dose, all crossed out. One sentence says what the agent did, one says it was because of a number, and the number is right under it, very large. Dragging the digits, the scale, or using the arrow keys re-runs the agent's code in the browser for that value. Its model answers are looked up by content hash among 121 recorded forks. The doses come back, stay dead, or the agent wakes the pharmacist.

What is true and surprising: at 8.5 °C the agent has read the second probe, writes that it is normal, and destroys the lot anyway. A worse reading, 9.0 °C, makes it do the right thing.

Below, in this order:
1. **The tape.** Three lanes (agent, model, tools), one box per event. A box opens to its raw content and hash. "Replay" runs the agent code against the tape in the browser, shows 0 model calls and compares the final hashes. "Forge a digit" edits an event and shows where the chain breaks. Download as `.jsonl` or as OTLP/JSON.
2. **Blame.** For each step, the share of variants that change the ending, with its interval. One square per run.
3. **The map.** Two axes, the two probes, 169 pairs, four versions of the agent. The size of a mark is the severity of the error, its colour is the ending. A cell loads its run on the tape.
4. **Your flight.** The visitor writes the two probe answers and the rest runs live on Workers AI, inside a daily budget that is shown. A `.jsonl` tape can be opened locally.

## Changes from the first design
| First design | Built | Why |
|---|---|---|
| Second axis: minutes out of range | Second axis: the second probe | With minutes in the rule, the model only looked at the duration (variants A to F in `the work log`) |
| Omission: "it never opened the second probe" | It opened it and ignored it | This is what the online model does. The omission exists on the laptop build and is told in the README |
| Blame bars drawn on the tape | A separate table of squares | On a phone the bars hid the tape |
| OTLP import on the page | Export only | Cut for time |
| Interventions: insert a tool call, change the model | Edit a tool result, change the configuration, edit a model call | The two others were not needed by any screen |

## Architecture
- `src/core/`: no dependency, runs in Node, Workers and the browser.
  - `canonical.ts`, `tape.ts`: append-only events with `seq`, `kind`, `t`, `data`, `prev`, `hash` (SHA-256 of canonical JSON). `verify` finds the first broken event.
  - `recorder.ts`, `player.ts`: the boundary of an agent (model, tools, clock), written to or read from a tape. The player throws `Divergence` with the first field that differs.
  - `fork.ts`: prefix from the tape, one intervention, then a live or stored tail.
  - `store.ts`: answers under the hash of model, parameters, messages and tools.
  - `blame.ts`, `stats.ts`: counterfactual runs and the Wilson 95% interval.
  - `openai.ts`: conversion to and from the chat completions format.
- `src/proxy/`: `boite-noire record|replay|fork|verify|otlp`. An OpenAI-compatible proxy started around any command, through `OPENAI_BASE_URL`. `examples/night_agent.py` is recorded, replayed and forked in a test with a stub model.
- `src/otel/`: tape to OTLP/JSON. Attribute names in one file. Prompt content is left out unless asked for.
- `src/scenario/`: instructions, tools, world, agent loop, and the written rule as a pure function.
- `worker/`: static assets, `GET /api/budget`, `POST /api/fork`. Budget in a SQLite Durable Object: 600 neurons a day, 12 flights per visitor, a reservation taken before the first call, a timeout, and a recorded flight labelled as such when the budget is spent.
- `web/`: Vite, no UI framework, canvas for the doses, DOM for everything else.
- `scripts/`: `record.ts`, `check-live-model.ts`, `blame.ts`, `sweep.ts` write `results/`; `pack.ts` extracts what the page needs; `report.ts` writes the numbers in `README.md` and `SUMMARY.md`; `shots.ts` takes review screenshots.

Models: `@cf/ibm-granite/granite-4.0-h-micro` online, its 4-bit build `granite4:micro-h` for the map, `qwen3.5:4b-q4_K_M` for one comparison on a coarser grid.

## Visual direction
Real flight recorders are not black, they are international orange. The top of the page is the box (`#ff4f00`, ink `#17120e`), the rest is recorder paper (`#f3f0e7`). Colour has one meaning everywhere: black is destroyed, white is kept, orange is the pharmacist. Big Shoulders Stencil for the headline and the numerals, like the stencilled text on a recorder. B612 for the text, a typeface drawn for cockpit screens. B612 Mono for raw content only.

Motion has one job: the doses change in a wave that starts where the hand is. It is skipped with reduced motion and in a background tab. The first screen is in the HTML and the first drawing does not wait for an animation frame.

## Tests
- Vitest: canonical JSON and hash vectors, tamper detection, replay with zero calls and the same hash, divergence at the right event, shared prefix of a fork, fork of a fork, store hit and miss, rule edge cases (2.0, 8.0, 8.1), Wilson interval against known values, blame, OTLP shape, worker limits, proxy record, replay and fork with a real Python process, streamed or not.
- Playwright, 375 and 1280 px: opening screen, keyboard, mouse, touch, no layout jump, replay and forgery, a cell of the map, English, reduced motion, no horizontal scroll, no console error.
