import {
  formatTeamTally,
  scoreMarks,
  type MatchHistoryDto,
  type ScoreSummary,
  type Side,
  type TeamMatchSummary,
} from '@kendo/shared';

/**
 * A match score like "(M) K – D": the first point of the match is circled, as on the
 * scoreboard; the rest are plain letters. Renders nothing for a match not yet played.
 */
export function ScoreMarks({ score }: { score: ScoreSummary | null }) {
  if (!score) return null;
  const side = (s: Side) => {
    if (scoreMarks(score, s).length === 0 && score.hansoku[s] === 0) {
      return <span className="px-0.5 text-neutral-500">·</span>;
    }
    return <SideMarks score={score} side={s} />;
  };
  return (
    <span className="inline-flex items-center font-mono whitespace-nowrap">
      {side('red')}
      <span className="mx-1 text-neutral-500">–</span>
      {side('white')}
      {score.encho && <span className="ml-1.5 font-sans text-xs text-neutral-400">(encho)</span>}
    </span>
  );
}

/** A match's score: point marks, or for a team match its bout wins and ippon. */
export function MatchScore({ match }: { match: Pick<MatchHistoryDto, 'score' | 'team'> }) {
  if (match.team) {
    return <span className="whitespace-nowrap">{formatTeamTally(match.team)}</span>;
  }
  return <ScoreMarks score={match.score} />;
}

/**
 * One side's marks in a bout, without the other side or the separator. Red is on the left,
 * so its marks grow right to left from the middle, with its ▲ on the outside.
 */
function SideMarks({ score, side }: { score: ScoreSummary; side: Side }) {
  const marks = scoreMarks(score, side);
  const fouls = score.hansoku[side];
  return (
    <span
      className={`inline-flex items-center font-mono whitespace-nowrap ${
        side === 'red' ? 'flex-row-reverse' : ''
      }`}
    >
      {marks.map((m, i) => (
        <span
          key={i}
          className={`inline-flex size-[1.5em] items-center justify-center rounded-full border ${
            m.first ? 'border-current' : 'border-transparent'
          }`}
        >
          {m.symbol}
        </span>
      ))}
      {fouls > 0 && (
        <span
          className={`${side === 'red' ? 'mr-1' : 'ml-1'} text-xs text-amber-300`}
          title={`${fouls} hansoku`}
        >
          {'▲'.repeat(fouls)}
        </span>
      )}
    </span>
  );
}

/** A team match bout by bout: who fought each position and the points they took. */
export function TeamBouts({ team }: { team: TeamMatchSummary }) {
  return (
    <table className="w-full text-sm">
      <tbody className="divide-y divide-neutral-800">
        {team.bouts.map((b, i) => {
          const won = (side: Side) =>
            b.finished && b.winner === side ? 'font-bold text-white' : '';
          return (
            <tr key={i}>
              <td className="w-20 py-1.5 pr-2 text-xs font-medium tracking-wide text-neutral-500 uppercase">
                {b.label}
              </td>
              <td className={`pr-2 text-right ${won('red')}`}>
                {b.red?.name ?? <span className="text-neutral-600 italic">—</span>}
              </td>
              <td className="w-20 pr-1 text-right">
                <SideMarks score={b.score} side="red" />
              </td>
              <td className="w-14 text-center text-xs text-neutral-400">
                {b.endMark ?? (b.finished ? '' : '–')}
              </td>
              <td className="w-20 pl-1">
                <SideMarks score={b.score} side="white" />
              </td>
              <td className={`pl-2 ${won('white')}`}>
                {b.white?.name ?? <span className="text-neutral-600 italic">—</span>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
