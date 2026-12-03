import { copyFailed } from "./clipboard";
import { ClipboardAddon } from "@xterm/addon-clipboard";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";

export const TERMINAL_FONT = '"JetBrains Mono", ui-monospace, monospace';
export type TerminalThemeName = "dark" | "light";

export const TERMINAL_BACKGROUND: Record<TerminalThemeName, string> = {
  dark: "#0b0b0f",
  light: "#fafafa",
};

const darkTheme: ITheme = {
  background: TERMINAL_BACKGROUND.dark,
  foreground: "#e4e4e7",
  cursor: "#e4e4e7",
  cursorAccent: TERMINAL_BACKGROUND.dark,
  selectionBackground: "#3f3f46",
  black: "#18181b",
  red: "#f87171",
  green: "#4ade80",
  yellow: "#facc15",
  blue: "#60a5fa",
  magenta: "#c084fc",
  cyan: "#22d3ee",
  white: "#e4e4e7",
  brightBlack: "#52525b",
  brightRed: "#fca5a5",
  brightGreen: "#86efac",
  brightYellow: "#fde047",
  brightBlue: "#93c5fd",
  brightMagenta: "#d8b4fe",
  brightCyan: "#67e8f9",
  brightWhite: "#fafafa",
};

const lightTheme: ITheme = {
  background: TERMINAL_BACKGROUND.light,
  foreground: "#27272a",
  cursor: "#27272a",
  cursorAccent: TERMINAL_BACKGROUND.light,
  selectionBackground: "#d4d4d8",
  black: "#27272a",
  red: "#dc2626",
  green: "#16a34a",
  yellow: "#a16207",
  blue: "#2563eb",
  magenta: "#9333ea",
  cyan: "#0891b2",
  white: "#e4e4e7",
  brightBlack: "#71717a",
  brightRed: "#ef4444",
  brightGreen: "#22c55e",
  brightYellow: "#ca8a04",
  brightBlue: "#3b82f6",
  brightMagenta: "#a855f7",
  brightCyan: "#06b6d4",
  brightWhite: "#18181b",
};

export const TERMINAL_THEMES: Record<TerminalThemeName, ITheme> = {
  dark: darkTheme,
  light: lightTheme,
};

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Cmd/Ctrl+C copies when text is selected (otherwise Ctrl+C reaches the
 * program); Cmd+V, Ctrl+V on other platforms, and Ctrl+Shift+V paste.
 * Returning false hands the key to the browser instead of the terminal.
 */
export function handleClipboardKeys(
  term: Pick<Terminal, "hasSelection" | "getSelection" | "clearSelection">,
  event: KeyboardEvent,
  /** macOS Cmd+C with no browser selection: copy what tmux (or the agent) last copied. */
  copyFallback?: () => void,
): boolean {
  if (event.type !== "keydown") return true;
  const key = event.key.toLowerCase();
  const modifier = IS_MAC ? event.metaKey : event.ctrlKey;

  if (key === "c" && modifier && term.hasSelection()) {
    void navigator.clipboard.writeText(term.getSelection()).catch(copyFailed);
    term.clearSelection();
    event.preventDefault();
    return false;
  }
  // Only on macOS: elsewhere Ctrl+C without a selection must stay an interrupt.
  if (key === "c" && IS_MAC && event.metaKey && copyFallback) {
    copyFallback();
    event.preventDefault();
    return false;
  }
  if (key === "v" && (modifier || (event.ctrlKey && event.shiftKey))) {
    // The browser's paste event delivers the text, with bracketed paste.
    return false;
  }
  return true;
}

export interface TerminalHandle {
  term: Terminal;
  search: SearchAddon;
  fit(): void;
  setTheme(name: TerminalThemeName): void;
  dispose(): void;
}

export interface TerminalOptions {
  theme: TerminalThemeName;
  /** Cmd/Ctrl+F: open the search bar instead of sending ^F. */
  onSearchShortcut: () => void;
  /** Copy tmux's last copied text (see handleClipboardKeys). */
  onCopyFallback: () => void;
}

export function createTerminal(
  element: HTMLElement,
  options: TerminalOptions,
): TerminalHandle {
  const term = new Terminal({
    fontFamily: TERMINAL_FONT,
    fontSize: 14,
    lineHeight: 1.2,
    cursorBlink: true,
    // Option acts as Meta (e.g. Option+Enter for a newline in agent TUIs).
    macOptionIsMeta: true,
    // With tmux mouse mode on, Option-drag still makes a native selection.
    macOptionClickForcesSelection: true,
    allowProposedApi: true,
    theme: TERMINAL_THEMES[options.theme],
  });

  const fitAddon = new FitAddon();
  term.loadAddon(fitAddon);
  term.loadAddon(new WebLinksAddon());
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = "11";
  // OSC 52: tmux copy-mode selections land in the browser clipboard.
  term.loadAddon(new ClipboardAddon());
  const search = new SearchAddon();
  term.loadAddon(search);
  term.attachCustomKeyEventHandler((event) => {
    const modifier = IS_MAC ? event.metaKey : event.ctrlKey;
    if (
      event.type === "keydown" &&
      modifier &&
      event.key.toLowerCase() === "f"
    ) {
      event.preventDefault();
      options.onSearchShortcut();
      return false;
    }
    return handleClipboardKeys(term, event, options.onCopyFallback);
  });
  term.open(element);

  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => {
      webgl.dispose();
    });
    term.loadAddon(webgl);
  } catch {
    // WebGL unavailable: xterm falls back to its DOM renderer.
  }

  const fit = () => {
    if (element.clientWidth > 0 && element.clientHeight > 0) {
      fitAddon.fit();
    }
  };
  fit();

  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(fit);
  });
  observer.observe(element);

  return {
    term,
    search,
    fit,
    setTheme(name) {
      term.options.theme = TERMINAL_THEMES[name];
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      term.dispose();
    },
  };
}
