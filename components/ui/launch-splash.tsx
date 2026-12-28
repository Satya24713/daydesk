"use client";

import { useEffect, useRef, useState } from "react";
import { readStorage, writeStorage } from "@/lib/storage";

const LAUNCH_SPLASH_STORAGE_KEY = "daydesk_launch_splash_enabled";

export function readLaunchSplashEnabled(): boolean {
  return readStorage(LAUNCH_SPLASH_STORAGE_KEY) !== "false";
}

export function saveLaunchSplashEnabled(enabled: boolean): void {
  writeStorage(LAUNCH_SPLASH_STORAGE_KEY, enabled ? "true" : "false");
}

let splashPlayed = false;

export function shouldSkipColdStartSplash(): boolean {
  if (splashPlayed) return true;
  if (typeof window === "undefined") return true;
  if (!readLaunchSplashEnabled()) return true;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    return true;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    if (
      params.has("action") ||
      params.has("widget") ||
      params.has("share") ||
      params.has("deep") ||
      params.has("deep_link")
    ) {
      return true;
    }
  } catch {
    // Ignore malformed query strings.
  }
  return false;
}

function getHourInTimezone(now: Date, timezone?: string | null): number {
  if (timezone) {
    try {
      const formatted = new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        hour: "numeric",
        hourCycle: "h23",
      }).format(now);
      const parsed = Number.parseInt(formatted, 10);
      if (Number.isFinite(parsed)) return parsed % 24;
    } catch {
      // Fall back to device local clock for invalid IANA zones.
    }
  }
  return now.getHours();
}

function buildSplashGreeting({
  now,
  profileName,
  timezone,
  dataReady,
  openTodayCount,
  completedTodayCount,
}: {
  now: Date;
  profileName?: string | null;
  timezone?: string | null;
  dataReady: boolean;
  openTodayCount: number;
  completedTodayCount: number;
}): string {
  const hour = getHourInTimezone(now, timezone);
  let greeting = "Wind down";
  if (hour >= 5 && hour <= 11) greeting = "Good morning";
  else if (hour >= 12 && hour <= 16) greeting = "Good afternoon";
  else if (hour >= 17 && hour <= 20) greeting = "Good evening";

  const trimmedName = (profileName || "").trim();
  if (trimmedName && trimmedName.toLowerCase() !== "my space") {
    const firstName = trimmedName.split(/\s+/)[0];
    if (firstName) {
      greeting = `${greeting}, ${firstName}`;
    }
  }

  void dataReady;
  void openTodayCount;
  void completedTodayCount;
  return greeting;
}

export function LaunchSplash({
  skip = false,
  profileName,
  timezone,
  dataReady,
  openTodayCount,
  completedTodayCount,
  onStartPrewarm,
  onComplete,
}: {
  skip?: boolean;
  profileName?: string | null;
  timezone?: string | null;
  dataReady: boolean;
  openTodayCount: number;
  completedTodayCount: number;
  onStartPrewarm?: () => void;
  onComplete?: () => void;
}) {
  const [visible, setVisible] = useState(() => !skip && !shouldSkipColdStartSplash());
  const [playing, setPlaying] = useState(false);
  const [greetingNow] = useState(() => new Date());
  const layerRef = useRef<HTMLDivElement>(null);
  const finishedRef = useRef(false);
  const prewarmedRef = useRef(false);
  const onStartPrewarmRef = useRef(onStartPrewarm);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onStartPrewarmRef.current = onStartPrewarm;
  }, [onStartPrewarm]);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    if (!skip || finishedRef.current) return;
    finishedRef.current = true;
    splashPlayed = true;
    setVisible(false);
    onCompleteRef.current?.();
  }, [skip]);

  useEffect(() => {
    if (!visible) {
      splashPlayed = true;
      return;
    }

    if (!prewarmedRef.current) {
      prewarmedRef.current = true;
      onStartPrewarmRef.current?.();
    }

    const finish = () => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      splashPlayed = true;
      setVisible(false);
      onCompleteRef.current?.();
    };

    const holdTimer = window.setTimeout(() => {
      setPlaying(true);
    }, 80);

    // Fallback safety timer slightly past 80ms hold + 2600ms delay + 220ms exit
    const exitTimer = window.setTimeout(finish, 2950);

    return () => {
      window.clearTimeout(holdTimer);
      window.clearTimeout(exitTimer);
    };
  }, [visible]);

  if (!visible || skip) return null;

  const subtitle = buildSplashGreeting({
    now: greetingNow,
    profileName,
    timezone,
    dataReady,
    openTodayCount,
    completedTodayCount,
  });

  return (
    <div
      className={`daydesk-launch-splash ${playing ? "is-playing" : ""}`}
      role="presentation"
      aria-hidden="true"
    >
      <div
        ref={layerRef}
        className="splash-layer"
        onAnimationEnd={(e) => {
          if (e.target === layerRef.current && e.animationName === "dd-splash-out") {
            if (!finishedRef.current) {
              finishedRef.current = true;
              splashPlayed = true;
              setVisible(false);
              onCompleteRef.current?.();
            }
          }
        }}
      >
        <div className="splash-bg" />

        <div className="scene-stage">
          <svg
            className="scene-svg"
            viewBox="-100 -100 400 400"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <defs>
              <clipPath id="ddSkyClip">
                <rect x="-200" y="-200" width="600" height="322" />
              </clipPath>
              <clipPath id="ddDomeClip">
                <path d="M 38 122 A 62 62 0 0 1 162 122 Z" />
              </clipPath>
            </defs>

            <g clipPath="url(#ddSkyClip)">
              <g className="dd-dome-group">
                <path d="M 38 122 A 62 62 0 0 1 162 122 Z" fill="#FFFFFF" />
                <polygon
                  points="100,60 100,122 38,122"
                  fill="#E3ECFC"
                  clipPath="url(#ddDomeClip)"
                />
              </g>

              <g className="dd-sun-rig">
                <g fill="none" strokeWidth="8">
                  <circle className="ring r1" cx="100" cy="122" r="62" stroke="#FFF1D0" strokeOpacity="0.38" />
                  <circle className="ring r2" cx="100" cy="122" r="90" stroke="#FFAD42" strokeOpacity="0.30" />
                  <circle className="ring r3" cx="100" cy="122" r="118" stroke="#FFD67A" strokeOpacity="0.20" />
                </g>
                <g transform="translate(100, 122)">
                  <g className="dd-rays" fill="#FFD67A">
                    <rect x="-2" y="-42" width="4" height="9" rx="2" transform="rotate(0)" />
                    <rect x="-1.6" y="-39" width="3.2" height="7" rx="1.6" transform="rotate(45)" opacity="0.65" />
                    <rect x="-2" y="-42" width="4" height="9" rx="2" transform="rotate(90)" />
                    <rect x="-1.6" y="-39" width="3.2" height="7" rx="1.6" transform="rotate(135)" opacity="0.65" />
                    <rect x="-2" y="-42" width="4" height="9" rx="2" transform="rotate(180)" />
                    <rect x="-1.6" y="-39" width="3.2" height="7" rx="1.6" transform="rotate(225)" opacity="0.65" />
                    <rect x="-2" y="-42" width="4" height="9" rx="2" transform="rotate(270)" />
                    <rect x="-1.6" y="-39" width="3.2" height="7" rx="1.6" transform="rotate(315)" opacity="0.65" />
                  </g>
                </g>
                <circle className="dd-sun" cx="100" cy="122" r="28" fill="#F5A10E" />
              </g>
            </g>

            <g className="dd-desk-body">
              <rect x="4" y="134" width="192" height="5" rx="1" fill="#1244AC" />
              <rect x="8" y="139" width="54" height="20" rx="3" fill="#3476F2" />
              <rect x="28" y="147.5" width="14" height="3" rx="1.5" fill="#DCE8FD" />
              <rect x="138" y="139" width="54" height="20" rx="3" fill="#3476F2" />
              <rect x="158" y="147.5" width="14" height="3" rx="1.5" fill="#DCE8FD" />
              <path d="M 14 139 L 6 196 L 15 196 L 24 139 Z" fill="#DCE8FD" />
              <path d="M 186 139 L 194 196 L 185 196 L 176 139 Z" fill="#DCE8FD" />
              <ellipse cx="100" cy="198" rx="96" ry="3.5" fill="#0F3585" fillOpacity="0.4" />
            </g>

            <rect className="dd-bar-main" x="30" y="122" width="140" height="12" rx="6" fill="#FFFFFF" />
            <rect className="dd-bar-sub" x="62" y="144" width="76" height="8" rx="4" fill="#77A7F5" />
          </svg>

          <div className="dd-caption">DayDesk</div>
        </div>

        <div className="bloom amber" />
        <div className="bloom daylight" />

        <div className="bloom-wordmark" aria-hidden="true">
          <div className="bw-title">DayDesk</div>
          <div className="bw-sub">{subtitle}</div>
        </div>
      </div>
    </div>
  );
}
