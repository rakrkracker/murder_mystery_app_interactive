"use client";

import { useEffect } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

type ThemeMode = "light" | "dark" | "system";

const STORAGE_KEY = "parlour-theme";
const CYCLE: Record<ThemeMode, ThemeMode> = {
  light: "dark",
  dark: "system",
  system: "light",
};

function currentMode(): ThemeMode {
  const mode = document.documentElement.getAttribute("data-theme-mode");
  return mode === "light" || mode === "dark" ? mode : "system";
}

function applyMode(mode: ThemeMode) {
  const dark =
    mode === "dark" ||
    (mode === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.setAttribute("data-theme-mode", mode);
}

/**
 * Cycles light → dark → system. The current mode lives on <html> as the
 * `dark` class + `data-theme-mode` attribute (set pre-paint by the layout's
 * inline script), so this component holds no state and cannot mismatch on
 * hydration — icon visibility is pure CSS via the theme-* variants.
 */
export function ThemeToggle() {
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onMediaChange = () => {
      if (currentMode() === "system") applyMode("system");
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) applyMode(readStored());
    };
    media.addEventListener("change", onMediaChange);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", onMediaChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => {
        const next = CYCLE[currentMode()];
        try {
          localStorage.setItem(STORAGE_KEY, next);
        } catch {
          // Private browsing: theme still applies for this page.
        }
        applyMode(next);
      }}
      aria-label="Switch theme (cycles light, dark, system)"
    >
      <Sun className="hidden theme-light:block" />
      <Moon className="hidden theme-dark:block" />
      <Monitor className="hidden theme-system:block" />
    </Button>
  );
}

function readStored(): ThemeMode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}
