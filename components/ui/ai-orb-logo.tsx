"use client";
import { useId } from "react";

export function AiOrbLogo({
  size = 48,
  className,
}: {
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const bgId = `ai-orb-bg-${uid}`;
  const glowId = `ai-orb-glow-${uid}`;
  const starId = `ai-orb-star-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className ? `ai-orb-svg ${className}` : "ai-orb-svg"}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={bgId} cx="46%" cy="42%" r="58%">
          <stop offset="0%" stopColor="var(--orb-bg-0, #3b261d)" />
          <stop offset="48%" stopColor="var(--orb-bg-1, #1d1614)" />
          <stop offset="100%" stopColor="var(--orb-bg-2, #120f0e)" />
        </radialGradient>
        <radialGradient id={glowId} cx="50%" cy="50%" r="44%">
          <stop offset="0%" stopColor="var(--orb-glow-0, #f5cbb3)" stopOpacity="0.42" />
          <stop offset="55%" stopColor="var(--orb-glow-1, #9d6448)" stopOpacity="0.16" />
          <stop offset="100%" stopColor="var(--orb-bg-2, #120f0e)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={starId} cx="50%" cy="50%" r="52%">
          <stop offset="0%" stopColor="var(--orb-star-0, #fff3ea)" />
          <stop offset="52%" stopColor="var(--orb-star-1, #f5cbb3)" />
          <stop offset="100%" stopColor="var(--orb-star-2, #dfac8e)" />
        </radialGradient>
      </defs>

      <circle cx="32" cy="32" r="31" fill={`url(#${bgId})`} />

      <circle cx="32" cy="32" r="24" fill={`url(#${glowId})`} />

      <path
        d="M32 10.5C32.4 23.2 38.8 29.6 51.5 32C38.8 34.4 32.4 40.8 32 53.5C31.6 40.8 25.2 34.4 12.5 32C25.2 29.6 31.6 23.2 32 10.5Z"
        fill={`url(#${starId})`}
      />

      <circle cx="45.5" cy="18.5" r="2.9" fill="var(--orb-dot, #fffaf5)" />
    </svg>
  );
}
