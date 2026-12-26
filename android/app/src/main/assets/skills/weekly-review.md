---
slug: weekly-review
title: Weekly Review
description: Summarize the last 7 days of tasks, journal notes, and trackers, then propose next week's top priorities.
tools: workspace_recap, tracker_history, propose_workspace_changes
---
## Procedure
1. Compute the 7-day local date window ending on `message_local_date` and call `workspace_recap(date_from, date_to)` in ONE call.
2. Review the recap counts and `truncated` flag. Only call `tracker_history` for a specific tracker if you need multi-week comparison or missing entry details.
3. Synthesize findings with clear evidence:
   - **Wins & Completed Tasks** (cite actual completed tasks).
   - **Tracker Consistency** (cite actual totals/averages/goal_hit_days; note any missing logs rather than guessing).
   - **Journal Themes** (summarize recurring mood/energy or blockers if entries exist).
   - **Carry-Over & Bottlenecks** (identify overdue or stalled items).
4. If the user asked to plan next week or clean up carry-over items, stage ONE `propose_workspace_changes` call (e.g., rescheduling overdue tasks or adding 1–3 focused priorities) and describe the proposed plan prospectively.
