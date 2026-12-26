import type { Task } from "./types";

export const priorityRank = (priority: Task["priority"]) =>
  ({ high: 0, normal: 1, low: 2 })[priority];
export const priorityLabel = (priority: Task["priority"]) =>
  ({ high: "Urgent", normal: "Medium", low: "Low" })[priority];

export function taskVisibleOnView(
  view: string,
  dueDay: string,
  done: boolean,
  today: string,
  selectedDay = "",
) {
  if (view === "today")
    return dueDay === today || (!!dueDay && dueDay < today && !done);
  if (view === "upcoming")
    return selectedDay
      ? dueDay === selectedDay
      : !done && (!dueDay || dueDay >= today);
  return false;
}

// The same tag keeps its color across views, reloads and devices.
function tagHue(tag: string) {
  let hash = 0;
  for (const char of tag.trim().toLowerCase())
    hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return hash % 360;
}

export type TagColorVars = {
  "--tag-hue": string;
  "--tag-color": string;
  "--tag-bg": string;
  "--tag-border": string;
};

const tagPaletteCache = new Map<string, Map<string, TagColorVars>>();

export function computeAllTagColors(allTags: string[]): Map<string, TagColorVars> {
  const uniqueSorted = [...new Set(allTags)].sort();
  const cacheKey = uniqueSorted.join("\0");
  const cached = tagPaletteCache.get(cacheKey);
  if (cached) return cached;

  const palette = new Map<string, TagColorVars>();
  const used: number[] = [];
  const minimumGap = Math.min(32, 240 / Math.max(1, uniqueSorted.length));
  // Spread nearby hashes apart so tags such as "college" and "study" can be
  // distinguished at a glance. Single sorted pass: O(K log K + K^2).
  for (const name of uniqueSorted) {
    let candidate = tagHue(name);
    for (let attempt = 0; attempt < 360; attempt++) {
      let ok = true;
      for (let i = 0; i < used.length; i++) {
        const diff = Math.abs(used[i] - candidate);
        if (Math.min(diff, 360 - diff) < minimumGap) {
          ok = false;
          break;
        }
      }
      if (ok) break;
      candidate = (candidate + 137) % 360;
    }
    used.push(candidate);
    // Yellow/lime/green hues have higher relative luminance in HSL and need
    // lower lightness to maintain >= 4.5:1 contrast on pale tinted backgrounds.
    const needsDarker = candidate >= 35 && candidate <= 175;
    const lightness = needsDarker ? 26 : 33;
    palette.set(name, {
      "--tag-hue": String(candidate),
      "--tag-color": `hsl(${candidate} 60% ${lightness}%)`,
      "--tag-bg": `hsl(${candidate} 70% 96%)`,
      "--tag-border": `hsl(${candidate} 52% 86%)`,
    });
  }
  if (tagPaletteCache.size >= 64) tagPaletteCache.clear();
  tagPaletteCache.set(cacheKey, palette);
  return palette;
}

export function tagColors(tag: string, allTags: string[] = [tag]): TagColorVars {
  const list = allTags.includes(tag) ? allTags : [...allTags, tag];
  const palette = computeAllTagColors(list);
  const hue = tagHue(tag);
  const lightness = hue >= 35 && hue <= 175 ? 26 : 33;
  return (
    palette.get(tag) ?? {
      "--tag-hue": String(hue),
      "--tag-color": `hsl(${hue} 60% ${lightness}%)`,
      "--tag-bg": `hsl(${hue} 70% 96%)`,
      "--tag-border": `hsl(${hue} 52% 86%)`,
    }
  );
}
