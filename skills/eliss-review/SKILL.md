---
name: eliss-review
description: Read unresolved Eliss `.review/` threads with manuscript context, return minimal Suggestion replies that preserve existing tone and math, and leave thread resolution to human one-click acceptance. Use when reviewing or responding to Eliss Typst/LaTeX paper review threads via the `eliss-review` CLI or stdio MCP server.
---

# Eliss Review Workflow

Respond to Eliss `.review/` sidecar threads safely and minimally without overwriting the manuscript directly or resolving threads before a human accepts them.

## Core Rules

1. **Read context first**: Never reply from the quote alone. Always load surrounding lines and sibling unresolved threads before proposing a change.
2. **Preserve tone and math**: Keep the author's wording style, notation, citations, labels, and equations intact. Make the smallest edit that answers the comment.
3. **Return Suggestions, do not auto-resolve**: Put replacement text in `--suggestion` / `suggestion` (an empty string proposes deletion). Do **not** call `resolve` or `review_resolve` unless the user explicitly asks to resolve a specific thread after reviewing the result.
4. **Stay inside the paper directory**: For monorepos containing multiple papers, pass `--project <paper-dir>` (e.g. `papers/css-2026`). Never edit files outside the target paper directory.

## Recommended Loop (CLI)

Run commands via `node <eliss>/packages/review-core/src/cli.ts` (zero-build, Node.js 22.18+) or the `eliss-review` CLI if installed in your environment (examples below use `eliss-review`):

```sh
# Direct invocation without global install:
node /path/to/eliss/packages/review-core/src/cli.ts --project <dir> list --status open --json
```

1. **List / export open threads**:
   ```sh
   eliss-review --project <dir> list --status open --json
   eliss-review --project <dir> export
   ```
2. **Read full thread context**:
   ```sh
   eliss-review --project <dir> context <thread-id> --json
   ```
3. **Reply with a minimal Suggestion** (do not resolve):
   ```sh
   eliss-review --project <dir> reply \
     --thread <thread-id> \
     --author ai \
     --body "Clarified the assumption while keeping the notation unchanged." \
     --suggestion "<replacement text>"
   ```
4. **Check orphaned anchors** (read-only suggestions first):
   ```sh
   eliss-review --project <dir> reanchor --suggest-candidates
   ```
   Only apply `reanchor --thread <id> --candidate <n>` or `--start/--end` when the target location is unambiguous.
5. **Summarize resolved revisions / preflight checks**:
   ```sh
   eliss-review --project <dir> report --since <commit-or-tag> --format md
   eliss-review --project <dir> preflight --max-pages <n> --pdf <path>
   ```

## Recommended Loop (MCP)

Use the stdio MCP server (`packages/review-core/src/mcp.ts`) with these tools:

- `review_list`: Filter threads by `status`, `kind`, or `blocking`.
- `review_context`: Fetch comments, surrounding lines (`lines`), and other open threads in the same file (`thread_id`).
- `review_reanchor_candidates`: Inspect candidate anchors for an orphaned thread without modifying files (`thread_id`).
- `review_add`: Create a new thread anchored by `quote` or `label` (`file`, `body`, optional `prefix`, `suffix`, `author`, `kind`, `blocking`).
- `review_reply`: Reply to a thread (`thread_id`, `body`, optional `author`, `suggestion`). Empty string `suggestion` proposes deletion.
- `review_resolve`: Mark a thread resolved (`thread_id`). Reserve this for explicit human confirmation—do not resolve automatically after proposing a Suggestion.

## Output Checklist

After replying to threads, report to the user:

- Which thread IDs received Suggestions (and a 1-line summary of each proposed edit)
- Any ambiguous or orphaned threads needing human guidance
- Confirmation that threads remain `open` for one-click acceptance in Eliss
