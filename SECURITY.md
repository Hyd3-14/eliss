# Security Policy

## Supported Versions

Only the latest state of the default branch (`main`) is supported.

| Version | Supported |
| --- | --- |
| `main` (default branch) | Yes |

## Reporting a Vulnerability

If you discover a security vulnerability or suspect that secrets have been committed, do not open a public issue. Report it privately through GitHub Security Advisories for this repository.

## Response Process

- Confirm the impact and reproduction conditions after receiving a report.
- Prioritize secret rotation and history cleanup whenever credentials or tokens are exposed.
- Keep fixes scoped to the root cause and add regression verification to prevent recurrence.
- Coordinate public disclosure once a fix or mitigation is ready.

## Repository Baseline Controls

- GitHub Actions token permissions are minimized per job.
- Third-party actions are pinned to full commit SHAs rather than floating refs.
- Dependabot alerts are enabled.
- Secrets, tokens, credentials, sessions, history, logs, and caches are never committed.
