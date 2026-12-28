# Oracle Atlas

[简体中文](README.md)

Each star represents a task, and each line connects a prerequisite to a task that depends on it. Use the map to spot bottlenecks and explore how much you might finish over the next seven days.

## How to use

1. Give a few NextTodo tasks due dates, folders and prerequisites. Open **Oracle** from the bottom bar on your phone or under **Plugins** in the desktop sidebar.
2. Drag the map or use the left and right arrow keys to rotate it. Tap a star to explore its dependencies and see how many tasks it unlocks. Choose **Reset view** to return to the starting position.
3. Look for the **Singularity** and the critical path to see which tasks have the most impact. Open a suggested task from the Do & Don’t list. The folder breakdown shows where tasks are overdue.
4. Check the 3,000 simulated futures for the odds of finishing everything, the on-time rate and the expected number of tasks left. You can also ask your assistant to “read today’s Oracle Atlas” for a summary and suggestions.

## Settings

**Signal sync** at the bottom of the page is on by default. It adds badges to up to six tasks and marks dates in the next seven days. In the task list, filter by badge or sort **By Oracle**. Turning sync off clears the badges and calendar marks added by this plugin.

## Permissions

- **Read data** (`read`): uses visible NextTodo tasks, due dates, prerequisites, folders and completion history to draw the map, identify the critical path and estimate progress.
- **Background activity**: updates the plugin’s own badges and calendar marks while NextTodo is open and unlocked, and handles read-only assistant queries. It doesn’t edit task content. Calculations run on your device. Neither the plugin nor its background process makes network requests.

## FAQ

- **Why haven’t my badges updated?** Check the sync status at the bottom of the page. The plugin retries automatically after a write limit. If your phone pauses background activity, sync resumes when you return to NextTodo.
- **Is sky weather a weather forecast?** No. It reflects workload and completion patterns. The plugin uses the last 14 days of completions to simulate 3,000 ways the next seven days might go. Scores and odds are for fun and planning, not guarantees.
