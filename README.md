# Eliss

**A Git-native paper writing and review cockpit for Typst (with in-browser LaTeX compilation) — anchored `.review/` comments, CLI/MCP agent integration, and rebuttal generation, with no database.**

**English** | [日本語](README.ja.md)

**[Try the Live Demo (no login required)](https://eliss.hyd314.com/)** · [`.review/` Specification](docs/review-format.md) · [Roadmap](docs/roadmap.md) · [License Notice](NOTICE)

![Eliss — Git-native Typst and LaTeX paper editor](web/public/og.png)

> Eliss is currently focused on **Typst**. `.tex` files compile in the browser via retex WASM and support text-anchored PDF comments, `.review/` threads, and AI Suggestion acceptance. Complex custom macro expansion, strict SyncTeX tracking inside math formulas, and LaTeX-specific editing assistance remain out of scope (see the [Roadmap](docs/roadmap.md)).

## Why Eliss?

- **Git is the sole record.** Manuscripts, assets, and review threads (`.review/threads/*.json`) live right inside your repository. No proprietary database, no vendor lock-in.
- **In-browser compilation (zero upload).** Edit Typst (`typst.ts`) or LaTeX (`retex` WASM) directly in the browser with instant PDF preview. Your drafts never leave your device for compilation.
- **Anchored review that survives edits.** Select text in the editor or directly on the PDF to comment. Comments use quote/context anchors (`.review/`) so they follow manuscript edits, with candidate re-anchoring when text moves significantly.
- **Built for AI agents (CLI + MCP).** External agents (Claude Code, Codex, Antigravity) read threads, inspect surrounding manuscript context, and propose suggestions via `--json` CLI or the built-in stdio MCP server—no embedded chat bloat.
- **Rebuttal tables & preflight checks.** Generate revision/rebuttal tables (`report --since <tag>`) and verify submission constraints (`preflight`) from the same CLI.
- **Optional GitHub App sync (Stage 2 editor UI integrated; production App registration pending).** Use the live demo immediately with local browser storage (IndexedDB / `localStorage`). Editor UI integration for a least-privilege GitHub App (`Contents: Read and write`, `Metadata: Read-only`) is implemented: checkpoint save, `409` conflict backup, promoting local drafts to GitHub, empty-repository initial commits, and 1-click MCP config snippet copy. Connecting the live public demo requires configuring GitHub App environment variables (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_KEY`).

## Features

| Area | What works today |
| --- | --- |
| **Live Editor & Preview** | Split-pane Typst & LaTeX browser compilation, PDF.js viewer with paragraph-aware selection/copy, 5-language CodeMirror syntax highlighting, lightweight Markdown preview, mobile 1-column layout |
| **Templates & Assets** | Local multi-file projects, PNG/JPEG/SVG/GIF/WebP & `.bib` import, custom template saving/management with JSON export & import |
| **Review Format (`.review/`)** | Sidecar JSON threads, replies, resolve/reopen, issue types & blocker flag, inline suggestion diff & 1-click accept, orphan re-anchor candidates |
| **CLI & MCP Server** | Zero-build TypeScript (`node >= 22.18`): `export`, `context --json`, `report --since`, `preflight`, `reanchor`, and stdio MCP (`packages/review-core/src/mcp.ts`) |
| **GitHub Sync (Stage 2)** | Backend Worker API and editor UI implemented (`/api/*`: Hono + GitHub App OAuth with PKCE, AES-GCM encrypted cookie session, checkpoint save, `409` conflict backup, local-draft promotion, empty-repository initial commit, and MCP snippet copy). Live public demo connection requires GitHub App environment variables. |

## Quick Start: `.review/` CLI & MCP

The CLI and MCP server require **Node.js 22.18+** with zero build step and zero extra runtime dependencies (Node.js runs `.ts` directly via type stripping).

Run from the root of this repository (or pass an absolute path to `packages/review-core/src/cli.ts`):

```sh
# Export .review/ threads to a readable Markdown file
node packages/review-core/src/cli.ts --project examples/sample-paper export --out REVIEW.md

# Gather thread context + surrounding manuscript lines for AI agents
node packages/review-core/src/cli.ts --project <paper-repo> --json context <thread-id> --lines 20

# Generate a rebuttal / revision table since a tag or commit
node packages/review-core/src/cli.ts --project <paper-repo> report --since <tag> --format typ

# Run submission preflight checks
node packages/review-core/src/cli.ts --project <paper-repo> preflight --max-pages 8
node packages/review-core/src/cli.ts --project <paper-repo> preflight --max-pages 8 --max-size-mb 1.5 --forbid-outline
```

### MCP Server Setup

The stdio MCP server (`packages/review-core/src/mcp.ts`) only reads and writes inside the repository specified by `--project`. Replace the paths with absolute paths.

**Claude Code** (`.mcp.json` in your paper repo) / **Antigravity** (`~/.gemini/config/mcp_config.json`):

```json
{
  "mcpServers": {
    "eliss-review": {
      "command": "node",
      "args": ["/path/to/eliss/packages/review-core/src/mcp.ts", "--project", "/path/to/paper"]
    }
  }
}
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.eliss-review]
command = "node"
args = ["/path/to/eliss/packages/review-core/src/mcp.ts", "--project", "/path/to/paper"]
```

Re-anchor candidates for orphaned threads are available via `review_reanchor_candidates` (applying the re-anchor uses the CLI `reanchor` command). Omitting `author` on replies or new threads resolves `git config user.email` against `.review/authors.json` (see [`.review/` Specification](docs/review-format.md)).

## Local Development

The Web editor lives in `web/` (Solid 2.0, CodeMirror 6, Vite+, PDF.js, typst.ts, retex WASM, Cloudflare Workers). See [`web/README.md`](web/README.md) for detailed architecture and deployment notes.

```sh
pnpm install
pnpm --dir web dev
```

Run repository validation checks:

```sh
mise run validate
pnpm --dir web check
pnpm --dir web test:mount
pnpm --dir web build
```

## Documentation

Development docs and SSoT specifications are currently maintained in Japanese:

- [Documentation Index (SSoT)](docs/README.md)
- [`.review/` Format Specification](docs/review-format.md)
- [Roadmap (Stages 0–4)](docs/roadmap.md)
- [Web Editor Notes](web/README.md)
- [Design System](DESIGN.md)

## Non-Goals

- Real-time collaborative editing (CRDT / OT)
- Embedded AI chat UI or agent runtime
- Self-hosted accounts, passkeys, or proprietary database
- Full-featured Git client (UI stays focused on checkpoint save, compare, and share/submit)
- Word (`.docx`) support
- Complex LaTeX custom macro expansion, strict SyncTeX tracking inside math formulas, and LaTeX-specific editing assistance

## License

Eliss uses a **hybrid license** so the open review specification and agent tooling remain easy to adopt anywhere, while the Web application stays copyleft:

| Scope | License | File |
| --- | --- | --- |
| `packages/review-core/`, `schema/`, `docs/review-format.md`, `examples/` | **MIT** | [`packages/review-core/LICENSE`](packages/review-core/LICENSE) |
| `web/` and all other repository files (default) | **AGPL-3.0-or-later** | [`LICENSE`](LICENSE) |
| Bundled fonts & icon marks | Third-party licenses | [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) |

See [`NOTICE`](NOTICE) for the full boundary summary.

## Baseline

This repository uses the baseline from [Hyd3-14/repo-template](https://github.com/Hyd3-14/repo-template) managed with Copier (`.copier-answers.yml` — do not edit manually). See [`docs/operations/repo-baseline.md`](docs/operations/repo-baseline.md) for shared repository conventions.
