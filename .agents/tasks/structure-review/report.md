# Structure and best-practice review

Checks run on this commit: `npm test` (public 91 passed, backoffice 42 passed), `npm run build` (both apps) and `npm run typecheck:workers` all pass.

## Baseline verified
- 22 files declare `@Component` (the brief said 21). All are OnPush and standalone. There is no `@NgModule`, no NgRx, no `any`, and no non-null `!` assertion in app or lib code.
- Constructors are used only for `effect()` setup (8 files). Everything else uses `inject()`.
- There were 11 `.subscribe(` call sites outside specs. Each one now either became a resource or carries a "subscribe kept" comment.

## Former `.subscribe(` call sites

| # | File and method | Result |
|---|---|---|
| 1 | review-store `select()` (competition detail) | **Replaced** with a private `rxResource` keyed on `selectedId`. `channels`, `forums` and `loadingChannels` are now `computed`. It is a pure read keyed on a signal, so a resource fits. It removes the manual `channels.set([])` / `forums.set([])` resets. A fetch error is still swallowed (`catchError(() => of(null))`). One small difference: re-selecting the already selected listing no longer refetches its detail. |
| 2 | review-store `load()` (queue + stats via forkJoin) | Kept, commented, `takeUntilDestroyed`. The queue is local state rewritten by save and bulk actions, and the result drives selection and advance-to-next. A resource would need a `linkedSignal` plus an effect for the selection logic. |
| 3 | review-store `submit()` | Kept. Command (write), not a read. |
| 4 | review-store `refreshStats()` | Kept. Fire-and-forget refresh called from PublishedStore. |
| 5 | review-store `submitBulk()` | Kept. One sequential bulk command whose combined result builds the notice. |
| 6 | review-store `saveEdits()` | Kept. Command. |
| 7 | published-store `load()` | Kept, same reason as 2. |
| 8 | published-store `save()` | Kept. Command. |
| 9 | published-store `confirmDelete()` | Kept. Command. |
| 10 | competition-store `fetch()` (catalogue list) | Kept with `takeUntilDestroyed`. This is the best remaining candidate for `rxResource` (params: sort, direction, auth user and ready). I did not do it because components and specs call `load()` imperatively and assert synchronously on `listCalls`, so it needs a spec rewrite and a decision on what `load()` means. |
| 11 | competition-store `setTracking()` | Kept. Optimistic update with revert on error. |

Every kept call has a comment and `takeUntilDestroyed(this.destroyRef)`. The `async` pipe was not used: no template consumes an observable, because all data sits in signals.

`toSignal`, `httpResource` and `rxResource` model reads. 10 of the 11 sites are writes or imperative reloads that feed local state, so they stay unless the stores are restructured (see finding 1 and the competition-store note above).

Spec change: `review-store.spec.ts` now awaits a small `settle()` helper (tick, microtasks, tick) in the two tests that read `channels` or `forums`, because resources resolve after an effect flush.

## Other findings, prioritised (not fixed)

**High**
1. **Duplicated logic between the two backoffice stores.** `review-store.ts` (about 340 lines) and `published-store.ts` repeat the draft, `dirty` (`JSON.stringify` comparison), save, notice and error code. Extract a shared draft-editing helper. `review-store.ts` also mixes queue, selection, bulk actions and stats, so bulk actions and stats could move out.
2. **`libs/auth` has no specs of its own.** It is covered indirectly by `apps/comp-pulse-public/src/specs/auth.spec.ts` and `account.spec.ts`. `libs/theme` has none either: `theme.spec.ts` appears in both apps and the two copies are identical, so move it into the lib.
3. **No component specs** for the larger templates (`review-editor.html` 221 lines, `published-screen.html` 200 lines). Specs cover stores, models and keyboard handling.

**Medium**
4. **Two API services with the same shape** (`competition-api.service.ts`, `backoffice-api.service.ts`). Both wrap `HttpClient` against `/api/...`. A small shared base or URL helper in `libs/` would keep the paths consistent.
5. **Error handling is inconsistent.** The public store shows a fixed string and drops the HTTP error. The backoffice uses `apiErrorMessage` (in `models/review.ts`, so not shared). The competition detail fetch error is ignored. `libs/auth/auth.service.ts` has several bare `catch {}` blocks (lines 71, 107, 126, 136, 248). Add a shared error-to-message helper in a lib and decide which of those should be logged or shown.
6. **Accessibility basics need a pass.** Only 11 places use `role="alert"`, `role="status"` or `aria-live`. Check that every error and notice banner has one, that icon-only buttons have labels, and that the chip filters expose pressed state. I did not audit each template.
7. **Folder layout.** `libs/auth` is flat with 16 files mixing client, service, guards, interceptor, pages and styles. Group into `pages/` and `core/`. `apps/*/src/app/signals` holds plain helper functions (`queue-view`, `tracking-update`), so `utils` would describe it better.

**Low**
8. The `JSON.stringify` equality for `dirty` works at this size. A field-wise compare would be cheaper and not depend on key order.
9. The auth interceptor attaches the token only to URLs starting with `/api/`. That is fine today and breaks silently if the API base becomes absolute.

## Would `@ngrx/signals` be worth it?
Not now. The stores are already signal stores with `computed` selectors, and there is one cross-store dependency (PublishedStore to ReviewStore). `signalStore` would mainly add `withEntities` for the queue and a standard shape for loading and error state. Finding 1 gets most of that more cheaply. Reconsider if a third store with the same load/save/notice pattern appears.
