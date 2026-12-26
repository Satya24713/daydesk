"use client";

import { createElement, useEffect, useMemo, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  AlarmClock,
  Apple,
  Award,
  Backpack,
  BedDouble,
  Bell,
  Bike,
  Bookmark,
  BookOpen,
  Brain,
  Briefcase,
  Calculator,
  Calendar,
  Camera,
  CheckCircle2,
  CigaretteOff,
  Clock,
  Cloud,
  Code2,
  Coffee,
  Coins,
  Compass,
  Cpu,
  CreditCard,
  CupSoda,
  Droplets,
  Dumbbell,
  Eye,
  Feather,
  FileText,
  Film,
  Flame,
  Flower2,
  Footprints,
  Gamepad2,
  Gift,
  GlassWater,
  GraduationCap,
  Guitar,
  Headphones,
  Heart,
  HeartPulse,
  Home,
  Hourglass,
  Lightbulb,
  ListChecks,
  Mail,
  MapPin,
  Medal,
  Mic,
  Milk,
  Moon,
  Mountain,
  Music,
  NotebookPen,
  Palette,
  PenTool,
  Percent,
  PhoneOff,
  PiggyBank,
  Pill,
  Plane,
  Repeat,
  Rocket,
  Salad,
  Scale,
  Search,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Smile,
  Sparkles,
  Sprout,
  Star,
  Stethoscope,
  Sun,
  Sunrise,
  Sunset,
  Target,
  Terminal,
  Timer,
  Trees,
  TrendingUp,
  Trophy,
  Umbrella,
  Users,
  Utensils,
  Wallet,
  Watch,
  Waves,
  Wind,
  Wine,
  X,
  Zap,
} from "lucide-react";
import type { Metric, MetricInput } from "@/lib/tracking";
import { useVisualViewport } from "@/lib/use-visual-viewport";

type IconDef = {
  id: string;
  label: string;
  category: string;
  keywords: string;
  component: ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
};

type EmojiDef = {
  emoji: string;
  label: string;
  category: string;
  keywords: string;
};

const ICON_CATEGORIES = [
  "Health & Body",
  "Fitness",
  "Study & Work",
  "Mind & Habits",
  "Food & Drink",
  "Sleep & Time",
  "Finance",
  "Lifestyle",
] as const;

const ICON_DEFS: IconDef[] = [
  // Health & Body
  { id: "droplets", label: "Water", category: "Health & Body", keywords: "water hydration drink ml liters", component: Droplets },
  { id: "glass-water", label: "Glass", category: "Health & Body", keywords: "water glass drink cup", component: GlassWater },
  { id: "scale", label: "Weight", category: "Health & Body", keywords: "weight body kg lb mass bmi", component: Scale },
  { id: "heart-pulse", label: "Pulse", category: "Health & Body", keywords: "heart rate cardio health bpm", component: HeartPulse },
  { id: "heart", label: "Heart", category: "Health & Body", keywords: "health love wellness care", component: Heart },
  { id: "pill", label: "Medicine", category: "Health & Body", keywords: "pill vitamin supplement meds", component: Pill },
  { id: "stethoscope", label: "Checkup", category: "Health & Body", keywords: "doctor medical health", component: Stethoscope },
  { id: "eye", label: "Eye care", category: "Health & Body", keywords: "vision screen rest blink", component: Eye },
  { id: "cigarette-off", label: "No smoke", category: "Health & Body", keywords: "quit smoking clean habit", component: CigaretteOff },
  { id: "shield-check", label: "Safety", category: "Health & Body", keywords: "health protect immune", component: ShieldCheck },

  // Fitness
  { id: "dumbbell", label: "Workout", category: "Fitness", keywords: "gym lift strength exercise weights", component: Dumbbell },
  { id: "flame", label: "Streak", category: "Fitness", keywords: "fire calories burn workout streak", component: Flame },
  { id: "footprints", label: "Steps", category: "Fitness", keywords: "walk steps run distance", component: Footprints },
  { id: "bike", label: "Cycling", category: "Fitness", keywords: "bike ride cardio outdoor", component: Bike },
  { id: "waves", label: "Swim", category: "Fitness", keywords: "swimming pool water cardio", component: Waves },
  { id: "mountain", label: "Hike", category: "Fitness", keywords: "hiking climb trek outdoor", component: Mountain },
  { id: "activity", label: "Activity", category: "Fitness", keywords: "energy exercise track vital", component: Activity },
  { id: "trophy", label: "Trophy", category: "Fitness", keywords: "win pr record goal achievement", component: Trophy },
  { id: "medal", label: "Medal", category: "Fitness", keywords: "prize achievement reward", component: Medal },
  { id: "award", label: "Award", category: "Fitness", keywords: "badge milestone win", component: Award },

  // Study & Work
  { id: "book-open", label: "Reading", category: "Study & Work", keywords: "read book pages study library", component: BookOpen },
  { id: "notebook-pen", label: "Journal", category: "Study & Work", keywords: "notes write diary study", component: NotebookPen },
  { id: "graduation-cap", label: "Study", category: "Study & Work", keywords: "college school exam class course", component: GraduationCap },
  { id: "code-2", label: "Coding", category: "Study & Work", keywords: "code dsa programming software dev", component: Code2 },
  { id: "terminal", label: "Terminal", category: "Study & Work", keywords: "cli linux dev build script", component: Terminal },
  { id: "cpu", label: "Tech", category: "Study & Work", keywords: "computer hardware ai focus", component: Cpu },
  { id: "calculator", label: "Math", category: "Study & Work", keywords: "numbers questions physics calculus", component: Calculator },
  { id: "briefcase", label: "Work", category: "Study & Work", keywords: "job career office business", component: Briefcase },
  { id: "file-text", label: "Writing", category: "Study & Work", keywords: "essay doc report article", component: FileText },
  { id: "pen-tool", label: "Design", category: "Study & Work", keywords: "draw sketch ui creative", component: PenTool },
  { id: "lightbulb", label: "Ideas", category: "Study & Work", keywords: "insight creative brainstorm", component: Lightbulb },
  { id: "brain", label: "Focus", category: "Study & Work", keywords: "mind learn deep work memory", component: Brain },
  { id: "list-checks", label: "Tasks", category: "Study & Work", keywords: "checklist todo complete", component: ListChecks },
  { id: "rocket", label: "Launch", category: "Study & Work", keywords: "project ship progress startup", component: Rocket },
  { id: "mail", label: "Inbox", category: "Study & Work", keywords: "email messages replies", component: Mail },

  // Mind & Habits
  { id: "smile", label: "Mood", category: "Mind & Habits", keywords: "happy mood feeling emotion", component: Smile },
  { id: "sparkles", label: "Magic", category: "Mind & Habits", keywords: "gratitude positivity shine", component: Sparkles },
  { id: "sprout", label: "Habit", category: "Mind & Habits", keywords: "growth daily plant routine", component: Sprout },
  { id: "flower-2", label: "Calm", category: "Mind & Habits", keywords: "meditate yoga peace zen", component: Flower2 },
  { id: "wind", label: "Breath", category: "Mind & Habits", keywords: "breathing mindfulness calm", component: Wind },
  { id: "check-circle-2", label: "Done", category: "Mind & Habits", keywords: "check complete daily yes no", component: CheckCircle2 },
  { id: "repeat", label: "Routine", category: "Mind & Habits", keywords: "habit cycle recurring daily", component: Repeat },
  { id: "target", label: "Goal", category: "Mind & Habits", keywords: "aim target milestone focus", component: Target },
  { id: "zap", label: "Energy", category: "Mind & Habits", keywords: "power boost productivity", component: Zap },
  { id: "star", label: "Star", category: "Mind & Habits", keywords: "favorite rating score highlight", component: Star },
  { id: "phone-off", label: "Detox", category: "Mind & Habits", keywords: "no phone screen detox unplug", component: PhoneOff },
  { id: "feather", label: "Light", category: "Mind & Habits", keywords: "journal write calm ease", component: Feather },

  // Food & Drink
  { id: "coffee", label: "Coffee", category: "Food & Drink", keywords: "espresso latte caffeine tea cup", component: Coffee },
  { id: "cup-soda", label: "Drink", category: "Food & Drink", keywords: "soda juice smoothie beverage", component: CupSoda },
  { id: "milk", label: "Protein", category: "Food & Drink", keywords: "shake milk dairy calcium", component: Milk },
  { id: "utensils", label: "Meals", category: "Food & Drink", keywords: "food eat diet nutrition", component: Utensils },
  { id: "apple", label: "Fruit", category: "Food & Drink", keywords: "healthy snack apple diet", component: Apple },
  { id: "salad", label: "Salad", category: "Food & Drink", keywords: "veggies greens clean eating", component: Salad },
  { id: "wine", label: "Alcohol", category: "Food & Drink", keywords: "drink wine beer limit", component: Wine },

  // Sleep & Time
  { id: "moon", label: "Sleep", category: "Sleep & Time", keywords: "night rest bedtime nap", component: Moon },
  { id: "bed-double", label: "Bed", category: "Sleep & Time", keywords: "sleep bed rest wake", component: BedDouble },
  { id: "sun", label: "Morning", category: "Sleep & Time", keywords: "daylight sun vitamin d wake", component: Sun },
  { id: "sunrise", label: "Wake up", category: "Sleep & Time", keywords: "morning early sunrise routine", component: Sunrise },
  { id: "sunset", label: "Wind down", category: "Sleep & Time", keywords: "evening sunset night routine", component: Sunset },
  { id: "clock", label: "Time", category: "Sleep & Time", keywords: "duration hours minutes log", component: Clock },
  { id: "timer", label: "Timer", category: "Sleep & Time", keywords: "pomodoro sprint countdown", component: Timer },
  { id: "hourglass", label: "Fast", category: "Sleep & Time", keywords: "fasting wait duration interval", component: Hourglass },
  { id: "alarm-clock", label: "Alarm", category: "Sleep & Time", keywords: "schedule wake reminder", component: AlarmClock },
  { id: "calendar", label: "Calendar", category: "Sleep & Time", keywords: "days schedule date plan", component: Calendar },
  { id: "watch", label: "Watch", category: "Sleep & Time", keywords: "screen time tracking", component: Watch },
  { id: "bell", label: "Reminder", category: "Sleep & Time", keywords: "alert notify habit", component: Bell },

  // Finance
  { id: "wallet", label: "Spending", category: "Finance", keywords: "money cash budget expense", component: Wallet },
  { id: "piggy-bank", label: "Savings", category: "Finance", keywords: "save bank reserve money", component: PiggyBank },
  { id: "coins", label: "Income", category: "Finance", keywords: "coins cash earn budget", component: Coins },
  { id: "credit-card", label: "Card", category: "Finance", keywords: "expense purchase pay bill", component: CreditCard },
  { id: "trending-up", label: "Invest", category: "Finance", keywords: "growth stocks net worth chart", component: TrendingUp },
  { id: "percent", label: "Rate", category: "Finance", keywords: "percentage ratio score", component: Percent },
  { id: "shopping-bag", label: "Shopping", category: "Finance", keywords: "buy groceries retail order", component: ShoppingBag },

  // Lifestyle
  { id: "home", label: "Home", category: "Lifestyle", keywords: "house chores clean room", component: Home },
  { id: "users", label: "Social", category: "Lifestyle", keywords: "friends family people call", component: Users },
  { id: "music", label: "Music", category: "Lifestyle", keywords: "listen song practice instrument", component: Music },
  { id: "guitar", label: "Guitar", category: "Lifestyle", keywords: "instrument practice music", component: Guitar },
  { id: "headphones", label: "Podcast", category: "Lifestyle", keywords: "audio listen focus music", component: Headphones },
  { id: "mic", label: "Voice", category: "Lifestyle", keywords: "speak record podcast talk", component: Mic },
  { id: "camera", label: "Photo", category: "Lifestyle", keywords: "picture journal memory", component: Camera },
  { id: "film", label: "Movies", category: "Lifestyle", keywords: "watch cinema video show", component: Film },
  { id: "gamepad-2", label: "Gaming", category: "Lifestyle", keywords: "game play hobby screen", component: Gamepad2 },
  { id: "palette", label: "Art", category: "Lifestyle", keywords: "paint creative hobby craft", component: Palette },
  { id: "plane", label: "Travel", category: "Lifestyle", keywords: "trip flight vacation", component: Plane },
  { id: "compass", label: "Explore", category: "Lifestyle", keywords: "adventure outdoors map", component: Compass },
  { id: "map-pin", label: "Place", category: "Lifestyle", keywords: "location visit commute", component: MapPin },
  { id: "backpack", label: "Gear", category: "Lifestyle", keywords: "bag campus travel carry", component: Backpack },
  { id: "trees", label: "Nature", category: "Lifestyle", keywords: "park walk outside forest", component: Trees },
  { id: "cloud", label: "Weather", category: "Lifestyle", keywords: "sky calm air cloud", component: Cloud },
  { id: "umbrella", label: "Rain", category: "Lifestyle", keywords: "weather protection umbrella", component: Umbrella },
  { id: "gift", label: "Treat", category: "Lifestyle", keywords: "reward celebrate kindness", component: Gift },
  { id: "bookmark", label: "Saved", category: "Lifestyle", keywords: "save mark queue list", component: Bookmark },
  { id: "smartphone", label: "Screen", category: "Lifestyle", keywords: "phone usage digital app", component: Smartphone },
];

const ICON_MAP = new Map(ICON_DEFS.map((item) => [item.id, item.component]));

const EMOJI_DEFS: EmojiDef[] = [
  // Health & Body
  { emoji: "💧", label: "Water", category: "Health & Body", keywords: "water drop hydration drink" },
  { emoji: "⚖️", label: "Weight", category: "Health & Body", keywords: "weight scale kg lb" },
  { emoji: "❤️", label: "Heart", category: "Health & Body", keywords: "health love heart care" },
  { emoji: "💊", label: "Medicine", category: "Health & Body", keywords: "pill vitamin supplement" },
  { emoji: "🩺", label: "Checkup", category: "Health & Body", keywords: "doctor health medical" },
  { emoji: "🦷", label: "Dental", category: "Health & Body", keywords: "brush floss teeth" },
  { emoji: "🧴", label: "Skincare", category: "Health & Body", keywords: "skin lotion routine" },
  { emoji: "🧘", label: "Meditate", category: "Health & Body", keywords: "yoga calm mindfulness" },

  // Fitness
  { emoji: "🏋️", label: "Workout", category: "Fitness", keywords: "gym weights lift strength" },
  { emoji: "🏃", label: "Run", category: "Fitness", keywords: "run jog sprint cardio" },
  { emoji: "🚶", label: "Walk", category: "Fitness", keywords: "steps walk stroll" },
  { emoji: "🚴", label: "Cycle", category: "Fitness", keywords: "bike cycling ride" },
  { emoji: "🏊", label: "Swim", category: "Fitness", keywords: "swim pool water" },
  { emoji: "🔥", label: "Streak", category: "Fitness", keywords: "fire streak calories burn" },
  { emoji: "⛰️", label: "Hike", category: "Fitness", keywords: "mountain climb outdoor" },
  { emoji: "🏆", label: "Trophy", category: "Fitness", keywords: "win pr goal record" },

  // Study & Work
  { emoji: "📚", label: "Books", category: "Study & Work", keywords: "read study books pages" },
  { emoji: "📖", label: "Reading", category: "Study & Work", keywords: "book chapter novel" },
  { emoji: "💻", label: "Coding", category: "Study & Work", keywords: "code laptop dev dsa" },
  { emoji: "✏️", label: "Questions", category: "Study & Work", keywords: "write pencil practice solve" },
  { emoji: "📝", label: "Notes", category: "Study & Work", keywords: "memo journal draft" },
  { emoji: "🎓", label: "Study", category: "Study & Work", keywords: "college school exam" },
  { emoji: "🧠", label: "Focus", category: "Study & Work", keywords: "brain deep work learn" },
  { emoji: "💼", label: "Work", category: "Study & Work", keywords: "job office career" },
  { emoji: "💡", label: "Idea", category: "Study & Work", keywords: "lightbulb creative insight" },
  { emoji: "🚀", label: "Launch", category: "Study & Work", keywords: "rocket ship project" },

  // Mind & Habits
  { emoji: "😊", label: "Mood", category: "Mind & Habits", keywords: "happy smile mood score" },
  { emoji: "🌱", label: "Habit", category: "Mind & Habits", keywords: "sprout grow routine daily" },
  { emoji: "✅", label: "Done", category: "Mind & Habits", keywords: "check complete yes" },
  { emoji: "🎯", label: "Goal", category: "Mind & Habits", keywords: "target aim focus" },
  { emoji: "⚡", label: "Energy", category: "Mind & Habits", keywords: "zap power boost" },
  { emoji: "✨", label: "Gratitude", category: "Mind & Habits", keywords: "sparkles shine positive" },
  { emoji: "📵", label: "Detox", category: "Mind & Habits", keywords: "no phone screen off" },
  { emoji: "⭐", label: "Star", category: "Mind & Habits", keywords: "favorite rating score" },

  // Food & Drink
  { emoji: "☕", label: "Coffee", category: "Food & Drink", keywords: "coffee espresso caffeine" },
  { emoji: "🍵", label: "Tea", category: "Food & Drink", keywords: "tea matcha green" },
  { emoji: "🥗", label: "Salad", category: "Food & Drink", keywords: "healthy food veggies" },
  { emoji: "🍎", label: "Fruit", category: "Food & Drink", keywords: "apple snack diet" },
  { emoji: "🍳", label: "Breakfast", category: "Food & Drink", keywords: "egg meal cook protein" },
  { emoji: "🥤", label: "Shake", category: "Food & Drink", keywords: "protein smoothie drink" },
  { emoji: "🍽️", label: "Meals", category: "Food & Drink", keywords: "eat lunch dinner diet" },
  { emoji: "🍺", label: "Alcohol", category: "Food & Drink", keywords: "beer wine drink limit" },

  // Sleep & Time
  { emoji: "🌙", label: "Sleep", category: "Sleep & Time", keywords: "moon night rest sleep" },
  { emoji: "🛏️", label: "Bed", category: "Sleep & Time", keywords: "bedtime rest nap" },
  { emoji: "🌅", label: "Morning", category: "Sleep & Time", keywords: "sunrise wake early" },
  { emoji: "⏱️", label: "Timer", category: "Sleep & Time", keywords: "duration clock time" },
  { emoji: "⏳", label: "Fast", category: "Sleep & Time", keywords: "hourglass fasting wait" },
  { emoji: "⏰", label: "Alarm", category: "Sleep & Time", keywords: "wake alarm schedule" },

  // Finance
  { emoji: "💰", label: "Savings", category: "Finance", keywords: "money bag save budget" },
  { emoji: "💸", label: "Spend", category: "Finance", keywords: "expense money out cash" },
  { emoji: "📈", label: "Invest", category: "Finance", keywords: "stocks chart growth" },
  { emoji: "💳", label: "Card", category: "Finance", keywords: "credit purchase bill" },
  { emoji: "🛒", label: "Groceries", category: "Finance", keywords: "shopping cart store" },

  // Lifestyle
  { emoji: "🎵", label: "Music", category: "Lifestyle", keywords: "song music practice" },
  { emoji: "🎸", label: "Guitar", category: "Lifestyle", keywords: "instrument play practice" },
  { emoji: "🎨", label: "Art", category: "Lifestyle", keywords: "paint draw creative" },
  { emoji: "📸", label: "Photo", category: "Lifestyle", keywords: "camera picture memory" },
  { emoji: "🎮", label: "Gaming", category: "Lifestyle", keywords: "game play hobby" },
  { emoji: "🏠", label: "Home", category: "Lifestyle", keywords: "house clean chores" },
  { emoji: "🌿", label: "Nature", category: "Lifestyle", keywords: "plant park outdoors" },
  { emoji: "✈️", label: "Travel", category: "Lifestyle", keywords: "plane trip flight" },
  { emoji: "📱", label: "Screen", category: "Lifestyle", keywords: "phone usage app" },
  { emoji: "🧹", label: "Chores", category: "Lifestyle", keywords: "clean tidy room" },
];

export function TrackerIcon({
  icon,
  metric,
  size = 15,
}: {
  icon?: string | null;
  metric: Pick<MetricInput | Metric, "title" | "unit" | "category" | "type" | "aggregation">;
  size?: number;
}) {
  const value = (icon || "").trim();
  if (value.startsWith("emoji:")) {
    const emoji = value.slice(6);
    if (emoji) {
      return (
        <span
          className="tk-emoji-glyph"
          style={{ fontSize: `${Math.round(size * 1.1)}px`, lineHeight: 1 }}
        >
          {emoji}
        </span>
      );
    }
  }
  if (value) {
    const Named = ICON_MAP.get(value);
    if (Named) return createElement(Named, { size });
  }
  const hint = `${metric.title} ${metric.unit} ${metric.category}`.toLowerCase();
  if (/water|hydrat|\bml\b/.test(hint)) return <Droplets size={size} />;
  if (/weight|\bkg\b|\blb\b/.test(hint)) return <Scale size={size} />;
  if (/sleep|rest|nap/.test(hint)) return <Moon size={size} />;
  if (/coffee|caffeine|espresso|tea/.test(hint)) return <Coffee size={size} />;
  if (/read|book|page/.test(hint)) return <BookOpen size={size} />;
  if (/dsa|code|program|algo/.test(hint)) return <Code2 size={size} />;
  if (/mood|feel|mind|stress/.test(hint) || metric.type === "score")
    return <Smile size={size} />;
  if (/workout|gym|fitness|run|exercise/.test(hint) || metric.aggregation === "streak")
    return <Flame size={size} />;
  if (metric.type === "duration" || metric.type === "time_interval")
    return <Clock size={size} />;
  return <Activity size={size} />;
}

function groupByIconCategory<T extends { category: string }>(
  items: T[],
  normalizedQuery: string,
  searchableText: (item: T) => string,
) {
  const matches = normalizedQuery
    ? items.filter((item) => searchableText(item).toLowerCase().includes(normalizedQuery))
    : items;
  return ICON_CATEGORIES.map((category) => ({
    category,
    items: matches.filter((m) => m.category === category),
  })).filter((g) => g.items.length > 0);
}

function PickerIconGroups({
  groups,
  value,
  onPick,
}: {
  groups: Array<{ category: string; items: IconDef[] }>;
  value: string;
  onPick: (token: string) => void;
}) {
  if (!groups.length) return <p className="ip-empty">No matching icons found.</p>;
  return (
    <>
      {groups.map((group) => (
        <div className="ip-group" key={group.category}>
          <div className="ip-group-label">{group.category}</div>
          <div className="ip-grid">
            {group.items.map((item) => {
              const Icon = item.component;
              const active = value === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`ip-item ${active ? "is-selected" : ""}`}
                  title={item.label}
                  aria-label={item.label}
                  aria-pressed={active}
                  onClick={() => onPick(item.id)}
                >
                  <Icon size={20} strokeWidth={1.9} />
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}

function PickerEmojiGroups({
  groups,
  value,
  onPick,
}: {
  groups: Array<{ category: string; items: EmojiDef[] }>;
  value: string;
  onPick: (token: string) => void;
}) {
  if (!groups.length) return <p className="ip-empty">No matching emoji found.</p>;
  return (
    <>
      {groups.map((group) => (
        <div className="ip-group" key={group.category}>
          <div className="ip-group-label">{group.category}</div>
          <div className="ip-grid">
            {group.items.map((item) => {
              const token = `emoji:${item.emoji}`;
              const active = value === token;
              return (
                <button
                  key={item.emoji}
                  type="button"
                  className={`ip-item ip-emoji-item ${active ? "is-selected" : ""}`}
                  title={item.label}
                  aria-label={item.label}
                  aria-pressed={active}
                  onClick={() => onPick(token)}
                >
                  <span aria-hidden="true">{item.emoji}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}

export function TrackerIconPicker({
  value,
  onSelect,
  onClose,
}: {
  value: string;
  onSelect: (icon: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"icons" | "emoji">(
    value.startsWith("emoji:") ? "emoji" : "icons",
  );
  const [query, setQuery] = useState("");
  const vp = useVisualViewport();
  const normalizedQuery = query.trim().toLowerCase();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const groupedIcons = useMemo(
    () =>
      groupByIconCategory(
        ICON_DEFS,
        normalizedQuery,
        (item) => `${item.label} ${item.id} ${item.category} ${item.keywords}`,
      ),
    [normalizedQuery],
  );

  const groupedEmojis = useMemo(
    () =>
      groupByIconCategory(
        EMOJI_DEFS,
        normalizedQuery,
        (item) => `${item.label} ${item.category} ${item.keywords}`,
      ),
    [normalizedQuery],
  );

  if (typeof document === "undefined") return null;

  const pickAndClose = (token: string) => {
    onSelect(token);
    onClose();
  };

  return createPortal(
    <div
      className="ip-backdrop"
      style={vp.style}
      data-kb-open={vp.keyboardOpen ? "true" : undefined}
      role="dialog"
      aria-modal="true"
      aria-label="Choose tracker icon"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ip-sheet">
        <div className="ip-header">
          <div className="ip-tabs" role="tablist" aria-label="Icon style">
            {(["icons", "emoji"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                className={`ip-tab ${tab === t ? "is-active" : ""}`}
                onClick={() => setTab(t)}
              >
                {t === "icons" ? "Icons" : "Emoji"}
              </button>
            ))}
          </div>
          <div className="ip-header-actions">
            {value && (
              <button
                type="button"
                className="ip-reset-btn"
                onClick={() => pickAndClose("")}
              >
                Auto
              </button>
            )}
            <button
              type="button"
              className="ip-close-btn"
              aria-label="Close icon picker"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="ip-search-wrap">
          <Search size={15} className="ip-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="ip-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              tab === "icons" ? "Search icons (e.g. water, gym)…" : "Search emoji…"
            }
            aria-label="Search icons"
          />
          {query && (
            <button
              type="button"
              className="ip-search-clear"
              aria-label="Clear search"
              onClick={() => setQuery("")}
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className="ip-body">
          {tab === "icons" ? (
            <PickerIconGroups groups={groupedIcons} value={value} onPick={pickAndClose} />
          ) : (
            <PickerEmojiGroups groups={groupedEmojis} value={value} onPick={pickAndClose} />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
