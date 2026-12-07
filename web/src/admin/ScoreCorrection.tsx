import {
  POINT_SYMBOLS,
  RESULT_LABELS,
  sideName,
  type AdminMatchDto,
  type BoutResult,
  type CorrectionMark,
  type CorrectScore,
  type ScoreCorrectionPreviewDto,
  type ScoreLogBoutDto,
  type ScoreLogMarkDto,
  type Side,
} from '@kendo/shared';
import { useEffect, useState } from 'react';
import { api } from './api.js';
import { ScoreMarks } from './ScoreMarks.js';
import { Button, ErrorText, Field, inputClass, useAction } from './ui.js';

const ADDABLE: CorrectionMark[] = ['men', 'kote', 'do', 'tsuki', 'hansoku'];
const markLabel = (m: CorrectionMark) => (m === 'hansoku' ? '▲ Hansoku' : POINT_SYMBOLS[m]);

/**
 * Correct a finished match's score, bout by bout: take off points or hansoku entered by
 * mistake, add missed ones, and choose which point was scored first (the circled one). The server previews the corrected score and result
 * before anything is saved; the original entries stay in the match history.
 */
export function ScoreCorrectionEditor({
  match,
  onDone,
}: {
  match: AdminMatchDto;
  onDone: () => void;
}) {
  const [bouts, setBouts] = useState<ScoreLogBoutDto[] | null>(null);
  const [boutIndex, setBoutIndex] = useState(0);
  const [remove, setRemove] = useState<number[]>([]);
  const [add, setAdd] = useState<{ side: Side; mark: CorrectionMark }[]>([]);
  const [winner, setWinner] = useState<Side | null>(null);
  /** The point chosen as the first: one on the bout by seq, or an added one by index. */
  const [first, setFirst] = useState<CorrectScore['first']>(null);
  /** How the bout really ended, when the admin corrects that too. */
  const [ending, setEnding] = useState<CorrectScore['ending']>(null);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState<{ key: string; data: ScoreCorrectionPreviewDto } | null>(
    null,
  );
  const load = useAction();
  const check = useAction();
  const save = useAction();

  const runLoad = load.run;
  useEffect(() => {
    void runLoad(async () =>
      setBouts(await api<ScoreLogBoutDto[]>('GET', `/api/matches/${match.id}/score-log`)),
    );
  }, [match.id, runLoad]);

  const bout = bouts?.[boutIndex];
  const firstChanged = !!first && !('seq' in first && first.seq === bout?.first);
  const changed = remove.length > 0 || add.length > 0 || firstChanged || !!ending;
  const body = (dryRun: boolean): CorrectScore => ({
    boutIndex,
    remove,
    add,
    winner,
    first: firstChanged ? first : null,
    ending,
    reason,
    dryRun,
  });
  // Each preview is kept with the draft it was made for, so a stale one never shows.
  const draftKey = JSON.stringify([
    boutIndex,
    remove,
    add,
    winner,
    firstChanged ? first : null,
    ending,
  ]);
  const runCheck = check.run;
  useEffect(() => {
    if (!changed) return;
    void runCheck(async () => {
      const data = await api<ScoreCorrectionPreviewDto>(
        'POST',
        `/api/matches/${match.id}/score-correction`,
        {
          boutIndex,
          remove,
          add,
          winner,
          first: firstChanged ? first : null,
          ending,
          dryRun: true,
        },
      );
      setChecked({ key: draftKey, data });
    });
  }, [
    match.id,
    boutIndex,
    remove,
    add,
    winner,
    first,
    firstChanged,
    ending,
    changed,
    draftKey,
    runCheck,
  ]);
  const preview = changed && checked?.key === draftKey ? checked.data : null;

  const name = (side: Side) => match[side]?.name ?? sideName(side);
  const resultText = (r: BoutResult | null) =>
    !r
      ? 'no result'
      : r.winner === null
        ? 'Hikiwake'
        : `${name(r.winner)} wins (${RESULT_LABELS[r.resultType]})`;
  const pickBout = (i: number) => {
    setBoutIndex(i);
    setRemove([]);
    setAdd([]);
    setWinner(null);
    setFirst(null);
    setEnding(null);
  };
  const toggle = (seq: number) => {
    if (first && 'seq' in first && first.seq === seq) setFirst(null);
    setRemove(remove.includes(seq) ? remove.filter((s) => s !== seq) : [...remove, seq]);
  };
  const unAdd = (i: number) => {
    if (first && 'added' in first) setFirst(null);
    setAdd(add.filter((_, j) => j !== i));
  };

  /** The point circled as the first, as the draft stands; null when none is left. */
  const firstNow: CorrectScore['first'] =
    first ?? (bout?.first != null && !remove.includes(bout.first) ? { seq: bout.first } : null);
  const isFirst = (x: { seq: number } | { added: number }) =>
    !!firstNow &&
    ('seq' in x
      ? 'seq' in firstNow && firstNow.seq === x.seq
      : 'added' in firstNow && firstNow.added === x.added);
  /** Points that can be the first, in scoring order: kept ones, then added ones. */
  const firstChoices = [
    ...(bout?.marks ?? [])
      .filter((m) => m.type !== 'hansoku_given' && !remove.includes(m.seq))
      .map((m) => ({
        key: { seq: m.seq },
        side: m.side,
        symbol: m.type === 'hansoku_point' ? 'H' : m.technique ? POINT_SYMBOLS[m.technique] : '',
        added: false,
      })),
    ...add.flatMap((a, i) =>
      a.mark === 'hansoku'
        ? []
        : [{ key: { added: i }, side: a.side, symbol: POINT_SYMBOLS[a.mark], added: true }],
    ),
  ];

  const team = match.format === 'team';
  /** Ways the bout can be said to have ended; none for a fusensho or a result set by hand. */
  const endings: { key: NonNullable<CorrectScore['ending']>; label: string }[] =
    !bout || (team ? bout.result?.reason === 'Fusensho' : match.resultType === 'admin')
      ? []
      : [
          { key: { type: 'score' }, label: 'As scored' },
          { key: { type: 'encho' }, label: 'Encho' },
          ...(['red', 'white'] as const).map((s) => ({
            key: { type: 'decision' as const, winner: s },
            label: `Hantei: ${name(s)}`,
          })),
          ...(team && bout.label !== 'Daihyosen'
            ? [{ key: { type: 'hikiwake' as const }, label: 'Hikiwake' }]
            : []),
        ];
  /** How the bout ended now, as recorded. */
  const endedNow = team
    ? resultText(bout?.result ?? null)
    : match.winnerSide && match.resultType
      ? `${name(match.winnerSide)} wins (${RESULT_LABELS[match.resultType]})`
      : 'no result';
  const canSave =
    changed &&
    !!reason.trim() &&
    !!preview &&
    !preview.blocked &&
    (!preview.needsWinner || winner !== null);

  const markChip = (m: ScoreLogMarkDto) => {
    const auto = m.type === 'hansoku_point';
    const off = remove.includes(m.seq);
    const label =
      m.type === 'hansoku_given'
        ? '▲'
        : m.type === 'hansoku_point'
          ? 'H'
          : m.technique
            ? POINT_SYMBOLS[m.technique]
            : '';
    const what =
      m.type === 'hansoku_given'
        ? 'hansoku'
        : m.type === 'hansoku_point'
          ? 'point from hansoku'
          : m.technique;
    return (
      <button
        key={m.seq}
        type="button"
        disabled={auto}
        aria-pressed={off}
        title={
          auto
            ? 'Added automatically for every second hansoku; follows the hansoku'
            : off
              ? `Keep this ${what}`
              : `Remove this ${what}`
        }
        aria-label={`${off ? 'Keep' : 'Remove'} ${name(m.side)} ${what}`}
        onClick={() => toggle(m.seq)}
        className={`inline-flex min-h-9 min-w-9 items-center justify-center gap-1 rounded-lg border px-2 font-mono ${
          off
            ? 'border-red-500 bg-red-900/40 text-red-200'
            : auto
              ? 'border-neutral-800 text-neutral-500'
              : `border-neutral-700 bg-neutral-800 hover:border-red-400 ${m.type === 'hansoku_given' ? 'text-amber-300' : ''}`
        }`}
      >
        <span
          className={`${off ? 'line-through' : ''} ${
            !off && m.type !== 'hansoku_given' && isFirst({ seq: m.seq })
              ? 'inline-flex h-6 w-6 items-center justify-center rounded-full border border-current'
              : ''
          }`}
          title={isFirst({ seq: m.seq }) ? 'First point' : undefined}
        >
          {label}
        </span>
        {!auto && <span className="font-sans text-xs text-neutral-400">{off ? 'keep' : '✕'}</span>}
      </button>
    );
  };

  const side = (s: Side) => (
    <div className="flex min-w-0 flex-col gap-2">
      <span className={`font-semibold ${s === 'red' ? 'text-red-400' : ''}`}>
        {(team ? (bout?.[s] ?? '—') : name(s)) || '—'}
        {team && <span className="ml-1 text-xs font-normal text-neutral-500">{name(s)}</span>}
      </span>
      <div className="flex min-h-9 flex-wrap gap-1.5">
        {bout?.marks.filter((m) => m.side === s).map(markChip)}
        {add.map((a, i) =>
          a.side !== s ? null : (
            <button
              key={`add-${i}`}
              type="button"
              title="Take this added mark off again"
              aria-label={`Undo adding ${a.mark} for ${name(s)}`}
              onClick={() => unAdd(i)}
              className="inline-flex min-h-9 min-w-9 items-center justify-center gap-1 rounded-lg border border-emerald-500 bg-emerald-900/40 px-2 font-mono text-emerald-200"
            >
              <span
                className={
                  isFirst({ added: i })
                    ? 'inline-flex h-6 w-6 items-center justify-center rounded-full border border-current'
                    : ''
                }
              >
                {a.mark === 'hansoku' ? '▲' : POINT_SYMBOLS[a.mark]}
              </span>
              <span className="font-sans text-xs">new ✕</span>
            </button>
          ),
        )}
        {bout && bout.marks.every((m) => m.side !== s) && !add.some((a) => a.side === s) && (
          <span className="self-center text-sm text-neutral-500">Nothing scored</span>
        )}
      </div>
      <div className="flex flex-wrap gap-1">
        {ADDABLE.map((mark) => (
          <Button
            key={mark}
            size="sm"
            tone="ghost"
            title={`Add ${mark === 'hansoku' ? 'a hansoku' : mark} for ${name(s)}`}
            onClick={() => setAdd([...add, { side: s, mark }])}
          >
            + {markLabel(mark)}
          </Button>
        ))}
      </div>
    </div>
  );

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-neutral-800 p-3">
      <h3 className="font-semibold">Correct the score or how it ended</h3>
      <p className="text-sm text-neutral-400">
        Take off a point or hansoku entered by mistake (✕), or add one that was missed. The{' '}
        {team ? 'bout and team results are' : 'result is'} worked out again from the corrected
        score. The original entries stay in the match history, marked as removed.
      </p>
      <p className="text-sm text-neutral-400">
        Points are listed in the order they were scored, and the first one is circled, as on the
        score sheets. If another point was really scored first, choose it under First point.
      </p>
      <ErrorText error={load.error} />
      {team && bouts && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Bout">
          {bouts.map((b, i) => (
            <Button
              key={i}
              size="sm"
              tone={i === boutIndex ? 'primary' : 'secondary'}
              onClick={() => pickBout(i)}
            >
              {b.label ?? `Bout ${i + 1}`}
            </Button>
          ))}
        </div>
      )}
      {bout && (
        <>
          {team && (
            <p className="text-sm text-neutral-400">
              {bout.label}: {resultText(bout.result)}
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {side('red')}
            {side('white')}
          </div>
          {firstChoices.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm text-neutral-400">
                First point{team ? ` of ${bout.label}` : ''}, in the order scored
              </span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="First point">
                {firstChoices.map((c) => (
                  <Button
                    key={JSON.stringify(c.key)}
                    size="sm"
                    tone={isFirst(c.key) ? 'primary' : 'secondary'}
                    aria-pressed={isFirst(c.key)}
                    onClick={() => setFirst(c.key)}
                  >
                    <span className={c.side === 'red' && !isFirst(c.key) ? 'text-red-400' : ''}>
                      {name(c.side)}
                    </span>{' '}
                    <span className="font-mono">{c.symbol}</span>
                    {c.added && <span className="text-xs"> (new)</span>}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      {endings.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-neutral-400">
            Ended by{team ? ` (${bout?.label})` : ''}: now {endedNow}. Change it only if it was
            recorded wrong. As scored works it out from the points: a win on points, a lead at time,
            or encho if the bout went to encho.
          </span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ended by">
            {endings.map((o) => {
              const on = JSON.stringify(o.key) === JSON.stringify(ending);
              return (
                <Button
                  key={JSON.stringify(o.key)}
                  size="sm"
                  tone={on ? 'primary' : 'secondary'}
                  aria-pressed={on}
                  onClick={() => setEnding(on ? null : o.key)}
                >
                  {o.label}
                </Button>
              );
            })}
          </div>
        </div>
      )}
      <ErrorText error={check.error} />
      {preview && (
        <div className="flex flex-col gap-2 rounded-lg bg-neutral-900 p-3 text-sm">
          <p>
            Corrected score{team ? ` (${bout?.label})` : ''}: <ScoreMarks score={preview.score} />
          </p>
          {team && preview.boutResult && <p>Bout: {resultText(preview.boutResult)}</p>}
          {!preview.needsWinner && (
            <p>
              Match result: {resultText(preview.before)}
              {preview.winnerChanged || preview.after?.resultType !== preview.before?.resultType
                ? ` → ${resultText(preview.after)}`
                : ' (unchanged)'}
            </p>
          )}
          {preview.needsWinner && (
            <div className="flex flex-col gap-2">
              <p className="text-amber-300">
                The corrected score no longer decides the match. Choose who wins (recorded as an
                admin result).
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(['red', 'white'] as const).map((s) => (
                  <Button
                    key={s}
                    size="sm"
                    tone={winner === s ? 'primary' : 'secondary'}
                    onClick={() => setWinner(s)}
                  >
                    {name(s)} wins
                  </Button>
                ))}
              </div>
            </div>
          )}
          {preview.winnerChanged && !preview.blocked && (
            <p className="text-amber-300">
              This changes the winner.
              {preview.after?.winner &&
                ` ${name(preview.after.winner)} takes their place in the next match, if there is one.`}
            </p>
          )}
          {preview.blocked && <p className="text-red-400">{preview.blocked}</p>}
        </div>
      )}
      {changed && (
        <Field label="Reason (required, kept in the match history)">
          <input
            className={inputClass}
            value={reason}
            maxLength={500}
            placeholder="e.g. Hansoku was meant for the match on court B"
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      )}
      <ErrorText error={save.error} />
      {changed && (
        <div className="flex gap-2">
          <Button
            tone={preview?.winnerChanged ? 'danger' : 'primary'}
            disabled={save.pending || !canSave}
            onClick={async () => {
              if (
                preview?.winnerChanged &&
                !window.confirm('This correction changes who won the match. Save it?')
              ) {
                return;
              }
              const ok = await save.run(() =>
                api('POST', `/api/matches/${match.id}/score-correction`, body(false)),
              );
              if (ok) onDone();
            }}
          >
            Save correction
          </Button>
          <Button tone="ghost" onClick={() => pickBout(boutIndex)}>
            Clear
          </Button>
        </div>
      )}
    </section>
  );
}
