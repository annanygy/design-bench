# Contributing to DesignBench

[中文](CONTRIBUTING.md) · [Run the demo](README_EN.md) · [Third-party review](THIRD_PARTY.md)

We welcome improvements to briefs, checks, review flows and methodology. Keep code contributions separate from experimental entries. There is currently no external submission channel.

## Reproduce an experiment

1. Read the [brief](challenges/headphones/brief.md) and [pair protocol](runner/prompts/pair.md). Fix the model, client, skill version, track, time, assets and image generation budget in advance.
2. Use separate contexts and directories for each run. Match `pair_id` and `repeat` across the two arms. Record all attempts including failures, retries, time, actual usage and deviations. Identify single-run demonstrations clearly.
3. Copy the [template](skill-registry/run.example.json) outside the site. Record provenance, versions, hashes and licenses following the [registration notes](skill-registry/README.md). Keep mandatory credits. Replace assets or withhold an entry if attribution would break anonymity.
4. [Check and package](runner/README.md) each trusted site. External code needs separate review and an isolated, credential-free environment.
5. Inspect the anonymous ZIP, report, text, comments, image metadata, fonts, audio and links. Keep pilot submissions, unrevealed identities, prompts, personal reviews, credentials and local paths out of public issues, pull requests, logs and screenshots.

## Develop the framework

Check `git rev-parse --show-toplevel` before editing. Work in the independent DesignBench repository. Keep changes focused, reproduce failures and use disposable databases. Explain any impact on existing data or comparability when changing the brief, scoring or validation.

```sh
python3 -B -m unittest discover -s tests -v
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r runner/requirements.txt
python3 -m playwright install chromium
python3 -B tests/browser.py --demo
```

Review changes to the [source allowlist](tools/public-files.txt) individually. Changes to the participant kit also require updating both `tools/build_kit.py` and the independent checks in `tools/release.py`. Stage specific files, inspect `git diff --cached` and run the following from a Git checkout.

```sh
git diff --cached --check
python3 -B tools/release.py
python3 -B tools/release.py --out dist/candidate
```

The checker reads staged blobs, rejects unreviewed files and runs tests in a temporary extraction. The final command runs browser regression tests and writes a source ZIP, a participant ZIP and `SHA256SUMS` to a new directory. No uploads occur. Use a new path for each candidate. Verify the files with `shasum -a 256 -c SHA256SUMS` inside that directory.

## Describe the change

- Include motivation, steps to reproduce, scope, checks and outstanding limitations. For UI work, attach desktop and narrow screenshots of the synthetic demo.
- Explain new dependencies, pinned versions and licenses. For third-party assets, document the rights to display, modify and redistribute them and any attribution requirements.
- Submit only contributions you can license under the project terms. Retain upstream notices. Redact reports before sharing and keep raw databases and identifying archives private.
