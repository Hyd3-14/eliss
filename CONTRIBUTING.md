# Contributing to Eliss

Contributions to Eliss are welcome. Before opening a pull request, please review the scope and licensing boundaries below.

## Scope and Workflow

- Small, focused pull requests — bug fixes, documentation updates, typo corrections, and targeted tests — can be submitted directly.
- For larger features or architectural changes, open an [Issue](https://github.com/Hyd3-14/eliss/issues) or start a thread in [GitHub Discussions](https://github.com/Hyd3-14/eliss/discussions) first to align on scope and design.
- Eliss focuses on **Typst**. `.tex` files support in-browser compilation via `retex` WASM as well as text-anchored PDF comments, `.review/` threads, and AI Suggestion acceptance. Complex custom macro expansion, strict SyncTeX tracking inside math formulas, and LaTeX-specific editing assistance remain out of scope (see [`docs/roadmap.md`](docs/roadmap.md)).

## License Boundaries

Eliss uses a hybrid license (see [`NOTICE`](NOTICE) for the full boundary):

- **MIT License** ([`packages/review-core/LICENSE`](packages/review-core/LICENSE)):
  - `.review/` sidecar format specification (`docs/review-format.md`)
  - `schema/`
  - `packages/review-core/` (shared library, CLI, and stdio MCP server)
  - `skills/` (Agent Skills definitions, including `skills/eliss-review/SKILL.md`)
  - `examples/`
- **AGPL-3.0-or-later** ([`LICENSE`](LICENSE)):
  - Web application and Cloudflare Workers server (`web/`)
  - All other repository files not listed under the MIT section above

By submitting a pull request, you agree to license your contribution under the license that applies to each modified file.

## Local Development

Prerequisites:

- Node.js 22.18+ (required for zero-build TypeScript execution in `packages/review-core`)
- `pnpm`
- `mise` (manages repository checks such as `jactionlint`, `gitleaks`, and `shellcheck`)

Common commands:

```sh
# Install workspace dependencies
pnpm install

# Start the Web dev server
pnpm --dir web dev

# Type-check, lint, test, and build the Web app
pnpm --dir web check
pnpm --dir web test:mount
pnpm --dir web build
pnpm --dir web test:bundle

# Type-check review-core (CLI, MCP, and shared .review/ logic)
pnpm --dir packages/review-core exec tsc --noEmit

# Run repository validation checks (same entry point as CI)
mise run validate
```

## Security

Do not report security vulnerabilities in public issues. Follow the private reporting process in [`SECURITY.md`](SECURITY.md) via GitHub Security Advisories.
