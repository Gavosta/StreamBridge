export function BrandIcon({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center overflow-hidden bg-[#62ba00] shrink-0 select-none ${className}`}
    >
      <img
        src="/assets/aistudio/Capture_d__cran_2026-12-05_013244_522ef565.png"
        alt="StreamBridge"
        className="w-full h-full object-cover scale-[1.24]"
      />
    </span>
  );
}
