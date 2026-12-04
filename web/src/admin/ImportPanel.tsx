import type { ImportPreview, ImportResultDto, ImportRowStatus } from '@kendo/shared';
import { useState } from 'react';
import { api } from './api.js';
import { Button, Card, ErrorText, inputClass, useAction } from './ui.js';

const STATUS: Record<ImportRowStatus, { label: string; className: string }> = {
  new: { label: 'New', className: 'bg-emerald-700/40 text-emerald-200' },
  existing: { label: 'Already registered', className: 'bg-sky-700/40 text-sky-200' },
  repeat: { label: 'Repeated', className: 'bg-neutral-700 text-neutral-300' },
  invalid: { label: 'Skipped', className: 'bg-red-800/50 text-red-200' },
};

const EXAMPLE =
  'name,dojo,rank,division\nAna Reyes,Metro Ken,2nd Dan,Open\nBen Cruz,Metro Ken,1st Kyu,Open';

/** Paste or choose a CSV, preview what will happen, then import. */
export function ImportPanel() {
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResultDto | null>(null);
  const action = useAction();
  const ranksToUpdate = preview?.rows.filter((r) => r.updatesRank).length ?? 0;

  const changeCsv = (text: string) => {
    setCsv(text);
    setPreview(null);
    setResult(null);
  };

  return (
    <Card title="Import from CSV">
      <div className="flex flex-col gap-3">
        <p className="text-sm text-neutral-400">
          Start with a header row naming the columns: <strong>name</strong>, <strong>dojo</strong>,
          and optionally <strong>rank</strong> and <strong>division</strong> (new divisions are
          created). You can also paste rows copied from a spreadsheet.
        </p>
        <input
          type="file"
          accept=".csv,.tsv,.txt,text/csv"
          aria-label="Choose CSV file"
          className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-neutral-700 file:px-3 file:py-2 file:text-white"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) changeCsv(await file.text());
          }}
        />
        <textarea
          className={`${inputClass} min-h-28 py-2 font-mono text-sm`}
          aria-label="CSV text"
          placeholder={EXAMPLE}
          value={csv}
          onChange={(e) => changeCsv(e.target.value)}
        />
        <ErrorText error={action.error} />
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={action.pending || !csv.trim()}
            onClick={() =>
              action.run(async () =>
                setPreview(
                  await api<ImportPreview>('POST', '/api/players/import/preview', { csv }),
                ),
              )
            }
          >
            Preview
          </Button>
          {preview && (
            <Button
              tone="primary"
              disabled={action.pending || preview.counts.new + preview.counts.existing === 0}
              onClick={async () => {
                const ok = await action.run(async () =>
                  setResult(
                    await api<ImportResultDto>('POST', '/api/players/import/commit', { csv }),
                  ),
                );
                if (ok) {
                  setCsv('');
                  setPreview(null);
                }
              }}
            >
              Import {preview.counts.new} new player{preview.counts.new === 1 ? '' : 's'}
              {ranksToUpdate > 0 &&
                `, update ${ranksToUpdate} rank${ranksToUpdate === 1 ? '' : 's'}`}
            </Button>
          )}
        </div>

        {result && (
          <p
            role="status"
            className="rounded-lg bg-emerald-800/40 px-3 py-2 text-sm text-emerald-100"
          >
            Added {result.created} player{result.created === 1 ? '' : 's'}, entered{' '}
            {result.enrolled} in divisions
            {result.ranksUpdated > 0 && `, updated ${result.ranksUpdated} rank(s)`}
            {result.divisionsCreated > 0 && `, created ${result.divisionsCreated} division(s)`}
            {result.skipped > 0 && `, skipped ${result.skipped} row(s)`}.
          </p>
        )}

        {preview && (
          <div className="flex flex-col gap-2">
            <p className="text-sm">
              {preview.counts.new} new · {preview.counts.existing} already registered ·{' '}
              {preview.counts.repeat} repeated · {preview.counts.invalid} skipped
              {preview.newDivisions.length > 0 &&
                ` · new division${preview.newDivisions.length > 1 ? 's' : ''}: ${preview.newDivisions.join(', ')}`}
            </p>
            <div className="max-h-80 overflow-auto rounded-lg border border-neutral-800">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-neutral-900 text-neutral-400">
                  <tr>
                    <th className="px-2 py-1">Line</th>
                    <th className="px-2">Name</th>
                    <th className="px-2">Dojo</th>
                    <th className="px-2">Rank</th>
                    <th className="px-2">Division</th>
                  </tr>
                </thead>
                {/* The result goes on its own line: the card is too narrow for a sixth column. */}
                {preview.rows.map((r) => (
                  <tbody key={r.line} className="border-t border-neutral-800">
                    <tr>
                      <td className="px-2 pt-1 font-mono text-neutral-500">{r.line}</td>
                      <td className="px-2 pt-1">
                        {r.name || <em className="text-neutral-500">missing</em>}
                      </td>
                      <td className="px-2 pt-1">{r.dojo}</td>
                      <td className="px-2 pt-1">{r.rank}</td>
                      <td className="px-2 pt-1">
                        {r.division}
                        {r.division && r.divisionId === null && (
                          <span className="ml-1 text-xs text-amber-300">(new)</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td />
                      <td colSpan={4} className="px-2 pt-1 pb-2">
                        <span
                          className={`rounded px-2 py-0.5 text-xs ${STATUS[r.status].className}`}
                        >
                          {STATUS[r.status].label}
                        </span>
                        {r.message && r.status !== 'new' && (
                          <span className="ml-2 text-xs text-neutral-400">{r.message}</span>
                        )}
                      </td>
                    </tr>
                  </tbody>
                ))}
              </table>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
