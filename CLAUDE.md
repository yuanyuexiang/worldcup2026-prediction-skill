# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is

This is **not a code project** — there is no build, test, lint, or dependency toolchain. The entire product is a single **system prompt** in [skill.md](skill.md) that turns any OpenAI-compatible LLM into a deterministic 2026 World Cup match-prediction engine ("绿茵神算"). [README.md](README.md) is the project face; [docs/TUTORIAL.md](docs/TUTORIAL.md) is an end-user deployment guide. Primary language is Chinese (中文).

There are no commands to run. "Testing" a change means pasting `skill.md` as the system message into an LLM (DeepSeek-V4-Pro is the reference model) with `response_format: {"type": "json_object"}` and a user prompt like `请预测这场 2026 世界杯比赛：【小组赛】墨西哥 vs 南非`, then checking the JSON output against the contract below.

## Architecture of skill.md (4 layers)

`skill.md` is structured as six numbered sections (一–六). The first five are the **locked knowledge/rules**; the sixth is the **dynamic override**:

1. **一 赛事基本盘** — fixed tournament facts (48 teams, 12 groups A–L, dates).
2. **二 预测方法论** — the weighting model the LLM must apply: 近期状态 40% / 硬实力 30% / 历史交锋 15% / 情境因素 15%.
3. **三 输出格式** — the strict JSON output contract (see below).
4. **四 球队资料库** — the 48-team knowledge base (核心球员, 状态, 教练, 隐忧), bucketed into 4 tiers. The model may **only cite** this; fabricating scores/injuries is forbidden.
5. **五 红线** — hard refusals.
6. **六 最新情报（每日更新区）** — the only section meant to change day-to-day. **When section 六 conflicts with section 四, section 六 wins.**

## Editing rules (the important constraints)

- **Only section 六 is meant to be updated frequently.** Sections 一–五 are the stability guarantee — do not casually rewrite them. Daily injury/form updates go in section 六 only, with an updated `情报日期`.
- **When editing the team database (四) or any data, cite a source** (official / authoritative media — the project explicitly rejects rumor). This matches the PR policy in README.
- The output contract is load-bearing for downstream front-ends — **do not change field names, types, or constraints** in section 三 without intending to break consumers. Constraints: `winProb`/`draw`/`winProb` are integers summing to **exactly 100**; no single win probability may exceed **85** (deliberate — acknowledges upsets); `keyFactors` 3–5 items ≤15 chars each; `analysis` ≤150 chars; `playersToWatch` exactly 2 (one per team); `confidence` ∈ {高, 中, 低}.
- **Red lines (五) are non-negotiable**: the prompt must refuse all betting/odds/wagering content (no 买/押/倍率), must not disparage any nation/team/player, and must output raw JSON only — no markdown fences, no prose outside the JSON.
- Keep changes consistent across the three docs: the group tables, dates, and output schema appear in both `skill.md` and `README.md` (and partly `docs/TUTORIAL.md`) — update all copies together.

## Conventions

- Content is Chinese; team/player names use the established Chinese names already in the database.
- The prompt is deliberately self-contained (zero training, zero vector store, zero API server) — preserve that property; do not introduce external dependencies into the skill.
