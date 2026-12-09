import { cn } from "@/lib/utils";

interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({ size = 28, className }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={cn("flex-shrink-0", className)}
    >
      <rect
        x="1"
        y="1"
        width="30"
        height="30"
        rx="7"
        fill="#1C1A17"
        stroke="rgba(243,239,232,0.16)"
        strokeWidth="1.2"
      />
      <path
        d="M21.5 11.2A7.5 7.5 0 1 0 23.2 18.2H16.5"
        fill="none"
        stroke="#F3EFE8"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="22.5" cy="11.2" r="2.2" fill="#D97706" />
    </svg>
  );
}
