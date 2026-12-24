"use client";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import type { Task } from "@/lib/types";
export function Reminders({
  tasks,
  onOpen,
}: {
  tasks: Task[];
  onOpen: (task: Task) => void;
}) {
  const seen = useRef(new Map<string, number>());
  const tasksRef = useRef(tasks);
  const onOpenRef = useRef(onOpen);
  useEffect(() => {
    tasksRef.current = tasks;
    onOpenRef.current = onOpen;
  }, [tasks, onOpen]);

  useEffect(() => {
    const check = () => {
      const now = Date.now();
      for (const [k, ts] of seen.current.entries()) {
        if (now - ts > 180000) seen.current.delete(k);
      }
      for (const task of tasksRef.current) {
        if (task.done || !task.due_at) continue;
        const age = now - Date.parse(task.due_at);
        const key = `${task.id}:${task.due_at}`;
        if (age >= 0 && age < 120000 && !seen.current.has(key)) {
          seen.current.set(key, now);
          toast("A gentle reminder", {
            description: task.title,
            duration: 15000,
            action: { label: "Open task", onClick: () => onOpenRef.current(task) },
          });
        }
      }
    };
    check();
    const timer = setInterval(check, 30000);
    return () => clearInterval(timer);
  }, []);
  return null;
}
