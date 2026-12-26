---
slug: overdue-triage
title: Overdue Triage
description: Audit overdue tasks, separate must-dos from stale items, and stage a clean reschedule/cleanup plan.
tools: tasks_query, propose_workspace_changes
---
## Procedure
1. Inspect `task_buckets.overdue`, `task_buckets.today_open`, and `task_counts` in `<workspace_context>`. If `task_counts.overdue` exceeds what is visible in `task_buckets.overdue`, call `tasks_query(status:"open")`.
2. Group every overdue task into three clear buckets:
   - **Do Today** (max 3 realistic items considering `today_open` load).
   - **Reschedule** (spread across the next 2–5 local days using exact `YYYY-MM-DDTHH:mm` wall-clock timestamps).
   - **Drop / Unschedule** (stale or low-value items; prefer unscheduling `due_at: null` unless the user explicitly wants deletion).
3. Stage ONE `propose_workspace_changes` call with `task_update` (and `task_delete` only when clearly requested or obsolete — always flag deletes prominently).
4. Reply with a concise Markdown breakdown of what is proposed for Today, Rescheduled, and Unscheduled/Deleted.
