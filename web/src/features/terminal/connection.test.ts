import { describe, expect, it } from "vitest";
import {
  initialConnectionState,
  reconnectDelay,
  reduce,
  terminalUrl,
} from "./connection";

describe("reconnect backoff", () => {
  it("doubles from 1 s and caps at 30 s", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(reconnectDelay)).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000,
    ]);
  });
});

describe("terminal URL", () => {
  it("carries the tab, its kind and the chosen model", () => {
    const url = new URL(
      terminalUrl(
        { protocol: "https:", host: "sandbox.example" },
        {
          agentId: "opencode",
          session: "shell-1",
          kind: "shell",
          model: "@cf/zai-org/glm-5.3",
        },
        120,
        40,
      ),
    );
    expect(url.protocol).toBe("wss:");
    expect(url.pathname).toBe("/api/agents/opencode/ws");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      session: "shell-1",
      kind: "shell",
      cols: "120",
      rows: "40",
      model: "@cf/zai-org/glm-5.3",
    });
  });
});

describe("connection state", () => {
  it("records how the session ended", () => {
    expect(
      reduce(initialConnectionState, {
        type: "exit",
        code: 2,
        reason: "exited",
      }),
    ).toMatchObject({ phase: "exited", exit: { code: 2, reason: "exited" } });
  });
});
