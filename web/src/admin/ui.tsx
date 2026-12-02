import { useCallback, useState, type ReactNode } from 'react';
import { ApiFailure } from './api.js';

/**
 * Run one admin request at a time and keep its error for display. Returns true on
 * success so callers can reset forms.
 */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>): Promise<boolean> => {
    setPending(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e instanceof ApiFailure || e instanceof Error ? e.message : 'Something went wrong');
      return false;
    } finally {
      setPending(false);
    }
  }, []);
  return { pending, error, setError, run };
}

const BUTTON_TONES = {
  primary: 'bg-emerald-600 text-white hover:bg-emerald-500 shadow-sm shadow-emerald-950/40',
  secondary:
    'bg-neutral-800 text-neutral-100 hover:bg-neutral-700 ring-1 ring-inset ring-neutral-700',
  danger: 'bg-red-700 text-white hover:bg-red-600',
  ghost: 'bg-transparent text-neutral-300 hover:bg-neutral-800 hover:text-white',
} as const;
export type ButtonTone = keyof typeof BUTTON_TONES;

const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400';

const buttonClass = (tone: ButtonTone, size: 'sm' | 'md') =>
  `inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS} ${
    size === 'sm' ? 'min-h-9 px-3 text-sm' : 'min-h-11 px-4'
  } ${BUTTON_TONES[tone]}`;

export function Button({
  tone = 'secondary',
  size = 'md',
  type = 'button',
  disabled,
  onClick,
  title,
  icon,
  children,
}: {
  tone?: ButtonTone;
  size?: 'sm' | 'md';
  type?: 'button' | 'submit';
  disabled?: boolean;
  onClick?: () => unknown;
  title?: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <button
      type={type}
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick ? () => void onClick() : undefined}
      className={buttonClass(tone, size)}
    >
      {icon}
      {children}
    </button>
  );
}

/** A link that looks like a button, e.g. to open a court screen in a new tab. */
export function LinkButton({
  href,
  tone = 'secondary',
  size = 'sm',
  icon,
  newTab,
  children,
}: {
  href: string;
  tone?: ButtonTone;
  size?: 'sm' | 'md';
  icon?: ReactNode;
  newTab?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      className={buttonClass(tone, size)}
      {...(newTab ? { target: '_blank', rel: 'noreferrer' } : {})}
    >
      {icon}
      {children}
    </a>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm font-medium text-neutral-300">{label}</span>
      {children}
      {hint && <span className="text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}

/** Input styling without a width, for controls that set their own. */
export const inputBaseClass =
  'min-h-11 rounded-lg border border-neutral-700 bg-neutral-950 px-3 text-base text-neutral-50 placeholder:text-neutral-500 transition-colors hover:border-neutral-600 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 focus:outline-none disabled:opacity-50';
export const inputClass = `${inputBaseClass} w-full`;

export function Card({
  title,
  subtitle,
  actions,
  children,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm shadow-black/20">
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && <h2 className="text-base font-semibold text-white">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-sm text-neutral-400">{subtitle}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="rounded-lg border border-red-800/60 bg-red-950/60 px-3 py-2 text-sm text-red-100"
    >
      {error}
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-neutral-800 px-4 py-6 text-center text-sm text-neutral-500">
      {children}
    </p>
  );
}

const BADGE_TONES = {
  green: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30',
  amber: 'bg-amber-400/15 text-amber-200 ring-amber-400/30',
  sky: 'bg-sky-500/15 text-sky-200 ring-sky-500/30',
  red: 'bg-red-500/15 text-red-200 ring-red-500/30',
  neutral: 'bg-neutral-700/40 text-neutral-300 ring-neutral-600/40',
} as const;
export type BadgeTone = keyof typeof BADGE_TONES;

/** Small status pill. `pulse` adds a live dot. */
export function Badge({
  tone = 'neutral',
  pulse,
  children,
}: {
  tone?: BadgeTone;
  pulse?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset ${BADGE_TONES[tone]}`}
    >
      {pulse && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
      {children}
    </span>
  );
}

/** A headline number, e.g. "3 courts playing". */
export function StatTile({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: 'neutral' | 'green' | 'amber';
}) {
  const accent =
    tone === 'green' ? 'text-emerald-300' : tone === 'amber' ? 'text-amber-300' : 'text-white';
  return (
    <div className="rounded-2xl border border-neutral-800 bg-neutral-900 px-5 py-4">
      <p className="text-xs font-medium tracking-wide text-neutral-400 uppercase">{label}</p>
      <p className={`mt-1 text-3xl font-bold tabular-nums ${accent}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-neutral-500">{hint}</p>}
    </div>
  );
}

/** Title and one-line explanation at the top of each admin page. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight text-white">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-neutral-400">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

/** "m:ss" ↔ ms helpers for rule inputs. */
export const msToMinutes = (ms: number) => Math.round((ms / 60_000) * 100) / 100;
export const minutesToMs = (min: number) => Math.round(min * 60_000);

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-20 flex items-center justify-center overflow-y-auto bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={title}
        className="flex w-full max-w-xl flex-col gap-4 rounded-2xl border border-neutral-800 bg-neutral-900 p-5 text-left whitespace-normal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-xl font-bold">{title}</h2>
          <Button tone="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}
