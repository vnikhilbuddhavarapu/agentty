import { LockKeyholeIcon, TriangleAlertIcon } from "lucide-react";
import { ApiError } from "@/lib/api";
import { useMe } from "@/lib/queries";
import { Button } from "@/ui/button";
import { AppShell } from "./AppShell";
import { Header } from "./Header";
import { StatusScreen } from "./StatusScreen";

export function RootLayout() {
  const me = useMe();

  return (
    <div className="flex h-dvh flex-col">
      <Header me={me.data} />
      {me.isPending ? null : me.isError ? (
        me.error instanceof ApiError && me.error.status === 401 ? (
          <StatusScreen icon={<LockKeyholeIcon />} title="You're not signed in">
            Open this app through Cloudflare Access to sign in.
          </StatusScreen>
        ) : (
          <StatusScreen
            icon={<TriangleAlertIcon />}
            title="Something went wrong"
          >
            <p>{me.error.message}</p>
            <Button
              className="mt-4"
              variant="outline"
              onClick={() => void me.refetch()}
            >
              Try again
            </Button>
          </StatusScreen>
        )
      ) : (
        <AppShell />
      )}
    </div>
  );
}
