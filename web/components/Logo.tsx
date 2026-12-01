export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="tw-g" x1="0" x2="1">
          <stop offset="0" stopColor="#3d8bff" />
          <stop offset="0.5" stopColor="#8b5cff" />
          <stop offset="1" stopColor="#ff4fd8" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="#0f121c" stroke="#2a3148" />
      <rect x="10" y="20" width="6" height="30" rx="2" fill="#3d8bff" />
      <rect x="48" y="20" width="6" height="30" rx="2" fill="#ff4fd8" />
      <path d="M16 30 L27 30 L31 22 L35 38 L39 30 L48 30" fill="none" stroke="url(#tw-g)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="31" cy="22" r="3" fill="#b8ff3d" />
    </svg>
  );
}
