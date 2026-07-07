import { cn } from "@/lib/utils";

export function EmptyState({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 py-10 text-center text-sm text-muted-foreground",
        className
      )}
    >
      {children}
    </div>
  );
}
