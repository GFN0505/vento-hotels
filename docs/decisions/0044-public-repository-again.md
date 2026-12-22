# 0044 · The repository is public again

- **Date:** 2026-12-22
- **Status:** accepted
- **Supersedes:** [0043](0043-private-repository.md); decision [0012](0012-public-repository.md) applies again

## Context
The repository was made private on 22 Dec 2026 (decision 0043). The same day, CI ran 2 to 2.7 times slower on the smaller machines GitHub gives private repos on a free plan, so the check job and the end-to-end parts ran out of time. One full run would have used about 5 to 6 hours of machine time, so the free 2,000 private minutes a month would cover only about 6 runs. The owner made the repository public again the same day.

## Decision
The repository is public, as decision 0012 says. Everything 0012 requires holds: no secrets in the repo, the secret scan before every commit and in CI, and only fictional seed, fixture and demo data. The deploy images on GitHub Packages are public again.

## Consequences
- CI runs on GitHub's larger free runners for public repos, with no minute limit.
- The code and docs are readable by anyone; commercial plans belong outside the repo.
- Going private later needs paid runners or a much smaller CI.

## Alternatives considered
- Stay private and pay for larger runners: kept for when a paying customer or investor needs the code private.
- Stay private and run the end-to-end suite only before merge: problems caught later, and the free minutes still tight.
