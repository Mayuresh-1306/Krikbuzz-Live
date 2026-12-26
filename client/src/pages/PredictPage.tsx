import React from 'react';
import { Trophy } from 'lucide-react';
import type {
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
} from '../types';

interface PredictPageProps {
  nextOverInfo: { innings: number; over: number; label: string } | null;
  alreadyPredictedNext: PredictionRecord | undefined;
  predBusy: boolean;
  predFeedback: string | null;
  myPredictions: PredictionRecord[];
  leaderboard: LeaderboardEntry[];
  onPredict: (bucket: PredictionBucket) => void;
}

export function PredictPage({
  nextOverInfo,
  alreadyPredictedNext,
  predBusy,
  predFeedback,
  myPredictions,
  leaderboard,
  onPredict,
}: PredictPageProps) {
  return (
    <div className="page-two-col-even">
      <section className="card" aria-label="Over Predictions">
        <h2 className="card-title">
          <span>
            <Trophy size={16} color="#d97706" /> Predict Next Over
          </span>
        </h2>

        <p className="muted-meta" style={{ margin: 0 }}>
          Pick how many runs will be scored in the upcoming over before its first
          ball. Exact match earns <strong>10 pts</strong>, adjacent bucket earns{' '}
          <strong>3 pts</strong>.
        </p>

        {nextOverInfo ? (
          <div className="predict-box">
            <div style={{ fontWeight: 700, marginBottom: 8 }}>
              {nextOverInfo.label}
            </div>
            {alreadyPredictedNext ? (
              <div className="pill pill-live">
                Locked in: {alreadyPredictedNext.bucket} runs
              </div>
            ) : (
              <div className="bucket-grid">
                {(['0-5', '6-10', '11+'] as PredictionBucket[]).map((bucket) => (
                  <button
                    key={bucket}
                    type="button"
                    className="bucket-btn"
                    disabled={predBusy}
                    onClick={() => onPredict(bucket)}
                  >
                    {bucket} runs
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="empty-text">
            Final over of the innings is in progress — predictions are closed.
          </p>
        )}

        {predFeedback && (
          <div style={{ fontSize: '0.84rem', color: 'var(--brand-dark)', fontWeight: 600 }}>
            {predFeedback}
          </div>
        )}

        {myPredictions.length > 0 && (
          <div>
            <h3 className="sub-heading">Your Picks</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Over</th>
                    <th>Pick</th>
                    <th>Actual</th>
                    <th>Pts</th>
                  </tr>
                </thead>
                <tbody>
                  {myPredictions.map((p) => (
                    <tr key={p.id}>
                      <td>
                        Inn {p.innings} • Ov {p.over + 1}
                      </td>
                      <td>{p.bucket}</td>
                      <td>{p.actualRuns ?? 'Pending'}</td>
                      <td>
                        <strong>{p.points ?? '—'}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-label="Leaderboard">
        <h2 className="card-title">Live Leaderboard</h2>
        {leaderboard.length === 0 ? (
          <p className="empty-text">
            No predictions scored yet. Submit a pick to get on the board!
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Fan</th>
                  <th>Points</th>
                  <th>Exact</th>
                  <th>Picks</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((row) => (
                  <tr key={row.userId}>
                    <td>#{row.rank}</td>
                    <td style={{ fontWeight: 600 }}>{row.name}</td>
                    <td>
                      <strong>{row.points}</strong>
                    </td>
                    <td>{row.exactHits}</td>
                    <td>{row.totalPredictions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
