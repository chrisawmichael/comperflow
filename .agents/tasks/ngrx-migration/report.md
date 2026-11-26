# NgRx Signals migration report

## What changed
- Added `@ngrx/signals` and a new lib `libs/store-features` (`@comp-pulse/store-features`): `apiErrorMessage` (moved from backoffice `models/review.ts`), `withMessages`, `withDraftEditing`.
- Backoffice: `ReviewStore` and `PublishedStore` are now `signalStore`s (`withEntities` for the lists). New `StatsStore` holds dashboard stats; `PublishedStore` no longer injects `ReviewStore` and calls `StatsStore.refresh()` after a delete.
- Public: `CompetitionStore` is a `signalStore`; `fetch` is an `rxMethod` with `switchMap`, so a newer request cancels the older one. The two effects moved to `withHooks({ onInit })`.
- `libs/auth`: `AuthSessionStore` is a `signalStore` holding accessToken, userId, profile, ready, unavailable and recovery. `AuthService` keeps its public surface and delegates.
- Theme spec kept as a single copy at `apps/comp-pulse-public/src/specs/theme.spec.ts` (the backoffice copy was deleted).
- Docs: `README.md` (state-management note, structure, libs list) and `docs/project-context.md` (layout, rule 2: `signalStore` is the standard for shared state).
- No bare `.subscribe(` in store code or libs (`grep` shows none outside specs).

## Decisions
1. `AuthService` stays a service (imperative, promise-shaped Supabase lifecycle); only its state moved to a store.
2. One `ReviewStore` built from features rather than several injectable stores, because load, selection, bulk and save write each other's state. Only stats is split out, since two stores need it.
3. `PublishedStore` depends on `StatsStore`, not `ReviewStore`. `ReviewStore` exposes `stats` via `withProps`.
4. Queue and published items use `withEntities`, with the old names kept as aliases.
5. `CompetitionStore.fetch` is an `rxMethod` with `switchMap`, not `withResource`; `load()` stays imperative.
6. `catchError` sits inside the inner observable so an rxMethod survives a failure. No `@ngrx/operators`.
7. Shared draft/messages logic lives in `libs/store-features`, with no imports from apps.
8. Specs for `libs/auth`, `libs/theme` and `libs/store-features` live in `apps/comp-pulse-public/src/specs` and run under the public app's `test` target. Angular libs have no test target and lib spec globs were not picked up, so this is a fallback.

## Final results (FEAT-003)
- `npm test`: public 112 passed (12 files), backoffice 39 passed (5 files). Baseline was 91 and 42; lib specs now run under public, and the new specs add to the total.
- `npm run build`: passes.
- `npm run typecheck:workers`: passes.

## Manual browser checks (not run here)
- Review queue: select, approve, and advance to the next item.
- Bulk approve shows the notice.
- Published: edit, dirty indicator, save.
- Deleting a listing refreshes the header counts.
- Public: changing sort cancels the in-flight request and shows only the latest result.
- Public: tracking reverts when the API fails.
- Sign-in and sign-out reload the list.
- Account deletion.
- Theme persists across reloads.
