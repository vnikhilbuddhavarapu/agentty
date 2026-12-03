import { Dialog } from "radix-ui";
import { Outlet } from "react-router";
import { CommandPalette } from "./CommandPalette";
import { useShell } from "./shell";
import { Sidebar, SidebarNav } from "./Sidebar";

/** Signed-in layout: sidebar (drawer on phones) + routed content + ⌘K. */
export function AppShell() {
  const { drawerOpen, setDrawerOpen } = useShell();
  return (
    <div className="flex min-h-0 flex-1">
      <Sidebar />
      <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 md:hidden" />
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed inset-y-0 left-0 z-50 flex w-64 animate-in flex-col border-r bg-background shadow-xl slide-in-from-left md:hidden"
          >
            <Dialog.Title className="sr-only">Navigation</Dialog.Title>
            <SidebarNav collapsed={false} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div
        data-scroll-root
        className="flex min-w-0 flex-1 flex-col overflow-y-auto"
      >
        <Outlet />
      </div>
      <CommandPalette />
    </div>
  );
}
