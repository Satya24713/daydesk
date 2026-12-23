import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  isSafeMarkdownUrl,
  normalizeMarkdownForRender,
} from "../lib/markdown-utils.ts";

test("isSafeMarkdownUrl allows http, https, mailto, and hash links while blocking dangerous schemes", () => {
  assert.equal(isSafeMarkdownUrl("https://example.com/docs"), true);
  assert.equal(isSafeMarkdownUrl("http://localhost:3000"), true);
  assert.equal(isSafeMarkdownUrl("mailto:satya@example.com"), true);
  assert.equal(isSafeMarkdownUrl("#section-1"), true);

  assert.equal(isSafeMarkdownUrl("javascript:alert(1)"), false);
  assert.equal(isSafeMarkdownUrl("JAVASCRIPT:alert(1)"), false);
  assert.equal(isSafeMarkdownUrl("data:text/html,<script>alert(1)</script>"), false);
  assert.equal(isSafeMarkdownUrl(""), false);
  assert.equal(isSafeMarkdownUrl(undefined), false);
});

test("normalizeMarkdownForRender closes dangling fenced code blocks only while streaming", () => {
  const partial = "Here is code:\n```ts\nconst x = 1;";
  assert.equal(
    normalizeMarkdownForRender(partial, true),
    "Here is code:\n```ts\nconst x = 1;\n```",
  );
  assert.equal(normalizeMarkdownForRender(partial, false), partial);

  const closed = "```py\nprint(1)\n```";
  assert.equal(normalizeMarkdownForRender(closed, true), closed);

  const tildePartial = "~~~~bash\necho hi";
  assert.equal(
    normalizeMarkdownForRender(tildePartial, true),
    "~~~~bash\necho hi\n~~~~",
  );
});

test("ReactMarkdown with remarkGfm renders tables, task lists, strikethrough, and fenced code blocks", () => {
  const sample = [
    "# Weekly Plan",
    "",
    "| Day | Focus |",
    "| --- | --- |",
    "| Mon | ~~Old~~ **New** |",
    "",
    "- [x] Ship audit fixes",
    "- [ ] Verify APK",
    "",
    "```ts",
    "export const ok = true;",
    "```",
  ].join("\n");

  const html = renderToStaticMarkup(
    React.createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, sample),
  );

  assert.match(html, /<h1>Weekly Plan<\/h1>/);
  assert.match(html, /<table>/);
  assert.match(html, /<del>Old<\/del>/);
  assert.match(html, /<strong>New<\/strong>/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /class="language-ts"/);
});
