import test from "node:test";
import assert from "node:assert/strict";
import {
  PROFILE_MD_MAX_CHARS,
  PROFILE_MD_TEMPLATE,
  applyProfileMdAppendSection,
  applyProfileMdPatch,
  classifyProfileMd,
  migrateLegacyProfileToMarkdown,
} from "../lib/profile.ts";
import { actionsArraySchema, profileSchema } from "../lib/validation.ts";
import { safeWorkspaceData } from "../lib/assistant-contract.ts";
import { buildZip, readBackupZip } from "../lib/backup.ts";

test("classifyProfileMd strips empty headings and comments into Empty / Minimal / Ready", () => {
  assert.equal(classifyProfileMd("").state, "empty");
  assert.equal(classifyProfileMd("").pillLabel, "Empty");
  assert.equal(classifyProfileMd(PROFILE_MD_TEMPLATE).state, "empty");
  assert.equal(
    classifyProfileMd("## About Me\n<!-- fill later -->\n---\n## Daily Rhythm").state,
    "empty",
  );

  const minimal = classifyProfileMd("## About Me\n- CS student in Delhi\n## Daily Rhythm");
  assert.equal(minimal.state, "minimal");
  assert.equal(minimal.pillLabel, "Minimal");
  assert.ok(minimal.realChars > 0 && minimal.realChars < 120);

  const populated = classifyProfileMd(
    "## About Me\n- Final-year CS student building DayDesk on Android and TypeScript.\n" +
      "## Daily Rhythm\n- Wake at 7:00 AM, deep work 9:00 AM–1:00 PM, gym at 6:30 PM.\n" +
      "## Current Focus & Goals\n- Ship v3.0 and finish OS & DSA prep.\n" +
      "## Preferences & Setup\n- Keep replies concise with bullet points.",
  );
  assert.equal(populated.state, "populated");
  assert.equal(populated.pillLabel, "Ready");
  assert.ok(populated.realChars >= 120);
});

test("migrateLegacyProfileToMarkdown formats legacy role/context/goals into 4-section template without loss", () => {
  assert.equal(migrateLegacyProfileToMarkdown({ role: "", context: "", goals: "" }), "");

  const migrated = migrateLegacyProfileToMarkdown({
    role: "CS Student",
    context: "Building local-first Android apps",
    goals: "Crack placements\nShip DayDesk v3",
  });
  assert.match(migrated, /## About Me/);
  assert.match(migrated, /- Role: CS Student/);
  assert.match(migrated, /- Building local-first Android apps/);
  assert.match(migrated, /## Daily Rhythm/);
  assert.match(migrated, /## Current Focus & Goals/);
  assert.match(migrated, /- Crack placements/);
  assert.match(migrated, /- Ship DayDesk v3/);
  assert.match(migrated, /## Preferences & Setup/);
  assert.ok(migrated.length <= PROFILE_MD_MAX_CHARS);
});

test("applyProfileMdPatch performs exact-match swap and rejects missing or ambiguous matches", () => {
  const base = "## About Me\n- Student\n## Daily Rhythm\n- Wake at 7am";
  const ok = applyProfileMdPatch(base, "- Wake at 7am", "- Wake at 6:30am");
  assert.equal(ok.ok, true);
  if (ok.ok) assert.match(ok.next, /- Wake at 6:30am/);

  const missing = applyProfileMdPatch(base, "- Nonexistent", "- New");
  assert.equal(missing.ok, false);

  const dup = applyProfileMdPatch("foo\nfoo", "foo", "bar");
  assert.equal(dup.ok, false);

  const tooLong = applyProfileMdPatch(base, "- Student", "x".repeat(PROFILE_MD_MAX_CHARS + 5));
  assert.equal(tooLong.ok, false);
});

test("applyProfileMdAppendSection appends cleanly under existing ## heading", () => {
  const res = applyProfileMdAppendSection(
    PROFILE_MD_TEMPLATE,
    "Current Focus & Goals",
    "Prepare for GATE 2027",
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.match(
      res.next,
      /## Current Focus & Goals\n- Prepare for GATE 2027\n\n## Preferences & Setup/,
    );
  }

  const res2 = applyProfileMdAppendSection(
    res.ok ? res.next : PROFILE_MD_TEMPLATE,
    "## Current Focus & Goals",
    "- Ship Profile.md",
  );
  assert.equal(res2.ok, true);
  if (res2.ok) {
    assert.match(res2.next, /- Prepare for GATE 2027\n- Ship Profile\.md/);
  }
});

test("profile action validation enforces patch, append_section, and replace contracts", () => {
  assert.equal(
    actionsArraySchema.safeParse([
      { type: "profile", mode: "patch", old_text: "- Old", new_text: "- New" },
    ]).success,
    true,
  );
  assert.equal(
    actionsArraySchema.safeParse([
      {
        type: "profile",
        mode: "append_section",
        section: "Current Focus & Goals",
        content: "Run 5k three times a week",
      },
    ]).success,
    true,
  );
  assert.equal(
    actionsArraySchema.safeParse([
      { type: "profile", mode: "replace", profile_md: PROFILE_MD_TEMPLATE },
    ]).success,
    true,
  );

  // Rejects invalid / missing mode fields
  assert.equal(
    actionsArraySchema.safeParse([
      { type: "profile", mode: "patch", old_text: "- Old" },
    ]).success,
    false,
  );
  assert.equal(
    actionsArraySchema.safeParse([
      { type: "profile", mode: "append_section", section: "Daily Rhythm" },
    ]).success,
    false,
  );
  assert.equal(
    actionsArraySchema.safeParse([
      { type: "profile", mode: "replace", profile_md: "a".repeat(PROFILE_MD_MAX_CHARS + 1) },
    ]).success,
    false,
  );
  assert.equal(
    actionsArraySchema.safeParse([
      { type: "profile", old_text: "a", new_text: "b" },
    ]).success,
    false,
  );

  // profileSchema allows saving name + timezone + profile_md without legacy fields
  assert.equal(
    profileSchema.safeParse({
      name: "Satya",
      timezone: "Asia/Kolkata",
      profile_md: PROFILE_MD_TEMPLATE,
      onboarded: true,
    }).success,
    true,
  );
});

test("safeWorkspaceData and backup zip roundtrip preserve Profile.md and auto-migrate legacy profiles", async () => {
  const migratedWs = safeWorkspaceData({
    profile: {
      name: "Satya",
      role: "Engineer",
      context: "Working on DayDesk",
      goals: "Ship cleanly",
      timezone: "Asia/Kolkata",
      onboarded: true,
    },
  });
  assert.match(migratedWs.profile.profile_md, /- Role: Engineer/);
  assert.match(migratedWs.profile.profile_md, /- Ship cleanly/);

  // Explicit empty profile_md is respected (no re-migration after user clears it)
  const clearedWs = safeWorkspaceData({
    profile: {
      name: "Satya",
      role: "Engineer",
      profile_md: "",
      timezone: "Asia/Kolkata",
      onboarded: true,
    },
  });
  assert.equal(clearedWs.profile.profile_md, "");

  // Backup zip with Profile.md entry hydrates profile_md
  const zipBytes = buildZip([
    {
      name: "workspace.json",
      content: JSON.stringify({
        profile: { name: "Satya", timezone: "Asia/Kolkata", profile_md: "" },
        memories: [],
      }),
    },
    {
      name: "Profile.md",
      content: "## About Me\n- Restored from zip",
    },
  ]);
  const restored = await readBackupZip(zipBytes);
  assert.equal(restored.profile.profile_md, "## About Me\n- Restored from zip");
});
