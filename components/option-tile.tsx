"use client";

import { cn } from "@/lib/utils";

type OptionTileProps = {
  selected: boolean;
  onSelect: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  tone?: "primary" | "destructive";
  className?: string;
};

export function OptionTile({
  selected,
  onSelect,
  title,
  description,
  tone = "primary",
  className,
}: OptionTileProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "rounded-lg border p-3 text-left transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        selected
          ? tone === "destructive"
            ? "border-destructive bg-destructive/10"
            : "border-primary bg-primary/10"
          : "border-border hover:border-primary/50",
        className
      )}
    >
      <div className="text-sm font-medium">{title}</div>
      {description ? (
        <div className="mt-1 text-sm text-muted-foreground">{description}</div>
      ) : null}
    </button>
  );
}
