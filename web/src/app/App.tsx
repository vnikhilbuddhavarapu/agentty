import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createBrowserRouter, RouterProvider } from "react-router";
import { AgentGrid } from "@/features/agents/AgentGrid";
import { ConnectionsPage } from "@/features/connections/ConnectionsPage";
import { SandboxSettingsSection } from "@/features/sandbox/SandboxSettingsSection";
import { OwnerSettingsPage } from "@/features/settings/OwnerSettingsPage";
import { SandboxLayout } from "@/features/sandbox/SandboxLayout";
import { ActivitySection, SnapshotsSection } from "@/features/sandbox/sections";
import { WorkspacePage } from "@/features/workspace/WorkspacePage";
import { RootLayout } from "./RootLayout";
import { ShellProvider } from "./shell";
import { ThemeProvider } from "./theme";
import { createQueryClient } from "@/lib/query-client";
import { Toaster } from "@/ui/toaster";

function createRouter() {
  return createBrowserRouter([
    {
      element: <RootLayout />,
      children: [
        { index: true, element: <AgentGrid /> },
        {
          path: "agents/:agentId",
          element: <SandboxLayout />,
          children: [
            { index: true, element: <WorkspacePage /> },
            { path: "snapshots", element: <SnapshotsSection /> },
            { path: "activity", element: <ActivitySection /> },
            { path: "settings", element: <SandboxSettingsSection /> },
          ],
        },
        { path: "connections", element: <ConnectionsPage /> },
        { path: "settings", element: <OwnerSettingsPage /> },
      ],
    },
  ]);
}

export function App() {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(createRouter);
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ShellProvider>
          <RouterProvider router={router} />
        </ShellProvider>
        <Toaster />
      </ThemeProvider>
    </QueryClientProvider>
  );
}
