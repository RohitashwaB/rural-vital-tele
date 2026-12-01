export function Logo({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="12" fill="#0D5D5E" />
      <path d="M32 16L48 32H16L32 16Z" fill="#16A34A" />
      <path d="M32 32V48M24 40H40" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="32" cy="32" r="14" stroke="white" strokeWidth="2" fill="none" opacity="0.3" />
    </svg>
  );
}