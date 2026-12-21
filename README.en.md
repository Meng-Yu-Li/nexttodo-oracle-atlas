# Oracle Atlas

> Turn your to-dos into a living star map: causal chains, critical paths and 3,000 simulated futures, reading today's oracle. A NextTodo plugin · v1.2.0

This is not another list skin — it is an observatory installed inside NextTodo. Your active tasks become stars in a slowly turning sky: every star is a task, every gravitational thread is a prerequisite dependency, and size and color reflect magnitude and domain. Behind the canvas run topological ordering, longest weighted paths, transitive closure and 3,000 Monte Carlo runs, distilled into sky weather, a daily omen, three destiny gauges and an actionable Do & Don't list.

## Highlights

- **A living Canvas star map**: deep-space orbit rings, nebulae, spiral arms, glowing stars and curved causal threads, all drawn live on Canvas. Stars take roles — Singularity, Lifeline, Quick Win, Spark or Drifter. **Drag to rotate**, use **left/right arrow keys**, **tap a star to focus it**, or **reset the view**; respects reduced-motion settings. Task changes debounce-recalculate the map while keeping your selected star; adapts to phone and desktop, light and dark themes.
- **Causal topology & critical path**: transitive closure over the dependency graph gives every star its downstream unlock count and upstream dependency count; Kahn's topological sort plus longest weighted path finds the critical chain, the **Singularity** (highest-leverage task), a **Quick Win** (no downstream burden) and a **Spark** (the bridge with the most downstream stars). Tap any star to read its magnitude, gravity, domain and verdict.
- **Three thousand futures**: estimates daily capacity from the last 14 days of completion rhythm, then simulates **3,000 timelines × 7 days** with Poisson capacity noise, a 0.72–1.40 daily weather factor, start-date gating and day-by-day dependency unlocking, prioritizing high-magnitude tasks. Outputs a remaining-tasks distribution histogram, clear-all probability, on-time rate, fate convergence, expected remaining, peak day and simulated capacity. A **deterministic daily seed** keeps the same data reproducible.
- **Sky weather & destiny**: pressure, momentum and on-time rate map to five weathers (Still Night, Thunder Overload, Gathering Storm, Auspicious Flow, Clear Sky) and three ring gauges (Destiny, Clear odds, Load). Seeded verse templates compose today's omen, and a Do & Don't list recommends concrete moves — click a recommended task to open it.
- **Domains & seven-day sparkline**: folder domains are aggregated with `energy = gravity × promise`, coverage share and overdue count, alongside a 7-day bar chart of recent completions.
- **Writes back into NextTodo, reconciled in the background**: with sync on, it places Singularity / Lifeline / Quick Win / Spark badges on up to 6 tasks and marks the next seven days on the calendar with Break / Fate / Push. It also exposes "By Oracle" sorting and badge filtering to task lists. **Since v1.2.0 a background entry keeps reconciling**: while NextTodo is open and unlocked, adding, completing or editing tasks in the root list, a folder or any other page makes the background recompute and fill in badges and calendar marks without switching back to the Oracle page. Changes made by other plugins are covered by the 60-second fallback reconciliation at the latest; returning to the foreground, network recovery, a local date rollover or a language switch also triggers reconciliation. On phones the OS may pause it when NextTodo goes to the background; returning to the foreground catches up.
- **Diffs against real state, with automatic retries**: sync no longer relies on local snapshots or a target fingerprint. Each run reads `nt.badges.list()` and `nt.marks.list()` (calendar marks are read across roughly ten years around today to find leftovers from earlier days or older versions) and diffs them against the freshly computed target: missing ones are added, wrong ones updated, extras cleared with `null`; a badge or mark already identical costs zero writes. Writes count against a local budget (soft cap 48 writes/minute, leaving headroom under the host's 60/minute hard limit) and are batched up to 1,000 entries. On `too_fast` or an exhausted local budget nothing is dropped: the first retry waits about 61–65 s (with jitter), repeated throttling backs off 2 min, 4 min, up to 5 min, temporary errors back off from 5 s, and `forbidden / invalid / unsupported` are not retried forever and show the reason. Bursts are debounced, and requests inside one instance go through a single-flight queue so they never overwrite each other.
- **Truthful sync status**: the footer reports real reconciliation results, e.g. `已写入 2 个事项星标 · 2 天日历标记`; under throttling or pending work it shows `已写入 0/2 个事项星标 · 还有 2 项待同步（写入频率受限），稍后自动重试`; permission problems show `同步失败：…`; with sync off it shows `星标同步已关闭`. If some old marks could not be cleared yet, it says they will clear shortly instead of claiming success. The **Signal sync** switch can be turned off at any time: it goes through the same scheduler and clears every badge and calendar mark this plugin wrote based on the real lists, retrying if throttled; an older in-flight sync cannot write marks back after you turn it off.
- **An AI-agent action**: the plugin declares a read-only `reading` action handled in the background, returning today's omen, weather, destiny, singularity, critical path, forecast distribution, advice and domain stats. Just ask your assistant to "read today's Oracle Atlas".
- **Quiet, offline, restrained**: requests only the `read` permission, makes no network calls and uploads nothing; all math runs locally. Writes only touch the plugin's own badges and calendar marks; the background entry likewise only reconciles and writes on this device. Chinese and English UI, plus a lunar date and solar-term chip. The oracle is for reflection and fun.

## Screenshots

| Phone · Living atlas | Phone · 3,000 futures | Phone · Causal chain & domains |
| --- | --- | --- |
| `screenshots/phone-atlas.png` | `screenshots/phone-future.png` | `screenshots/phone-chain.png` |

| Desktop · Atlas overview | Desktop · Oracle & advice |
| --- | --- |
| `screenshots/desktop-atlas.png` | `screenshots/desktop-oracle.png` |

## Install

1. Download `NextTodo-天机星盘插件-1.2.0.zip` (or grab it from GitHub Releases).
2. In NextTodo open **Me → Plugins → Add plugin → Install from file** and pick the zip.
3. Open **天机** from the bottom bar (on desktop, under the **Plugins** group in the sidebar). Add a few tasks with due dates, folders and prerequisite links to bring the sky alive.
4. **Signal sync** at the bottom of the page is on by default; switch it off if you do not want the plugin to touch task badges or calendar marks.
5. "Run in the background" in the install dialog already existed in 1.0.0 (for the `reading` action); in 1.2.0 the same background entry also reconciles badges and calendar marks.

Upgrading from 1.0.0: use **Me → Plugins → Oracle Atlas → Update from file** and pick the new zip; the dialog shows "更新到 1.2.0？". Existing analysis data, the `oa.config` switch and written badges are preserved. The old `oa.badges / oa.marks` snapshot keys are no longer read or written (harmless if left behind).

On desktop, plugins live under **Account & settings**.

## How the engine thinks

| Step | What it computes |
| --- | --- |
| Stardust · urgency | Base urgency from due date (overdue, today, within 7 days, within 30 days), urgent-ish tags (`急/加急/urgent/p0/today`) and task age; waiting −8, paused −26. |
| Causality · closure | Directed prerequisite → successor graph; upstream/downstream traversal gives each task's transitive unlock and dependency counts. |
| Lifeline · critical path | Kahn topological order (tie-broken by urgency + downstream) plus longest-path dynamic programming; deterministic fallback if cycles exist. |
| Magnitude & roles | `magnitude = urgency + downstream × 11 + onCritical × 6 − waiting × 4`; Singularity maximizes `urgency + downstream × 16 + onCritical × 8`; Quick Win has no downstream; Spark has the most downstream. |
| Rhythm | Last 14 days of completions estimate momentum and daily simulated capacity (falls back by active count when there is no history). |
| 3,000 futures | 3,000 runs × 7 days: `daily capacity = base × weather(0.72–1.40)`, Poisson-sampled; tasks unlock by start date and completed prerequisites, tallying remaining distribution, clear rate, on-time rate, convergence and peak day. |
| Destiny & weather | Load mixes overdue, due-today, due-soon, waiting, size, missed-promise rate and bottleneck downstream; `destiny = momentum×0.26 + (clear×55 + onTime×45)×0.38 + (100−load)×0.36`; mapped to five sky weathers. |
| Advice & domains | Clickable Do & Don't items from singularity, quick win, spark, overdue, capacity and folder risk; domains ranked by `energy = gravity × promise`. |

## Where the data lives

| Key | Contents |
| --- | --- |
| `oa.config` | `{ sync: boolean }` — the Signal sync switch |
| NextTodo badges / calendar marks | Maintained through `nt.badges.set` / `nt.marks.set`; sync reads the real values with `nt.badges.list()` / `nt.marks.list()` and diffs, so no `oa.badges / oa.marks` local snapshots are kept any more |

While sync is on, stale badges are only cleared for tasks visible in `nt.data()` (so hidden or restricted tasks that cannot be read right now are not wiped); turning sync off clears all of this plugin's own badges and calendar marks.

## Development

```bash
npm install
npm run build        # tsc && nexttodo-plugin build → dist/plugin.zip
npm run check -- --strict
```

Project layout:

- `src/core.ts` — analysis engine (urgency, dependency closure, critical path, Monte Carlo, verses, advice, domains, agent payload)
- `src/atlas.ts` — Canvas star-map renderer and interactions (orbits, nebulae, stars, causal threads, rotation, hit testing)
- `src/main.ts` — page shell, cards, manual refresh, midnight rollover check, sync switch and truthful sync status; language switches also reconcile localized badge text
- `src/sync.ts` — shared sync core: diffing against real `nt.badges.list()` / `nt.marks.list()`, 1,000-entry batches, 48 writes/minute local budget, single-flight queue and debounce, `too_fast` and temporary-error backoff, no infinite retry on permission errors, real counts and pending count
- `src/background.ts` — background entry: agent action `reading`; also listens to `changed` (400 ms debounce) and `context`, reconciles on boot, on a 60-second fallback tick, on returning to the foreground and when the network comes back
- `src/style.css` — all styles, using NextTodo theme CSS variables across light / dark and narrow / wide layouts
- `plugin.json` — manifest (`version` 1.2.0, `view` / `stats` / `tool`, `read` permission, list filters and sort, agent action, background entry)
- `index.html` / `background.html` / `icon.svg` / `screenshots/`
- `.github/workflows/release.yml` — tag a `v*` release to build and publish a GitHub Release

Tag the repository with the same version as `plugin.json` (e.g. `v1.2.0`).

## Privacy & disclaimer

- All reading, math, drawing and reconciliation happen locally and offline; neither the plugin nor its background entry makes network requests or collects or uploads anything.
- Badges and calendar marks are written through official NextTodo APIs and only touch the plugin's own signals; turning sync off clears them.
- "Oracle", "destiny" and "clear odds" are heuristic, playful lenses for everyday planning — not decision advice.

## Changelog

### v1.2.0

**More reliable badge and calendar-mark sync**

- The background entry now also reconciles sync: adding, completing or editing tasks in the root list or other pages after leaving Oracle fills in badges and calendar marks automatically; changes made by other plugins are covered by the 60-second fallback.
- Sync now diffs against real `nt.badges.list()` / `nt.marks.list()` state; local `oa.badges / oa.marks` snapshots and `lastSyncHash` are gone, so missing actual badges can repair themselves.
- Writes count against a local budget and are batched; `too_fast` is no longer silently swallowed and retries with backoff; turning sync off clears marks based on the real lists.
- The footer reports real written counts, pending count and reason; throttling, failure and pending cleanup are shown honestly.
- Language switches, midnight rollover, returning to the foreground and network recovery all trigger reconciliation.

### v1.0.0

- First release: living atlas, causal topology and critical path, 3,000 futures, sky weather and destiny, domains and advice, badge / calendar-mark write-back, AI agent `reading` action.

## License

MIT License (see `LICENSE`).