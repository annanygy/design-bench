# DesignBench

[中文](README.md) · [Contributing](CONTRIBUTING_EN.md) · [Third-party review](THIRD_PARTY.md)

**One brief, eleven AI-designed websites. Which would convince you to spend CNY 3,299 on headphones?**

| I want to | Start here |
| --- | --- |
| Test my own AI | [Download the kit](https://designbench-beta.designbench-29960a.workers.dev/kit.zip) · [Read the brief](challenges/headphones/brief.md) · [Get both prompts](runner/prompts/pair.md) |
| Vote on the designs | [Compare two designs](https://designbench-beta.designbench-29960a.workers.dev/#quick) · [Score a website](https://designbench-beta.designbench-29960a.workers.dev/#deep) |

**Round one is open for voting. No account or invitation code is required.** Pick a favorite from a pair or score a website out of 20. Each mode has its own results and CSV export. The review interface is in Chinese.

Judge each site on the experience. Please avoid looking up or sharing its origins before the reveal. The brand, product and checkout are fictional. Audio samples demonstrate page interactions.

## Run your own comparison

Read the authoritative [Chinese brief](challenges/headphones/brief.md) and [paired instructions](runner/prompts/pair.md). Use separate contexts for the baseline and the skill-assisted run. Keep the same constraints, record retries and retain failed attempts. You choose the model and client. The runner never needs your model credentials.

Unzip the kit or use this repository directly. For trusted static sites only, install the browser dependencies in a virtual environment. The commands below use macOS or Linux.

```sh
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r runner/requirements.txt
python3 -m playwright install chromium
python3 -B runner/run.py check ./site --out ./results/check
```

Copy the [run template](skill-registry/run.example.json) to `run.json` outside the site and complete it. Run the following for each attempt using distinct output directories.

```sh
python3 -B runner/run.py pack ./site --record ./run.json --out ./results/entry
```

The [runner](runner/README.md) checks offline loading, chapters and cart behavior at nine viewport sizes. People judge design quality. Inspect `anonymous.zip` for attribution and identifying information. Keep `private.json` and `run.json` private. There is no automatic upload or public submission endpoint.

## Run the public demo

From this directory, use Python 3.11 or newer. The local review server uses only the standard library.

```sh
python3 -B backend/server.py --demo
```

Open [the demo](http://127.0.0.1:8766/). It generates **eleven synthetic color studies** of one layout in a temporary directory. They demonstrate the review interface and omit playback and checkout. They have no experimental scores. Control+C removes the temporary database on normal shutdown. Unsubmitted drafts may remain in browser storage. Add `--port 8767` if needed.

| Task | How it works |
| --- | --- |
| [Quick comparison](http://127.0.0.1:8766/#quick) | Pick one of two randomized designs, like both, call a tie, or skip. Each of the 55 pairs appears once per session. |
| [Detailed review](http://127.0.0.1:8766/#deep) | Score a design from 0 to 20 or score product, web design, commercial fit and overall experience from 0 to 5 each. Add comments or compare two designs side by side. |
| [Preference report](http://127.0.0.1:8766/#mine/quick) | Export the personal ranking and match history independently. Both kinds of tie award half a point per design. Skips appear only in history. Pair labels are sorted by anonymous letter. |
| [Detailed scores](http://127.0.0.1:8766/#mine/deep) | Download submitted scores, dimensions, notes and preview devices as CSV. Drafts are excluded. |

One submission in either mode unlocks its own results and export. The interface is in Chinese. Use 完整长图 in desktop or mobile preview to drag the thumbnail viewport. Click the large image to open the corresponding live section.

## Run the hosted service locally

Use Node.js 22.19+ and Python 3.11+. In `online/`, run `npm ci --ignore-scripts`, `python3 -B prepare.py --demo --out local-packages` and `npm run dev`. Sign in to the [owner dashboard](http://127.0.0.1:8787/admin/) with the generated `private/online-owner.key` in the repository root. Create an event, upload and review at least two sample ZIPs, then open [voting](http://127.0.0.1:8787/). The dashboard supports deadlines, live ECharts statistics, manual anomaly review, pausing and resuming votes, closing, final disclosure and aggregate CSV or JSON exports.

Wrangler runs Workers, D1 and private Workers KV locally. The hosted benchmark uses two separate `workers.dev` hosts on Workers Free. Production requires separate HTTPS voting and exhibit hosts, Turnstile, rate limits and fresh secrets. Owners can check estimated daily usage locally with `python3 -B online/quota.py --watch` after account setup. See the [operations guide](online/README.md) and [production template](online/wrangler.production.toml.example). GitHub Actions runs checks without deployment credentials.

## The local pilot

The original eleven interactive sites, identity records, AI assessments, pilot reports and votes are kept separately. With an authorized complete local bundle, use `python3 -B backend/server.py` and visit [the pilot](http://127.0.0.1:8765/). The macOS launcher opens the demo on a source-only installation.

An anonymous cookie preserves randomized labels and progress. Keep the same browser, host name and database path. Clearing cookies creates a new session. Session counts cannot establish unique human participation. After voting closes and the operator reveals the round, rankings require at least five distinct sessions per design and mode. The pilot used one sample per approach and unequal generation conditions. It cannot establish causal skill effects.

## Development and licensing

`web/` and `backend/` contain the UI and SQLite service. The public benchmark lives in `challenges/`, `runner/` and `skill-registry/`. Run `python3 -B -m unittest discover -s tests -v` from the source root. In a Git checkout, `python3 -B tools/release.py` audits the index and retests the extracted archive. See [contributor instructions](CONTRIBUTING_EN.md) for browser checks and packaging.

[MIT](LICENSE) covers the original framework and runner. [Third-party notices](THIRD_PARTY.md) explain exclusions. Keep the project directory private and the server on loopback. A local pilot installation is unsuitable for public hosting.
