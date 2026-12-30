<div align="center">
  <a href="https://eliss.hyd314.com/">
    <img src="web/public/favicon.svg" width="72" height="72" alt="Eliss" />
  </a>

  <h1>Eliss</h1>

  <p><strong>Write papers in Git. Review directly on the PDF.</strong></p>
  <p>In-browser Typst &amp; LaTeX compilation, edit-resilient <code>.review/</code> comments, optional GitHub sync, and CLI/MCP integration for AI agents — without a database.</p>

  <p>
    <a href="https://eliss.hyd314.com/"><strong>Try Live Demo (No Login)</strong></a>
    &middot;
    <a href="README.ja.md">日本語</a>
    &middot;
    <a href="docs/review-format.md"><code>.review/</code> Spec</a>
    &middot;
    <a href="NOTICE">License (MIT + AGPL-3.0)</a>
  </p>

  <p>
    <a href="https://eliss.hyd314.com/">
      <img src="web/public/og.png" alt="Eliss — Write papers in Git. Review directly on the PDF." width="840" />
    </a>
  </p>
</div>

> Eliss focuses on **Typst**. `.tex` files compile in the browser via `retex` WASM and support text-anchored PDF comments, `.review/` threads, and AI Suggestion acceptance. Complex custom macro expansion, strict SyncTeX tracking inside math formulas, and LaTeX-specific editing assistance remain out of scope (see the [Roadmap](docs/roadmap.md)). Common scientific packages such as `amsmath`, `graphicx`, `siunitx`, `mhchem`, and `tikz` are served from a same-origin mirror of 109 TeX Live packages; packages outside that set, including XeTeX-only (`xeCJK`) and pLaTeX-only ones, are not supported. Typst Universe packages (`@preview/*`) are not supported in the browser yet.

> [!NOTE]
> **Maintenance status:** Eliss is a one-person project, and I'm currently busy writing a thesis. Issues and pull requests are handled on a best-effort basis, so replies may take several weeks. Security reports come first ([`SECURITY.md`](SECURITY.md)). You don't need to wait for me: try the live demo, or fork it under the [license terms](NOTICE) (MIT + AGPL-3.0).

## Why Eliss

- **Git is the sole record.** Manuscripts, figures, and review threads (`.review/threads/*.json`) live directly inside your repository. There is no proprietary database or vendor lock-in.
- **Compiles in your browser.** No database, no stored copies on our side: your paper lives on your device and in your own GitHub repo. Edit Typst (`typst.ts`) or LaTeX (`retex` WASM) with live PDF preview.
- **Anchored comments that survive edits.** Select text in the editor or directly on the rendered PDF to leave comments, and accept inline suggestions added via CLI or MCP with one click. Quote-and-context anchors (`.review/`) follow manuscript edits and surface candidate re-anchor matches when text changes significantly.
- **CLI and MCP for external AI agents.** Rather than embedding a chat sidebar, Eliss exposes `--json` CLI commands and a stdio MCP server so agents such as Claude Code, Codex, and Antigravity can read threads, inspect surrounding context, and propose revisions.
- **Rebuttal tables and submission preflight.** Generate revision tables (`report --since <tag>`) and verify page, file-size, and outline/annotation constraints (`preflight`) from the same CLI.
- **Live public demo and optional GitHub App sync.** Use the [live demo](https://eliss.hyd314.com/) immediately with local browser storage (IndexedDB / `localStorage`), or connect a repository through a least-privilege GitHub App (`Contents: Read and write`, `Metadata: Read-only`) for checkpoint commits, `409` conflict backup, local-draft promotion, initial commits to empty repositories, and one-click MCP config copy.

## Current Capabilities

| Area | Available today |
| --- | --- |
| Live Editor & Preview | Split-pane Typst and LaTeX compilation in the browser, custom PDF.js viewer with paragraph-aware selection and copy, 5-language CodeMirror syntax highlighting, lightweight Markdown preview, and a 1-column mobile layout |
| Templates & Assets | Local multi-file projects, PNG/JPEG/SVG/GIF/WebP and `.bib` import, and custom template management with JSON export and import |
| Review Format (`.review/`) | One-file-per-thread JSON sidecar, replies, resolve/reopen, issue kinds and blocker flags, inline suggestion diffs with 1-click accept, and orphan re-anchor candidates |
| CLI & MCP Server | Zero-build TypeScript (`node >= 22.18`): `export`, `context --json`, `report --since`, `preflight`, `reanchor`, and stdio MCP (`packages/review-core/src/mcp.ts`) |
| GitHub Sync (Stage 2) | Hono Worker API (`/api/*`) and editor UI with GitHub App OAuth (PKCE), AES-GCM encrypted cookie sessions, checkpoint commits, `409` conflict backup, local-draft promotion, empty-repository initial commits, and MCP config copy. Self-hosted deployments configure `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `SESSION_KEY` (plus optional `GITHUB_APP_SLUG` for the repository install link) |

## Quick Start: `.review/` CLI & MCP

The CLI and MCP server require **Node.js 22.18+** and run directly from TypeScript with no build step or extra runtime dependencies.

Run from the repository root (or pass an absolute path to `packages/review-core/src/cli.ts`):

```sh
# Export .review/ threads to a readable Markdown file
node packages/review-core/src/cli.ts --project examples/sample-paper export --out REVIEW.md

# Fetch a thread, surrounding manuscript lines, and other open threads as JSON
node packages/review-core/src/cli.ts --project <paper-repo> --json context <thread-id> --lines 20

# Generate a rebuttal / revision table since a tag or commit
node packages/review-core/src/cli.ts --project <paper-repo> report --since <tag> --format typ

# Run submission preflight checks
node packages/review-core/src/cli.ts --project <paper-repo> preflight --max-pages 8
node packages/review-core/src/cli.ts --project <paper-repo> preflight --max-pages 8 --max-size-mb 1.5 --forbid-outline
```

### MCP Server Setup

The stdio MCP server (`packages/review-core/src/mcp.ts`) restricts all reads and writes to the directory passed to `--project`. Replace the example paths below with absolute paths.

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

Orphaned threads can be inspected via `review_reanchor_candidates` (re-anchoring itself is applied with the CLI `reanchor` command). When `author` is omitted on a new thread or reply, Eliss resolves `git config user.email` against `.review/authors.json` (see [`.review/` Specification](docs/review-format.md)).

## Local Development

The Web editor lives in `web/` (Solid 2.0, CodeMirror 6, Vite+, PDF.js, `typst.ts`, `retex` WASM, Cloudflare Workers). See [`web/README.md`](web/README.md) for architecture and deployment details.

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

## Roadmap

- **Focus:** no-setup writing and PDF review in the browser. Your paper stays on your device and in your own GitHub repo.
- **One loop for everyone:** local Vim / VS Code users, advisors and co-authors in the browser, and AI agents all share `.review/` through Git.
- **Editor:** Keymap settings (Vim / Emacs) are the furthest we plan to go; we won't compete on editor features.
- Progress and open work: [Milestones](https://github.com/Hyd3-14/eliss/milestones)
- Stages and completion criteria (Japanese): [`docs/roadmap.md`](docs/roadmap.md)

## Documentation

Contributor guidelines ([`CONTRIBUTING.md`](CONTRIBUTING.md)) and security reporting ([`SECURITY.md`](SECURITY.md)) are in English.

Project specifications and development documentation are maintained in Japanese:

- [Documentation Index (SSoT)](docs/README.md)
- [`.review/` Format Specification](docs/review-format.md)
- [Roadmap (Stages 0–4)](docs/roadmap.md)
- [Web Editor Notes](web/README.md)
- [Design System](DESIGN.md)

## Non-Goals

- Real-time collaborative editing (CRDT / OT)
- Embedded AI chat UI or agent runtime
- Self-hosted accounts, passkeys, or a proprietary database
- Full-featured Git client (the UI stays focused on checkpoint save, compare, and share/submit)
- Word (`.docx`) support
- Competing on editor features beyond keymap and shortcut settings
- Complex LaTeX custom macro expansion, strict SyncTeX tracking inside math formulas, and LaTeX-specific editing assistance

## License

Eliss uses a **hybrid license** so the open review specification and CLI/MCP tooling remain permissive to adopt, while the Web application stays copyleft:

| Scope | License | File |
| --- | --- | --- |
| `packages/review-core/`, `skills/`, `schema/`, `docs/review-format.md`, `examples/` | MIT | [`packages/review-core/LICENSE`](packages/review-core/LICENSE) |
| `web/` and all other repository files (default) | AGPL-3.0-or-later | [`LICENSE`](LICENSE) |
| Bundled fonts and icon marks | Third-party licenses | [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) |

See [`NOTICE`](NOTICE) for the full boundary summary.

## Baseline

This repository uses the shared baseline from [Hyd3-14/repo-template](https://github.com/Hyd3-14/repo-template), managed with Copier (do not edit `.copier-answers.yml` manually). See [`docs/operations/repo-baseline.md`](docs/operations/repo-baseline.md) for repository conventions.
