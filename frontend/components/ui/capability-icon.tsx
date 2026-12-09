import {
  Bot,
  Code2,
  FileSearch,
  FileText,
  Palette,
  Radar,
  Shield,
  type LucideProps,
} from "lucide-react";

const ICON_MAP: Record<string, React.ComponentType<LucideProps>> = {
  research: Radar,
  risk: Shield,
  coding: Code2,
  design: Palette,
  audit: FileSearch,
  report: FileText,
};

interface CapabilityIconProps extends LucideProps {
  capability: string;
}

export function CapabilityIcon({ capability, className = "w-4 h-4", ...props }: CapabilityIconProps) {
  const Icon = ICON_MAP[capability.toLowerCase()] ?? Bot;
  return <Icon className={className} strokeWidth={1.6} aria-hidden="true" {...props} />;
}
