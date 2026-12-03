import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface ShellState {
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  /** Phone-width drawer. */
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  detailsOpen: boolean;
  toggleDetails: () => void;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
}

const ShellContext = createContext<ShellState | null>(null);

/** A boolean preference remembered across reloads. */
function usePersistentFlag(key: string, initial: boolean) {
  const [value, setValue] = useState(() => {
    const stored = localStorage.getItem(key);
    return stored === null ? initial : stored === "1";
  });
  useEffect(() => {
    localStorage.setItem(key, value ? "1" : "0");
  }, [key, value]);
  return [value, setValue] as const;
}

export function ShellProvider({ children }: { children: ReactNode }) {
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistentFlag(
    "agentty.sidebarCollapsed",
    false,
  );
  const [detailsOpen, setDetailsOpen] = usePersistentFlag(
    "agentty.detailsOpen",
    true,
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // ⌘K / Ctrl+K anywhere, including over the terminal (it lets the key through).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKey, { capture: true });
    };
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((c) => !c);
  }, [setSidebarCollapsed]);
  const toggleDetails = useCallback(() => {
    setDetailsOpen((d) => !d);
  }, [setDetailsOpen]);

  const value = useMemo(
    () => ({
      sidebarCollapsed,
      toggleSidebar,
      drawerOpen,
      setDrawerOpen,
      detailsOpen,
      toggleDetails,
      paletteOpen,
      setPaletteOpen,
    }),
    [
      sidebarCollapsed,
      toggleSidebar,
      drawerOpen,
      detailsOpen,
      toggleDetails,
      paletteOpen,
    ],
  );
  return <ShellContext value={value}>{children}</ShellContext>;
}

export function useShell(): ShellState {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("useShell must be used inside <ShellProvider>");
  return shell;
}
