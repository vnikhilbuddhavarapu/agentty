import { useState } from "react";
import { cn } from "@/lib/utils";
import type { TerminalHandle } from "./create-terminal";

/** VT sequences for keys phone keyboards don't have. */
const KEYS: { label: string; aria: string; data: string }[] = [
  { label: "esc", aria: "Escape", data: "\x1b" },
  { label: "tab", aria: "Tab", data: "\t" },
  { label: "←", aria: "Left arrow", data: "\x1b[D" },
  { label: "↓", aria: "Down arrow", data: "\x1b[B" },
  { label: "↑", aria: "Up arrow", data: "\x1b[A" },
  { label: "→", aria: "Right arrow", data: "\x1b[C" },
  { label: "|", aria: "Pipe", data: "|" },
  { label: "~", aria: "Tilde", data: "~" },
  { label: "/", aria: "Slash", data: "/" },
  { label: "-", aria: "Dash", data: "-" },
];

/** Ctrl+<letter> as the control character the terminal expects (Ctrl+C → \x03). */
export function ctrlChord(key: string): string | null {
  const c = key.toLowerCase();
  return c.length === 1 && c >= "a" && c <= "z"
    ? String.fromCodePoint(c.charCodeAt(0) - 96)
    : null;
}

/**
 * Touch devices only: extra keys above the on-screen keyboard. Ctrl is sticky:
 * tap it, then a letter on the keyboard.
 */
export function KeyBar({ handle }: { handle: TerminalHandle | null }) {
  const [ctrl, setCtrl] = useState(false);
  const send = (data: string) => {
    handle?.term.input(data, true);
    handle?.term.focus();
  };

  // Sticky Ctrl: the next typed letter is sent as a control character.
  const armCtrl = () => {
    const term = handle?.term;
    if (!term) return;
    setCtrl(true);
    term.focus();
    const textarea = term.textarea;
    const onKey = (event: KeyboardEvent) => {
      const chord = ctrlChord(event.key);
      if (chord) {
        event.preventDefault();
        event.stopPropagation();
        term.input(chord, true);
      }
      setCtrl(false);
      textarea?.removeEventListener("keydown", onKey, true);
    };
    textarea?.addEventListener("keydown", onKey, true);
  };

  return (
    <div
      role="toolbar"
      aria-label="Extra keys"
      className="flex shrink-0 gap-1 overflow-x-auto border-t bg-background px-2 py-1.5 [@media(pointer:fine)]:hidden"
    >
      <button
        type="button"
        aria-pressed={ctrl}
        onClick={armCtrl}
        className={cn(
          "min-w-11 rounded-md border px-2 py-1.5 font-mono text-sm",
          ctrl && "bg-foreground text-background",
        )}
      >
        ctrl
      </button>
      {KEYS.map((k) => (
        <button
          key={k.label}
          type="button"
          aria-label={k.aria}
          onClick={() => {
            send(k.data);
          }}
          className="min-w-11 rounded-md border px-2 py-1.5 font-mono text-sm active:bg-accent"
        >
          {k.label}
        </button>
      ))}
    </div>
  );
}
