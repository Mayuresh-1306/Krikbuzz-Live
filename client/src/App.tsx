import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BellOff,
  ClipboardList,
  LogIn,
  LogOut,
  MessageSquare,
  Pause,
  Play,
  Search,
  Shield,
  StepForward,
  Trophy,
  User as UserIcon,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api, ApiError } from './api';
import type {
  BallEvent,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchScorecard,
  PredictionBucket,
  PredictionRecord,
  User,
} from './types';
import { LivePage } from './pages/LivePage';
import { ScorecardPage } from './pages/ScorecardPage';
import { PredictPage } from './pages/PredictPage';
import { ChatPage } from './pages/ChatPage';
import { AskPage } from './pages/AskPage';

type ActivePage = 'live' | 'scorecard' | 'predict' | 'chat' | 'ask';

const MATCH_ID = 'demo';
const CACHE_KEY = 'krikbuzz_cached_scorecard';
const AUTH_KEY = 'krikbuzz_auth';

const NAV_ITEMS: Array<{
  id: ActivePage;
  label: string;
  mobileLabel: string;
  icon: typeof Activity;
}> = [
  { id: 'live', label: 'Live Commentary', mobileLabel: 'Live', icon: Activity },
  { id: 'scorecard', label: 'Scorecard', mobileLabel: 'Card', icon: ClipboardList },
  { id: 'predict', label: 'Predict & Rank', mobileLabel: 'Predict', icon: Trophy },
  { id: 'chat', label: 'Fan Chat', mobileLabel: 'Chat', icon: MessageSquare },
  { id: 'ask', label: 'Ask Match', mobileLabel: 'Ask', icon: Search },
];

function getInitialPage(): ActivePage {
  const hash = window.location.hash.replace('#', '') as ActivePage;
  if (['live', 'scorecard', 'predict', 'chat', 'ask'].includes(hash)) {
    return hash;
  }
  return 'live';
}

function formatBallChip(b: BallEvent): { label: string; cls: string } {
  if (b.isWicket) return { label: 'W', cls: 'wicket' };
  if (b.extraType === 'wide') return { label: `${b.totalRuns}Wd`, cls: 'extra' };
  if (b.extraType === 'noball') return { label: `${b.totalRuns}Nb`, cls: 'extra' };
  if (b.batsmanRuns === 6) return { label: '6', cls: 'six' };
  if (b.batsmanRuns === 4) return { label: '4', cls: 'four' };
  return { label: String(b.totalRuns), cls: '' };
}

export default function App() {
  const [page, setPage] = useState<ActivePage>(getInitialPage);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);

  const [scorecard, setScorecard] = useState<MatchScorecard | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [simRunning, setSimRunning] = useState(true);

  const [token, setToken] = useState<string | null>(() => {
    try {
      const saved = localStorage.getItem(AUTH_KEY);
      return saved ? (JSON.parse(saved).token as string) : null;
    } catch {
      return null;
    }
  });
  const [user, setUser] = useState<User | null>(() => {
    try {
      const saved = localStorage.getItem(AUTH_KEY);
      return saved ? (JSON.parse(saved).user as User) : null;
    } catch {
      return null;
    }
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [chatInput, setChatInput] = useState('');
  const [chatFeedback, setChatFeedback] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);

  const [askInput, setAskInput] = useState('');
  const [askAnswer, setAskAnswer] = useState<string | null>(null);
  const [askBusy, setAskBusy] = useState(false);

  const [predFeedback, setPredFeedback] = useState<string | null>(null);
  const [predBusy, setPredBusy] = useState(false);

  const [wicketAlerts, setWicketAlerts] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakAnswers, setSpeakAnswers] = useState(false);

  const lastSeqRef = useRef<number>(0);
  const wicketAlertsRef = useRef<boolean>(false);
  wicketAlertsRef.current = wicketAlerts;

  const navigateTo = (nextPage: ActivePage) => {
    setPage(nextPage);
    window.location.hash = nextPage;
  };

  useEffect(() => {
    const onHashChange = () => setPage(getInitialPage());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const triggerWicketNotification = useCallback((ball: BallEvent) => {
    if (!wicketAlertsRef.current || typeof Notification === 'undefined') return;
    if (Notification.permission !== 'granted') return;
    const title = `WICKET! ${ball.dismissedPlayer ?? ball.striker} OUT`;
    const body = `${ball.bowler} strikes (${ball.over}.${ball.ballInOver} ov) — ${ball.battingTeam}`;
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, { body, icon: '/icon.svg' }))
        .catch(() => new Notification(title, { body }));
    } else {
      new Notification(title, { body });
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const bundle = await api.getMatchBundle(MATCH_ID);
      setScorecard(bundle.scorecard);
      setBalls(bundle.scorecard.recentBalls);
      setSummaries(bundle.summaries);
      setChat(bundle.chat);
      setLeaderboard(bundle.leaderboard);
      setSimRunning(bundle.simulatorRunning);
      lastSeqRef.current = bundle.scorecard.latestSeq;
      localStorage.setItem(CACHE_KEY, JSON.stringify(bundle.scorecard));
    } catch (err) {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        setScorecard(JSON.parse(cached) as MatchScorecard);
        setError('Offline mode: showing last cached scorecard.');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load match data');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!token) {
      setMyPredictions([]);
      return;
    }
    api
      .getMyPredictions(MATCH_ID, token)
      .then((res) => setMyPredictions(res.predictions))
      .catch(() => undefined);
  }, [token, scorecard?.match.currentCycle]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const since = lastSeqRef.current;
      const wsUrl = `${proto}//${window.location.host}/ws?matchId=${MATCH_ID}&since=${since}`;
      setWsStatus(since > 0 ? 'reconnecting' : 'connecting');

      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        if (!disposed) setWsStatus('live');
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'ball') {
            const ball = msg as BallEvent & { scorecard?: MatchScorecard };
            if (ball.seq > lastSeqRef.current) {
              lastSeqRef.current = ball.seq;
            }
            setBalls((prev) => {
              if (prev.some((b) => b.seq === ball.seq)) return prev;
              return [ball, ...prev].slice(0, 40);
            });
            if (ball.scorecard) {
              setScorecard(ball.scorecard);
              localStorage.setItem(CACHE_KEY, JSON.stringify(ball.scorecard));
            }
            if (ball.isWicket) {
              triggerWicketNotification(ball);
            }
          } else if (msg.type === 'commentary') {
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b
              )
            );
          } else if (msg.type === 'match_state' && msg.scorecard) {
            setScorecard(msg.scorecard);
            localStorage.setItem(CACHE_KEY, JSON.stringify(msg.scorecard));
          } else if (msg.type === 'chat' && msg.message) {
            setChat((prev) => {
              if (prev.some((m) => m.id === msg.message.id)) return prev;
              return [...prev.slice(-49), msg.message];
            });
          } else if (msg.type === 'leaderboard' && Array.isArray(msg.leaderboard)) {
            setLeaderboard(msg.leaderboard);
            if (token) {
              api
                .getMyPredictions(MATCH_ID, token)
                .then((r) => setMyPredictions(r.predictions))
                .catch(() => undefined);
            }
          } else if (msg.type === 'innings_summary' && msg.summary) {
            setSummaries((prev) => {
              if (
                prev.some(
                  (s) =>
                    s.cycle === msg.summary.cycle &&
                    s.innings === msg.summary.innings
                )
              ) {
                return prev;
              }
              return [...prev, msg.summary];
            });
          }
        } catch {
          // Ignore malformed WS frames
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsStatus('reconnecting');
        reconnectTimer = window.setTimeout(connect, 1800);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [token, triggerWicketNotification]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res =
        authMode === 'signup'
          ? await api.signup(authEmail, authPassword, authName)
          : await api.login(authEmail, authPassword);
      setToken(res.token);
      setUser(res.user);
      localStorage.setItem(AUTH_KEY, JSON.stringify(res));
      setAuthModalOpen(false);
      setAuthPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    localStorage.removeItem(AUTH_KEY);
  };

  const toggleWicketAlerts = async () => {
    if (wicketAlerts) {
      setWicketAlerts(false);
      return;
    }
    if (typeof Notification === 'undefined') {
      setError('Browser notifications are not supported on this device.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      setWicketAlerts(true);
    } else {
      setError('Notification permission denied by browser.');
    }
  };

  const nextOverInfo = useMemo(() => {
    if (!scorecard) return null;
    const { match, currentInningsScore, currentOverBalls } = scorecard;
    const completedOvers = Math.floor(currentInningsScore.legalBalls / 6);
    const hasStartedCurrent = currentOverBalls.some(
      (b) => b.over === completedOvers
    );
    const nextOver = hasStartedCurrent ? completedOvers + 1 : completedOvers;
    if (nextOver >= match.oversPerInnings) return null;
    return {
      innings: match.currentInnings,
      over: nextOver,
      label: `Innings ${match.currentInnings} • Over ${nextOver + 1}`,
    };
  }, [scorecard]);

  const alreadyPredictedNext = useMemo(() => {
    if (!nextOverInfo) return null;
    return myPredictions.find(
      (p) => p.innings === nextOverInfo.innings && p.over === nextOverInfo.over
    );
  }, [myPredictions, nextOverInfo]);

  const handlePredict = async (bucket: PredictionBucket) => {
    if (!token) {
      setAuthModalOpen(true);
      return;
    }
    if (!nextOverInfo) return;
    setPredBusy(true);
    setPredFeedback(null);
    try {
      const res = await api.submitPrediction(
        MATCH_ID,
        nextOverInfo.innings,
        nextOverInfo.over,
        bucket,
        token
      );
      setMyPredictions((prev) => [...prev, res.prediction]);
      setPredFeedback(`Locked in ${bucket} runs for Over ${nextOverInfo.over + 1}.`);
    } catch (err) {
      setPredFeedback(
        err instanceof ApiError ? err.message : 'Failed to submit prediction'
      );
    } finally {
      setPredBusy(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      setAuthModalOpen(true);
      return;
    }
    if (!chatInput.trim()) return;
    setChatBusy(true);
    setChatFeedback(null);
    try {
      await api.sendChat(MATCH_ID, chatInput.trim(), token);
      setChatInput('');
    } catch (err) {
      setChatFeedback(
        err instanceof ApiError ? err.message : 'Failed to send message'
      );
    } finally {
      setChatBusy(false);
    }
  };

  const runAskQuery = async (question: string) => {
    if (!question.trim()) return;
    setAskBusy(true);
    try {
      const res = await api.askMatch(MATCH_ID, question.trim());
      setAskAnswer(res.answer);
      if (speakAnswers && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(res.answer));
      }
    } catch (err) {
      setAskAnswer(err instanceof Error ? err.message : 'Could not get answer');
    } finally {
      setAskBusy(false);
    }
  };

  const handleAskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAskQuery(askInput);
  };

  const handleVoiceAsk = () => {
    const SpeechRec =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (!SpeechRec) {
      setAskAnswer('Voice recognition is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const recognition = new (SpeechRec as any)();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    setListening(true);
    recognition.onresult = (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      const transcript = event.results[0][0].transcript;
      setAskInput(transcript);
      void runAskQuery(transcript);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognition.start();
  };

  const handleAdminSim = async (action: 'step' | 'start' | 'pause') => {
    if (!token) return;
    try {
      const res = await api.simulate(MATCH_ID, token, { action });
      setSimRunning(res.simulatorRunning);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin action failed');
    }
  };

  const cur = scorecard?.currentInningsScore;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span>Krikbuzz</span>
            <span className="brand-badge">Live</span>
          </div>

          <div className="topbar-actions">
            <span
              className={`pill ${wsStatus === 'live' && isOnline ? 'pill-live' : 'pill-offline'}`}
              role="status"
            >
              {wsStatus === 'live' && isOnline ? (
                <>
                  <Wifi size={14} /> Live
                </>
              ) : (
                <>
                  <WifiOff size={14} /> {isOnline ? 'Reconnecting' : 'Offline'}
                </>
              )}
            </span>

            <button
              type="button"
              className="btn btn-sm"
              onClick={toggleWicketAlerts}
              aria-label="Toggle wicket push notifications"
              title="Wicket Alerts"
            >
              {wicketAlerts ? <Bell size={14} /> : <BellOff size={14} />}
            </button>

            {user ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="pill">
                  <UserIcon size={13} /> {user.name}
                  {user.role === 'admin' && <Shield size={13} />}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleLogout}
                  aria-label="Log out"
                >
                  <LogOut size={14} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setAuthModalOpen(true)}
              >
                <LogIn size={14} /> Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="container">
        {error && (
          <div className="banner-error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void loadInitialData()}
            >
              Retry
            </button>
          </div>
        )}

        {loading && !scorecard ? (
          <div className="skeleton" aria-label="Loading live match" />
        ) : scorecard && cur ? (
          <>
            {/* Compact Pinned Match Scoreboard */}
            <section className="score-hero" aria-label="Live Scoreboard">
              <div className="match-meta">
                <span>
                  {scorecard.match.title} • {scorecard.match.venue}
                </span>
                <span>
                  {scorecard.match.format} • Match #{scorecard.match.currentCycle}
                </span>
              </div>

              <div className="score-main-row">
                <div className="team-score-block" aria-live="polite">
                  <div className="team-name">
                    {cur.battingTeam} (Innings {cur.innings})
                  </div>
                  <div className="big-score">
                    {cur.runs}/{cur.wickets}
                    <span className="overs-text">({cur.overs} ov)</span>
                  </div>
                </div>

                <div className="rr-badges">
                  <span className="pill">CRR: {cur.runRate}</span>
                  {scorecard.match.target && (
                    <span className="pill pill-live">
                      Target: {scorecard.match.target}
                    </span>
                  )}
                  {scorecard.match.resultText && (
                    <span className="pill pill-live">
                      {scorecard.match.resultText}
                    </span>
                  )}
                </div>
              </div>

              <div className="this-over-row">
                <span className="crease-label">This Over:</span>
                {scorecard.currentOverBalls.length === 0 ? (
                  <span className="muted-meta">New over starting...</span>
                ) : (
                  scorecard.currentOverBalls.map((b) => {
                    const chip = formatBallChip(b);
                    return (
                      <span key={b.seq} className={`ball-chip ${chip.cls}`}>
                        {chip.label}
                      </span>
                    );
                  })
                )}

                {user?.role === 'admin' && (
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => void handleAdminSim('step')}
                    >
                      <StepForward size={14} /> Bowl Ball
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        void handleAdminSim(simRunning ? 'pause' : 'start')
                      }
                    >
                      {simRunning ? <Pause size={14} /> : <Play size={14} />}
                      {simRunning ? 'Pause' : 'Resume'}
                    </button>
                  </div>
                )}
              </div>
            </section>

            {/* Desktop Page Navigation */}
            <nav className="desktop-nav" aria-label="Match pages">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`desktop-nav-btn ${page === item.id ? 'active' : ''}`}
                    onClick={() => navigateTo(item.id)}
                  >
                    <Icon size={15} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Active Page Content */}
            {page === 'live' && (
              <LivePage
                scorecard={scorecard}
                balls={balls}
                summaries={summaries}
                formatBallChip={formatBallChip}
              />
            )}
            {page === 'scorecard' && <ScorecardPage scorecard={scorecard} />}
            {page === 'predict' && (
              <PredictPage
                nextOverInfo={nextOverInfo}
                alreadyPredictedNext={alreadyPredictedNext ?? undefined}
                predBusy={predBusy}
                predFeedback={predFeedback}
                myPredictions={myPredictions}
                leaderboard={leaderboard}
                onPredict={(b) => void handlePredict(b)}
              />
            )}
            {page === 'chat' && (
              <ChatPage
                chat={chat}
                chatInput={chatInput}
                chatBusy={chatBusy}
                chatFeedback={chatFeedback}
                user={user}
                onChatInputChange={setChatInput}
                onSendChat={(e) => void handleSendChat(e)}
              />
            )}
            {page === 'ask' && (
              <AskPage
                askInput={askInput}
                askAnswer={askAnswer}
                askBusy={askBusy}
                listening={listening}
                speakAnswers={speakAnswers}
                onAskInputChange={setAskInput}
                onAskSubmit={(e) => void handleAskSubmit(e)}
                onQuickAsk={(q) => {
                  setAskInput(q);
                  void runAskQuery(q);
                }}
                onVoiceAsk={handleVoiceAsk}
                onToggleSpeak={() => setSpeakAnswers((s) => !s)}
              />
            )}
          </>
        ) : null}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-nav" aria-label="Mobile match pages">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              className={`mobile-nav-btn ${page === item.id ? 'active' : ''}`}
              onClick={() => navigateTo(item.id)}
            >
              <Icon size={18} />
              <span>{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>

      {authModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Account Sign In"
        >
          <form className="modal-card" onSubmit={handleAuthSubmit}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <h3 style={{ margin: 0 }}>
                {authMode === 'login' ? 'Sign In to Krikbuzz' : 'Create Fan Account'}
              </h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setAuthModalOpen(false)}
              >
                ✕
              </button>
            </div>

            {authMode === 'signup' && (
              <input
                className="input"
                placeholder="Your Name"
                value={authName}
                onChange={(e) => setAuthName(e.target.value)}
                required
              />
            )}
            <input
              className="input"
              type="email"
              placeholder="Email"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              required
            />
            <input
              className="input"
              type="password"
              placeholder="Password (min 4 chars)"
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              required
              minLength={4}
            />

            {authError && (
              <div style={{ color: '#dc2626', fontSize: '0.84rem' }}>{authError}</div>
            )}

            <button type="submit" className="btn btn-primary" disabled={authBusy}>
              {authBusy
                ? 'Please wait...'
                : authMode === 'login'
                  ? 'Sign In'
                  : 'Create Account'}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setAuthMode((m) => (m === 'login' ? 'signup' : 'login'));
                setAuthError(null);
              }}
            >
              {authMode === 'login'
                ? 'Need an account? Sign up'
                : 'Already have an account? Sign in'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
