import type { AgentsResponse, ErrorBody, Me } from "@shared/api";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

function stubApi(routes: Record<string, { status: number; body: unknown }>) {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const path =
        input instanceof Request
          ? input.url
          : input instanceof URL
            ? input.href
            : input;
      const route = routes[path] ?? { status: 404, body: {} };
      return Promise.resolve(
        Response.json(route.body, { status: route.status }),
      );
    }),
  );
}

const me: Me = {
  email: "ada@example.com",
  uid: "sub-ada",
  name: null,
  authSource: "dev",
  isOwner: true,
};
const agents: AgentsResponse = {
  agents: [
    {
      id: "claude-code",
      displayName: "Claude Code",
      description: "desc",
      accentColor: "#D97757",
      models: [
        { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", default: true },
      ],
      defaultModel: "claude-sonnet-5-5",
      currentModel: null,
      status: "not_started",
      lastSnapshotAt: null,
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("App shell", () => {
  it("shows the signed-in user and agent cards from the API", async () => {
    stubApi({
      "/api/me": { status: 200, body: me },
      "/api/agents": { status: 200, body: agents },
    });
    render(<App />);

    expect(await screen.findByText("ada@example.com")).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "Claude Code" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Claude Sonnet 5.5")).toBeInTheDocument();
  });

  it("lists sandboxes in the sidebar and opens the command bar with Cmd+K", async () => {
    stubApi({
      "/api/me": { status: 200, body: me },
      "/api/agents": { status: 200, body: agents },
    });
    render(<App />);

    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(
      await within(nav).findByRole("link", { name: /Claude Code/ }),
    ).toHaveAttribute("href", "/agents/claude-code");

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(
      await screen.findByPlaceholderText("Type a command or search…"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Open Claude Code" }),
    ).toBeInTheDocument();
  });

  it("shows the signed-out screen on 401", async () => {
    const body: ErrorBody = {
      error: { code: "unauthenticated", message: "Sign in" },
    };
    stubApi({ "/api/me": { status: 401, body } });
    render(<App />);

    expect(await screen.findByText("You're not signed in")).toBeInTheDocument();
  });
});

describe("R2 backups card", () => {
  const backupList = {
    backups: [
      {
        key: "users/sub-ada/claude-code/2026-12-03T00-00-00-000Z.tar.gz",
        agentId: "claude-code",
        email: "ada@example.com",
        size: 2048,
        createdAt: Date.UTC(2026, 11, 3),
      },
    ],
  };
  const restoreRoute = "/api/agents/claude-code/backups/restore";

  async function openAndRestore(restore: { status: number; body: unknown }) {
    stubApi({
      "/api/me": { status: 200, body: me },
      "/api/agents": { status: 200, body: agents },
      "/api/agents/claude-code/snapshots": {
        status: 200,
        body: { snapshots: [], next: null, running: true },
      },
      "/api/agents/claude-code/backups": { status: 200, body: backupList },
      [restoreRoute]: restore,
    });
    window.history.pushState({}, "", "/agents/claude-code/snapshots");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Restore" }));
  }

  it("confirms a successful restore", async () => {
    await openAndRestore({ status: 200, body: { restored: "k" } });
    expect(await screen.findByText(/^Restored /)).toBeInTheDocument();
  });

  it("shows why a restore failed", async () => {
    const failure: ErrorBody = {
      error: { code: "refused", message: "Restore failed (tar exit 2)" },
    };
    await openAndRestore({ status: 409, body: failure });
    expect(
      await screen.findByText("Restore failed: Restore failed (tar exit 2)"),
    ).toBeInTheDocument();
  });
});
