import type { ReactNode } from 'react';
import { ApiFailure } from './api.js';
import { Button, ErrorText, useAction } from './ui.js';

/**
 * "PDF" downloads the division report (or its paper score sheets for the matches not played
 * yet); "Print view" opens it as a page to print.
 */
export function ReportButtons({
  divisionId,
  path = 'report',
  label,
  query = '',
  children,
}: {
  divisionId: number;
  path?: 'report' | 'score-sheets';
  label?: string;
  /** Added to both links, e.g. "?blank=1". */
  query?: string;
  /** Options shown after the buttons. */
  children?: ReactNode;
}) {
  const pdf = useAction();
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      {label && <span className="text-sm text-neutral-400">{label}</span>}
      <Button
        size="sm"
        disabled={pdf.pending}
        onClick={() =>
          pdf.run(async () => {
            const res = await fetch(`/api/divisions/${divisionId}/${path}.pdf${query}`);
            if (!res.ok) {
              const body = (await res.json().catch(() => null)) as {
                error?: { code: string; message: string };
              } | null;
              throw new ApiFailure(
                body?.error?.code ?? 'INTERNAL',
                body?.error?.message ?? `PDF failed (${res.status})`,
              );
            }
            const name =
              /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('content-disposition') ?? '')?.[1] ??
              'report.pdf';
            const url = URL.createObjectURL(await res.blob());
            const a = document.createElement('a');
            a.href = url;
            a.download = decodeURIComponent(name);
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
          })
        }
      >
        {pdf.pending ? 'Making PDF…' : 'PDF'}
      </Button>
      <a
        className="rounded-lg px-3 py-2 text-sm font-semibold text-neutral-300 hover:bg-neutral-800"
        href={`/api/divisions/${divisionId}/${path}${query}`}
        target="_blank"
        rel="noreferrer"
      >
        Print view
      </a>
      {children}
      <ErrorText error={pdf.error} />
    </div>
  );
}
