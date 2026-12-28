"use client";

import { useState, type CSSProperties } from "react";
import { ArrowUpRight, FileText, Globe, X } from "lucide-react";
import type { ParsedNoteLink } from "@/lib/note-links";

function FaviconBadge({
  faviconUrl,
  monogram,
  monogramHue,
  kind,
}: {
  faviconUrl: string;
  monogram: string;
  monogramHue: number;
  kind: ParsedNoteLink["kind"];
}) {
  const [failed, setFailed] = useState(false);

  if (kind === "pdf") {
    return (
      <span className="note-link-chip-icon" aria-hidden="true">
        <FileText size={12} strokeWidth={2.1} />
      </span>
    );
  }

  if (!faviconUrl || failed) {
    if (monogram && monogram !== "?") {
      return (
        <span
          className="note-link-chip-monogram"
          style={{ "--chip-hue": String(monogramHue) } as CSSProperties}
          aria-hidden="true"
        >
          {monogram}
        </span>
      );
    }
    return (
      <span className="note-link-chip-icon" aria-hidden="true">
        <Globe size={12} strokeWidth={2.1} />
      </span>
    );
  }

  return (
    <span className="note-link-chip-favicon-wrap" aria-hidden="true">
      <img
        src={faviconUrl}
        alt=""
        width={14}
        height={14}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className="note-link-chip-favicon"
        onError={() => setFailed(true)}
      />
    </span>
  );
}

export function NoteLinkChip({
  link,
  onRemove,
  previewOnly = false,
}: {
  link: ParsedNoteLink;
  onRemove?: () => void;
  previewOnly?: boolean;
}) {
  const inner = (
    <>
      <FaviconBadge
        key={link.faviconUrl || link.host}
        faviconUrl={link.faviconUrl}
        monogram={link.monogram}
        monogramHue={link.monogramHue}
        kind={link.kind}
      />
      <span className="note-link-chip-label">{link.label}</span>
      {!previewOnly && (
        <ArrowUpRight size={11} strokeWidth={2.2} className="note-link-chip-ext" aria-hidden="true" />
      )}
    </>
  );

  return (
    <span className={`note-link-chip-wrap is-${link.kind}`}>
      {previewOnly ? (
        <span className={`note-link-chip is-${link.kind} is-preview`} title={link.href}>
          {inner}
        </span>
      ) : (
        <a
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className={`note-link-chip is-${link.kind}`}
          title={link.href}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {inner}
        </a>
      )}
      {onRemove && (
        <button
          type="button"
          className="note-link-chip-remove"
          aria-label={`Remove link ${link.label}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <X size={11} strokeWidth={2.4} />
        </button>
      )}
    </span>
  );
}
