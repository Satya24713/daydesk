import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("UI polish regressions: nav notch, voice overlay, chat header, upcoming, journal, settings, toast", () => {
  const workspace = fs.readFileSync("components/workspace.tsx", "utf8");
  // Concentric circular bottom-nav notch SVG (104x48, exact 4px gap around 56px FAB)
  assert.match(workspace, /viewBox="0 0 104 48"/);
  assert.match(workspace, /A32 32 0 0 0 83\.65 10\.73/);
  // Toast supports left/right/bottom swipe-to-dismiss
  assert.match(workspace, /swipeDirections=\{\["left", "right", "bottom"\]\}/);
  // Search note clicks route to JournalView full-screen reader (no legacy JournalEditor modal)
  assert.doesNotMatch(workspace, /<JournalEditor\b/);
  assert.match(workspace, /setRequestedJournalId\(note\.id\)/);

  const voiceOverlay = fs.readFileSync("components/ui/voice-orb-overlay.tsx", "utf8");
  assert.doesNotMatch(voiceOverlay, /<span>Done<\/span>/);

  const chatDrawer = fs.readFileSync("components/product/chat-drawer.tsx", "utf8");
  assert.doesNotMatch(chatDrawer, /<AiOrbLogo\b/);
  assert.doesNotMatch(chatDrawer, /\{sessionDateLabel\} · \{tz\}/);
  assert.match(chatDrawer, /clear-confirm-bar/);

  const upcomingView = fs.readFileSync("components/views/upcoming-view.tsx", "utf8");
  assert.doesNotMatch(upcomingView, /lazy\(\s*\(\)\s*=>\s*import\("\.\.\/product\/upcoming-calendar"\)/);
  assert.match(upcomingView, /Order:/);

  const journalMood = fs.readFileSync("components/product/journal-mood.tsx", "utf8");
  assert.match(journalMood, /export function collectJournalTags/);
  assert.match(journalMood, /export function normalizeJournalTag/);

  const journalView = fs.readFileSync("components/views/journal-view.tsx", "utf8");
  assert.match(journalView, /jn-title-input/);
  assert.match(journalView, /\+ Tag/);

  const settingsSheet = fs.readFileSync("components/product/settings-sheet.tsx", "utf8");
  assert.match(settingsSheet, /st-page-overlay/);
  assert.match(settingsSheet, /SETTINGS_SECTIONS/);
});

test("UI polish round 2 regressions: upcoming date prefill/past guard, settings back step, timezone SheetSelect, memory editor, automations cards, serif & journal scroll", () => {
  const workspace = fs.readFileSync("components/workspace.tsx", "utf8");
  assert.match(workspace, /window\.__daydeskCloseSettingsStep\?\.\(\)/);
  assert.match(workspace, /calendarDate && calendarDate >= today \? fromZonedInput/);

  const upcomingView = fs.readFileSync("components/views/upcoming-view.tsx", "utf8");
  assert.match(upcomingView, /const isPastCalendarDate = Boolean\(calendarDate && calendarDate < today\)/);
  assert.match(upcomingView, /isPastCalendarDate \? undefined :/);

  const settingsModel = fs.readFileSync("components/product/settings-model-tab.tsx", "utf8");
  assert.match(settingsModel, /Default Model/);
  assert.doesNotMatch(settingsModel, /st-info-box/);
  assert.doesNotMatch(settingsModel, /st-version-footer/);

  const automations = fs.readFileSync("components/product/automations-settings.tsx", "utf8");
  assert.match(automations, /auto-notif-stack/);
  assert.match(automations, /auto-card auto-notif-card \$\{!notif\.taskRemindersEnabled \? "is-paused" : ""\}/);
  assert.match(automations, /auto-card auto-notif-card \$\{!notif\.aiNotificationsEnabled \? "is-paused" : ""\}/);

  const settingsSheet = fs.readFileSync("components/product/settings-sheet.tsx", "utf8");
  assert.match(settingsSheet, /window\.__daydeskCloseSettingsStep =/);
  assert.match(settingsSheet, /<SheetSelect[\s\S]*id="stTzSelect"/);
  assert.match(settingsSheet, /India \(IST\)/);

  const memoryManager = fs.readFileSync("components/product/memory-manager.tsx", "utf8");
  assert.match(memoryManager, /export function deriveMemoryFilename/);
  assert.doesNotMatch(memoryManager, /id="stMemFile"/);
  assert.doesNotMatch(memoryManager, /st-editor-header/);
  assert.match(memoryManager, /st-mem-editor-footer/);

  const journalCss = fs.readFileSync("app/journal.css", "utf8");
  assert.match(journalCss, /\.jn-tag-row\s*\{[\s\S]*overflow-y:\s*hidden;[\s\S]*touch-action:\s*pan-x;/);

  const tokensCss = fs.readFileSync("app/tokens.css", "utf8");
  assert.doesNotMatch(tokensCss, /--font-editorial:.*"Instrument Serif"/);
  assert.doesNotMatch(tokensCss, /--font-empty-serif:.*"Instrument Serif"/);

  const taskCss = fs.readFileSync("app/task-workspace.css", "utf8");
  assert.match(taskCss, /\.st-accordion-head\s*\{[\s\S]*align-items:\s*center;/);
});

test("UI polish round 3 regressions: splash greeting, upcoming calendar jump-to-top, persistent thinking timer & live markdown, neutral provider settings", () => {
  const splash = fs.readFileSync("components/ui/launch-splash.tsx", "utf8");
  assert.doesNotMatch(splash, /left today/);
  assert.doesNotMatch(splash, /All done today/);

  const upcomingView = fs.readFileSync("components/views/upcoming-view.tsx", "utf8");
  assert.match(upcomingView, /scrollListRef/);
  assert.match(upcomingView, /scrollEl\?\.scrollTo\(\{ top: 0, behavior: "smooth" \}\)/);

  const streamChannel = fs.readFileSync("lib/stream-channel.ts", "utf8");
  assert.match(streamChannel, /thinkingStartedAt: number \| null;/);
  assert.match(streamChannel, /export function getThinkingDurationSec/);

  const chatDrawer = fs.readFileSync("components/product/chat-drawer.tsx", "utf8");
  assert.match(chatDrawer, /thinkingDurationByMessageId\?\.\[m\.id\]/);
  assert.match(chatDrawer, /startedAt=\{snap\.thinkingStartedAt\}/);
  assert.match(chatDrawer, /<AssistantMarkdown content=\{visible\} streaming=\{showCursor\} \/>/);

  const settingsModel = fs.readFileSync("components/product/settings-model-tab.tsx", "utf8");
  assert.match(settingsModel, /GoogleProviderIcon/);
  assert.match(settingsModel, /OpenAiProviderIcon/);
  assert.match(settingsModel, /ProviderFooterActions/);
  assert.match(settingsModel, /st-guide-hint/);
  assert.doesNotMatch(settingsModel, /rounded-xl border border-\[var\(--border\)\]/);

  const taskCss = fs.readFileSync("app/task-workspace.css", "utf8");
  assert.doesNotMatch(taskCss, /\.st-gemini-icon\s*\{[^}]*#4f46e5/);
  assert.match(taskCss, /\.st-provider-footer/);
});
