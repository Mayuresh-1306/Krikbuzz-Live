import React from 'react';
import { Activity } from 'lucide-react';
import type { BallEvent, InningsSummary, MatchScorecard } from '../types';

interface LivePageProps {
  scorecard: MatchScorecard;
  balls: BallEvent[];
  summaries: InningsSummary[];
  formatBallChip: (b: BallEvent) => { label: string; cls: string };
}

export function LivePage({
  scorecard,
  balls,
  summaries,
  formatBallChip,
}: LivePageProps) {
  return (
    <div className="page-two-col">
      <section className="card" aria-label="Ball-by-Ball Commentary">
        <h2 className="card-title">
          <span>
            <Activity size={16} color="#009270" /> Ball-by-Ball Commentary
          </span>
          <span className="muted-meta">Ball #{scorecard.latestSeq}</span>
        </h2>

        {balls.length === 0 ? (
          <p className="empty-text">Waiting for the first delivery...</p>
        ) : (
          <div className="feed-list">
            {balls.map((b) => {
              const chip = formatBallChip(b);
              return (
                <div key={b.seq} className="feed-item">
                  <div className="feed-over">
                    {b.over}.{b.ballInOver}
                  </div>
                  <span className={`ball-chip ${chip.cls}`}>{chip.label}</span>
                  <div className="feed-body">
                    <div className="feed-players">
                      {b.bowler} to {b.striker}
                    </div>
                    <div className="feed-comm">
                      {b.commentary ?? `${b.totalRuns} run${b.totalRuns === 1 ? '' : 's'}.`}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <aside className="side-stack">
        <section className="card" aria-label="Current Partnership and Bowler">
          <h2 className="card-title">At the Crease</h2>
          <div className="stat-list">
            <div className="stat-row">
              <span className="stat-label">Striker</span>
              <span>
                <strong>{scorecard.striker?.name ?? '—'}</strong>{' '}
                {scorecard.striker &&
                  `${scorecard.striker.runs}* (${scorecard.striker.balls})`}
              </span>
            </div>
            <div className="stat-row">
              <span className="stat-label">Non-Striker</span>
              <span>
                <strong>{scorecard.nonStriker?.name ?? '—'}</strong>{' '}
                {scorecard.nonStriker &&
                  `${scorecard.nonStriker.runs} (${scorecard.nonStriker.balls})`}
              </span>
            </div>
            <div className="stat-row">
              <span className="stat-label">Bowler</span>
              <span>
                <strong>{scorecard.currentBowler?.name ?? '—'}</strong>{' '}
                {scorecard.currentBowler &&
                  `${scorecard.currentBowler.wickets}-${scorecard.currentBowler.runs} (${scorecard.currentBowler.overs})`}
              </span>
            </div>
          </div>
        </section>

        {summaries.length > 0 && (
          <section className="card" aria-label="Innings Highlights">
            <h2 className="card-title">Innings Highlights</h2>
            {summaries.map((s) => (
              <div key={`${s.cycle}-${s.innings}`} className="summary-block">
                <strong>
                  {s.battingTeam}: {s.runs}/{s.wickets} ({s.overs} ov)
                </strong>
                <ul className="summary-list">
                  {s.highlights.map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}
      </aside>
    </div>
  );
}
