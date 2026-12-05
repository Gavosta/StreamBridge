export function BrandIcon({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <img
      src="/icon.svg"
      alt="StreamBridge"
      className={`shrink-0 select-none ${className}`}
    />
  );
}
