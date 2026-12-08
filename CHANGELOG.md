# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Internal: code meets @vllnt/eslint-config 2.4.0 and @vllnt/typescript with no
  loosening; no API change.

## [0.2.1] - 2026-12-02

### Fixed

- `all` and `useFlags` no longer fail for every user when a flag key is named like an object
  member, such as `toString` or `constructor`. A flag keyed `__proto__` still evaluates, but `all`
  leaves it out because Convex drops that field name; this is now documented.
- A rule or rollout on an attribute named like an object member, such as `constructor` or
  `toString`, now treats it as missing when the context does not set it, as documented. Before, it
  matched `neq` / `nin` for everyone and put every subject in the same rollout bucket.
- Rollouts whose whole-number weights sum above 42,949,672 (`2^32 / 100`) now bucket in
  proportion. Before, they were skewed by 1% or more, and above `2^32` served only the splits that
  cover the first `2^32` of the sum. These rollouts are re-bucketed once; smaller sums keep their
  assignments. To keep a subject's value, pin it with `setOverride` before upgrading.
- `remove` now works for a flag with any number of overrides, of any size: it deletes the flag and
  the first 4,000 overrides (or about 4 MiB of them, if that comes first) at once and the rest in
  scheduled follow-up mutations. Before, a flag with more than about 16,000 overrides, or with
  overrides too large in total for Convex's 16 MiB read limit, could not be removed. If the key is defined again before cleanup
  finishes, the old overrides never apply to the new flag: `evaluate`, `all` and `setOverride`
  ignore an override created before its flag. Before rolling back to 0.2.0, let pending cleanup
  finish (it runs within seconds): 0.2.0 has neither the follow-up mutation nor that check, so the
  follow-ups would fail and the old overrides left would apply to a re-defined key.
- Docs: README Limits and gotchas and `docs/API.md` now say that an override stored before its
  flag exists, for example by a data import that assigns new creation times or a hand-inserted
  row, is ignored by `evaluate` and `all`, and that `setOverride` replaces it.

### Internal

- Privacy check: same result on macOS as on Linux (unsupported pattern forms are refused instead of
  silently missing); scripts run on macOS bash 3.2; CI fails red on an invalid private-pattern
  secret line. No effect on the published package.
- The dev-only minimatch override moves to 11.0.9 (fixes GHSA-cf2h-pxjq-68xw in dev tooling; the
  published package is unchanged).

## [0.2.0] - 2026-11-28

### Added

- The package ships `docs/API.md`, `CHANGELOG.md` and `llms.txt`, so the docs in
  `node_modules/@vllnt/convex-flags/` match the installed version (`llms.txt` links to them with
  relative paths).

### Changed

- **Breaking:** `define` now rejects a key with a non-ASCII or control character (anything outside
  printable ASCII, `0x20` to `0x7E`), a leading `$`, or more than 1024 characters, with
  `ConvexError({ code: "INVALID_ARGUMENT" })`. `all` returns a record keyed by flag key and Convex
  rejects such field names, so one stored key of this kind made every `all` and `useFlags` call
  fail, for all flags. A leading `_` is still accepted. What to do: rename such keys in your code;
  to clean up keys stored earlier, call `list`, filter the keys with the same rule and `remove` each
  one. Every call except `define` (and the `all` query, which such keys break) still accepts them:
  `get`, `evaluate`, `list`, `update`, `enable`, `disable`, `archive`, `restore`, `setOverride`,
  `clearOverride` and `remove`. `define` the flag under a valid key first to keep it; `remove` also
  deletes that key's overrides, so re-create the ones you need under the new key. See README
  "Limits and gotchas" and the cleanup example under "Common tasks".
- **Breaking:** management mutations except `remove` reject an empty flag `key`, and
  `setOverride` / `clearOverride` an empty `subjectRef`, with `INVALID_ARGUMENT`; `define` and
  `update` reject rollout weights (flag-level and rule-level) that are `NaN`, infinite or negative
  with `INVALID_ARGUMENT`. In 0.1.0 these calls were accepted: empty keys and subject refs were
  stored as-is, and invalid weights were silently ignored (`NaN`, negative) or skewed bucketing
  (`Infinity`). What to do: pass a non-empty `key` and `subjectRef`, and weights that are finite
  and `>= 0` (`0` turns a split off). Rows stored earlier: a flag with an empty key is still served
  by `get`, `evaluate`, `list` and `all`, and can be deleted with `remove("")`, which also deletes
  its overrides; every other management call on it throws `INVALID_ARGUMENT`. An override with an
  empty `subjectRef` still applies when the context's `subjectRef` is `""`; `setOverride` and
  `clearOverride` cannot reach it, and `remove` of its flag deletes it.
- **Breaking:** rollouts with any non-whole-number weight are re-bucketed (see Fixed), so some
  subjects get a different value after upgrading; rollouts whose weights are all whole numbers are
  unaffected. What to do: nothing, unless a subject must keep its value; then pin it with
  `setOverride` before upgrading.
- `engines.node` is now `>=20` (was `>=18`). No `convex` release in the `^1.45.0` peer range
  supports Node 18 (`convex` 1.45 to 1.48 need Node 20, 1.49 and later Node 22). The `convex` peer
  range is unchanged (`^1.45.0`).
- Management mutations (`define`, `update`, `enable`, `disable`, `archive`, `restore`,
  `setOverride`) skip the write when nothing changed, so idempotent re-defines no longer bump
  `updatedAt` or re-run every `evaluate`/`all` subscription.
- Docs: README rewritten in a fixed, agent-first order (when to use, install, quick start, an API
  table linking every export and `Flags` method to `docs/API.md`, common tasks, every error code
  with its fix, limits and gotchas, compatibility, how to use `/test` in a consuming app);
  `docs/API.md` has one heading per export and documents every entry point, evaluation order and
  error code; a shorter `package.json` description and more keywords, and the homepage is now
  `oss.vllnt.com/packages/convex-flags`.

### Fixed

- Rollouts with a non-whole-number weight now split subjects by their weights. In 0.1.0 some of
  these weights bucketed unevenly: weights summing to 1 (such as `0.5` / `0.5`) sent every subject
  to the first split, other sets were skewed (`1.5` / `1.5` served about 67% / 33%), and a split
  could get no subjects at all (`0.25` / `0.75` / `1` never served its middle split). These
  rollouts are re-bucketed once on upgrade, so some of their subjects change value. Rollouts whose
  weights are all whole numbers, and rows stored with an `Infinity` weight before weights were
  validated, bucket exactly as before.
- The published tarball no longer includes the test files `src/react/index.test.ts` and
  `src/status-backward-compat.test.ts`, which 0.1.0 shipped.

### Internal

- Tooling, CI and release updates (pnpm 10 with a 7-day release-age gate, CI-only publishing with
  provenance, a canary on every push to `main`).

## [0.1.0] - 2026-09-01

### Added

- First release of `@vllnt/convex-flags` — feature flags as a sandboxed Convex component, evaluated
  on the backend and streamed to clients over Convex's reactive queries.
- `Flags` client class: `define`, `enable`, `disable`, `remove`, `get`, `list`, `evaluate`,
  `isEnabled`, and `all`.
- Sandboxed `flags` table keyed by an opaque, host-chosen flag key (`by_key` index).
- `example/convex/` host-app harness with 100% end-to-end coverage via `convex-test`.

- **Multivariate variants** — a flag value is now a typed primitive (`boolean | string | number`);
  `define` accepts `variants` metadata. Added `variant(ctx, key, options?)` returning just the value.
- **Attribute targeting** — `define` accepts ordered `rules` (`{ conditions, value | rollout }`) with
  operators `eq`, `neq`, `in`, `nin`, `contains`, `gt`, `gte`, `lt`, `lte`. First matching rule wins;
  conditions within a rule AND together; an empty condition list is a catch-all.
- **Percentage rollouts** — `define` accepts a `rollout` of weighted `splits`, bucketed
  deterministically (FNV-1a) by `context.subjectRef` or a named `by` attribute, so a subject always
  resolves to the same value.
- **Evaluation context** — `evaluate` / `isEnabled` / `all` / `variant` take an optional host-supplied
  `EvalContext` (`{ subjectRef?, attributes? }`); `evaluate` takes an optional `default` for unknown keys.
- **Per-subject overrides** — `setOverride(key, subjectRef, value)` / `clearOverride(key, subjectRef)`;
  an override wins over targeting in `evaluate` and `all`.
- **Lifecycle** — `archive(key)` (reversible; serves the base value with reason `disabled`) and
  `restore(key)`, distinct from `remove` (which now also deletes a flag's overrides).
- **React** — optional `@vllnt/convex-flags/react` entry exporting `useFlag` / `useFlags`; `react` is
  an optional peer dependency.
- New evaluation reason codes: `rule`, `rollout`, `override`, `disabled`, `default` (alongside
  `flag`, `unknown`).
- **Partial update** — `update(ctx, key, patch)` patches only the supplied fields, leaving the rest
  untouched (the opposite of `define`, which fully replaces a definition).

### Changed

- Treat Convex `_generated` output as CLI-owned, exclude it from formatting, and expose a
  dedicated codegen script.
- Refresh all direct dependencies to their latest compatible releases for canary validation.
- Require `convex@^1.45.0` and update `convex-test` to `^0.0.56`.
- **Docs polish** — refreshed the package tagline; the README Usage section now shows a complete
  `convex/flags.ts` host module (the `evaluate`/`all` queries the React hooks consume, plus gated
  management wrappers); documented `define` (full replace) vs `update` (partial) and that
  `enable`/`disable` are boolean convenience.

### Fixed

- **Backward-compatible `status`** — the stored `flags.status` column is now optional, so a
  deployment holding flag rows written before `status` existed no longer fails schema validation on
  the next `convex deploy` (`Object is missing the required field status`). Reads materialize an
  absent status as `"active"` — `get`/`list` return a concrete `status` and evaluation treats a
  legacy flag as active — so the public `FlagDoc` shape is unchanged. `define` still writes
  `status: "active"` for new flags; `restore(key)` stamps it onto legacy rows in storage.
  ([#5](https://github.com/vllnt/convex-flags/issues/5))

### Notes

- Backward compatible: the boolean kill-switch API (`define({ key, value })`, `enable`/`disable`,
  `isEnabled(key)`, `evaluate(key)`, `get`/`list`/`all`/`remove`) is unchanged.
- Deferred: named reusable segments, JSON-object variant values, scheduled/progressive rollouts,
  stale-flag detection, and audit-event emission — see `ROADMAP.md`.
