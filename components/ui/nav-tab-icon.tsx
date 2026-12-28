"use client";

import type { View } from "@/lib/workspace-helpers";

/**
 * Renders the exact same 24x24 Lucide icon geometry in both inactive (outline)
 * and active (solid filled) states, with snappy 2D micro-animations on tap.
 */
export function NavTabIcon({
  id,
  active,
  animKey = 0,
  size = 20,
}: {
  id: View;
  active: boolean;
  animKey?: number;
  size?: number;
}) {
  const animClass = active && animKey > 0 ? "is-nav-anim" : "";

  switch (id) {
    case "today":
      return (
        <svg
          key={active ? `today-${animKey}` : "today-idle"}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={active ? 2.1 : 1.85}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`nav-tab-svg nav-tab-sun ${animClass}`}
          aria-hidden="true"
        >
          <circle
            cx="12"
            cy="12"
            r="4"
            fill={active ? "currentColor" : "none"}
            className="nav-sun-core"
          />
          <g className="nav-sun-rays">
            <path d="M12 2v2" />
            <path d="M12 20v2" />
            <path d="m4.93 4.93 1.41 1.41" />
            <path d="m17.66 17.66 1.41 1.41" />
            <path d="M2 12h2" />
            <path d="M20 12h2" />
            <path d="m6.34 17.66-1.41 1.41" />
            <path d="m19.07 4.93-1.41 1.41" />
          </g>
        </svg>
      );

    case "upcoming":
      return (
        <svg
          key={active ? `upcoming-${animKey}` : "upcoming-idle"}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.85}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`nav-tab-svg nav-tab-cal ${animClass}`}
          aria-hidden="true"
        >
          <g className="nav-cal-body">
            <g className="nav-cal-pins">
              <path d="M8 2v3" strokeWidth={active ? 2.1 : 1.85} />
              <path d="M16 2v3" strokeWidth={active ? 2.1 : 1.85} />
            </g>
            <rect
              x="3"
              y="3"
              width="18"
              height="18"
              rx="2"
              fill={active ? "currentColor" : "none"}
            />
            <path
              d="M3 9h18"
              stroke={active ? "var(--bg-surface)" : "currentColor"}
              strokeWidth={active ? 1.75 : 1.85}
            />
            <path
              d="M8 13h.01"
              stroke={active ? "var(--bg-surface)" : "currentColor"}
              strokeWidth={active ? 2.3 : 1.85}
              className="nav-cal-dot nav-cal-dot-1"
            />
            <path
              d="M12 13h.01"
              stroke={active ? "var(--bg-surface)" : "currentColor"}
              strokeWidth={active ? 2.3 : 1.85}
              className="nav-cal-dot nav-cal-dot-2"
            />
            <path
              d="M16 13h.01"
              stroke={active ? "var(--bg-surface)" : "currentColor"}
              strokeWidth={active ? 2.3 : 1.85}
              className="nav-cal-dot nav-cal-dot-3"
            />
            <path
              d="M8 17h.01"
              stroke={active ? "var(--bg-surface)" : "currentColor"}
              strokeWidth={active ? 2.3 : 1.85}
              className="nav-cal-dot nav-cal-dot-4"
            />
            <path
              d="M12 17h.01"
              stroke={active ? "var(--bg-surface)" : "currentColor"}
              strokeWidth={active ? 2.3 : 1.85}
              className="nav-cal-dot nav-cal-dot-5"
            />
            <path
              d="M16 17h.01"
              stroke={active ? "var(--bg-surface)" : "currentColor"}
              strokeWidth={active ? 2.3 : 1.85}
              className="nav-cal-dot nav-cal-dot-6"
            />
          </g>
        </svg>
      );

    case "tracker":
      return (
        <svg
          key={active ? `tracker-${animKey}` : "tracker-idle"}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.85}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`nav-tab-svg nav-tab-chart ${animClass}`}
          aria-hidden="true"
        >
          {active && (
            <path
              d="M2 15 L8.647 8.354a.5.5 0 0 1 .707 0L12.646 11.646a.5.5 0 0 0 .708 0L22 3V21H2Z"
              fill="currentColor"
              fillOpacity="0.26"
              stroke="none"
              className="nav-chart-area"
            />
          )}
          <path d="M4 18.463V21" strokeWidth={active ? 2.5 : 1.85} className="nav-chart-bar nav-chart-bar-1" />
          <path d="M8 14.656V21" strokeWidth={active ? 2.5 : 1.85} className="nav-chart-bar nav-chart-bar-2" />
          <path d="M12 16v5" strokeWidth={active ? 2.5 : 1.85} className="nav-chart-bar nav-chart-bar-3" />
          <path d="M16 14.639V21" strokeWidth={active ? 2.5 : 1.85} className="nav-chart-bar nav-chart-bar-4" />
          <path d="M20 10.656V21" strokeWidth={active ? 2.5 : 1.85} className="nav-chart-bar nav-chart-bar-5" />
          <path
            d="M2 15 L8.647 8.354a.5.5 0 0 1 .707 0L12.646 11.646a.5.5 0 0 0 .708 0L22 3"
            pathLength={1}
            strokeWidth={active ? 2.25 : 1.85}
            className="nav-chart-line"
          />
        </svg>
      );

    case "journal":
      return (
        <svg
          key={active ? `journal-${animKey}` : "journal-idle"}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.85}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`nav-tab-svg nav-tab-book ${animClass}`}
          aria-hidden="true"
        >
          <path
            d="M12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4a5 5 0 0 1 4 2z"
            fill={active ? "currentColor" : "none"}
            className="nav-book-left"
          />
          <path
            d="M12 5a5 5 0 0 1 4-2h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4a5 5 0 0 0-4 2z"
            fill={active ? "currentColor" : "none"}
            className="nav-book-right"
          />
          <path
            d="M12 5v16"
            stroke={active ? "var(--bg-surface)" : "currentColor"}
            strokeWidth={active ? 1.8 : 1.85}
          />
        </svg>
      );
  }
}
