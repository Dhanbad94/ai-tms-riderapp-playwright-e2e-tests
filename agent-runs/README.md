# agent-runs/

Machine-readable output from the AI QA Agent (see `docs/QA_AGENT_PROMPT.md`,
Step 6). In CI (`.github/workflows/qa-agent.yml`) each run uploads these as its
artifact rather than committing them:

| File | What it is |
|---|---|
| `<timestamp>.json` | the machine-readable result (schema below) |
| `<timestamp>.md` | the agent's final answer, incl. the Slack summary |
| `<timestamp>.tools.md` | readable timeline: every tool call, whether it errored, and calls the permission rules refused |
| `<timestamp>.jsonl` | the full event stream (every tool call and its output) |
| `slack.txt` | the Slack summary as posted |

All of them pass through `.github/scripts/qa_agent_transcript.py`, which
replaces secret env values (`*_PASSWORD`, `*_PASS`, `*_PASSCODE`,
`*_BASIC_USER`, `*_SECRET`, `*_TOKEN`, `*_KEY`, the Claude token) with `[REDACTED]`, since this repo is public.

The per-run `*.json`, `*.jsonl` and `*.md` files are **git-ignored** (they're run artifacts, not source);
this `README.md` and `.gitkeep` keep the directory in the repo. If you want a run's
output preserved in git, add it explicitly with `git add -f`.

## Schema

```json
{
  "build_version": "",
  "commit_range": "",
  "features_changed": [],
  "features_uncovered": [],
  "tests_run": 0,
  "results": { "passed": 0, "failed": 0, "flaky": 0, "skipped": 0 },
  "failures": [{ "test": "", "class": "", "evidence": "", "action": "" }],
  "bugs": [{ "title": "", "severity": "", "issue_url": "" }],
  "suggestions": [{ "screen": "", "suggestion": "" }],
  "prs": [],
  "needs_human": []
}
```

`failures[].class` is one of: `APP_BUG`, `TEST_OUTDATED`, `LOCATOR_BROKEN`, `FLAKY`, `ENV_ISSUE`
(see the triage table in `docs/QA_AGENT_PROMPT.md`).
