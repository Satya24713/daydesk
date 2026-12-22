"use client";
import { useEffect, useRef, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useSheetDrag } from "@/lib/use-sheet-drag";
// Amicro FadeUp pattern, shortened and made reduced-motion aware.
export function Reveal({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`reveal-enter ${className}`}>{children}</div>;
}
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide = false,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const opener = useRef<HTMLElement | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      backdropRef.current = null;
      return;
    }
    const raf = requestAnimationFrame(() => {
      backdropRef.current = document.querySelector<HTMLElement>(
        '[data-slot="dialog-overlay"]',
      );
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  const { handleProps } = useSheetDrag({
    onClose: () => onOpenChange(false),
    sheetRef,
    backdropRef,
    scrollRef: sheetRef,
    active: open,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={sheetRef}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement as HTMLElement;
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          opener.current?.focus();
        }}
        className={`product-dialog ${wide ? "wide-dialog" : ""}`}
      >
        <div
          {...handleProps}
          className="-mt-3 mb-1 flex justify-center py-2 sm:hidden"
          aria-hidden="true"
        >
          <span className="h-1 w-9 rounded-full bg-[#dce0e7]" />
        </div>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function Empty({
  icon,
  heading,
  children,
  action,
}: {
  icon: ReactNode;
  heading: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">{icon}</span>
      <h3>{heading}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}
