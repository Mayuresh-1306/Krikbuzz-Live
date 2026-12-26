import type {
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchScorecard,
  PredictionBucket,
  PredictionRecord,
  User,
} from './types';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  signup: (email: string, password: string, name: string) =>
    request<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: (token: string) => request<{ user: User }>('/api/auth/me', {}, token),

  getMatchBundle: (matchId: string) =>
    request<{
      scorecard: MatchScorecard;
      summaries: InningsSummary[];
      chat: ChatMessage[];
      leaderboard: LeaderboardEntry[];
      simulatorRunning: boolean;
    }>(`/api/matches/${matchId}`),

  getMyPredictions: (matchId: string, token: string) =>
    request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${matchId}/predictions/me`,
      {},
      token
    ),

  submitPrediction: (
    matchId: string,
    innings: number,
    over: number,
    bucket: PredictionBucket,
    token: string
  ) =>
    request<{ prediction: PredictionRecord }>(
      `/api/matches/${matchId}/predictions`,
      {
        method: 'POST',
        body: JSON.stringify({ innings, over, bucket }),
      },
      token
    ),

  getLeaderboard: (matchId: string) =>
    request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${matchId}/leaderboard`
    ),

  sendChat: (matchId: string, text: string, token: string) =>
    request<{ message: ChatMessage }>(
      `/api/matches/${matchId}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      },
      token
    ),

  askMatch: (matchId: string, question: string) =>
    request<{ answer: string }>(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  simulate: (
    matchId: string,
    token: string,
    body: { action?: 'step' | 'start' | 'pause' } = {}
  ) =>
    request<{ simulatorRunning: boolean }>(
      `/api/matches/${matchId}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      token
    ),
};
