# Contributing to Eliss

Thank you for your interest in contributing to Eliss!

## What We Welcome

- **Small PRs are welcome right away**: bug fixes, documentation updates, typo fixes, and targeted test improvements.
- **Discuss large changes first**: before implementing large features or architectural/design changes, please open an [Issue](https://github.com/Hyd3-14/eliss/issues) or start a thread in [GitHub Discussions](https://github.com/Hyd3-14/eliss/discussions) to align on scope and design.
- **Focus**: Eliss is currently focused on **Typst**. `.tex` files are supported for in-browser compilation only; LaTeX-specific review anchoring and editing assistance are out of scope (see [`docs/roadmap.md`](docs/roadmap.md)).

## License Boundaries

Eliss uses a hybrid license (see [`NOTICE`](NOTICE) for the full boundary):

- **MIT License** (`packages/review-core/LICENSE`):
  - `.review/` sidecar format specification (`docs/review-format.md`)
  - `schema/`
  - `packages/review-core/` (shared library, CLI, and stdio MCP server)
  - `examples/`
- **AGPL-3.0-or-later** (`LICENSE`):
  - Web application and Cloudflare Workers server (`web/`)
  - All other repository files not listed under the MIT section above

By submitting a pull request, you agree that your contribution is licensed under the license applicable to the files you modify.

## Local Development

Prerequisites:

- **Node.js 22.18+** (for zero-build TypeScript execution in `packages/review-core`)
- **pnpm**
- **mise** (manages repository lint/validation tools such as `jactionlint`, `gitleaks`, and `shellcheck`)

Setup and common commands:

```sh
# Install workspace dependencies
pnpm install

# Run the Web dev server
pnpm --dir web dev

# Type-check, lint, test, and build the Web app
pnpm --dir web check
pnpm --dir web test:mount
pnpm --dir web build
pnpm --dir web test:bundle

# Type-check review-core (CLI / MCP / shared .review/ logic)
pnpm --dir packages/review-core exec tsc --noEmit

# Run repository validation checks (same entry point as CI)
mise run validate
```

## Security

Do not report security vulnerabilities in public issues. Please see [`SECURITY.md`](SECURITY.md) for private reporting via GitHub Security Advisories.
