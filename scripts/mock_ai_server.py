#!/usr/bin/env python3
# Usage:
#   1. python scripts/mock_ai_server.py
#   2. adb reverse tcp:8765 tcp:8765
#   3. In DayDesk Settings, set OpenAI Base URL to http://127.0.0.1:8765/v1
"""Zero-dependency local mock OpenAI-compatible SSE server for DayDesk UI testing."""

from __future__ import annotations

import argparse
import json
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import urlsplit

RETRY_LOCK = threading.Lock()
RETRY_COUNTS: dict[str, int] = {}

ATTACHED_DOC_RE = re.compile(
    r'<attached_document\s+name="([^"]+)">\s*(.*?)\s*</attached_document>',
    re.DOTALL,
)

USER_MESSAGE_RE = re.compile(
    r"<user_message>\s*(.*?)\s*</user_message>",
    re.DOTALL,
)


def _message_text(msg: dict[str, Any]) -> str:
    content = msg.get("content", "")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            str(item.get("text", ""))
            for item in content
            if isinstance(item, dict) and item.get("type") == "text"
        )
    return ""


def _extract_user_message(raw: str) -> str:
    matches = USER_MESSAGE_RE.findall(raw)
    if matches:
        return matches[-1].strip()
    return raw.strip()


def _extract_user_text(messages: list[dict[str, Any]]) -> str:
    parts: list[str] = []
    for msg in messages:
        if msg.get("role") != "user":
            continue
        text = _extract_user_message(_message_text(msg))
        if text:
            parts.append(text)
    return "\n".join(parts)


def _latest_user_text(messages: list[dict[str, Any]]) -> str:
    for msg in reversed(messages):
        if msg.get("role") != "user":
            continue
        return _extract_user_message(_message_text(msg))
    return ""


def _has_tool_messages(messages: list[dict[str, Any]]) -> bool:
    return any(m.get("role") == "tool" for m in messages)


def _extract_attached_docs(messages: list[dict[str, Any]]) -> list[tuple[str, str]]:
    docs: list[tuple[str, str]] = []
    seen: set[str] = set()
    for msg in messages:
        content = _message_text(msg)
        if not content:
            continue
        for match in ATTACHED_DOC_RE.finditer(content):
            name = match.group(1).strip()
            body = match.group(2)
            first_line = next((ln.strip() for ln in body.splitlines() if ln.strip()), "(empty)")
            if name not in seen:
                seen.add(name)
                docs.append((name, first_line))
    return docs


def _sse_chunk(model: str, delta: dict[str, Any], finish_reason: str | None = None) -> bytes:
    payload = {
        "id": f"chatcmpl-mock-{int(time.time() * 1000)}",
        "object": "chat.completion.chunk",
        "created": int(time.time()),
        "model": model,
        "choices": [{"index": 0, "delta": delta, "finish_reason": finish_reason}],
    }
    return f"data: {json.dumps(payload)}\n\n".encode("utf-8")


class MockAiHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        print(f"[mock-ai] {self.address_string()} - {fmt % args}", flush=True)

    def _send_json(self, status: int, obj: dict[str, Any]) -> None:
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _begin_sse(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()

    def _write_sse(self, data: bytes) -> None:
        self.wfile.write(data)
        self.wfile.flush()

    def _stream_text(self, model: str, text: str, delay: float = 0.02) -> None:
        self._begin_sse()
        step = max(1, len(text) // 16)
        for i in range(0, len(text), step):
            self._write_sse(_sse_chunk(model, {"content": text[i : i + step]}))
            if delay > 0:
                time.sleep(delay)
        self._write_sse(_sse_chunk(model, {}, finish_reason="stop"))
        self._write_sse(b"data: [DONE]\n\n")

    def do_GET(self) -> None:
        path = urlsplit(self.path).path.rstrip("/")
        if path in ("", "/v1"):
            self._send_json(
                200,
                {
                    "ok": True,
                    "service": "daydesk-mock-ai",
                    "endpoints": ["/v1", "/v1/models", "/v1/chat/completions"],
                },
            )
            return
        if path.endswith("/models"):
            self._send_json(
                200,
                {
                    "object": "list",
                    "data": [
                        {"id": "mock-daydesk-model", "object": "model", "created": 1700000000, "owned_by": "daydesk-mock"},
                        {"id": "mock-fast", "object": "model", "created": 1700000000, "owned_by": "daydesk-mock"},
                        {"id": "mock-thinking", "object": "model", "created": 1700000000, "owned_by": "daydesk-mock"},
                        {"id": "beam-contributor", "object": "model", "created": 1700000000, "owned_by": "daydesk-mock"},
                    ],
                },
            )
            return
        self._send_json(404, {"error": {"message": f"Unknown path: {self.path}"}})

    def do_POST(self) -> None:
        path = urlsplit(self.path).path.rstrip("/")
        if not path.endswith("/chat/completions"):
            self._send_json(404, {"error": {"message": f"Unknown path: {self.path}"}})
            return

        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            req = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            self._send_json(400, {"error": {"message": f"Invalid JSON: {exc}"}})
            return

        model = str(req.get("model") or "mock-fast")
        messages = req.get("messages") or []
        tools = req.get("tools") or []
        all_user_text = _extract_user_text(messages)
        latest_user = _latest_user_text(messages)
        has_tool_results = _has_tool_messages(messages)

        # Scenario 1: mock:slow-tool
        if "mock:slow-tool" in latest_user:
            if tools and not has_tool_results:
                self._handle_slow_tool(model)
            else:
                self._stream_text(
                    model,
                    "I've drafted the 4 KB workspace memory update for your review.",
                )
            return

        # Scenario 2: mock:400-round2
        if "mock:400-round2" in latest_user:
            if tools and not has_tool_results:
                self._begin_sse()
                self._write_sse(
                    _sse_chunk(
                        model,
                        {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": "call_mock_mem_1",
                                    "type": "function",
                                    "function": {"name": "memory_read", "arguments": "{\"ids\":[]}"},
                                }
                            ]
                        },
                    )
                )
                self._write_sse(_sse_chunk(model, {}, finish_reason="tool_calls"))
                self._write_sse(b"data: [DONE]\n\n")
                return
            if has_tool_results:
                self._send_json(
                    400,
                    {
                        "error": {
                            "type": "request_rejected",
                            "message": "request_rejected: mock Round-1 tool follow-up rejected",
                        }
                    },
                )
                return
            # Legacy JSON-envelope fallback path (no tools)
            envelope = json.dumps(
                {
                    "reply": "Recovered cleanly via JSON fallback after Round-1 HTTP 400.",
                    "actions": [],
                    "recall": [],
                }
            )
            self._stream_text(model, envelope)
            return

        # Scenario 3: mock:retry
        if "mock:retry" in latest_user:
            key = latest_user.strip()
            with RETRY_LOCK:
                count = RETRY_COUNTS.get(key, 0) + 1
                if count == 1:
                    RETRY_COUNTS[key] = count
                    fail_now = True
                else:
                    RETRY_COUNTS[key] = 0
                    fail_now = False
            if fail_now:
                self._send_json(
                    503,
                    {"error": {"message": "Mock transient 503 — retrying on attempt 2"}},
                )
                return
            self._stream_text(model, "Succeeded on attempt 2 after HTTP 503 retry.")
            return

        # Scenario 4: mock:multi-turn-doc
        if "mock:multi-turn-doc" in all_user_text:
            docs = _extract_attached_docs(messages)
            if docs:
                lines = [f"- `{name}`: {first_line}" for name, first_line in docs]
                reply = "Attached documents visible in history:\n" + "\n".join(lines)
            else:
                reply = "No attached documents found in conversation history."
            if not tools:
                reply = json.dumps({"reply": reply, "actions": [], "recall": []})
            self._stream_text(model, reply)
            return

        # Default response
        default_reply = (
            "Mock AI server is connected. Try `mock:slow-tool`, `mock:400-round2`, "
            "`mock:retry`, or `mock:multi-turn-doc`."
        )
        if not tools:
            default_reply = json.dumps({"reply": default_reply, "actions": [], "recall": []})
        self._stream_text(model, default_reply)

    def _handle_slow_tool(self, model: str) -> None:
        self._begin_sse()
        # 2 seconds of streaming thinking
        for i in range(10):
            self._write_sse(
                _sse_chunk(model, {"reasoning_content": f"Analyzing schedule block {i + 1}/10... "})
            )
            time.sleep(0.2)

        # Build a ~4 KB propose_workspace_changes payload
        body_lines = [
            f"- Block {i:02d}: Focused deep-work session with spaced review and milestone check."
            for i in range(1, 56)
        ]
        args_str = json.dumps(
            {
                "actions": [
                    {
                        "type": "memory",
                        "filename": "mock-schedule.md",
                        "title": "Mock Weekly Schedule",
                        "summary": "Generated 4 KB weekly schedule for review",
                        "content": "# Weekly Schedule\n\n" + "\n".join(body_lines),
                    }
                ]
            }
        )
        # Stream tool_calls chunk-by-chunk over ~4 seconds
        chunks = 20
        chunk_size = max(1, (len(args_str) + chunks - 1) // chunks)
        for idx in range(chunks):
            part = args_str[idx * chunk_size : (idx + 1) * chunk_size]
            if not part:
                break
            tc: dict[str, Any] = {"index": 0, "function": {"arguments": part}}
            if idx == 0:
                tc["id"] = "call_mock_slow_1"
                tc["type"] = "function"
                tc["function"]["name"] = "propose_workspace_changes"
            self._write_sse(_sse_chunk(model, {"tool_calls": [tc]}))
            time.sleep(0.2)

        self._write_sse(_sse_chunk(model, {}, finish_reason="tool_calls"))
        self._write_sse(b"data: [DONE]\n\n")


def main() -> None:
    parser = argparse.ArgumentParser(description="Deterministic mock OpenAI SSE server for DayDesk.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), MockAiHandler)
    print(f"DayDesk mock AI server listening on http://{args.host}:{args.port}/v1", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down mock AI server.", flush=True)
        server.server_close()


if __name__ == "__main__":
    main()
