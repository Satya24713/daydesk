import assert from "node:assert/strict";
import test from "node:test";
import {
  appendLinkToNotes,
  classifyNoteLink,
  extractNoteLinks,
  normalizeLinkInput,
  parseNoteSegments,
  removeLinkFromNotes,
} from "../lib/note-links.ts";

test("classifyNoteLink handles malformed percent-encoding in Wikipedia and PDF URLs without throwing", () => {
  const wiki = classifyNoteLink("https://en.wikipedia.org/wiki/100%_complete");
  assert.equal(wiki.kind, "wiki");
  assert.equal(wiki.label, "Wikipedia · 100% complete");

  const pdf = classifyNoteLink("https://example.com/files/report%ZZ.pdf");
  assert.equal(pdf.kind, "pdf");
  assert.equal(pdf.label, "PDF · report%ZZ.pdf");

  const slug = classifyNoteLink("https://example.com/articles/100%-guide%2");
  assert.equal(slug.kind, "web");
  assert.ok(slug.label.includes("Example"));
});

test("parseNoteSegments ignores emails and strips tracking params from URLs", () => {
  const segments = parseNoteSegments(
    "Email me at user@example.com or read https://github.com/openai/codex?utm_source=x&tab=readme.",
  );
  const links = segments.filter((s) => s.type === "link");
  assert.equal(links.length, 1);
  assert.equal(links[0].link.kind, "github");
  assert.equal(links[0].link.href, "https://github.com/openai/codex?tab=readme");
  assert.equal(links[0].link.label, "GitHub · openai/codex");
});

test("appendLinkToNotes, extractNoteLinks, and removeLinkFromNotes round-trip markdown links", () => {
  const updated = appendLinkToNotes("Check doc", "docs.google.com/document/d/abc", "Sprint Spec");
  assert.equal(updated, "Check doc\n[Sprint Spec](https://docs.google.com/document/d/abc)");

  const extracted = extractNoteLinks(updated);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].kind, "docs");
  assert.equal(extracted[0].label, "Sprint Spec");
  assert.equal(extracted[0].customLabel, true);

  assert.equal(removeLinkFromNotes(updated, extracted[0].raw), "Check doc");
  assert.equal(normalizeLinkInput("not a url"), null);
  assert.equal(normalizeLinkInput("javascript:alert(1)"), null);
});
