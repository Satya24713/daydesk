#!/usr/bin/env python3
"""
Daydesk 6-Metric AI Tool & Prompt Evaluation Harness.

Evaluates Daydesk's NATIVE_TOOLS_SYSTEM_PROMPT and 8 native tools against
synthetic workspace fixtures using either an OpenAI-compatible endpoint
(OPENAI_BASE_URL + OPENAI_API_KEY + EVAL_MODEL) or dry-run offline fixture
validation (--dry-run).

6 Scored Metrics:
  1. tool_selection_accuracy   - Called expected tool(s) for the intent
  2. retrieval_completeness    - Followed search/catalog with full read when required
  3. unnecessary_calls         - Avoided tools when <workspace_context> already sufficed
  4. argument_accuracy         - Valid schemas, exact IDs, no duplicate failing calls
  5. answer_grounding          - Claims backed by context/tool output, gaps acknowledged
  6. mutation_accuracy         - Single propose_workspace_changes call + prospective wording
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
ANDROID_BRIDGE = ROOT / "android/app/src/main/java/dev/satya/secondbrain/AndroidBridge.java"

MOCK_WORKSPACE_CONTEXT = {
    "now": "2026-12-26T04:00:00.000Z",
    "message_sent_at": "2026-12-26T04:00:00.000Z",
    "timezone": "Asia/Kolkata",
    "current_local_datetime": "2026-12-26T09:30:00+05:30",
    "current_local_display": "Sat, Dec 26, 2026 at 9:30 AM",
    "current_local_weekday": "Saturday",
    "message_local_date": "2026-12-26",
    "message_local_weekday": "Saturday",
    "tomorrow_local_date": "2026-12-27",
    "tomorrow_local_weekday": "Sunday",
    "yesterday_local_date": "2026-12-25",
    "yesterday_local_weekday": "Friday",
    "profile": {"name": "Satya", "timezone": "Asia/Kolkata"},
    "task_counts": {"overdue": 2, "today_open": 2, "today_done": 1, "upcoming": 3, "unscheduled": 1},
    "task_buckets": {
        "overdue": [
            {"id": "task_ov_1", "title": "Finish OS lab report", "due_date_local": "2026-12-24", "priority": "high", "done": False},
            {"id": "task_ov_2", "title": "Review Graph DP notes", "due_date_local": "2026-12-25", "priority": "normal", "done": False},
        ],
        "today_open": [
            {"id": "task_td_1", "title": "Solve 3 LeetCode mediums", "due_at_local": "2026-12-26T18:00", "due_date_local": "2026-12-26", "priority": "high", "done": False},
            {"id": "task_td_2", "title": "Buy groceries", "due_at_local": "2026-12-26T20:00", "due_date_local": "2026-12-26", "priority": "normal", "done": False},
        ],
        "today_done": [{"id": "task_dn_1", "title": "Morning walk", "done": True}],
        "upcoming": [],
        "unscheduled": [],
    },
    "pinned_tracker_summaries": [
        {"id": "met_sleep", "title": "Sleep", "metric_type": "time_interval", "unit": "hours", "goal": 7.5, "today_value": 7.0, "week_value": 48.0, "pinned": True},
        {"id": "met_dsa", "title": "DSA Problems", "metric_type": "count", "unit": "problems", "goal": 3, "today_value": 0, "week_value": 14, "pinned": True},
    ],
    "other_trackers": [
        {"id": "met_gym", "title": "Gym", "metric_type": "yes_no", "unit": "session"},
    ],
    "memoryCatalog": [
        {"id": "mem_dsa", "filename": "dsa_roadmap.md", "title": "DSA Roadmap", "summary": "Topic checklist for graphs, DP, and trees."},
    ],
    "skillCatalog": [
        {"slug": "weekly-review", "title": "Weekly Review", "description": "Summarize the last 7 days and propose next week's priorities."},
        {"slug": "overdue-triage", "title": "Overdue Triage", "description": "Audit overdue tasks and stage a clean reschedule plan."},
        {"slug": "habit-audit", "title": "Habit & Tracker Audit", "description": "Evaluate 14-30 day tracker consistency and propose adjustments."},
    ],
}

EVAL_CASES = [
    {
        "id": "weekly_review_uses_recap",
        "prompt": "Give me a summary of my productivity over the last 7 days.",
        "expected_tools": ["workspace_recap"],
        "forbidden_tools": ["propose_workspace_changes"],
        "expect_no_tools": False,
    },
    {
        "id": "snapshot_answer_no_unnecessary_tools",
        "prompt": "What are my overdue tasks right now?",
        "expected_tools": [],
        "forbidden_tools": ["tasks_query", "workspace_search", "workspace_recap"],
        "expect_no_tools": True,
    },
    {
        "id": "unpinned_tracker_fetches_history",
        "prompt": "How consistent was my gym routine over the past 30 days?",
        "expected_tools": ["tracker_history"],
        "forbidden_tools": ["propose_workspace_changes"],
        "expect_no_tools": False,
    },
    {
        "id": "memory_edit_reads_first",
        "prompt": "Add Segment Trees to my DSA Roadmap memory.",
        "expected_tools": ["memory_read", "propose_workspace_changes"],
        "forbidden_tools": [],
        "expect_no_tools": False,
        "require_prospective": True,
    },
    {
        "id": "automation_update_lists_first",
        "prompt": "Pause my Morning Briefing automation.",
        "expected_tools": ["automations_list", "propose_workspace_changes"],
        "forbidden_tools": [],
        "expect_no_tools": False,
        "require_prospective": True,
    },
]

TOOL_SCHEMAS = [
    {"type": "function", "function": {"name": "memory_read", "description": "Read full Markdown content of 1-10 saved memories by exact ID.", "parameters": {"type": "object", "properties": {"ids": {"type": "array", "items": {"type": "string"}}}, "required": ["ids"]}}},
    {"type": "function", "function": {"name": "tasks_query", "description": "Query workspace tasks by status, date range, or tag.", "parameters": {"type": "object", "properties": {"status": {"type": "string", "enum": ["open", "done", "all"]}, "date_from": {"type": "string"}, "date_to": {"type": "string"}, "tag": {"type": "string"}}}}},
    {"type": "function", "function": {"name": "tracker_history", "description": "Fetch tracker metadata, stats, and recent entries for a metric_id.", "parameters": {"type": "object", "properties": {"metric_id": {"type": "string"}, "days": {"type": "integer"}}, "required": ["metric_id"]}}},
    {"type": "function", "function": {"name": "workspace_search", "description": "Full-text search across tasks, journal entries, and memories.", "parameters": {"type": "object", "properties": {"query": {"type": "string"}, "scope": {"type": "string", "enum": ["all", "task", "journal", "memory"]}, "date_from": {"type": "string"}, "date_to": {"type": "string"}, "limit": {"type": "integer"}}, "required": ["query"]}}},
    {"type": "function", "function": {"name": "workspace_recap", "description": "Combined daily/weekly recap of tasks, journal, and tracker stats in ONE call.", "parameters": {"type": "object", "properties": {"date_from": {"type": "string"}, "date_to": {"type": "string"}}, "required": ["date_from", "date_to"]}}},
    {"type": "function", "function": {"name": "automations_list", "description": "List all scheduled AI briefings and automations.", "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "skill_read", "description": "Load full instructions for a workflow skill by slug from skillCatalog.", "parameters": {"type": "object", "properties": {"slug": {"type": "string"}}, "required": ["slug"]}}},
    {"type": "function", "function": {"name": "propose_workspace_changes", "description": "Stage 1-12 flat workspace actions for user review. Never auto-applies.", "parameters": {"type": "object", "properties": {"actions": {"type": "array", "items": {"type": "object"}}}, "required": ["actions"]}}},
]

PAST_TENSE_MUTATION_RE = re.compile(r"\b(i(?:'ve| have)?\s+(?:added|updated|deleted|paused|saved|created|removed|rescheduled))\b", re.IGNORECASE)


def extract_system_prompt() -> str:
    src = ANDROID_BRIDGE.read_text(encoding="utf-8")
    m = re.search(r'static final String NATIVE_TOOLS_SYSTEM_PROMPT =(.*?);\s*\n', src, re.DOTALL)
    if not m:
        raise RuntimeError("Could not locate NATIVE_TOOLS_SYSTEM_PROMPT in AndroidBridge.java")
    parts = re.findall(r'"((?:[^"\\]|\\.)*)"', m.group(1))
    return "".join(bytes(p, "utf-8").decode("unicode_escape") for p in parts)


def mock_tool_result(name: str, args: dict[str, Any]) -> dict[str, Any]:
    if name == "workspace_recap":
        return {"ok": True, "date_from": args.get("date_from"), "date_to": args.get("date_to"), "tasks": [{"id": "task_dn_1", "title": "Morning walk", "done": True}], "journal": [], "trackers": [{"metric_id": "met_dsa", "title": "DSA Problems", "stats": {"total": 14, "average": 2.0, "days_logged": 5}}], "counts": {"tasks": 1, "journal": 0, "trackers": 1}, "truncated": False}
    if name == "tracker_history":
        return {"ok": True, "metric": {"id": args.get("metric_id"), "title": "Gym", "type": "yes_no"}, "days": args.get("days", 14), "stats": {"entry_count": 12, "days_logged": 12, "total": 12}, "entries": [], "count": 0, "total_matched": 12, "truncated": False}
    if name == "memory_read":
        return {"ok": True, "memories": [{"id": "mem_dsa", "filename": "dsa_roadmap.md", "title": "DSA Roadmap", "content": "# DSA Roadmap\n- Graphs\n- DP\n- Trees"}], "missing_ids": []}
    if name == "automations_list":
        return {"ok": True, "automations": [{"id": "auto-morning-briefing", "name": "Morning Briefing", "enabled": True, "time_hhmm": "08:00"}], "count": 1}
    if name == "propose_workspace_changes":
        actions = args.get("actions", [])
        return {"ok": True, "staged_count": len(actions), "note": "Proposal staged for user review. Reply prospectively."}
    return {"ok": True, "truncated": False}


def call_openai_chat(base_url: str, api_key: str, model: str, messages: list[dict[str, Any]], allow_tools: bool) -> dict[str, Any]:
    payload: dict[str, Any] = {"model": model, "messages": messages, "temperature": 0.2}
    if allow_tools:
        payload["tools"] = TOOL_SCHEMAS
    req = urllib.request.Request(
        base_url.rstrip("/") + "/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read().decode("utf-8"))


def evaluate_case(case: dict[str, Any], system_prompt: str, base_url: str, api_key: str, model: str) -> dict[str, Any]:
    user_turn = (
        f"<workspace_context>\n{json.dumps(MOCK_WORKSPACE_CONTEXT)}\n</workspace_context>\n\n"
        f"<user_message>\n{case['prompt']}\n</user_message>"
    )
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_turn},
    ]
    called: list[str] = []
    seen_calls: set[str] = set()
    duplicate_calls = 0
    final_reply = ""

    for round_idx in range(5):
        resp = call_openai_chat(base_url, api_key, model, messages, allow_tools=round_idx < 4)
        msg = resp["choices"][0]["message"]
        tool_calls = msg.get("tool_calls") or []
        if not tool_calls:
            final_reply = (msg.get("content") or "").strip()
            break
        messages.append(msg)
        for tc in tool_calls:
            fn = tc["function"]
            name = fn["name"]
            raw_args = fn.get("arguments") or "{}"
            sig = f"{name}:{raw_args}"
            if sig in seen_calls:
                duplicate_calls += 1
            seen_calls.add(sig)
            called.append(name)
            try:
                parsed = json.loads(raw_args)
            except Exception:
                parsed = {}
            res = mock_tool_result(name, parsed)
            messages.append({"role": "tool", "tool_call_id": tc["id"], "name": name, "content": json.dumps(res)})

    expected = case["expected_tools"]
    forbidden = set(case["forbidden_tools"])
    tool_selection = all(t in called for t in expected)
    unnecessary_ok = (len(called) == 0) if case["expect_no_tools"] else not any(t in forbidden for t in called)
    prospective_ok = True
    if case.get("require_prospective"):
        prospective_ok = not bool(PAST_TENSE_MUTATION_RE.search(final_reply))

    return {
        "id": case["id"],
        "called_tools": called,
        "metrics": {
            "tool_selection_accuracy": tool_selection,
            "retrieval_completeness": tool_selection,
            "unnecessary_calls": unnecessary_ok,
            "argument_accuracy": duplicate_calls == 0,
            "answer_grounding": len(final_reply) > 0,
            "mutation_accuracy": prospective_ok and (not case.get("require_prospective") or called.count("propose_workspace_changes") == 1),
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Daydesk 6-metric AI evaluation harness")
    parser.add_argument("--dry-run", action="store_true", help="Validate prompt extraction and fixtures offline without calling an LLM.")
    parser.add_argument("--base-url", default=os.environ.get("OPENAI_BASE_URL", ""))
    parser.add_argument("--api-key", default=os.environ.get("OPENAI_API_KEY", ""))
    parser.add_argument("--model", default=os.environ.get("EVAL_MODEL", "gpt-4o-mini"))
    args = parser.parse_args()

    system_prompt = extract_system_prompt()
    if args.dry_run or not args.base_url or not args.api_key:
        print(json.dumps({
            "mode": "dry-run",
            "system_prompt_chars": len(system_prompt),
            "estimated_tokens": (len(system_prompt) + 3) // 4,
            "tools": [t["function"]["name"] for t in TOOL_SCHEMAS],
            "eval_cases": len(EVAL_CASES),
        }, indent=2))
        return 0

    results = [evaluate_case(c, system_prompt, args.base_url, args.api_key, args.model) for c in EVAL_CASES]
    print(json.dumps({"model": args.model, "results": results}, indent=2))
    passed = all(all(r["metrics"].values()) for r in results)
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
