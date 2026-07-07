import { cn } from "@/lib/utils";

const TONE_CLASS = {
  muted: "text-muted-foreground",
  primary: "text-primary",
  warning: "text-warning",
} as const;

type SectionLabelProps = {
  children: React.ReactNode;
  tone?: keyof typeof TONE_CLASS;
  as?: "h2" | "h3" | "div" | "span";
  className?: string;
};

/** Eyebrow heading — the only sanctioned 12px text in the app. */
export function SectionLabel({
  children,
  tone = "muted",
  as: Tag = "h3",
  className,
}: SectionLabelProps) {
  return (
    <Tag
      className={cn(
        "text-xs font-semibold tracking-wider uppercase",
        TONE_CLASS[tone],
        className
      )}
    >
      {children}
    </Tag>
  );
}
