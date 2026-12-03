import type { ReactNode } from "react";

/** A planned section: says what will live here and when. */
export function ComingSoon({
  icon,
  title,
  when,
  children,
}: {
  icon: ReactNode;
  title: string;
  when: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <div className="flex size-12 items-center justify-center rounded-xl border bg-muted/40 text-muted-foreground [&_svg]:size-5">
        {icon}
      </div>
      <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
      <p className="text-sm text-muted-foreground">{children}</p>
      <span className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">
        {when}
      </span>
    </div>
  );
}
