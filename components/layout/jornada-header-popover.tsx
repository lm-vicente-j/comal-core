"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type JornadaTone = "emerald" | "amber" | "red";

interface JornadaHeaderPopoverProps {
  tone: JornadaTone;
  trigger: ReactNode;
  triggerAriaLabel?: string;
  panelAriaLabel?: string;
  children: ReactNode;
}

const TONE_CLASSES: Record<JornadaTone, string> = {
  emerald:
    "border-emerald-200/90 bg-emerald-50/90 text-emerald-900 hover:bg-emerald-100/80 focus-visible:outline-emerald-600",
  amber:
    "border-amber-200/90 bg-amber-50/90 text-amber-900 hover:bg-amber-100/80 focus-visible:outline-amber-600",
  red: "border-red-200/90 bg-red-50/90 text-red-800 hover:bg-red-100/80 focus-visible:outline-red-600",
};

/**
 * Compact header pill with an inline-rendered popover panel for desktop Jornada status.
 * Uses `hidden={!open}` instead of a portal so SSR assertions and focus behavior remain predictable.
 */
export function JornadaHeaderPopover({
  tone,
  trigger,
  triggerAriaLabel,
  panelAriaLabel,
  children,
}: JornadaHeaderPopoverProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const handlePanelClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("a")) {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="dialog"
        aria-label={triggerAriaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "inline-flex h-10 max-w-full cursor-pointer items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2",
          TONE_CLASSES[tone]
        )}
      >
        {trigger}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 opacity-70 transition-transform duration-150",
            open && "rotate-180"
          )}
        />
      </button>

      <div
        id={panelId}
        role="dialog"
        aria-label={panelAriaLabel ?? "Resumen de jornada"}
        hidden={!open}
        onClick={handlePanelClick}
        className="absolute right-0 top-full z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-gray-200 bg-white p-4 text-left text-gray-900 shadow-xl animate-in fade-in-0 zoom-in-95 duration-150"
      >
        {children}
      </div>
    </div>
  );
}
