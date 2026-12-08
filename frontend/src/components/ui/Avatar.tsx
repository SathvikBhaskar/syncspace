export function Avatar({
  name,
  color,
  url,
  size = 'md',
}: {
  name: string;
  color: string;
  url?: string | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const dims =
    size === 'sm' ? 'h-7 w-7 text-xs' : size === 'lg' ? 'h-12 w-12 text-base' : 'h-8 w-8 text-xs';

  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  if (url) {
    return (
      <img
        src={url}
        alt={name}
        className={`${dims} rounded-full object-cover border shrink-0`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      style={{ backgroundColor: color || '#2563eb' }}
      className={`${dims} flex shrink-0 items-center justify-center rounded-full font-semibold text-white`}
    >
      {initials || '?'}
    </div>
  );
}
