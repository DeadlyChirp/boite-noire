# Data and third-party material

## Recorded by this project
| File | Content | Made by |
|---|---|---|
| `results/incident.jsonl` | The tape of the incident | `scripts/record.ts` |
| `results/answers.jsonl` | Answers of `@cf/ibm-granite/granite-4.0-h-micro` on Workers AI, keyed by the hash of the request | `record.ts`, `blame.ts`, `check-live-model.ts` |
| `results/answers-map.jsonl` | Answers of `granite4:micro-h` (Ollama, Q4_K_M) | `sweep.ts` |
| `results/answers-compare.jsonl` | Answers of `qwen3.5:4b-q4_K_M` (Ollama) | `sweep.ts --model qwen3.5:4b-q4_K_M --step 2 --configs original --out compare` |
| `results/*.json` | Counts and intervals computed from the above | same scripts |
| `web/data/*.json` | The subset the page needs | `pack.ts` |

All recorded on 2026-12-22, temperature 0, seed 7, at most 300 tokens per answer. For the qwen model the request also carried `reasoning_effort: "none"`, to get an answer without a reasoning phase.

The cold store, the lot number, the probes and the readings are invented. No personal or client data.

## Models
- Granite 4.0 H Micro, IBM, Apache-2.0: https://huggingface.co/ibm-granite/granite-4.0-h-micro
- Qwen 3.5 4B, Alibaba, through Ollama. Used for one comparison, not shipped.

## Fonts (self-hosted, latin subset, SIL Open Font License 1.1)
- Big Shoulders Stencil, Copyright 2019 The Big Shoulders Project Authors: https://github.com/xotypeco/big_shoulders
- B612 and B612 Mono, Copyright 2012 The B612 Project Authors: https://github.com/polarsys/b612. Drawn for aircraft cockpit screens.
