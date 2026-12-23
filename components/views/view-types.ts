import {
  Sun,
  CalendarDays,
  ChartNoAxesCombined,
  BookOpen,
} from "lucide-react";
import type { View } from "@/lib/workspace-helpers";

export type TagColorStyle = Record<string, string>;

export const WORKSPACE_NAV = [
  { id: "today" as View, label: "Today", icon: Sun },
  { id: "upcoming" as View, label: "Upcoming", icon: CalendarDays },
  { id: "tracker" as View, label: "Tracker", icon: ChartNoAxesCombined },
  { id: "journal" as View, label: "Journal", icon: BookOpen },
];
