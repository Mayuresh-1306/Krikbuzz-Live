import React from 'react';
import { Mic, MicOff, Search, Volume2 } from 'lucide-react';

interface AskPageProps {
  askInput: string;
  askAnswer: string | null;
  askBusy: boolean;
  listening: boolean;
  speakAnswers: boolean;
  onAskInputChange: (val: string) => void;
  onAskSubmit: (e: React.FormEvent) => void;
  onQuickAsk: (q: string) => void;
  onVoiceAsk: () => void;
  onToggleSpeak: () => void;
}

const PRESETS = [
  'Who is the top scorer?',
  'What is the run rate?',
  'Who took the most wickets?',
  'Who is batting right now?',
  'What happened in the last 6 balls?',
];

export function AskPage({
  askInput,
  askAnswer,
  askBusy,
  listening,
  speakAnswers,
  onAskInputChange,
  onAskSubmit,
  onQuickAsk,
  onVoiceAsk,
  onToggleSpeak,
}: AskPageProps) {
  return (
    <section className="card narrow-page" aria-label="Ask the Match">
      <h2 className="card-title">
        <span>
          <Search size={16} color="#009270" /> Ask the Match
        </span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onToggleSpeak}
          aria-label="Toggle voice output"
          title="Read answers aloud"
        >
          <Volume2 size={14} color={speakAnswers ? '#009270' : undefined} />
          <span>{speakAnswers ? 'Voice On' : 'Voice Off'}</span>
        </button>
      </h2>

      <p className="muted-meta" style={{ margin: 0 }}>
        Ask anything about live scores, batters, bowlers, or recent overs. Answers
        come strictly from recorded match data.
      </p>

      <form className="input-row" onSubmit={onAskSubmit}>
        <input
          className="input"
          value={askInput}
          onChange={(e) => onAskInputChange(e.target.value)}
          placeholder="e.g. Who is the top scorer?"
          aria-label="Ask a question about the match"
        />
        <button
          type="button"
          className="btn"
          onClick={onVoiceAsk}
          aria-label="Voice ask"
          title="Speak your question"
        >
          {listening ? <MicOff size={16} color="#dc2626" /> : <Mic size={16} />}
        </button>
        <button type="submit" className="btn btn-primary" disabled={askBusy}>
          {askBusy ? 'Checking...' : 'Ask'}
        </button>
      </form>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className="btn btn-sm"
            onClick={() => onQuickAsk(preset)}
          >
            {preset}
          </button>
        ))}
      </div>

      {askAnswer && (
        <div className="ask-answer-box" role="status">
          {askAnswer}
        </div>
      )}
    </section>
  );
}
