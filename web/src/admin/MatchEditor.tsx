import {
  courtLetter,
  RESULT_LABELS,
  positionLabel,
  RETURN_TO_QUEUE_REASONS,
  sideName,
  teamPositions,
  toShimpanIds,
  type AdminMatchDto,
  type EntryDto,
  type PlayerDto,
  type Side,
  type TeamDto,
} from '@kendo/shared';
import { useEffect, useState } from 'react';
import { matchCompetitors, ShimpanFields } from '../components/ShimpanFields.js';
import { api } from './api.js';
import { ScoreCorrectionEditor } from './ScoreCorrection.js';
import { Button, ErrorText, Field, inputClass, Modal, useAction } from './ui.js';

/**
 * Admin edits for one match: change or swap players before it starts, and set or
 * correct its result or its score. Every change is logged in the match's event history by the server.
 */
export function MatchEditor({ match, onClose }: { match: AdminMatchDto; onClose: () => void }) {
  const waiting = match.status === 'scheduled' || match.status === 'on_deck';
  const title = `Match ${match.matchNumber ?? ''}${match.roundLabel ? ` · ${match.roundLabel}` : ''}`;
  return (
    <Modal title={title} onClose={onClose}>
      <p className="text-sm text-neutral-400">
        {match.divisionName}
        {match.courtNumber !== null && ` · Court ${courtLetter(match.courtNumber)}`}
        {match.status === 'completed' && match.winnerSide && match.resultType && (
          <>
            {' '}
            · {match[match.winnerSide]?.name ?? sideName(match.winnerSide)} won (
            {RESULT_LABELS[match.resultType]})
          </>
        )}
        {match.status === 'in_progress' && ' · on court now'}
      </p>
      {match.status === 'in_progress' && <ReturnToQueueForm matchId={match.id} onDone={onClose} />}
      {(waiting || match.started) && match.format === 'team' && match.lineup && (
        <LineupEditor match={match} onDone={onClose} />
      )}
      {waiting && match.format !== 'team' && match.divisionId !== null && (
        <PlayersEditor match={match} divisionId={match.divisionId} onDone={onClose} />
      )}
      <StageEditor match={match} onDone={onClose} />
      <ShimpanEditor match={match} onDone={onClose} />
      <RecordedByEditor match={match} onDone={onClose} />
      {match.status === 'completed' && match.started && match.resultType !== 'bye' && (
        <ScoreCorrectionEditor match={match} onDone={onClose} />
      )}
      {match.red && match.white ? (
        <ResultEditor match={match} onDone={onClose} />
      ) : (
        <p className="text-sm text-neutral-400">A result can be set once both players are known.</p>
      )}
    </Modal>
  );
}

/** The match's shushin and fukushin: before, during or after it, for the record. */
function ShimpanEditor({ match, onDone }: { match: AdminMatchDto; onDone: () => void }) {
  const [draft, setDraft] = useState(() => toShimpanIds(match.shimpan));
  const [note, setNote] = useState('');
  const [players, setPlayers] = useState<PlayerDto[] | null>(null);
  const save = useAction();
  const load = useAction();
  const runLoad = load.run;
  useEffect(() => {
    void runLoad(async () => setPlayers(await api<PlayerDto[]>('GET', '/api/players')));
  }, [runLoad]);
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-neutral-800 p-3">
      <h3 className="font-semibold">Shimpan</h3>
      <p className="text-sm text-neutral-400">
        Who refereed this match. Can be filled in or corrected at any time, even after the match;
        each change is kept in the match history.
      </p>
      <ErrorText error={load.error} />
      <ShimpanFields
        value={draft}
        onChange={setDraft}
        people={players ?? []}
        courtNumber={match.courtNumber}
        competitors={matchCompetitors(match, players ?? [])}
        selectClassName={inputClass}
        disabled={players === null}
      />
      <Field label="Note (optional, kept in the match history)">
        <input
          className={inputClass}
          value={note}
          placeholder="e.g. From the shimpan table's sheet"
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <ErrorText error={save.error} />
      <div>
        <Button
          tone="primary"
          disabled={save.pending || players === null}
          onClick={async () => {
            const ok = await save.run(() =>
              api('PUT', `/api/matches/${match.id}/shimpan`, { ...draft, note }),
            );
            if (ok) onDone();
          }}
        >
          Save shimpan
        </Button>
      </div>
    </section>
  );
}

/** The stage label, e.g. "Semifinal A": changeable at any time, even after the match. */
function StageEditor({ match, onDone }: { match: AdminMatchDto; onDone: () => void }) {
  const [label, setLabel] = useState(match.label ?? '');
  const [note, setNote] = useState('');
  const save = useAction();
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-neutral-800 p-3">
      <h3 className="font-semibold">Stage</h3>
      <p className="text-sm text-neutral-400">
        Shown on the screens and reports. Can be changed at any time, even after the match; each
        change is kept in the match history.
      </p>
      <Field label="Stage" hint="e.g. Semifinal A or Final; leave empty for none">
        <input
          className={inputClass}
          value={label}
          maxLength={50}
          placeholder={match.label === null ? (match.roundLabel ?? '') : ''}
          onChange={(e) => setLabel(e.target.value)}
        />
      </Field>
      <Field label="Note (optional, kept in the match history)">
        <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <ErrorText error={save.error} />
      <div>
        <Button
          tone="primary"
          disabled={save.pending || label.trim() === (match.label ?? '')}
          onClick={async () => {
            const ok = await save.run(() =>
              api('PUT', `/api/matches/${match.id}/label`, { label, note }),
            );
            if (ok) onDone();
          }}
        >
          Save stage
        </Button>
      </div>
    </section>
  );
}

/** Who kept the score sheet: printed on the division report, blank until noted. */
function RecordedByEditor({ match, onDone }: { match: AdminMatchDto; onDone: () => void }) {
  const [name, setName] = useState(match.recordedBy ?? '');
  const save = useAction();
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-neutral-800 p-3">
      <h3 className="font-semibold">Recorded by</h3>
      <Field label="Score keeper (shown on the division report)">
        <input
          className={inputClass}
          value={name}
          maxLength={100}
          placeholder="e.g. Maria Santos"
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <ErrorText error={save.error} />
      <div>
        <Button
          tone="primary"
          disabled={save.pending || name.trim() === (match.recordedBy ?? '')}
          onClick={async () => {
            const ok = await save.run(() =>
              api('PUT', `/api/matches/${match.id}/recorded-by`, { name }),
            );
            if (ok) onDone();
          }}
        >
          Save
        </Button>
      </div>
    </section>
  );
}

/** Take a match that is on a court back to the front of its queue; clears its scores. */
export function ReturnToQueueForm({ matchId, onDone }: { matchId: number; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const save = useAction();
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-neutral-800 p-3">
      <h3 className="font-semibold">Return to queue</h3>
      <p className="text-sm text-neutral-400">
        Takes this match off the court and puts it back at the front of the court's queue. Points,
        hansoku and time recorded so far are cleared, so it starts fresh when loaded again.
      </p>
      <div className="flex flex-wrap gap-2">
        {RETURN_TO_QUEUE_REASONS.map((r) => (
          <Button key={r} size="sm" onClick={() => setReason(r)}>
            {r}
          </Button>
        ))}
      </div>
      <Field label="Reason (required, kept in the match history)">
        <input
          className={inputClass}
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <ErrorText error={save.error} />
      <div>
        <Button
          tone="danger"
          disabled={save.pending || !reason.trim()}
          onClick={async () => {
            const ok = await save.run(() =>
              api('POST', `/api/matches/${matchId}/return-to-queue`, { reason }),
            );
            if (ok) onDone();
          }}
        >
          Return to queue
        </Button>
      </div>
    </section>
  );
}

function PlayersEditor({
  match,
  divisionId,
  onDone,
}: {
  match: AdminMatchDto;
  divisionId: number;
  onDone: () => void;
}) {
  const [entries, setEntries] = useState<EntryDto[] | null>(null);
  const [red, setRed] = useState(match.red ? String(match.red.entryId) : '');
  const [white, setWhite] = useState(match.white ? String(match.white.entryId) : '');
  const [note, setNote] = useState('');
  const save = useAction();
  const load = useAction();

  const runLoad = load.run;
  useEffect(() => {
    void runLoad(async () =>
      setEntries(await api<EntryDto[]>('GET', `/api/divisions/${divisionId}/entries`)),
    );
  }, [divisionId, runLoad]);

  const option = (e: EntryDto) => (
    <option key={e.id} value={e.id}>
      {e.name}
      {e.dojo ? ` — ${e.dojo}` : ''}
    </option>
  );

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-neutral-800 p-3">
      <h3 className="font-semibold">Players</h3>
      <ErrorText error={load.error} />
      <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
        <Field label="Red (aka)">
          <select className={inputClass} value={red} onChange={(e) => setRed(e.target.value)}>
            <option value="">TBD</option>
            {entries?.map(option)}
          </select>
        </Field>
        <Button
          title="Swap red and white"
          onClick={() => {
            setRed(white);
            setWhite(red);
          }}
        >
          ⇄
        </Button>
        <Field label="White (shiro)">
          <select className={inputClass} value={white} onChange={(e) => setWhite(e.target.value)}>
            <option value="">TBD</option>
            {entries?.map(option)}
          </select>
        </Field>
      </div>
      <Field label="Note (optional)">
        <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <ErrorText error={save.error} />
      <div>
        <Button
          tone="primary"
          disabled={save.pending || entries === null}
          onClick={async () => {
            const ok = await save.run(() =>
              api('PUT', `/api/matches/${match.id}/players`, {
                redEntryId: red ? Number(red) : null,
                whiteEntryId: white ? Number(white) : null,
                note,
              }),
            );
            if (ok) onDone();
          }}
        >
          Save players
        </Button>
      </div>
    </section>
  );
}

function ResultEditor({ match, onDone }: { match: AdminMatchDto; onDone: () => void }) {
  const [winner, setWinner] = useState<Side | null>(match.winnerSide);
  const [reason, setReason] = useState('');
  const save = useAction();
  const correcting = match.status === 'completed';

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-neutral-800 p-3">
      <h3 className="font-semibold">{correcting ? 'Correct the result' : 'Set the result'}</h3>
      <p className="text-sm text-neutral-400">
        {correcting
          ? 'Use this if the result was entered wrongly. The winner moves on in the bracket unless their next match has already been played.'
          : 'For a forfeit, no-show or a decision made off the court. This ends the match.'}
      </p>
      <div className="grid grid-cols-2 gap-3">
        {(['red', 'white'] as const).map((side) => (
          <button
            key={side}
            type="button"
            aria-pressed={winner === side}
            aria-label={`${match[side]?.name ?? sideName(side)} wins`}
            onClick={() => setWinner(side)}
            className={`min-h-14 rounded-xl border-2 px-3 font-semibold ${
              winner === side
                ? 'border-amber-400 bg-amber-400/20'
                : 'border-neutral-700 bg-neutral-800'
            }`}
          >
            <span className={side === 'red' ? 'text-red-400' : ''}>{match[side]?.name}</span> wins
          </button>
        ))}
      </div>
      <Field label="Reason (required, kept in the match history)">
        <input
          className={inputClass}
          value={reason}
          placeholder={
            correcting ? 'e.g. Point entered for the wrong side' : 'e.g. White did not show'
          }
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <ErrorText error={save.error} />
      <div>
        <Button
          tone={correcting ? 'danger' : 'primary'}
          disabled={save.pending || winner === null || !reason.trim()}
          onClick={async () => {
            if (correcting && !window.confirm('Change the recorded result of this match?')) return;
            const ok = await save.run(() =>
              api('PUT', `/api/matches/${match.id}/result`, { winner, reason }),
            );
            if (ok) onDone();
          }}
        >
          {correcting ? 'Correct result' : 'Set result'}
        </Button>
      </div>
    </section>
  );
}

/**
 * Who fights each position in a team match. Starts from the team's roster order; any
 * registered player can stand in, and an empty position is a fusensho for the opponent.
 * Until a team has finished a match, it fights exactly as on its team sheet. Once the
 * match is on a court or finished, this corrects who really fought, with a reason.
 */
function LineupEditor({ match, onDone }: { match: AdminMatchDto; onDone: () => void }) {
  const lineup = match.lineup ?? { red: [], white: [] };
  const ids = (side: Side) => lineup[side].map((m) => (m ? String(m.playerId) : ''));
  const [draft, setDraft] = useState({ red: ids('red'), white: ids('white') });
  const [note, setNote] = useState('');
  const [players, setPlayers] = useState<PlayerDto[] | null>(null);
  const [teams, setTeams] = useState<TeamDto[]>([]);
  const save = useAction();
  const load = useAction();
  const correcting = match.status === 'in_progress' || match.status === 'completed';
  const size = lineup.red.length;
  const labels = teamPositions(size === 3 ? 3 : 5).map(positionLabel);

  const runLoad = load.run;
  useEffect(() => {
    void runLoad(async () => {
      const [p, t] = await Promise.all([
        api<PlayerDto[]>('GET', '/api/players'),
        api<TeamDto[]>('GET', '/api/teams'),
      ]);
      setPlayers(p);
      setTeams(t);
    });
  }, [runLoad]);

  const teamOf = (side: Side) => teams.find((t) => t.id === match[side]?.teamId);
  /** Before its first finished match a team fights exactly as on its team sheet. */
  const locked = (side: Side) => !correcting && teamOf(side)?.finishedCount === 0;
  const sheet = (side: Side) =>
    labels.map((_, i) =>
      String(teamOf(side)?.members.find((m) => m.position === i)?.playerId ?? ''),
    );
  /** What is shown and saved: the team sheet for a locked team, else the edited lineup. */
  const current = (side: Side) => (locked(side) ? sheet(side) : draft[side]);
  const setSide = (side: Side, next: string[]) => setDraft({ ...draft, [side]: next });

  const picked = new Set([...current('red'), ...current('white')].filter(Boolean));
  const select = (side: Side, i: number) => {
    const roster = new Set(teamOf(side)?.members.map((m) => m.playerId));
    const value = current(side)[i] ?? '';
    const option = (p: PlayerDto) => (
      <option key={p.id} value={p.id} disabled={picked.has(String(p.id)) && String(p.id) !== value}>
        {p.name}
        {p.rank ? ` (${p.rank})` : ''}
      </option>
    );
    return (
      <select
        className={`${inputClass} disabled:opacity-70`}
        disabled={locked(side)}
        aria-label={`${match[side]?.name ?? sideName(side)} ${labels[i]}`}
        value={value}
        onChange={(e) => {
          const next = draft[side].slice();
          next[i] = e.target.value;
          setSide(side, next);
        }}
      >
        <option value="">Empty (fusensho)</option>
        <optgroup label="Team">{players?.filter((p) => roster.has(p.id)).map(option)}</optgroup>
        <optgroup label="Substitutes">
          {players?.filter((p) => !roster.has(p.id)).map(option)}
        </optgroup>
      </select>
    );
  };
  const swap = (side: Side, i: number) => {
    const next = draft[side].slice();
    [next[i], next[i + 1]] = [next[i + 1] ?? '', next[i] ?? ''];
    setSide(side, next);
  };
  const swapButton = (side: Side, i: number) =>
    locked(side) ? (
      <span />
    ) : (
      <button
        type="button"
        title={`Swap ${labels[i]} and ${labels[i + 1]}`}
        aria-label={`Swap ${match[side]?.name ?? sideName(side)} ${labels[i]} and ${labels[i + 1]}`}
        onClick={() => swap(side, i)}
        className="justify-self-center rounded-md px-2 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
      >
        ⇅
      </button>
    );
  const lockedNames = (['red', 'white'] as const)
    .filter(locked)
    .map((side) => match[side]?.name ?? sideName(side));

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-neutral-800 p-3">
      <h3 className="font-semibold">{correcting ? 'Correct the lineup' : 'Lineup'}</h3>
      <p className="text-sm text-neutral-400">
        {correcting
          ? 'Who really fought each position, e.g. a change on the day that was not entered. Points, hansoku and bout results stay with their position; only the names change, and the report strikes through the old ones. A later match this team moved on to with this lineup is updated too, unless it has started or its lineup was changed.'
          : 'Who fights each position. Changes are possible until the match is loaded on a court, and each one is kept in the match history.'}
      </p>
      {lockedNames.length > 0 && (
        <p className="text-sm text-amber-300">
          {lockedNames.join(' and ')} {lockedNames.length > 1 ? 'have' : 'has'} not finished a match
          yet, so {lockedNames.length > 1 ? 'they fight' : 'it fights'} as submitted on the team
          sheet. Swaps and substitutes are possible from the next match.
        </p>
      )}
      <ErrorText error={load.error} />
      <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-x-2 gap-y-1 text-sm">
        <span />
        <span className="font-semibold text-red-400">{match.red?.name}</span>
        <span className="font-semibold">{match.white?.name}</span>
        {labels.map((label, i) => (
          <div key={label} className="contents">
            <span className="pr-2 text-neutral-400">{label}</span>
            {select('red', i)}
            {select('white', i)}
            {i < labels.length - 1 && (
              <>
                <span />
                {swapButton('red', i)}
                {swapButton('white', i)}
              </>
            )}
          </div>
        ))}
      </div>
      <Field
        label={
          correcting
            ? 'Reason (required, kept in the match history)'
            : 'Note (optional, kept in the match history)'
        }
      >
        <input
          className={inputClass}
          value={note}
          maxLength={500}
          placeholder={
            correcting
              ? 'e.g. Senpo arrived late; substitute fought'
              : 'e.g. Team asked to swap chuken and fukusho'
          }
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <ErrorText error={save.error} />
      <div>
        <Button
          tone={correcting ? 'danger' : 'primary'}
          disabled={
            save.pending ||
            players === null ||
            (locked('red') && locked('white')) ||
            (correcting && !note.trim())
          }
          onClick={async () => {
            if (correcting && !window.confirm('Change who is recorded as fighting this match?')) {
              return;
            }
            const toIds = (side: Side) => current(side).map((v) => (v ? Number(v) : null));
            const ok = await save.run(() =>
              api('PUT', `/api/matches/${match.id}/lineup`, {
                red: toIds('red'),
                white: toIds('white'),
                note,
              }),
            );
            if (ok) onDone();
          }}
        >
          {correcting ? 'Correct lineup' : 'Save lineup'}
        </Button>
      </div>
    </section>
  );
}
