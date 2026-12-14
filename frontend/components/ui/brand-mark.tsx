import Image from "next/image";
import { cn } from "@/lib/utils";

interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({ size = 28, className }: BrandMarkProps) {
  return (
    <div
      className={cn("flex-shrink-0 rounded-lg overflow-hidden bg-white", className)}
      style={{ width: size, height: size, minWidth: size, minHeight: size }}
    >
      <Image
        src="/logo.png"
        alt="GuildNet logo"
        width={size}
        height={size}
        className="w-full h-full object-contain"
        priority
      />
    </div>
  );
}
