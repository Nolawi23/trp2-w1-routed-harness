# Daytona network limits

- **URL:** https://www.daytona.io/docs/en/network-limits (served at `…/network-limits/`).
- **Read:** 2026-12-11 18:46 UTC.

> **Tier 1 & Tier 2**: Network access is restricted and cannot be overridden at the sandbox level. Organization-level network restrictions take precedence over sandbox-level settings. Even with `networkAllowList` or `domainAllowList` specified when creating a sandbox, the organization's network restrictions still apply. Essential services remain reachable.

> Essential services are package registries, git hosts, model providers, and related hosts that remain reachable under the default tier-based network policy on all tiers. … The live list is maintained in the daytonaio/sandbox-network-whitelist repository.

That the account is on Tier 1 comes from the Daytona dashboard and is **not independently verifiable**.

**Used for:** KNOWN_GAPS.md #19; DESIGN.md §0; `notes/LOG.md` (11 Dec, Daytona).
