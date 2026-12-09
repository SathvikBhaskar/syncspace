interface SyncSpaceLogoProps {
  compact?: boolean;
  size?: 'sm' | 'md';
}

export function SyncSpaceLogo({ compact = false, size = 'md' }: SyncSpaceLogoProps) {
  const boxClass = size === 'sm' ? 'h-7 w-7' : 'h-8 w-8';
  const iconClass = size === 'sm' ? 'h-4 w-4' : 'h-[18px] w-[18px]';
  const textClass = size === 'sm' ? 'text-sm font-semibold tracking-tight' : 'text-base font-semibold tracking-tight';

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span
        className={`flex ${boxClass} shrink-0 items-center justify-center rounded-md bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))] shadow-xs`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 20 20" fill="none" className={iconClass}>
          <rect x="2.5" y="3" width="6.5" height="14" rx="1.6" fill="currentColor" />
          <rect x="11" y="3" width="6.5" height="6" rx="1.6" fill="currentColor" fillOpacity="0.9" />
          <rect x="11" y="11" width="6.5" height="6" rx="1.6" fill="currentColor" fillOpacity="0.55" />
        </svg>
      </span>
      {!compact && <span className={textClass}>SyncSpace</span>}
    </span>
  );
}
