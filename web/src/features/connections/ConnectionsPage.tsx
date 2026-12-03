import type { McpAuth, McpDetectResponse, McpServerView } from "@shared/mcp";
import {
  KeyRoundIcon,
  LoaderCircleIcon,
  PlugZapIcon,
  PlusIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { Dialog } from "radix-ui";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useMcp, useMcpActions } from "@/lib/queries";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { Segmented } from "@/ui/settings-controls";
import { Skeleton } from "@/ui/skeleton";

const FIELD =
  "h-9 w-full rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

function Modal({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl -translate-1/2 gap-4 overflow-y-auto rounded-xl border bg-popover p-6 text-popover-foreground shadow-xl"
        >
          <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

interface HeaderRow {
  name: string;
  value: string;
}

function AddServerDialog({
  isOwner,
  allowUserServers,
}: {
  isOwner: boolean;
  allowUserServers: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [auth, setAuth] = useState<McpAuth>("none");
  const [rows, setRows] = useState<HeaderRow[]>([
    { name: "Authorization", value: "" },
  ]);
  const [shared, setShared] = useState(isOwner && !allowUserServers);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [detected, setDetected] = useState<McpDetectResponse | null>(null);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [ownClient, setOwnClient] = useState(false);
  const { add } = useMcpActions();
  const detect = async () => {
    setDetecting(true);
    setDetectError(null);
    try {
      const result = await api.detectMcp(url);
      setDetected(result);
      setAuth(result.auth);
    } catch (error) {
      setDetectError(
        error instanceof Error ? error.message : "Couldn't reach the server",
      );
    } finally {
      setDetecting(false);
    }
  };
  const setRow = (index: number, patch: Partial<HeaderRow>) => {
    setRows((r) =>
      r.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  };

  const submit = () => {
    const headers = rows.filter((r) => r.name.trim() !== "");
    add.mutate(
      {
        server: {
          name,
          url,
          auth,
          headerNames:
            auth === "headers" ? headers.map((r) => r.name.trim()) : [],
          scope: shared ? "shared" : "user",
          ...(auth === "oauth" && clientId.trim()
            ? {
                oauthClient: {
                  clientId: clientId.trim(),
                  ...(clientSecret ? { clientSecret } : {}),
                },
              }
            : {}),
        },
        values: Object.fromEntries(
          headers
            .filter((r) => r.value !== "")
            .map((r) => [r.name.trim(), r.value]),
        ),
      },
      {
        onSuccess: () => {
          setOpen(false);
          setName("");
          setUrl("");
          setRows([{ name: "Authorization", value: "" }]);
        },
      },
    );
  };

  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        <PlusIcon /> Add server
      </Button>
      <Modal open={open} onOpenChange={setOpen} title="Add an MCP server">
        <div className="space-y-1.5 text-sm">
          <span id="mcp-name" className="font-medium">
            Name
          </span>
          <input
            aria-labelledby="mcp-name"
            className={FIELD}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
            placeholder="e.g. Cloudflare docs"
          />
        </div>
        <div className="space-y-1.5 text-sm">
          <span id="mcp-url" className="font-medium">
            URL
          </span>
          <input
            aria-labelledby="mcp-url"
            className={`${FIELD} font-mono`}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
            }}
            placeholder="https://mcp.example.com/mcp"
          />
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">
              Streamable HTTP endpoint, https only.
            </span>
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              disabled={!url || detecting}
              onClick={() => {
                void detect();
              }}
            >
              {detecting && <LoaderCircleIcon className="animate-spin" />}{" "}
              Detect auth
            </Button>
          </div>
          {detectError && (
            <p className="text-xs text-destructive">{detectError}</p>
          )}
          {detected && (
            <p className="text-xs text-muted-foreground">
              Detected:{" "}
              {detected.auth === "oauth"
                ? `OAuth 2.1 via ${detected.issuer ?? "its authorization server"}${detected.dynamicRegistration ? " (registers automatically)" : " (no automatic registration: enter a client ID)"}`
                : detected.auth === "headers"
                  ? "needs credentials (headers)"
                  : "public (no auth)"}
              .
            </p>
          )}
        </div>
        <Segmented
          label="Authentication"
          value={auth}
          options={[
            {
              value: "none",
              label: "None",
              hint: "Public server: no credentials.",
            },
            {
              value: "headers",
              label: "Headers",
              hint: "Header names are shared; each user keeps their own values.",
            },
            {
              value: "oauth",
              label: "OAuth 2.1",
              hint: "Each user signs in once in a new tab; agentty keeps and refreshes their token.",
            },
          ]}
          onChange={setAuth}
        />
        {auth === "oauth" && detected?.dynamicRegistration && !ownClient && (
          <p className="text-xs text-muted-foreground">
            agentty registers itself with this server automatically; nothing
            else to enter.{" "}
            <button
              type="button"
              className="underline underline-offset-2"
              onClick={() => {
                setOwnClient(true);
              }}
            >
              Use my own OAuth client
            </button>
          </p>
        )}
        {auth === "oauth" && (!detected?.dynamicRegistration || ownClient) && (
          <div className="space-y-2 text-sm">
            <span className="font-medium">
              {detected && !detected.dynamicRegistration
                ? "Client ID (required: this server can't register agentty automatically)"
                : "Your OAuth client (optional)"}
            </span>
            <div className="grid grid-cols-2 gap-2">
              <input
                aria-label="Client ID"
                className={`${FIELD} font-mono`}
                value={clientId}
                onChange={(e) => {
                  setClientId(e.target.value);
                }}
                placeholder="Client ID"
              />
              <input
                aria-label="Client secret"
                type="password"
                autoComplete="off"
                className={`${FIELD} font-mono`}
                value={clientSecret}
                onChange={(e) => {
                  setClientSecret(e.target.value);
                }}
                placeholder="Client secret (optional)"
              />
            </div>
            <span className="block text-xs text-muted-foreground">
              Redirect URL to allow:{" "}
              <code className="font-mono">{`${window.location.origin}/api/mcp/oauth/callback`}</code>
            </span>
          </div>
        )}
        {auth === "headers" && (
          <div className="space-y-2 text-sm">
            <span className="font-medium">Headers</span>
            {rows.map((row, index) => (
              // eslint-disable-next-line react/no-array-index-key -- rows have no stable id while typing
              <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                <input
                  aria-label={`Header ${index + 1} name`}
                  className={`${FIELD} font-mono`}
                  value={row.name}
                  onChange={(e) => {
                    setRow(index, { name: e.target.value });
                  }}
                  placeholder="X-API-Key"
                />
                <input
                  aria-label={`Header ${index + 1} value`}
                  type="password"
                  autoComplete="off"
                  className={`${FIELD} font-mono`}
                  value={row.value}
                  onChange={(e) => {
                    setRow(index, { value: e.target.value });
                  }}
                  placeholder={
                    row.name === "Authorization" ? "Bearer …" : "your value"
                  }
                />
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Remove header ${index + 1}`}
                  disabled={rows.length === 1}
                  onClick={() => {
                    setRows((r) => r.filter((_, i) => i !== index));
                  }}
                >
                  <Trash2Icon />
                </Button>
              </div>
            ))}
            {rows.length < 5 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setRows((r) => [...r, { name: "", value: "" }]);
                }}
              >
                <PlusIcon /> Add header
              </Button>
            )}
            <span className="block text-xs text-muted-foreground">
              Values are yours only and can't be read back. Other users enter
              their own.
            </span>
          </div>
        )}
        {isOwner && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-foreground"
              checked={shared}
              disabled={!allowUserServers}
              onChange={(e) => {
                setShared(e.target.checked);
              }}
            />
            Share with everyone (owner)
          </label>
        )}
        {add.isError && (
          <p className="text-sm text-destructive">{add.error.message}</p>
        )}
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setOpen(false);
            }}
          >
            Cancel
          </Button>
          <Button disabled={add.isPending || !name || !url} onClick={submit}>
            {add.isPending && <LoaderCircleIcon className="animate-spin" />} Add
          </Button>
        </div>
      </Modal>
    </>
  );
}

function CredentialsDialog({ server }: { server: McpServerView }) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const { setCredentials } = useMcpActions();
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setOpen(true);
        }}
      >
        <KeyRoundIcon />{" "}
        {server.ready ? "Update credentials" : "Add credentials"}
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title={`Credentials for ${server.name}`}
      >
        <p className="text-sm text-muted-foreground">
          Only for you. agentty adds these headers to your agents' requests to
          this server; they never enter a sandbox and can't be read back.
        </p>
        {server.headerNames.map((h) => (
          <div key={h} className="space-y-1.5 text-sm">
            <span id={`h-${h}`} className="font-mono font-medium">
              {h}
            </span>
            <input
              aria-labelledby={`h-${h}`}
              type="password"
              autoComplete="off"
              className={`${FIELD} font-mono`}
              placeholder={
                server.configured.includes(h)
                  ? "•••••••• (set; enter to replace)"
                  : h === "Authorization"
                    ? "Bearer …"
                    : "value"
              }
              value={values[h] ?? ""}
              onChange={(e) => {
                setValues((v) => ({ ...v, [h]: e.target.value }));
              }}
            />
          </div>
        ))}
        {setCredentials.isError && (
          <p className="text-sm text-destructive">
            {setCredentials.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setOpen(false);
            }}
          >
            Cancel
          </Button>
          <Button
            disabled={setCredentials.isPending}
            onClick={() => {
              setCredentials.mutate(
                { id: server.id, values },
                {
                  onSuccess: () => {
                    setOpen(false);
                    setValues({});
                  },
                },
              );
            }}
          >
            Save
          </Button>
        </div>
      </Modal>
    </>
  );
}

/** Sign-in opens in a new tab; the list refreshes when this tab regains focus. */
function OAuthButtons({ server }: { server: McpServerView }) {
  const { clearCredentials } = useMcpActions();
  const connect = () => {
    const url = `/api/mcp/${encodeURIComponent(server.id)}/oauth/start`;
    // Not "noopener": that makes window.open return null even when it worked,
    // which would hide a blocked pop-up. The opener is cut right after.
    const tab = window.open(url, "_blank");
    if (tab) {
      tab.opener = null;
      return;
    }
    toast.error("Your browser blocked the sign-in tab", {
      description: `Allow pop-ups for this site, or open the sign-in for ${server.name} here.`,
      action: {
        label: "Open sign-in",
        onClick: () => {
          window.open(url, "_blank");
        },
      },
    });
  };
  return server.ready ? (
    <>
      <Button size="sm" variant="outline" onClick={connect}>
        Reconnect
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          clearCredentials.mutate(server.id);
        }}
      >
        Disconnect
      </Button>
    </>
  ) : (
    <Button size="sm" onClick={connect}>
      <KeyRoundIcon /> Connect
    </Button>
  );
}

export function ConnectionsPage() {
  const mcp = useMcp();
  const { remove } = useMcpActions();
  const data = mcp.data;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-lg font-semibold tracking-tight">Connections</h1>
          <p className="max-w-xl text-sm text-muted-foreground">
            MCP servers your agents can use. Credentials stay in agentty and are
            added per user, and every tool call is recorded in the sandbox's
            Activity. Restart an agent to pick up changes.
          </p>
        </div>
        {data && (data.allowUserServers || data.isOwner) && (
          <AddServerDialog
            isOwner={data.isOwner}
            allowUserServers={data.allowUserServers}
          />
        )}
      </div>

      {mcp.isPending ? (
        <Skeleton className="h-40" />
      ) : !data ? (
        <p className="flex items-center gap-2 text-sm text-destructive">
          <TriangleAlertIcon className="size-4" /> Couldn't load connections.
        </p>
      ) : data.servers.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          <PlugZapIcon className="size-5" />
          No MCP servers yet.
        </div>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {data.servers.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{s.name}</p>
                <p className="truncate font-mono text-xs text-muted-foreground">
                  {s.url}
                </p>
              </div>
              <Badge>{s.scope === "shared" ? "Shared" : "Yours"}</Badge>
              <Badge>
                <span
                  className={`size-1.5 rounded-full ${s.ready ? "bg-emerald-500" : "bg-amber-500"}`}
                  aria-hidden
                />
                {s.ready
                  ? "Ready"
                  : s.auth === "oauth"
                    ? "Needs sign-in"
                    : "Needs credentials"}
              </Badge>
              {s.auth === "headers" && <CredentialsDialog server={s} />}
              {s.auth === "oauth" && <OAuthButtons server={s} />}
              {s.canDelete && (
                <ConfirmDialog
                  trigger={
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${s.name}`}
                    >
                      <Trash2Icon />
                    </Button>
                  }
                  title={`Remove ${s.name}?`}
                  description={
                    s.scope === "shared"
                      ? "Removes it for everyone, along with your credentials for it."
                      : "Removes it and your credentials for it."
                  }
                  confirmLabel="Remove"
                  destructive
                  onConfirm={() => {
                    remove.mutate(s.id);
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
