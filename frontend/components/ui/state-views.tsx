import Link from "next/link";
import { AlertCircle, RefreshCw } from "lucide-react";

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  actionHref,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="gn-panel flex flex-col items-center justify-center text-center px-6 py-12 gap-3">
      <div className="w-10 h-10 rounded-control bg-elevated border border-line flex items-center justify-center text-ink-secondary">
        {icon}
      </div>
      <div className="space-y-1">
        <h3 className="text-[15px] font-semibold text-ink-primary">{title}</h3>
        <p className="text-[13px] text-ink-secondary max-w-sm leading-relaxed">{description}</p>
      </div>
      {actionLabel && actionHref && (
        <Link href={actionHref} className="gn-btn gn-btn-primary mt-1">
          {actionLabel}
        </Link>
      )}
      {actionLabel && !actionHref && onAction && (
        <button type="button" onClick={onAction} className="gn-btn gn-btn-primary mt-1">
          {actionLabel}
        </button>
      )}
    </div>
  );
}

interface ErrorStateProps {
  title: string;
  description: string;
  onRetry?: () => void;
}

export function ErrorState({ title, description, onRetry }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="gn-panel flex flex-col items-center justify-center text-center px-6 py-12 gap-3"
    >
      <div className="w-10 h-10 rounded-control bg-[var(--status-err-bg)] border border-[var(--status-err-bdr)] flex items-center justify-center text-status-err">
        <AlertCircle className="w-5 h-5" strokeWidth={1.6} aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <h3 className="text-[15px] font-semibold text-ink-primary">{title}</h3>
        <p className="text-[13px] text-ink-secondary max-w-md leading-relaxed">{description}</p>
      </div>
      {onRetry && (
        <button type="button" onClick={onRetry} className="gn-btn gn-btn-primary mt-1">
          <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
          Try Again
        </button>
      )}
    </div>
  );
}
