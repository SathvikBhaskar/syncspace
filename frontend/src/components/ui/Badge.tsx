import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import type { WorkspaceRole } from '@/types/api';

const roleStyles: Record<WorkspaceRole, string> = {
  OWNER: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  ADMIN: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
  EDITOR: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  VIEWER: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
};

export function RoleBadge({ role }: { role: WorkspaceRole }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium',
        roleStyles[role],
      )}
    >
      {role}
    </span>
  );
}

export function Badge({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium text-[hsl(var(--muted-foreground))]',
        className,
      )}
    >
      {children}
    </span>
  );
}
