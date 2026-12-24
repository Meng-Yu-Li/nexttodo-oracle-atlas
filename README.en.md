# Oracle Atlas

> Turn your tasks into a living star chart: causal chains, three thousand futures, one line of fate for today. A NextTodo plugin · v1.3.0

Oracle Atlas arranges your active tasks into a slowly turning star chart. Every star is a task; the gravity lines between stars come from “blocked by” dependencies; size and color carry magnitude and folder. It only reads your data and only computes on your device, then hands you four things: today's sky, one verse, three dials, and a list of what to do and avoid that you can click straight through.

## How to use

1. In NextTodo go to Me → Plugins → Add plugin → Install from file and pick `NextTodo-Oracle-Atlas-1.3.0.zip`; on desktop use Account & settings → Plugins.
2. Open “Oracle” from the plugin group at the bottom (left sidebar on desktop). The chart, verse and dials are generated immediately.
3. For a sharper reading, give a few tasks a **due date**, put them in **folders**, and set **blocked-by** relations — gravity lines and the lifeline grow out of dependencies.
4. Drag the chart to rotate, tap a star to focus it, or use the arrow keys. Items under “Do” jump straight to the task.
5. “Badge sync” at the bottom is off by default. Turn it on and the plugin writes Singular / Lifeline / QuickWin / Spark onto the matching tasks (at most six) and marks the next seven days in the calendar with Break / Fate / Push. Turn it off and everything it wrote is removed.
6. Language, reduced motion, the sidebar summary and the cards all live in the plugin's own settings page.
7. You can also just ask your assistant to “read today's Oracle Atlas” — the plugin declares a read-only action that returns the same reading.

## Permissions

One permission only: `read` (tasks, folders, dependencies, completion history).

- It powers magnitudes, the dependency graph and the 28-day rhythm.
- Without write permission the plugin never touches your task content. Badges and calendar marks go through NextTodo's own badge and mark APIs; the plugin only ever touches the ones it wrote, and you can switch that off at any time.
- No network, no uploads: every simulation runs locally.

## Settings

Four things live in the plugin's own settings page (Me → Plugins → Oracle Atlas → Settings):

- **Write badges and calendar marks**: writes Singular / Lifeline / QuickWin / Spark onto tasks and marks the next seven days in the calendar; turning it off clears everything this plugin wrote. Off by default.
- **Show a summary in the sidebar**: the destiny score next to the Oracle item, with the singularity, quick win and spark folded underneath; tapping one opens the chart focused on it.
- **Publish plugin cards**: lets other plugins print your omen and forecast on their own pages.
- **Star chart motion**: follow system / always on / always off. With “always off” the chart is completely still and only redraws when data or selection changes.

## FAQ

**The chart is empty?** With zero active tasks the sky stays at “Still Night”. Add a few tasks first.

**Why does the singularity say “hold” instead of “strike”?** It still has unfinished prerequisites. The advice list gives you an “unlock” task to clear first.

**Something is frozen?** An upstream task is paused. The chart tells you how many tasks are trapped behind it; resume or drop the upstream to free them.

**How do I read the probabilities?** “Clear chance” is the chance of finishing the workable board within seven days. “On-time chance” is the chance that tasks falling due inside the window finish before their own due dates (hidden when the sample is empty). “Overdue digest” is the share of overdue tasks that get handled within seven days. All of them come from 3,000 simulated timelines, and the same data on the same day always gives the same numbers.

**Badges did not appear?** The footer states the real reason: rate limiting shows the pending count and retries automatically; permission problems say “sync failed: …”. It never pretends to succeed.

**Will phone and desktop overwrite each other?** Badge text follows an account-level “sync language”, so both devices write identical labels; reconciliation is a pure diff — fill the gaps, clear the extras.
