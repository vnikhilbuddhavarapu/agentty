import { XIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A page section with a header and divided rows; used where several related
 * settings sit together (owner settings).
 */
export function SettingsSection({
  id,
  title,
  description,
  aside,
  children,
}: {
  id: string;
  title: string;
  description: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="scroll-mt-6 rounded-xl border bg-card"
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b px-6 py-4">
        <div className="space-y-1">
          <h2
            id={`${id}-title`}
            className="text-base font-semibold tracking-tight"
          >
            {title}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {description}
          </p>
        </div>
        {aside}
      </header>
      <div className="divide-y px-6">{children}</div>
    </section>
  );
}

/** Label and hint on the left, the control on the right (stacks on small screens). */
export function SettingsRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-3 py-5 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-8">
      <div className="space-y-1">
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Segmented control for a few mutually exclusive options (native radios). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; hint: string }[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">{label}</legend>
      <div className="inline-flex rounded-lg border bg-muted/40 p-1">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "cursor-pointer rounded-md px-3 py-1.5 text-sm transition-colors has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
              o.value === value
                ? "bg-background font-medium shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={o.value === value}
              onChange={() => {
                onChange(o.value);
              }}
              className="sr-only"
            />
            {o.label}
          </label>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {options.find((o) => o.value === value)?.hint}
      </p>
    </fieldset>
  );
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="space-y-0.5">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => {
          onChange(!checked);
        }}
        className={cn(
          "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors",
          checked ? "bg-foreground" : "bg-muted-foreground/30",
        )}
      >
        <span
          className={cn(
            "inline-block size-5 rounded-full bg-background shadow transition-transform",
            checked ? "translate-x-5.5" : "translate-x-0.5",
          )}
        />
      </button>
    </div>
  );
}

/** Editable list of hosts as chips; validation is done by the caller. */
export function HostChips({
  hosts,
  onChange,
  validate,
  disabled,
}: {
  hosts: string[];
  onChange: (hosts: string[]) => void;
  validate: (value: string) => string | null;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    if (draft.trim() === "") return;
    const host = validate(draft);
    if (!host) {
      setError(
        `"${draft.trim()}" isn't a valid host. Use e.g. api.example.com or *.example.com.`,
      );
      return;
    }
    if (!hosts.includes(host)) onChange([...hosts, host]);
    setDraft("");
    setError(null);
  };

  return (
    <div
      className={cn("space-y-2", disabled && "pointer-events-none opacity-50")}
    >
      <div className="flex flex-wrap gap-1.5">
        {hosts.map((host) => (
          <span
            key={host}
            className="inline-flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 pr-1 pl-2 font-mono text-xs"
          >
            {host}
            <button
              type="button"
              aria-label={`Remove ${host}`}
              onClick={() => {
                onChange(hosts.filter((h) => h !== host));
              }}
              className="rounded p-0.5 hover:bg-background"
            >
              <XIcon className="size-3" />
            </button>
          </span>
        ))}
        {hosts.length === 0 && (
          <span className="text-xs text-muted-foreground">No hosts yet.</span>
        )}
      </div>
      <div className="flex gap-2">
        <input
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Add a host, e.g. api.example.com or *.example.com"
          aria-label="Add a host"
          className="h-9 flex-1 rounded-md border bg-background px-3 font-mono text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
        <button
          type="button"
          onClick={add}
          className="h-9 rounded-md border px-3 text-sm hover:bg-accent"
        >
          Add
        </button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
