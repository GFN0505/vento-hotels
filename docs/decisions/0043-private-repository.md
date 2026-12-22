# 0043 · The repository is private

- **Date:** 2026-12-22
- **Status:** superseded by [0044](0044-public-repository-again.md)
- **Supersedes:** [0012](0012-public-repository.md)

## Context
The owner made the GitHub repository private on 22 Dec 2026, ahead of pilots, so the product plans, decisions and code are no longer readable by anyone.

## Decision
The repository is private. Everything decision 0012 required still holds, because a private repo can still leak (a collaborator, a token, a later change of visibility): secrets never enter it, `.env` stays git-ignored with keys documented in `.env.example`, the secret scan runs before every commit and in CI, and seed, fixture and demo data stay fictional (the Kora Hotels Group world). The deploy images on GitHub Packages stay private too, and servers pull them with a read-only token.

## Consequences
- GitHub Actions minutes now count against the account's monthly allowance; CI cost needs watching.
- Branch protection and free secret and code scanning need a paid plan on a private repo.
- Each deploy server signs in to `ghcr.io` once with a `read:packages` token (`docs/ops/deploy.md`).

## Alternatives considered
- Stay public: free CI and scanning, but product plans and code visible to competitors.
