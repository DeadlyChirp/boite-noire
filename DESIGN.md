# Boîte noire: a flight recorder for AI agents

## Claim it proves
An agent failure can be investigated like an air accident: record everything the agent could not predict, replay it exactly without calling the model, change one thing, run the rest again, and find which piece of evidence caused the ending. Then fix it and prove the fix on every variant, not on one example.

Skills shown: agents and tool calling, observability (OpenTelemetry), deterministic replay, evaluation by counterfactual, TypeScript.

## The 10-second reveal
Night of a fictional vaccine cold store. The page opens on the ending: a field of 1,200 small marks, one per dose, all struck out. One sentence: « 03 h 11. Un agent IA vient de détruire 1 200 doses de vaccin. À cause d'un chiffre. » and under it the number the probe gave him, very large, visibly grabbable. The visitor drags the number (or uses arrow keys / a wheel). The tail of the run is replayed for the new value and the doses come back, or stay dead, or the agent wakes the pharmacist: whatever the real model did for that exact value. No spinner: each value on the dial is a real recorded fork, looked up by content hash. The surprise that is true: the point where the agent changes its mind is not where the written rule says it is.

Under the fold, in this order, each one screen, each usable:
1. **La bande** (the tape): the run as a strip, event by event (alarm, model decision, tool call, tool result, final action), scrubbable. Every event opens to its raw content and hash. "Replay" re-executes the agent code against the tape and shows the model was called 0 times and the hash of the replayed run equals the recorded one (computed in the browser, not claimed).
2. **Le coupable** (blame): for each step, the share of counterfactual runs in which changing that step changes the ending. One bar per step on the tape itself. Includes the omission: what if the agent had read the second probe it never opened (which said 4.6 °C).
3. **La carte** (the map): a two-axis grid of real runs (probe temperature by minutes out of range), coloured by ending, with the written rule drawn on top. Cells where the agent disobeys the rule are obvious. Click a cell: it loads that run on the tape. Switch: before the fix / after the fix (prompt fix) / with a guard in code (destroy is refused unless both probes were read). Error rate for each with interval.
4. **Votre vol** (your flight): edit any tool result freely and fork live on Workers AI (daily budget shown honestly), or drop your own tape (`.jsonl`) or OTLP/JSON file to view it locally; nothing is uploaded.

## Architecture
- `src/core/`: zero dependencies, runs in Node, Workers and the browser.
  - `tape.ts`: append-only JSONL events. Each has `seq`, `kind` (`run.start`, `llm.request`, `llm.response`, `tool.call`, `tool.result`, `clock`, `run.end`), `data`, `prev` (hash of the previous event) and `hash` (SHA-256 of canonical JSON). Verify detects any edit.
  - `recorder.ts` / `player.ts`: wrap the two boundaries an agent has (model, tools). Player answers from the tape, throws `Divergence` with a readable diff when the agent asks for something else.
  - `fork.ts`: prefix from the tape, one intervention (edit a tool result, insert a tool call, change the instructions, change the model), tail through a live or cached model. The child tape records `parent`, `at`, `intervention`.
  - `store.ts`: content-addressed cache: key = hash(model + parameters + messages + tools), value = response.
  - `blame.ts`, `sweep.ts`: counterfactual runs and their statistics (Wilson 95% interval).
- `src/proxy/`: `boite-noire record -- <command>`: an OpenAI-compatible HTTP proxy that records any agent in any language by setting `OPENAI_BASE_URL`; `replay` serves the tape with the upstream switched off; `fork --set <tool_call_id>=<json>` rewrites that tool message in later requests. This is what makes it a tool and not a page. Include `examples/` with one Python agent using plain HTTP, recorded and replayed in a test with a stub upstream.
- `src/otel/`: export a tape to OTLP/JSON with GenAI semantic conventions (chat, execute_tool, invoke_agent spans), version pinned, attribute names listed in one file with the spec link.
- `src/scenario/`: the cold store: instructions, tools, world, the written rule as a pure function (ground truth).
- `worker/`: static assets plus `POST /api/fork` (runs the tail only, model fixed on the server, daily cap in a Durable Object).
- `web/`: Vite, no UI framework, canvas for doses and map.
- `scripts/`: `record.ts`, `sweep.ts`, `blame.ts`, `report.ts` (writes `results/*.json`, and the numbers block in README).

Main model: `@cf/ibm-granite/granite-4.0-h-micro` (Apache-2.0, about 2.4 neurons per call on Workers AI; `granite4:micro-h` locally). One stronger model on a coarser grid for comparison, so that the page does not pretend every agent is this bad.

## Visual direction
Real flight recorders are not black, they are international orange. Daylight, not a dark dashboard: a warm off-white like recorder paper, one accent, international orange (about #F0500A family, check contrast; text on orange in near-black), ink near-black. Traces like the engraved foil or photographic strip of old recorders (the French one by François Hussenot recorded on film in a light-tight box: that is where the name comes from, check the fact before printing it). Big condensed stencil-like numerals for the dial, a quiet text face for the rest. The tape is the one signature object and runs the full width.

## Tests
Canonical JSON and hash vectors; tamper detection; replay makes zero model calls and yields the same hash; divergence is reported at the right event; a fork shares the prefix byte for byte; fork of a fork; store hit and miss; rule function edge cases (8.0, 60 minutes); Wilson interval against known values; proxy record then replay with upstream down, streaming and non-streaming; OTLP export shape; worker caps (budget exhausted, input too large, unknown tool); Playwright smoke at 375 and 1280 (reveal works by mouse, touch and keyboard, no console error).
