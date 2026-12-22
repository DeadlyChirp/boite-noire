# Boîte noire

A flight recorder for AI agents. Record a run, replay it without the model, change one thing, run the rest again, and see which piece of evidence decided the ending.

## The problem

An agent does something irreversible at 3 am. The log says what it did, not why, and running it again gives another run. Plane crashes are not investigated that way: the recorder holds what the crew saw, and the flight can be replayed.

The demo is a fictional vaccine cold store. A real model, `granite-4.0-h-micro`, reads two probes and destroys 1,200 good doses. Its own last words: "Wall probe temperature 8.5°C exceeds threshold, in-box probe 4.6°C is normal". The page opens there. Drag the wall reading and the ending changes:

- from 3.0 to 7.9 °C the agent keeps the lot,
- from 8.0 to 8.9 °C it destroys it, although the second probe says 4.6 °C,
- at 9.0 °C, a worse reading, it does the right thing and wakes the pharmacist.

Below 3.0 °C and above 9.5 °C the pattern breaks up again. The instructions explain a change above 8.0 °C, but towards the pharmacist. They do not explain the destruction, nor the second border at 9.0 °C. The borders were found by running the agent again for each value.

## What is in the box

| Part | What it does |
|---|---|
| `src/core/` | No dependency. Hash-chained tape, recorder, player, fork, content-addressed store, blame, Wilson interval. Runs in Node, in a Worker and in the browser. |
| `src/proxy/` | `boite-noire` command: records any agent, in any language, that reads `OPENAI_BASE_URL`. Replays and forks it. |
| `src/otel/` | Exports a tape as OTLP/JSON with the OpenTelemetry GenAI conventions. |
| `src/scenario/` | The cold store: instructions, tools, agent loop, and the written rule as a pure function that never sees the model. |
| `worker/` | `POST /api/fork`: recorded prefix, visitor's change, live tail on Workers AI, inside a daily budget kept in a Durable Object. |
| `web/` | The page. Vite, no framework, canvas for the doses. |
| `scripts/` | Everything that produced `results/`. |

## Use it on your own agent

```sh
node src/proxy/cli.ts record --out flight.jsonl -- python examples/night_agent.py 8.5
node src/proxy/cli.ts replay flight.jsonl -- python examples/night_agent.py 8.5     # the model is not called
node src/proxy/cli.ts fork flight.jsonl --set 'call_abc={"temp_c": 7.9}' --out fork.jsonl -- python examples/night_agent.py 8.5
node src/proxy/cli.ts verify flight.jsonl
node src/proxy/cli.ts otlp flight.jsonl > trace.json
```

The recorder is an HTTP proxy between the agent and its model. `fork` rewrites one tool answer on its way to the model: everything before it is served from the tape, everything after it is live. API keys pass through and are never written. The tape opens in the page too ("Ouvrir ma propre bande"), without leaving the browser.

A `Dockerfile` for the command is included. It was not built on the author's PC, which has no Docker.

## Run the demo

Node 24 and pnpm.

```sh
pnpm install
pnpm test          # core, scenario, worker, OTLP, and the Python agent recorded and replayed against a stub model
pnpm dev           # page on :8811, everything except live flights
pnpm build && pnpm worker   # page and live flights on :8812, needs a Cloudflare login
pnpm build && pnpm e2e      # Playwright, phone and desktop
```

## How it works

An agent is a deterministic program with three holes in it: the model's answers, the tools' answers and the clock. `Boundary` is the interface of those three holes. The recorder writes both sides of each exchange on the tape. The player answers from the tape and has no reference to a model, so a replay cannot call one. If the agent asks something else than what was recorded, the player stops at that event and says which field changed.

Each event carries the SHA-256 of the previous one over canonical JSON. A replay that is faithful ends on the same hash, so "identical" is a comparison and not a claim. Time on the tape is the sum of the recorded latencies, which is why a replay has the same clock.

A fork copies the events before the change, writes a `fork` event with the parent's hash, then continues live. The prefix keeps the same hashes, as with two git branches.

Model answers are stored under the hash of the full request. The slider of the page does not show stored endings: the agent's code runs in the browser for each value and looks its answers up by hash. A sweep of hundreds of runs only pays for the questions that are new.

## Results

<!-- numbers -->
Recorded 2026-12-22, temperature 0, seed 7, one run per point. Intervals are Wilson 95%; the points of a grid are not a random sample, so read them as the size of the uncertainty, not as a promise about other cases.

**The dial** (`results/dial.json`, `@cf/ibm-granite/granite-4.0-h-micro`): 121 forks of one run, wall probe from 2.0 to 14.0 °C, second probe at 4.6 °C. Endings: 45 destroy, 51 release, 25 call. The rule never asks to destroy here. 74 of 121 follow it.

**Same reading asked again** (`results/live-model.json`): same ending 9/10 (90%, 95% interval 60% to 98%).

**Blame** (`results/blame.json`): share of variants of one step that change the ending of the incident.

| Step changed | Endings that change |
|---|---|
| Wall probe reading | 18/24 (75%, 95% interval 55% to 88%) |
| In-box probe reading | 8/25 (32%, 95% interval 17% to 52%) |
| Wording of the alarm, same facts | 3/6 (50%, 95% interval 19% to 81%) |
| Wording of rule 3, same rule | 1/2 (50%, 95% interval 9% to 91%) |

**The map** (`results/map.json`, `granite4:micro-h`, a 4-bit build of the same model on a laptop): 169 pairs of readings for each version.

| Version | Serious errors | Good lots destroyed | Bad lots kept | Needless calls |
|---|---|---|---|---|
| First instructions | 72/169 (43%, 95% interval 35% to 50%) | 36 | 36 | 3 |
| One bracket added to rule 3 | 15/169 (9%, 95% interval 5% to 14%) | 15 | 0 | 28 |
| Guard in code | 36/169 (21%, 95% interval 16% to 28%) | 0 | 36 | 19 |
| Bracket and guard | 0/169 (0%, 95% interval 0% to 2%) | 0 | 0 | 41 |

With the first instructions, the second probe was never read in 36 of the 36 runs that kept a bad lot.

**The bracket on the online model**, along the dial every 0.5 °C (`results/live-model.json`): 17/25 right decisions before, 22/25 after, 1 good lot still destroyed.

**Another small model** (`results/compare.json`, `qwen3.5:4b-q4_K_M`), first instructions, on 49 of the same cells: 1/49 (2%, 95% interval 0% to 11%) serious errors, 18 needless calls. Granite on those cells: 22/49.
<!-- /numbers -->

Rebuild them with `pnpm record`. It needs Workers AI (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`) and Ollama with `granite4:micro-h` (`OLLAMA_URL`, by default `http://localhost:11434`). Recorded answers are in `results/answers*.jsonl`, so nothing already recorded is asked again.

What they say:

- The error is not a random slip. It has a shape, and one example would have hidden it.
- One bracket in rule 3 removes most serious errors. Another sentence that looks just as clear (`reworded` in `blame.json`) still destroys the lot in the incident.
- On the laptop build, every bad lot that was kept has the same cause: the wall reading looked fine, so the agent never opened the second probe.
- The guard makes a wrong destruction impossible by construction, and does nothing against the opposite error. Words and code cover different failures.
- With both, what remains is needless calls: the agent wakes someone for nothing. That is a cost, not an accident.

## Decisions

1. **Attribution by re-running, not by asking a model to read the log.** It costs runs, and it only sees the variants you try, but each point is an observation.
2. **Hash the whole request as the key.** Any change of prompt, tool or parameter is a new question. The store never needs invalidation, and a changed comma costs a new call.
3. **The proxy sees HTTP, not the agent.** It works with any language and keeps exact bytes for the replay, streamed answers included. It cannot see a tool run, only its answer in the next request.
4. **Ground truth is a pure function.** The rule is 3 lines of code, so no judge model scores the runs.
5. **The live endpoint forks, it does not chat.** Model, tools and instructions are fixed on the server. The visitor only controls two tool answers of 400 characters, and the reservation is taken before the first call.

## Limits

- One scenario, two small models. This says nothing about large models, or about agents in general. Bigger models may do much better here.
- The map uses a 4-bit build of the model, because the free quota of the online one does not cover it. The two do not agree on every point: the page says so.
- Temperature 0 on a hosted model is not fully deterministic (see "asked again" above). A tape is exact, a fork is one sample.
- Tool calls are recorded one at a time. Parallel calls are put in a line by the proxy, and the built-in agent only runs the first one.
- The proxy sends a streamed answer in one piece at the end.
- The tape detects an edit. It does not prove who recorded it: someone who rewrites the whole chain gets a valid tape. That would need a signature.
- The OpenTelemetry conventions for generative AI are still marked as in development. Names are in one file, `src/otel/semconv.ts`.

## Prior art

LangGraph can fork from a checkpoint with an edited state and runs the rest live. Small libraries such as llm-run-recorder and llmreplay replay recorded runs offline. Research on failure attribution mostly asks a model to read the log ([Who&When](https://arxiv.org/abs/2505.00212)). Boîte noire puts the three steps on one tape and attributes by re-running. The search behind this paragraph was short, see `RESEARCH.md`.

## Licence

MIT for the code, copyright Thanh Long TANG. Fonts and data: `DATA.md`. Personal project built with AI assistance, December 2026.
