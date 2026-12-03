import { MutationCache, QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: {
      /** Toast shown when the action succeeds. */
      success?: string;
      /** Title of the error toast (the server's reason is the description). */
      error?: string;
      /** The UI shows this action's errors inline; don't toast them. */
      silent?: boolean;
    };
  }
}

/**
 * One feedback style: every failed action surfaces its reason (unless the page
 * shows it inline), and actions with a `success` message confirm themselves.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.silent) return;
        toast.error(mutation.meta?.error ?? "Something went wrong", {
          description: error.message,
        });
      },
      onSuccess: (_data, _variables, _context, mutation) => {
        if (mutation.meta?.success) toast.success(mutation.meta.success);
      },
    }),
  });
}
