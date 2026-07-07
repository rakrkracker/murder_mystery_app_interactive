import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/80 backdrop-blur">
      <div className="mx-auto flex h-12 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          className="rounded-md font-serif text-lg font-semibold text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Parlour
        </Link>
        <nav className="flex items-center gap-1">
          <Button asChild variant="ghost" size="sm">
            <Link href="/cases">Case library</Link>
          </Button>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
