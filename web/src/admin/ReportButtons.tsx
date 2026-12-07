import { useState, type ReactNode } from 'react';
import { ApiFailure } from './api.js';
import { Button, ErrorText, useAction } from './ui.js';

/**
 * "PDF" downloads the division report (or its paper score sheets for the matches not played
 * yet); "Print view" opens it as a page to print. The report can leave out what changed after
 * each match started and show only the final results, as it does unless unticked.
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
  const [final, setFinal] = useState(true);
  const q = path === 'report' && final ? '?final=1' : query;
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      {label && <span className="text-sm text-neutral-400">{label}</span>}
      <Button
        size="sm"
        disabled={pdf.pending}
        onClick={() =>
          pdf.run(async () => {
            const res = await fetch(`/api/divisions/${divisionId}/${path}.pdf${q}`);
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
        href={`/api/divisions/${divisionId}/${path}${q}`}
        target="_blank"
        rel="noreferrer"
      >
        Print view
      </a>
      {path === 'report' && (
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-emerald-500"
            checked={final}
            onChange={(e) => setFinal(e.target.checked)}
          />
          Final results only
        </label>
      )}
      {children}
      <ErrorText error={pdf.error} />
    </div>
  );
}
