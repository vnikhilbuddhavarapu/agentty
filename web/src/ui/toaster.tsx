import { Toaster as Sonner } from "sonner";
import { useTheme } from "@/app/theme";

/** App-wide toasts, following the app theme. */
export function Toaster() {
  const { theme } = useTheme();
  return (
    <Sonner
      theme={theme}
      position="bottom-right"
      closeButton
      toastOptions={{ classNames: { toast: "font-sans" } }}
    />
  );
}
