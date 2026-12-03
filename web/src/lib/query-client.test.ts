import { describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { createQueryClient } from "./query-client";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn<(message: string) => void>(),
    error: vi.fn<(message: string, data?: { description?: string }) => void>(),
  },
}));

async function run(
  meta: { success?: string; error?: string; silent?: boolean },
  fn: () => Promise<unknown>,
) {
  const client = createQueryClient();
  const mutation = client
    .getMutationCache()
    .build(client, { mutationFn: fn, meta });
  await mutation.execute(undefined).catch(() => {});
}

describe("action feedback", () => {
  it("confirms a successful action that has a success message", async () => {
    await run({ success: "Saved and stopped" }, () => Promise.resolve());
    expect(toast.success).toHaveBeenCalledWith("Saved and stopped");
  });

  it("reports a failure with the server's reason", async () => {
    await run({ error: "Couldn't stop" }, () =>
      Promise.reject(new Error("The sandbox isn't running")),
    );
    expect(toast.error).toHaveBeenCalledWith("Couldn't stop", {
      description: "The sandbox isn't running",
    });
  });

  it("stays quiet for actions whose page shows errors inline", async () => {
    vi.mocked(toast.error).mockClear();
    await run({ silent: true }, () => Promise.reject(new Error("x")));
    expect(toast.error).not.toHaveBeenCalled();
  });
});
