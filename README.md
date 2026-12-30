<div align="center">
  <a href="https://eliss.hyd314.com/">
    <img src="web/public/favicon.svg" width="72" height="72" alt="Eliss" />
  </a>

  <h1>Eliss</h1>

  <p><strong>Write papers in Git. Review directly on the PDF.</strong></p>
  <p>Compile Typst and LaTeX in your browser, keep <code>.review/</code> comments anchored across edits, sync optionally with GitHub, and connect AI agents with a CLI and MCP server, with no database.</p>

  <p>
    <a href="https://eliss.hyd314.com/"><strong>Try the live demo (no login)</strong></a>
    &middot;
    <a href="README.ja.md">日本語</a>
    &middot;
    <a href="docs/review-format.md"><code>.review/</code> specification</a>
    &middot;
    <a href="NOTICE">License (MIT + AGPL-3.0)</a>
  </p>
</div>

https://github.com/user-attachments/assets/00769a20-d4a3-4f3b-846c-dc428dafdc14

> Eliss focuses on Typst. The browser compiles `.tex` files with `retex` WASM and supports text-anchored PDF comments, `.review/` threads, and one-click AI Suggestion acceptance. Eliss does not support complex custom macro expansion, strict SyncTeX tracking inside math formulas, or LaTeX-specific editing assistance, as listed in the [roadmap](docs/roadmap.md). A same-origin mirror serves 109 TeX Live packages, including `amsmath`, `graphicx`, `siunitx`, `mhchem`, and `tikz`. Eliss does not support packages outside that mirror, XeTeX-only packages such as `xeCJK`, or pLaTeX-only packages. The browser does not support Typst Universe `@preview/*` packages yet.

> [!NOTE]
> **Maintenance status.** One maintainer builds Eliss while writing a thesis. I handle issues and pull requests on a best-effort basis, and replies may take several weeks. Security reports come first; see [`SECURITY.md`](SECURITY.md). You do not need to wait for a reply. Try the live demo, or fork the repository under the MIT and AGPL-3.0 terms in [`NOTICE`](NOTICE).

## Why Eliss

- **Git is the sole record.** Your repository stores manuscripts, figures, and `.review/threads/*.json` review threads. Eliss uses no proprietary database and creates no vendor lock-in.
- **In-browser compilation.** Eliss stores no copies of your manuscript on its servers. Your paper stays on your device and in your own GitHub repository. Edit Typst with `typst.ts` or LaTeX with `retex` WASM and inspect a live PDF preview.
- **Edit-resilient anchored comments.** Select text in the editor or on the rendered PDF to add comments, then accept inline suggestions from the CLI or MCP with one click. Quote-and-context anchors in `.review/` track manuscript edits and list candidate re-anchor matches when the quoted text changes.
- **CLI and MCP for external AI agents.** Eliss includes no chat sidebar. Instead, `--json` CLI commands and a stdio MCP server let external agents such as Claude Code, Codex, and Antigravity read threads, load surrounding manuscript lines, and propose revisions.
- **Rebuttal tables and submission preflight.** Run `report --since <tag>` to generate revision tables and `preflight` to check page limits, file size, PDF outlines, and annotations from the same CLI.
- **Public demo and optional GitHub App sync.** Open the [live demo](https://eliss.hyd314.com/) with no login to work in browser storage using IndexedDB and `localStorage`. You can also connect a repository through a least-privilege GitHub App with `Contents: Read and write` and `Metadata: Read-only` permissions. GitHub sync adds checkpoint commits, `409` conflict backup, local-draft promotion, initial commits to empty repositories, and one-click MCP configuration copy.

## Current capabilities

| Area | Available today |
| --- | --- |
| Live editor and preview | Split-pane Typst and LaTeX compilation in the browser, custom PDF.js viewer with paragraph-aware selection and copy, five-language CodeMirror syntax highlighting, lightweight Markdown preview, and a single-column mobile layout. |
| Templates and assets | Local multi-file projects, PNG, JPEG, SVG, GIF, WebP, and `.bib` import, and custom template management with JSON export and import. |
| Review format (`.review/`) | One-file-per-thread JSON sidecars, replies, resolve and reopen actions, issue kinds and blocker flags, inline suggestion diffs with one-click acceptance, and orphan re-anchor candidates. |
| CLI and MCP server | Zero-build TypeScript on Node.js 22.18 or newer (`export`, `context --json`, `report --since`, `preflight`, `reanchor`) and a stdio MCP server at `packages/review-core/src/mcp.ts`. |
| GitHub sync (Stage 2) | Hono Worker API at `/api/*` and editor UI with GitHub App OAuth PKCE, AES-GCM encrypted cookie sessions, checkpoint commits, `409` conflict backup, local-draft promotion, initial commits to empty repositories, and MCP configuration copy. Self-hosted deployments set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `SESSION_KEY`, plus optional `GITHUB_APP_SLUG` for the repository install link. |

## Quick start for the `.review/` CLI and MCP

The CLI and MCP server require Node.js 22.18 or newer. They run directly from TypeScript with no build step and no extra runtime dependencies.

Run these commands from the repository root, or pass an absolute path to `packages/review-core/src/cli.ts`:

```sh
# Export .review/ threads to a readable Markdown file
node packages/review-core/src/cli.ts --project examples/sample-paper export --out REVIEW.md

# Fetch a thread, surrounding manuscript lines, and other open threads as JSON
node packages/review-core/src/cli.ts --project <paper-repo> --json context <thread-id> --lines 20

# Generate a rebuttal and revision table since a tag or commit
node packages/review-core/src/cli.ts --project <paper-repo> report --since <tag> --format typ

# Run submission preflight checks
node packages/review-core/src/cli.ts --project <paper-repo> preflight --max-pages 8
node packages/review-core/src/cli.ts --project <paper-repo> preflight --max-pages 8 --max-size-mb 1.5 --forbid-outline
```

### MCP server setup

The stdio MCP server at `packages/review-core/src/mcp.ts` restricts all reads and writes to the directory passed to `--project`. Replace the example paths below with absolute paths.

For Claude Code (`.mcp.json` in your paper repository) and Antigravity (`~/.gemini/config/mcp_config.json`), use this JSON configuration:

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

For Codex (`~/.codex/config.toml`), use this TOML configuration:

```toml
[mcp_servers.eliss-review]
command = "node"
args = ["/path/to/eliss/packages/review-core/src/mcp.ts", "--project", "/path/to/paper"]
```

Inspect orphaned threads with `review_reanchor_candidates`, and apply re-anchoring with the CLI `reanchor` command. When you omit `author` on a new thread or reply, Eliss matches `git config user.email` against `.review/authors.json`, as described in the [`.review/` specification](docs/review-format.md).

## Local development

The Web editor is in `web/` and uses Solid 2.0, CodeMirror 6, Vite+, PDF.js, `typst.ts`, `retex` WASM, and Cloudflare Workers. See [`web/README.md`](web/README.md) for architecture and deployment details.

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

- **Browser-first writing and review.** Eliss focuses on zero-setup writing and PDF review in the browser. Your paper stays on your device and in your own GitHub repository.
- **One shared loop.** Local Vim and VS Code users, advisors and co-authors in the browser, and AI agents all share `.review/` through Git.
- **Minimal editor scope.** Keymap settings for Vim and Emacs are the furthest we plan to go. Eliss will not compete on editor features.
- Track progress and open work in [Milestones](https://github.com/Hyd3-14/eliss/milestones).
- Read stages and completion criteria in Japanese in [`docs/roadmap.md`](docs/roadmap.md).

## Documentation

Contributor guidelines in [`CONTRIBUTING.md`](CONTRIBUTING.md) and security reporting instructions in [`SECURITY.md`](SECURITY.md) are in English.

We maintain project specifications and development documentation in Japanese:

- [Documentation index (SSoT)](docs/README.md)
- [`.review/` format specification](docs/review-format.md)
- [Roadmap for Stages 0 to 4](docs/roadmap.md)
- [Web editor notes](web/README.md)
- [Design system](DESIGN.md)

## Non-goals

- Real-time collaborative editing using CRDT or OT
- Embedded AI chat UI or agent runtime
- Self-hosted accounts, passkeys, or a proprietary database
- Full-featured Git client; the UI focuses on checkpoint save, compare, and share or submit
- Word (`.docx`) support
- Competing on editor features beyond keymap and shortcut settings
- Complex LaTeX custom macro expansion, strict SyncTeX tracking inside math formulas, and LaTeX-specific editing assistance

## License

Eliss uses a hybrid license. The open review specification and the CLI and MCP tools use MIT so other tools can adopt them, while the Web application stays copyleft:

| Scope | License | File |
| --- | --- | --- |
| `packages/review-core/`, `skills/`, `schema/`, `docs/review-format.md`, `examples/` | MIT | [`packages/review-core/LICENSE`](packages/review-core/LICENSE) |
| `web/` and all other repository files (default) | AGPL-3.0-or-later | [`LICENSE`](LICENSE) |
| Bundled fonts and icon marks | Third-party licenses | [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) |

See [`NOTICE`](NOTICE) for the full boundary summary.

## Baseline

This repository uses the shared baseline from [Hyd3-14/repo-template](https://github.com/Hyd3-14/repo-template), managed with Copier. Do not edit `.copier-answers.yml` manually. See [`docs/operations/repo-baseline.md`](docs/operations/repo-baseline.md) for repository conventions.
