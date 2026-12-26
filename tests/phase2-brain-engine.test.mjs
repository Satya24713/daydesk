import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  BRAIN_LINK_PREFIX,
  findMemoryByWikiTarget,
  normalizeBrainKey,
  resolveWikiLinksForRender,
} from "../lib/brain-links.ts";

test("resolveWikiLinksForRender converts [[Target]] and [[Target|Alias]] while ignoring code blocks", () => {
  const md = [
    "See [[Gradle Fix]] and [[study-plan.md|My Study Plan]].",
    "Inline code `[[not-a-link]]` stays untouched.",
    "```js",
    "const arr = [[1, 2]];",
    "```",
  ].join("\n");

  const out = resolveWikiLinksForRender(md);
  assert.ok(out.includes(`[Gradle Fix](${BRAIN_LINK_PREFIX}Gradle%20Fix)`));
  assert.ok(out.includes(`[My Study Plan](${BRAIN_LINK_PREFIX}study-plan.md)`));
  assert.ok(out.includes("`[[not-a-link]]`"));
  assert.ok(out.includes("const arr = [[1, 2]];"));
});

test("findMemoryByWikiTarget matches by title or filename case-insensitively", () => {
  const memories = [
    {
      id: "m1",
      filename: "gradle-fix.md",
      title: "Gradle Cache Fix",
      area: "solution",
      summary: "Fix wrapper",
      created_at: "",
      updated_at: "",
    },
    {
      id: "m2",
      filename: "study-plan.md",
      title: "Study Plan",
      area: "note",
      summary: "Daily blocks",
      created_at: "",
      updated_at: "",
    },
  ];

  assert.equal(normalizeBrainKey("Gradle-Fix.md"), "gradle fix");
  assert.equal(findMemoryByWikiTarget(memories, "gradle cache fix")?.id, "m1");
  assert.equal(findMemoryByWikiTarget(memories, "study-plan.md")?.id, "m2");
  assert.equal(findMemoryByWikiTarget(memories, "study-plan")?.id, "m2");
  assert.equal(findMemoryByWikiTarget(memories, "Missing Page"), undefined);
});

test("MemoryManager and AssistantMarkdown wire Brain Health, Backlinks, and clickable wikilinks", () => {
  const mmSrc = fs.readFileSync(path.resolve("components/product/memory-manager.tsx"), "utf8");
  assert.match(mmSrc, /brain\/health/);
  assert.match(mmSrc, /resolveWikiLinksForRender/);
  assert.match(mmSrc, /Linked from/);

  const mdSrc = fs.readFileSync(path.resolve("components/product/assistant-markdown.tsx"), "utf8");
  assert.match(mdSrc, /onWikiLinkClick/);
  assert.match(mdSrc, /md-wikilink/);
});
