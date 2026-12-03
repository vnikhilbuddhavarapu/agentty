import { toast } from "sonner";

/**
 * Copies text that is fetched asynchronously. Passing a promise to
 * ClipboardItem keeps the user's click/keypress as the permission, which
 * Safari requires; other browsers fall back to writeText after the fetch.
 */
export async function copyAsync(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && "write" in navigator.clipboard) {
    const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
    await navigator.clipboard.write([
      new ClipboardItem({ "text/plain": blob }),
    ]);
    return;
  }
  await navigator.clipboard.writeText(await text);
}

/** Clipboard access can be refused (permissions, unfocused tab): say so. */
export function copyFailed(error: unknown): void {
  toast.error("Couldn't copy", {
    description:
      error instanceof Error && error.message
        ? error.message
        : "The browser refused clipboard access. Try Option-drag, then Cmd+C.",
  });
}
