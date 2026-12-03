import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/ui/button";
import type { TerminalHandle } from "./create-terminal";

export function SearchBar({
  handle,
  onClose,
}: {
  handle: TerminalHandle;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    return () => {
      handle.search.clearDecorations();
    };
  }, [handle]);

  const find = (forward: boolean) => {
    if (query === "") return;
    if (forward) handle.search.findNext(query);
    else handle.search.findPrevious(query);
  };
  const close = () => {
    onClose();
    handle.term.focus();
  };

  return (
    <div className="absolute top-3 right-4 z-20 flex animate-in items-center gap-1 rounded-lg border bg-popover p-1 shadow-lg fade-in-0 slide-in-from-top-1">
      <input
        ref={input}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") find(!e.shiftKey);
          if (e.key === "Escape") close();
        }}
        placeholder="Find in terminal"
        aria-label="Find in terminal"
        className="h-8 w-48 bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground"
      />
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        aria-label="Previous match"
        onClick={() => find(false)}
      >
        <ChevronUpIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        aria-label="Next match"
        onClick={() => find(true)}
      >
        <ChevronDownIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        aria-label="Close search"
        onClick={close}
      >
        <XIcon />
      </Button>
    </div>
  );
}
