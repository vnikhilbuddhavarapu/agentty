import { ContextMenu } from "radix-ui";
import { ClipboardPasteIcon, CopyIcon, SearchIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { copyAsync, copyFailed } from "./clipboard";
import {
  createTerminal,
  TERMINAL_BACKGROUND,
  TERMINAL_FONT,
  type TerminalHandle,
  type TerminalThemeName,
} from "./create-terminal";

const MENU_ITEM =
  "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:text-muted-foreground";

export function TerminalView({
  onReady,
  onSearchShortcut,
  fetchClipboard,
  theme,
  className,
}: {
  onReady: (handle: TerminalHandle | null) => void;
  onSearchShortcut: () => void;
  /** What tmux last copied (selections made by tmux or by the agent's TUI). */
  fetchClipboard: () => Promise<string>;
  theme: TerminalThemeName;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const handleRef = useRef<TerminalHandle | null>(null);
  // Read through refs so the terminal is created once, not on every theme or callback change.
  const latest = useRef({ onSearchShortcut, theme, fetchClipboard });
  useEffect(() => {
    latest.current = { onSearchShortcut, theme, fetchClipboard };
  });

  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    let disposed = false;

    const open = async () => {
      // Measure cells with the bundled font, not a fallback.
      await document.fonts.load(`14px ${TERMINAL_FONT}`).catch(() => []);
      if (disposed) return;
      handleRef.current = createTerminal(element, {
        theme: latest.current.theme,
        onSearchShortcut: () => {
          latest.current.onSearchShortcut();
        },
        onCopyFallback: () => {
          void copyAsync(latest.current.fetchClipboard()).catch(copyFailed);
        },
      });
      onReady(handleRef.current);
    };
    void open();

    return () => {
      disposed = true;
      onReady(null);
      handleRef.current?.dispose();
      handleRef.current = null;
    };
  }, [onReady]);

  useEffect(() => {
    handleRef.current?.setTheme(theme);
  }, [theme]);

  // Browser selection (e.g. Option-drag) first; otherwise what tmux or the agent copied.
  const copy = () => {
    const term = handleRef.current?.term;
    const text = term?.hasSelection()
      ? Promise.resolve(term.getSelection())
      : latest.current.fetchClipboard();
    void copyAsync(text).catch(copyFailed);
  };
  const paste = async () => {
    const text = await navigator.clipboard.readText().catch(() => "");
    if (text) handleRef.current?.term.paste(text);
  };

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          ref={ref}
          className={cn("size-full", className)}
          style={{ backgroundColor: TERMINAL_BACKGROUND[theme] }}
        />
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="z-50 min-w-44 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg">
          <ContextMenu.Item className={MENU_ITEM} onSelect={copy}>
            <CopyIcon /> Copy
          </ContextMenu.Item>
          <ContextMenu.Item
            className={MENU_ITEM}
            onSelect={() => {
              void paste();
            }}
          >
            <ClipboardPasteIcon /> Paste
          </ContextMenu.Item>
          <ContextMenu.Item className={MENU_ITEM} onSelect={onSearchShortcut}>
            <SearchIcon /> Find…
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
