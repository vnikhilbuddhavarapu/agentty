import type { Me } from "@shared/api";
import {
  MenuIcon,
  MoonIcon,
  SearchIcon,
  SquareTerminalIcon,
  SunIcon,
} from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/ui/button";
import { useShell } from "./shell";
import { useTheme } from "./theme";
import { UserMenu } from "./UserMenu";

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

export function Header({ me }: { me: Me | undefined }) {
  const { theme, toggleTheme } = useTheme();
  const { setPaletteOpen, setDrawerOpen } = useShell();

  return (
    <header className="sticky top-0 z-40 h-14 shrink-0 border-b bg-background/80 backdrop-blur-md">
      <div className="flex h-full items-center gap-3 px-3 sm:px-4">
        {me && (
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label="Open navigation"
            onClick={() => {
              setDrawerOpen(true);
            }}
          >
            <MenuIcon />
          </Button>
        )}
        <Link to="/" className="flex items-center gap-2.5 rounded-md">
          <span className="flex size-8 items-center justify-center rounded-lg bg-foreground text-background shadow-sm">
            <SquareTerminalIcon className="size-4.5" aria-hidden />
          </span>
          <span className="font-semibold tracking-tight">agentty</span>
        </Link>

        {me && (
          <button
            type="button"
            onClick={() => {
              setPaletteOpen(true);
            }}
            className="ml-auto flex h-9 w-full max-w-72 items-center gap-2 rounded-md border bg-muted/40 px-3 text-sm text-muted-foreground transition-colors hover:bg-muted sm:ml-6"
          >
            <SearchIcon className="size-4" />
            <span className="hidden sm:inline">Search or run a command…</span>
            <kbd className="ml-auto hidden rounded border bg-background px-1.5 font-mono text-[11px] sm:inline">
              {IS_MAC ? "⌘K" : "Ctrl K"}
            </kbd>
          </button>
        )}

        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            aria-label={
              theme === "dark"
                ? "Switch to light theme"
                : "Switch to dark theme"
            }
          >
            {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          </Button>
          {me && <UserMenu me={me} />}
        </div>
      </div>
    </header>
  );
}
