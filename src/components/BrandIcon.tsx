import brandIconHd from '../assets/images/brand_icon_hd.png';

export function BrandIcon({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center overflow-hidden shrink-0 select-none ${className}`}
    >
      <img
        src={brandIconHd}
        alt="StreamBridge"
        className="w-full h-full object-contain"
      />
    </span>
  );
}
