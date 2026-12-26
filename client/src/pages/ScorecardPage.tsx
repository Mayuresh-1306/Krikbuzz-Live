import React from 'react';
import { ClipboardList } from 'lucide-react';
import type { MatchScorecard } from '../types';

interface ScorecardPageProps {
  scorecard: MatchScorecard;
}

export function ScorecardPage({ scorecard }: ScorecardPageProps) {
  return (
    <div className="page-stack">
      {scorecard.inningsScores.map((inn) => {
        const batters = scorecard.battingCard[inn.innings] ?? [];
        const bowlers = scorecard.bowlingCard[inn.innings] ?? [];
        return (
          <section
            key={inn.innings}
            className="card"
            aria-label={`${inn.battingTeam} Scorecard`}
          >
            <h2 className="card-title">
              <span>
                <ClipboardList size={16} color="#009270" /> {inn.battingTeam} — Innings{' '}
                {inn.innings}
              </span>
              <span>
                {inn.runs}/{inn.wickets} ({inn.overs} ov • RR {inn.runRate})
              </span>
            </h2>

            {batters.length === 0 ? (
              <p className="empty-text">Innings has not started yet.</p>
            ) : (
              <div className="page-two-col-even">
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Batter</th>
                        <th>R</th>
                        <th>B</th>
                        <th>4s</th>
                        <th>6s</th>
                        <th>SR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {batters.map((bat) => (
                        <tr key={bat.name}>
                          <td>
                            <div style={{ fontWeight: 600 }}>
                              {bat.name}
                              {!bat.out && '*'}
                            </div>
                            <div className="muted-sub">
                              {bat.out ? bat.dismissal : 'not out'}
                            </div>
                          </td>
                          <td>
                            <strong>{bat.runs}</strong>
                          </td>
                          <td>{bat.balls}</td>
                          <td>{bat.fours}</td>
                          <td>{bat.sixes}</td>
                          <td>{bat.strikeRate}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Bowler</th>
                        <th>O</th>
                        <th>R</th>
                        <th>W</th>
                        <th>Econ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bowlers.map((bw) => (
                        <tr key={bw.name}>
                          <td style={{ fontWeight: 600 }}>{bw.name}</td>
                          <td>{bw.overs}</td>
                          <td>{bw.runs}</td>
                          <td>
                            <strong>{bw.wickets}</strong>
                          </td>
                          <td>{bw.economy}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
