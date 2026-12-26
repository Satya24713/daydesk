---
slug: habit-audit
title: Habit & Tracker Audit
description: Evaluate 14–30 day tracker consistency, spot drop-offs, and propose realistic goal or habit adjustments.
tools: tracker_history, tasks_query, propose_workspace_changes
---
## Procedure
1. Inspect `pinned_tracker_summaries` and `other_trackers` in `<workspace_context>`.
2. Batch parallel `tracker_history(metric_id, days: 30)` calls for the relevant trackers (up to 4 at once). Check `truncated` and `stats` (`days_logged`, `average`, `goal`, `goal_hit_days`).
3. Present an evidence-backed audit:
   - **Strong Habits** (high `goal_hit_days` / consistent logging).
   - **Slipping or Unlogged Trackers** (distinguish low performance from missing logs).
   - **Actionable Adjustments** (e.g., lowering an unrealistic goal, pinning a neglected tracker, or linking a recurring reminder task).
4. If adjustments are warranted and requested (or clearly helpful), stage ONE `propose_workspace_changes` call (`metric_update` or linked `task`) and explain the staged changes prospectively.
