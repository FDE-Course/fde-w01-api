# Lab: make the triage prompt better, and prove it

`prompts/triage/v1.md` turns a support email into JSON, badly. Write v2, v3 and v4 yourself.
Measure every step.

## Before you start

- If your `.env` says `TRIAGE_PROMPT_VERSION=v4`, change it to `v1`: the app won't start with a version
  that doesn't exist yet.
- Postgres and Redis must be running. Check your setup without using the LLM:

```bash
pnpm eval:prompts --prompt triage --versions v1 --provider mock
```

## Steps

1. Run the baseline and record its numbers in `PROMPT_CHANGELOG.md`:
   `pnpm eval:prompts --prompt triage --versions v1`
2. Read the **per-email diff** in the report. What kind of mistake is most common?
3. Copy `v1.md` to `v2.md`, update `version` and `description`, and change **one** thing. Suggestions:
   - **v2**: say what each category and priority means (`src/triage/definitions.md`) and list the exact fields
   - **v3**: put the email between tags, and add rules for the edge cases you saw
   - **v4**: add a few examples and set `output: json_schema`
4. Run the eval again and record the numbers and the reason for the change. Repeat for v3 and v4.
5. Compare them all: `pnpm eval:prompts --prompt triage --versions v1,v2,v3,v4`

On a free tier, slow down or the calls fail with 429 (the report shows them as "failed calls"):

```bash
EVAL_DELAY_MS=4500 LLM_MAX_RETRIES=6 LLM_RETRY_BASE_MS=3000 pnpm eval:prompts --prompt triage --versions v1,v2,v3,v4
```

## Rules

- **One change at a time.** With two changes you can't tell which one helped.
- **Never edit an older version.** Add the next one.
- **Few-shot examples only from `evals/triage/explore.jsonl`**, never from `eval.jsonl`. `pnpm test` checks this.
- Don't tune for one email. With 20 emails, one email is 5 points.

The file format is described in the README, under "Prompts as code".

## Questions to answer

- Which change helped most? Did any field get **worse**?
- What does the best version cost compared with v1? Is it worth it?
- Did every version resist the prompt injection (email e18)?
