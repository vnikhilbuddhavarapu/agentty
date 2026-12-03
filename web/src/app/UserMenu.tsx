import type { Me } from "@shared/api";
import { LogOutIcon, SquareIcon } from "lucide-react";
import { useState } from "react";
import { STOP_WARNING } from "@/features/agents/AgentCard";
import { useStopSandboxes } from "@/lib/queries";
import { Badge } from "@/ui/badge";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/ui/dropdown-menu";

/** Access ends the session for this application and shows its logout page. */
const ACCESS_LOGOUT_URL = "/cdn-cgi/access/logout";

export function UserMenu({ me }: { me: Me }) {
  const initial = (me.name ?? me.email).charAt(0).toUpperCase();
  const stop = useStopSandboxes();
  // The confirm dialog lives outside the menu so it survives the menu closing.
  const [confirmStopAll, setConfirmStopAll] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className="flex items-center gap-2.5 rounded-full py-1 pr-1 pl-2 transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          aria-label={`Account menu for ${me.email}`}
        >
          <span className="hidden text-sm text-muted-foreground sm:inline">
            {me.email}
          </span>
          {me.authSource === "dev" && <Badge>Dev</Badge>}
          <span className="flex size-8 items-center justify-center rounded-full bg-accent text-sm font-medium">
            {initial}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>{me.email}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              setConfirmStopAll(true);
            }}
          >
            <SquareIcon />
            Stop all sandboxes
          </DropdownMenuItem>
          {me.authSource === "access" ? (
            <DropdownMenuItem asChild>
              <a href={ACCESS_LOGOUT_URL}>
                <LogOutIcon />
                Sign out
              </a>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem disabled>
              <LogOutIcon />
              Sign out (not available with the dev identity)
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {confirmStopAll && (
        <ConfirmDialog
          defaultOpen
          onOpenChange={setConfirmStopAll}
          title="Stop all your sandboxes?"
          description={STOP_WARNING}
          confirmLabel="Stop all"
          destructive
          onConfirm={() => {
            stop.mutate(undefined);
          }}
        />
      )}
    </>
  );
}
