#!/usr/bin/env python3
"""
Daydesk Performance Audit & 120Hz Benchmark Runner (ADB + Python stdlib only)

Measures objective, repeatable milliseconds & frame-rate telemetry on a connected
Android device and automatically compares each run against the previous saved JSON
report in `perf-reports/`:
  1. Cold Launch Time (TotalTime / WaitTime ms across N runs)
  2. Real Frame Timing & 120Hz Jank (P50 / P90 / P95 / P99 frame ms via gfxinfo)
  3. Memory Footprint (Total PSS, Java Heap, Native/WebView Heap in MB)
  4. In-App Bridge/SQLite/UI Telemetry (parsed from `DaydeskPerf` logcat tags)
  5. Automatic Before vs. After Diff against the previous saved JSON report

Usage:
  python scripts/perf_audit.py                          # auto-label + auto-compare vs previous
  python scripts/perf_audit.py --manual 8               # 8s real-finger scroll/tab test (ColorOS fallback)
  python scripts/perf_audit.py --label wave-1a          # custom label + auto-compare vs previous
  python scripts/perf_audit.py --no-compare             # skip auto-comparison
  python scripts/perf_audit.py --compare a.json b.json  # compare any two saved reports
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DEFAULT_PKG = "dev.satya.secondbrain"
DEBUG_PKG = "dev.satya.secondbrain.debug"
MAIN_ACTIVITY = "dev.satya.secondbrain.MainActivity"
REPORT_DIR = Path(__file__).resolve().parent / "perf-reports"


def run_adb_full(args: list[str], timeout: int = 30) -> tuple[int, str, str]:
    cmd = ["adb", *args]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except FileNotFoundError:
        sys.exit("Error: `adb` not found in PATH. Make sure Android platform-tools is installed.")
    except subprocess.TimeoutExpired:
        return (124, "", "timeout")
    return (proc.returncode, proc.stdout, proc.stderr)


def run_adb(args: list[str], timeout: int = 30) -> str:
    rc, out, err = run_adb_full(args, timeout=timeout)
    if rc != 0 and "error:" in (err or "").lower():
        sys.exit(f"ADB error (adb {' '.join(args)}): {err.strip()}")
    return out


def build_auto_label() -> str:
    version = "app"
    pkg_json = Path("package.json")
    if pkg_json.exists():
        try:
            ver = json.loads(pkg_json.read_text(encoding="utf-8")).get("version")
            if ver:
                version = f"v{ver}"
        except (OSError, ValueError) as exc:
            print(f"Warning: could not read package.json version: {exc}", file=sys.stderr)

    sha = ""
    try:
        res = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if res.returncode == 0 and res.stdout.strip():
            sha = f"-{res.stdout.strip()}"
    except (OSError, subprocess.SubprocessError) as exc:
        print(f"Warning: could not read git SHA: {exc}", file=sys.stderr)

    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    return f"{version}{sha}-{ts}"


def find_previous_report(report_dir: Path, exclude_path: Path | None = None) -> Path | None:
    if not report_dir.exists():
        return None
    candidates = [
        p for p in report_dir.glob("*.json")
        if p.is_file() and (exclude_path is None or p.resolve() != exclude_path.resolve())
    ]
    if not candidates:
        return None
    candidates.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return candidates[0]


def detect_device_and_refresh_rate() -> dict[str, Any]:
    devices_out = run_adb(["devices"])
    lines = [line.strip() for line in devices_out.splitlines()[1:] if line.strip() and "\tdevice" in line]
    if not lines:
        sys.exit("Error: No authorized Android device connected over ADB.")
    serial = lines[0].split("\t")[0]

    model = run_adb(["shell", "getprop", "ro.product.model"]).strip()
    android_ver = run_adb(["shell", "getprop", "ro.build.version.release"]).strip()
    size_out = run_adb(["shell", "wm", "size"]).strip()
    m_size = re.search(r"(\d+)x(\d+)", size_out)
    width, height = (int(m_size.group(1)), int(m_size.group(2))) if m_size else (1080, 2400)

    disp = run_adb(["shell", "dumpsys", "display"])
    hz = 60.0
    m_hz = re.search(r"renderFrameRate\s+([\d.]+)", disp) or re.search(
        r"refreshRate=([\d.]+)", disp
    )
    if m_hz:
        try:
            hz = float(m_hz.group(1))
        except ValueError:
            hz = 60.0

    return {
        "serial": serial,
        "model": model or "Unknown",
        "android_version": android_ver or "Unknown",
        "screen_width": width,
        "screen_height": height,
        "refresh_rate_hz": round(hz, 1),
        "frame_budget_ms": round(1000.0 / max(hz, 30.0), 2),
    }


def resolve_package(explicit_pkg: str | None, prefer_debug: bool) -> str:
    if explicit_pkg:
        return explicit_pkg
    pkgs = run_adb(["shell", "pm", "list", "packages", "dev.satya.secondbrain"])
    has_release = f"package:{DEFAULT_PKG}" in pkgs
    has_debug = f"package:{DEBUG_PKG}" in pkgs
    if prefer_debug and has_debug:
        return DEBUG_PKG
    if has_release:
        return DEFAULT_PKG
    if has_debug:
        return DEBUG_PKG
    sys.exit("Error: Neither dev.satya.secondbrain nor .debug is installed on the device.")


def measure_cold_starts(pkg: str, runs: int) -> dict[str, Any]:
    total_times: list[int] = []
    wait_times: list[int] = []
    component = f"{pkg}/{MAIN_ACTIVITY}"

    for _ in range(runs):
        run_adb(["shell", "am", "force-stop", pkg])
        time.sleep(0.8)
        out = run_adb(["shell", "am", "start", "-W", "-n", component])
        m_total = re.search(r"TotalTime:\s*(\d+)", out)
        m_wait = re.search(r"WaitTime:\s*(\d+)", out)
        if m_total:
            total_times.append(int(m_total.group(1)))
        if m_wait:
            wait_times.append(int(m_wait.group(1)))
        time.sleep(2.2)

    return {
        "runs": runs,
        "total_time_ms_samples": total_times,
        "total_time_ms_median": round(statistics.median(total_times), 1) if total_times else None,
        "total_time_ms_max": max(total_times) if total_times else None,
        "wait_time_ms_median": round(statistics.median(wait_times), 1) if wait_times else None,
    }


def parse_gfxinfo(text: str) -> dict[str, Any]:
    def find_int(pattern: str) -> int | None:
        m = re.search(pattern, text)
        return int(m.group(1)) if m else None

    def find_float(pattern: str) -> float | None:
        m = re.search(pattern, text)
        return float(m.group(1)) if m else None

    total_frames = find_int(r"Total frames rendered:\s*(\d+)") or 0
    janky_frames = find_int(r"Janky frames:\s*(\d+)") or 0
    janky_pct = round((janky_frames / total_frames) * 100.0, 2) if total_frames > 0 else None

    # Android prints empty-histogram sentinel (e.g. 4950ms) when total_frames == 0.
    valid = total_frames > 0
    return {
        "total_frames": total_frames,
        "janky_frames": janky_frames,
        "janky_pct": janky_pct,
        "p50_ms": find_float(r"50th percentile:\s*([\d.]+)ms") if valid else None,
        "p90_ms": find_float(r"90th percentile:\s*([\d.]+)ms") if valid else None,
        "p95_ms": find_float(r"95th percentile:\s*([\d.]+)ms") if valid else None,
        "p99_ms": find_float(r"99th percentile:\s*([\d.]+)ms") if valid else None,
        "missed_vsync": find_int(r"Number Missed Vsync:\s*(\d+)") or 0,
        "slow_ui_thread": find_int(r"Number Slow UI thread:\s*(\d+)") or 0,
    }


def measure_scroll_and_frame_jank(
    pkg: str,
    device: dict[str, Any],
    scrolls: int,
    manual_seconds: int = 0,
) -> dict[str, Any]:
    w = device["screen_width"]
    h = device["screen_height"]
    cx = int(w * 0.5)
    y_bottom = int(h * 0.72)
    y_top = int(h * 0.28)
    nav_y = int(h * 0.94)

    run_adb(["shell", "dumpsys", "gfxinfo", pkg, "reset"])
    time.sleep(0.3)

    input_blocked = False

    if manual_seconds > 0:
        print(f"    -> INTERACT NOW on your phone (scroll + switch tabs) for {manual_seconds}s...")
        for remaining in range(manual_seconds, 0, -1):
            print(f"       {remaining}s...", end="\r", flush=True)
            time.sleep(1.0)
        print("       Done.        ")
    else:
        # Exercise both bottom-nav tab switches (Upcoming, Tracker, Journal, Today)
        # and vertical scrolls so frames are rendered even when Today has few items.
        tab_xs = [int(w * 0.31), int(w * 0.69), int(w * 0.88), int(w * 0.12)]
        for tx in tab_xs:
            rc, out, err = run_adb_full(["shell", "input", "tap", str(tx), str(nav_y)])
            combined = f"{out} {err}".lower()
            if rc != 0 or "inject_events" in combined or "securityexception" in combined:
                input_blocked = True
                break
            time.sleep(0.45)

        if not input_blocked:
            for i in range(scrolls):
                if i % 2 == 0:
                    rc, out, err = run_adb_full(
                        ["shell", "input", "swipe", str(cx), str(y_bottom), str(cx), str(y_top), "180"]
                    )
                else:
                    rc, out, err = run_adb_full(
                        ["shell", "input", "swipe", str(cx), str(y_top), str(cx), str(y_bottom), "180"]
                    )
                combined = f"{out} {err}".lower()
                if rc != 0 or "inject_events" in combined or "securityexception" in combined:
                    input_blocked = True
                    break
                time.sleep(0.32)

    time.sleep(0.5)
    gfx_out = run_adb(["shell", "dumpsys", "gfxinfo", pkg])
    parsed = parse_gfxinfo(gfx_out)
    parsed["input_blocked"] = input_blocked
    return parsed


def parse_meminfo(text: str) -> dict[str, Any]:
    def kb_to_mb(pattern: str) -> float | None:
        m = re.search(pattern, text)
        return round(int(m.group(1)) / 1024.0, 2) if m else None

    return {
        "total_pss_mb": kb_to_mb(r"TOTAL PSS:\s*(\d+)") or kb_to_mb(r"TOTAL\s+(\d+)"),
        "java_heap_mb": kb_to_mb(r"Java Heap:\s*(\d+)"),
        "native_heap_mb": kb_to_mb(r"Native Heap:\s*(\d+)"),
        "graphics_mb": kb_to_mb(r"Graphics:\s*(\d+)"),
    }


def measure_memory(pkg: str) -> dict[str, Any]:
    out = run_adb(["shell", "dumpsys", "meminfo", pkg])
    return parse_meminfo(out)


def parse_perf_logcat(text: str) -> dict[str, Any]:
    buckets: dict[str, list[float]] = {}
    for line in text.splitlines():
        m = re.search(r"metric=([a-zA-Z0-9_]+)\s+value=([\d.]+)", line)
        if m:
            buckets.setdefault(m.group(1), []).append(float(m.group(2)))

    summary: dict[str, Any] = {}
    for key, vals in buckets.items():
        summary[key] = {
            "count": len(vals),
            "median": round(statistics.median(vals), 2),
            "p95": round(sorted(vals)[min(len(vals) - 1, int(len(vals) * 0.95))], 2),
            "latest": round(vals[-1], 2),
        }
    return summary


def collect_app_telemetry() -> dict[str, Any]:
    out = run_adb(["logcat", "-d", "-s", "DaydeskPerf:I", "chromium:I"])
    return parse_perf_logcat(out)


def print_single_report(report: dict[str, Any]) -> None:
    dev = report["device"]
    cold = report["cold_start"]
    gfx = report["frames"]
    mem = report["memory"]

    print(f"\n=== Daydesk Perf Audit: {report['label']} ===")
    print(
        f"Device: {dev['model']} (Android {dev['android_version']}) | "
        f"{dev['refresh_rate_hz']}Hz (budget {dev['frame_budget_ms']}ms/frame)"
    )
    print(f"Package: {report['package']}\n")

    print(
        f"  Cold Launch Median : {cold['total_time_ms_median']} ms "
        f"(max {cold['total_time_ms_max']} ms over {cold['runs']} runs)"
    )

    if gfx["total_frames"] == 0:
        print("  Frames Rendered    : 0 (no HWUI frames captured)")
        if gfx.get("input_blocked"):
            print(
                "  [!] ColorOS/Realme blocked `adb shell input`. Enable "
                "Developer Options -> 'Disable permission monitoring' (or run with `--manual 8`)."
            )
        else:
            print(
                "  [!] Tip: Keep screen unlocked & try `--manual 8` to swipe/switch tabs by hand."
            )
    else:
        print(f"  Frames Rendered    : {gfx['total_frames']} | Janky: {gfx['janky_frames']} ({gfx['janky_pct']}%)")
        print(
            f"  Frame Percentiles  : P50={gfx['p50_ms']}ms | P90={gfx['p90_ms']}ms | "
            f"P95={gfx['p95_ms']}ms | P99={gfx['p99_ms']}ms"
        )

    print(
        f"  Memory (PSS)       : {mem['total_pss_mb']} MB "
        f"(Java {mem['java_heap_mb']} MB | Native/WebView {mem['native_heap_mb']} MB)"
    )

    if report["telemetry"]:
        print("\n  In-App DaydeskPerf Telemetry:")
        for k, v in sorted(report["telemetry"].items()):
            print(f"    - {k:<24} median={v['median']}  p95={v['p95']}  (n={v['count']})")


def compare_reports(path_a: Path, path_b: Path) -> None:
    a = json.loads(path_a.read_text(encoding="utf-8"))
    b = json.loads(path_b.read_text(encoding="utf-8"))

    rows = [
        ("Cold Launch Median (ms)", a["cold_start"]["total_time_ms_median"], b["cold_start"]["total_time_ms_median"]),
        ("Janky Frames (%)", a["frames"]["janky_pct"], b["frames"]["janky_pct"]),
        ("Frame P50 (ms)", a["frames"]["p50_ms"], b["frames"]["p50_ms"]),
        ("Frame P95 (ms)", a["frames"]["p95_ms"], b["frames"]["p95_ms"]),
        ("Frame P99 (ms)", a["frames"]["p99_ms"], b["frames"]["p99_ms"]),
        ("Total RAM PSS (MB)", a["memory"]["total_pss_mb"], b["memory"]["total_pss_mb"]),
        ("Native/WebView RAM (MB)", a["memory"]["native_heap_mb"], b["memory"]["native_heap_mb"]),
    ]

    all_tkeys = sorted(set(a.get("telemetry", {}).keys()) | set(b.get("telemetry", {}).keys()))
    for k in all_tkeys:
        va = a.get("telemetry", {}).get(k, {}).get("median")
        vb = b.get("telemetry", {}).get(k, {}).get("median")
        rows.append((f"Telemetry: {k}", va, vb))

    print(f"\n=== Perf Delta vs Previous: {a['label']}  -->  {b['label']} ===\n")
    print(f"{'Metric':<30} {'Prev':>10} {'Now':>10} {'Delta':>22}")
    print("-" * 76)
    for name, va, vb in rows:
        if va is None or vb is None:
            print(f"{name:<30} {str(va):>10} {str(vb):>10} {'n/a':>22}")
            continue
        diff = vb - va
        pct = ((diff / va) * 100.0) if va != 0 else 0.0
        sign = "+" if diff > 0 else ""
        verdict = "BETTER" if diff < 0 else ("SAME" if diff == 0 else "WORSE")
        print(f"{name:<30} {va:>10.2f} {vb:>10.2f} {sign}{diff:>6.2f} ({sign}{pct:>5.1f}%) {verdict}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Daydesk Android ADB Performance Audit")
    parser.add_argument(
        "--label",
        default=None,
        help="Snapshot label (defaults to auto v<ver>-<gitsha>-<timestamp>)",
    )
    parser.add_argument("--pkg", default=None, help="Override Android package name")
    parser.add_argument("--debug", action="store_true", help="Prefer .debug package if both are installed")
    parser.add_argument("--runs", type=int, default=4, help="Cold-start runs to measure (default: 4)")
    parser.add_argument("--scrolls", type=int, default=10, help="Scroll swipes for frame jank test (default: 10)")
    parser.add_argument(
        "--manual",
        type=int,
        default=0,
        metavar="SECONDS",
        help="Capture real finger scrolling/tab switching for N seconds instead of adb input",
    )
    parser.add_argument("--no-compare", action="store_true", help="Do not auto-compare against previous JSON report")
    parser.add_argument("--compare", nargs=2, metavar=("BEFORE_JSON", "AFTER_JSON"), help="Compare two saved reports")
    args = parser.parse_args()

    if args.compare:
        compare_reports(Path(args.compare[0]), Path(args.compare[1]))
        return

    label = args.label or build_auto_label()
    device = detect_device_and_refresh_rate()
    pkg = resolve_package(args.pkg, args.debug)

    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    safe_label = re.sub(r"[^a-zA-Z0-9._-]+", "_", label)
    out_path = REPORT_DIR / f"{safe_label}.json"
    prev_report = find_previous_report(REPORT_DIR, exclude_path=out_path)

    print(f"Connected: {device['model']} ({device['refresh_rate_hz']}Hz) | Auditing {pkg} [{label}] ...")
    run_adb(["logcat", "-c"])

    print(f"[1/4] Measuring {args.runs} cold launches...")
    cold = measure_cold_starts(pkg, args.runs)

    if args.manual > 0:
        print(f"[2/4] Measuring 120Hz frame timing ({args.manual}s manual interaction)...")
    else:
        print(f"[2/4] Measuring 120Hz frame timing (tab switches + {args.scrolls} scroll swipes)...")
    frames = measure_scroll_and_frame_jank(pkg, device, args.scrolls, manual_seconds=args.manual)

    print("[3/4] Measuring memory footprint (PSS / Heap)...")
    memory = measure_memory(pkg)

    print("[4/4] Collecting DaydeskPerf logcat telemetry...")
    telemetry = collect_app_telemetry()

    report = {
        "label": label,
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "package": pkg,
        "device": device,
        "cold_start": cold,
        "frames": frames,
        "memory": memory,
        "telemetry": telemetry,
    }

    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print_single_report(report)
    print(f"\nSaved report -> {out_path}")

    if not args.no_compare:
        if prev_report:
            compare_reports(prev_report, out_path)
        else:
            print("\n(First baseline saved — next deploy will automatically compare against this file.)")


if __name__ == "__main__":
    main()