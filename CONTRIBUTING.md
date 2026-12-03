# Contributing to Comal Core

This guide defines how to report issues, open pull requests, run checks, and publish releases for Comal Core. Keep changes focused, preserve existing behavior outside the issue scope, and verify every change before opening a pull request.

## Reporting issues

Use [GitHub Issues](https://github.com/lm-vicente-j/comal-core/issues) to report bugs or propose changes. Include:

- Steps to reproduce the problem or the goal of the proposed change.
- Expected and actual behavior.
- Relevant environment details (Node.js version, PostgreSQL version, operating system, and desktop or mobile browser).

Remove secrets, credentials, and real customer data from logs, screenshots, and examples.

## Development setup

Follow [Getting started](docs/getting-started.md) to configure a local environment:

1. Use the Node.js version pinned in [`.nvmrc`](.nvmrc) (`26.14.0` LTS).
2. Install locked dependencies with `npm ci`. Its `postinstall` script generates the Prisma client.
3. Configure separate disposable PostgreSQL databases for development, integration tests, and browser tests. Never run test suites or the demo seed against a production or shared database.

Read [Architecture](ARCHITECTURE.md), [Business rules](docs/business-rules.md), and [Technical notes](TECHNICAL.md) before changing application logic or schemas.

## Branching and pull requests

1. Create a short-lived branch from `main` for each task or fix.
2. Open a pull request targeting `main`.
3. Keep the change within the issue scope. Preserve module names, directory layout, and dependencies unless the issue explicitly calls for a change.
4. For schema changes, edit `prisma/schema.prisma`, generate the migration with `npx prisma migrate dev` against a disposable development database, and commit the migration files with the change.
5. Update affected documentation as listed in [Keeping documentation current](TECHNICAL.md#keeping-documentation-current), and record notable changes under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md).

## Commit messages

Write focused commits using the `module(type): Concise description.` format, where `module` names the affected area (for example `pos`, `jornada`, `debts`, `settings`, `docs`, `ci`, or `release`) and `type` describes the change (`feat`, `fix`, `refactor`, `test`, `docs`, `style`, or `chore`).

Examples:

- `pos(fix): Prevent duplicate checkout submission.`
- `docs(chore): Document versioning and release workflow.`
- `release(chore): Prepare v1.0.0 release metadata.`

## Verification and CI checks

Run the local checks relevant to your change before opening a pull request:

```bash
npm run lint
npx tsc --noEmit
npm run test:unit
```

When changing Server Actions, permissions, persistence, or UI behavior, run the affected PostgreSQL and browser suites documented in [Testing](docs/testing.md).

Every pull request targeting `main` runs five GitHub Actions checks in `lm-vicente-j/comal-core`:

- `CI / Lint` (`npm run lint` and `npx tsc --noEmit`)
- `CI / Integration` (`npx prisma migrate deploy` and `npm test`)
- `CI / Build` (`npm run build`)
- `CI / Audit` (`npm audit --audit-level=high`)
- `CI / E2E` (`npm run test:installation` and `npm run test:e2e`)

All five checks must pass before merging. Keep regressions as ordinary blocking tests; do not add skips, expected-failure markers, or retries to hide failing assertions.

## Versioning and releases

Comal Core follows [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html) starting with `1.0.0`. Versions prior to `1.0.0` are pre-release development versions without Git release tags.

Version numbers use the `MAJOR.MINOR.PATCH` format:

| Segment | Increment when a release introduces |
| --- | --- |
| `MAJOR` | Incompatible changes to deployment requirements, database upgrade steps, or documented contracts that require manual operator action beyond standard migration deployment. |
| `MINOR` | Backward-compatible features, modules, settings, or additive database migrations. |
| `PATCH` | Backward-compatible bug fixes, security patches, regression tests, or documentation fixes. |

Every published release is identified by an annotated Git tag on `main` prefixed with `v` (for example `v1.0.0`, `v1.0.1`, or `v1.1.0`). Keep the version synchronized across `package.json`, `package-lock.json` (both the top-level `version` and `packages[""].version`), and [CHANGELOG.md](CHANGELOG.md).

### Release checklist

Maintainers publish a release from `main` using these steps:

1. Confirm all five CI checks are green on `main` and no blocking regressions remain unresolved.
2. Update the version in `package.json` and synchronize `package-lock.json`.
3. In [CHANGELOG.md](CHANGELOG.md), move the entries from `## [Unreleased]` into a new dated heading `## [X.Y.Z] - YYYY-MM-DD`, leave an empty `## [Unreleased]` heading above it, and update the comparison links at the bottom of the file.
4. Review [README.md](README.md) and any affected guides if project status, requirements, or operational limits changed.
5. Commit the release metadata on `main` (for example `release(chore): Release v1.0.0.`) and verify the commit passes CI.
6. Create an annotated tag on that commit (`git tag -a vX.Y.Z -m "Release vX.Y.Z"`), push `main` and the tag, and publish the GitHub Release using the corresponding [CHANGELOG.md](CHANGELOG.md) notes.

## License

By contributing to Comal Core, you agree that your contributions are licensed under the [Apache License, Version 2.0](LICENSE).
