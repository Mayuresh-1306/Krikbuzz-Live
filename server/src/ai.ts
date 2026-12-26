import type {
  BallEvent,
  BatsmanStat,
  BowlerStat,
  InningsScore,
  MatchScorecard,
} from './types.js';

interface LlmConfig {
  provider: string;
  apiKey: string;
  model: string;
}

function getLlmConfig(): LlmConfig | null {
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!apiKey) return null;
  const provider = (process.env.LLM_PROVIDER || 'gemini').toLowerCase();
  const defaultModel =
    provider === 'gemini'
      ? 'gemini-2.0-flash'
      : provider === 'groq'
        ? 'llama-3.1-8b-instant'
        : provider === 'openrouter'
          ? 'google/gemini-2.0-flash-001'
          : 'gpt-4o-mini';
  return {
    provider,
    apiKey,
    model: process.env.LLM_MODEL || defaultModel,
  };
}

async function callLlm(
  systemPrompt: string,
  userPrompt: string,
  maxTokens = 180
): Promise<string | null> {
  const cfg = getLlmConfig();
  if (!cfg) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    if (cfg.provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        cfg.model
      )}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: maxTokens,
          },
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? null;
    }

    // OpenAI-compatible (groq, openrouter, openai)
    const baseUrl =
      cfg.provider === 'groq'
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : cfg.provider === 'openrouter'
          ? 'https://openrouter.ai/api/v1/chat/completions'
          : 'https://api.openai.com/v1/chat/completions';

    const res = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.2,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

// ---- M6(a): 1-line AI Commentary from ball data only ----

export async function generateBallCommentary(ball: BallEvent): Promise<string> {
  const ballFact = {
    over: `${ball.over}.${ball.ballInOver}`,
    bowler: ball.bowler,
    striker: ball.striker,
    batsmanRuns: ball.batsmanRuns,
    extraType: ball.extraType,
    extraRuns: ball.extraRuns,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedPlayer: ball.dismissedPlayer,
  };

  const llmText = await callLlm(
    'You are a crisp T20 cricket commentator. Write exactly ONE short, energetic sentence of commentary using ONLY the JSON ball facts provided. Never invent scores, match totals, or events not in the JSON.',
    JSON.stringify(ballFact),
    70
  );

  if (llmText) {
    return llmText.replace(/\n+/g, ' ').trim();
  }

  return deterministicBallCommentary(ball);
}

export function deterministicBallCommentary(ball: BallEvent): string {
  const overLabel = `${ball.over}.${ball.ballInOver}`;
  if (ball.isWicket) {
    const how =
      ball.wicketType === 'bowled'
        ? 'clean bowled!'
        : ball.wicketType === 'caught'
          ? 'caught in the deep!'
          : ball.wicketType === 'lbw'
            ? 'trapped plumb LBW!'
            : ball.wicketType === 'stumped'
              ? 'stumped in a flash!'
              : 'run out!';
    return `${overLabel} WICKET! ${ball.bowler} strikes — ${ball.dismissedPlayer ?? ball.striker} is ${how}`;
  }
  if (ball.extraType === 'wide') {
    return `${overLabel} Wide ball from ${ball.bowler}, ${ball.totalRuns} extra run${ball.totalRuns > 1 ? 's' : ''} added.`;
  }
  if (ball.extraType === 'noball') {
    return `${overLabel} No-ball by ${ball.bowler}! ${ball.striker} takes ${ball.totalRuns} run${ball.totalRuns > 1 ? 's' : ''} and a free hit awaits.`;
  }
  if (ball.batsmanRuns === 6) {
    return `${overLabel} SIX! ${ball.striker} launches ${ball.bowler} high over the boundary ropes!`;
  }
  if (ball.batsmanRuns === 4) {
    return `${overLabel} FOUR! ${ball.striker} crunches ${ball.bowler} through the gap to the fence.`;
  }
  if (ball.batsmanRuns === 0) {
    return `${overLabel} Dot ball — ${ball.bowler} keeps ${ball.striker} quiet with a tight delivery.`;
  }
  if (ball.batsmanRuns === 1) {
    return `${overLabel} ${ball.striker} nudges ${ball.bowler} into the gap for a quick single.`;
  }
  return `${overLabel} Good running! ${ball.striker} picks up ${ball.batsmanRuns} runs off ${ball.bowler}.`;
}

// ---- M5: Chat Moderation (blocks abuse with HTTP 422) ----

const BLOCKED_PATTERNS: RegExp[] = [
  /\b(fuck|shit|bitch|asshole|bastard|dick|cunt|whore|slut|motherfucker|madarchod|behenchod|chutiya|bhosdike)\b/i,
  /\b(kill yourself|kys|die|rape|terrorist|nazi)\b/i,
  /\b(idiot|moron|stupid loser|trash|scum)\b/i,
];

export async function moderateChatMessage(
  text: string
): Promise<{ allowed: boolean; reason?: string }> {
  const trimmed = text.trim();
  if (!trimmed) {
    return { allowed: false, reason: 'Message cannot be empty.' };
  }
  if (trimmed.length > 300) {
    return { allowed: false, reason: 'Message exceeds 300 characters.' };
  }

  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        allowed: false,
        reason: 'Message blocked by AI moderation for abusive or offensive language.',
      };
    }
  }

  // Optional LLM moderation check for subtle harassment/hate speech
  const llmVerdict = await callLlm(
    'You are a strict sports chat moderator. Reply ONLY with "ALLOW" or "BLOCK: <short reason>". Block hate speech, slurs, harassment, threats, profanity, or spam.',
    trimmed,
    30
  );

  if (llmVerdict && llmVerdict.toUpperCase().startsWith('BLOCK')) {
    const reason =
      llmVerdict.split(':').slice(1).join(':').trim() ||
      'Blocked by AI moderation policy.';
    return { allowed: false, reason };
  }

  return { allowed: true };
}

// ---- M6(b): Grounded "Ask the match" ----

export async function answerMatchQuestion(
  question: string,
  scorecard: MatchScorecard,
  cycleBalls: BallEvent[]
): Promise<string> {
  const q = question.trim();
  if (!q) {
    return 'Please ask a question about the current match.';
  }

  if (cycleBalls.length === 0) {
    return 'No deliveries have been bowled yet in this match cycle, so match statistics are not available yet.';
  }

  // Build strictly grounded match data snapshot
  const allBatters: Array<BatsmanStat & { innings: number; team: string }> = [];
  const allBowlers: Array<BowlerStat & { innings: number; team: string }> = [];

  for (const inn of scorecard.inningsScores) {
    for (const b of scorecard.battingCard[inn.innings] ?? []) {
      allBatters.push({ ...b, innings: inn.innings, team: inn.battingTeam });
    }
    for (const bw of scorecard.bowlingCard[inn.innings] ?? []) {
      allBowlers.push({ ...bw, innings: inn.innings, team: inn.bowlingTeam });
    }
  }

  const topScorer = [...allBatters].sort((a, b) => b.runs - a.runs)[0] ?? null;
  const topWicketTaker =
    [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] ??
    null;

  const groundedContext = {
    matchTitle: scorecard.match.title,
    venue: scorecard.match.venue,
    status: scorecard.match.status,
    currentInnings: scorecard.match.currentInnings,
    target: scorecard.match.target,
    resultText: scorecard.match.resultText,
    inningsScores: scorecard.inningsScores,
    currentBattersAtCrease: {
      striker: scorecard.striker,
      nonStriker: scorecard.nonStriker,
    },
    currentBowler: scorecard.currentBowler,
    topScorer,
    topWicketTaker,
    allBatters,
    allBowlers,
    last6Balls: cycleBalls.slice(-6).map((b) => ({
      over: `${b.over}.${b.ballInOver}`,
      striker: b.striker,
      bowler: b.bowler,
      totalRuns: b.totalRuns,
      isWicket: b.isWicket,
      extraType: b.extraType,
    })),
  };

  // Try LLM with strict grounding instructions
  const llmAnswer = await callLlm(
    `You are Krikbuzz Live's grounded match analyst.
RULES:
1. Answer ONLY using the MATCH_DATA JSON below.
2. NEVER invent, guess, or extrapolate any stat, player, or number not explicitly in MATCH_DATA.
3. If the question asks about anything not in MATCH_DATA (e.g., weather, player personal life, future matches, external tournaments, or players who haven't played), politely refuse and explain that you can only answer from the live recorded match data.
4. Keep the answer concise (1-3 sentences).`,
    `MATCH_DATA:\n${JSON.stringify(groundedContext)}\n\nQUESTION: ${q}`,
    180
  );

  if (llmAnswer) {
    return llmAnswer;
  }

  return deterministicMatchQA(q, scorecard, allBatters, allBowlers, topScorer, topWicketTaker);
}

function deterministicMatchQA(
  question: string,
  scorecard: MatchScorecard,
  allBatters: Array<BatsmanStat & { innings: number; team: string }>,
  allBowlers: Array<BowlerStat & { innings: number; team: string }>,
  topScorer: (BatsmanStat & { innings: number; team: string }) | null,
  topWicketTaker: (BowlerStat & { innings: number; team: string }) | null
): string {
  const lower = question.toLowerCase();
  const cur = scorecard.currentInningsScore;

  if (
    lower.includes('top scorer') ||
    lower.includes('most runs') ||
    lower.includes('highest scorer') ||
    lower.includes('leading run')
  ) {
    if (!topScorer) return 'No batting data is recorded yet.';
    return `The top scorer so far is ${topScorer.name} (${topScorer.team}) with ${topScorer.runs} runs off ${topScorer.balls} balls (${topScorer.fours} fours, ${topScorer.sixes} sixes, SR ${topScorer.strikeRate}).`;
  }

  if (
    lower.includes('wicket') &&
    (lower.includes('most') || lower.includes('top') || lower.includes('best bowler'))
  ) {
    if (!topWicketTaker || topWicketTaker.wickets === 0) {
      return 'No bowler has taken a wicket yet in this match.';
    }
    return `The leading wicket-taker is ${topWicketTaker.name} (${topWicketTaker.team}) with ${topWicketTaker.wickets} wicket${topWicketTaker.wickets > 1 ? 's' : ''} for ${topWicketTaker.runs} runs in ${topWicketTaker.overs} overs.`;
  }

  if (lower.includes('run rate') || lower.includes('crr')) {
    return `${cur.battingTeam} are scoring at a current run rate of ${cur.runRate} (${cur.runs}/${cur.wickets} in ${cur.overs} overs).`;
  }

  if (lower.includes('score') || lower.includes('winning') || lower.includes('target')) {
    const targetNote = scorecard.match.target
      ? ` Target is ${scorecard.match.target}.`
      : '';
    return `${cur.battingTeam} are ${cur.runs}/${cur.wickets} in ${cur.overs} overs (RR ${cur.runRate}).${targetNote}`;
  }

  if (lower.includes('striker') || lower.includes('batting') || lower.includes('crease')) {
    if (!scorecard.striker) return 'No batter is currently at the crease.';
    const ns = scorecard.nonStriker
      ? ` and ${scorecard.nonStriker.name} (${scorecard.nonStriker.runs}* off ${scorecard.nonStriker.balls})`
      : '';
    return `At the crease: ${scorecard.striker.name} (${scorecard.striker.runs}* off ${scorecard.striker.balls})${ns}.`;
  }

  if (lower.includes('bowler') || lower.includes('bowling')) {
    if (!scorecard.currentBowler) return 'No bowler data recorded yet.';
    const b = scorecard.currentBowler;
    return `Current bowler: ${b.name} (${b.overs} overs, ${b.runs} runs, ${b.wickets} wickets, econ ${b.economy}).`;
  }

  if (lower.includes('wickets') || lower.includes('how many out')) {
    return `${cur.battingTeam} have lost ${cur.wickets} wicket${cur.wickets === 1 ? '' : 's'} so far at ${cur.runs}/${cur.wickets} (${cur.overs} overs).`;
  }

  if (lower.includes('last ball') || lower.includes('recent')) {
    const recent = scorecard.recentBalls.slice(0, 6);
    const summary = recent
      .map(
        (b) =>
          `${b.over}.${b.ballInOver}: ${b.isWicket ? 'W' : b.totalRuns}`
      )
      .join(', ');
    return `Recent deliveries: ${summary}.`;
  }

  // Check if question mentions any specific player in the match
  const matchedBatter = allBatters.find((b) =>
    lower.includes(b.name.toLowerCase()) ||
    b.name
      .toLowerCase()
      .split(' ')
      .some((part) => part.length > 3 && lower.includes(part))
  );
  if (matchedBatter) {
    return `${matchedBatter.name} (${matchedBatter.team}): ${matchedBatter.runs} runs off ${matchedBatter.balls} balls (${matchedBatter.fours}x4, ${matchedBatter.sixes}x6, SR ${matchedBatter.strikeRate})${matchedBatter.out ? `, ${matchedBatter.dismissal}` : ', not out'}.`;
  }

  const matchedBowler = allBowlers.find((b) =>
    lower.includes(b.name.toLowerCase()) ||
    b.name
      .toLowerCase()
      .split(' ')
      .some((part) => part.length > 3 && lower.includes(part))
  );
  if (matchedBowler) {
    return `${matchedBowler.name} (${matchedBowler.team}): ${matchedBowler.overs} overs, ${matchedBowler.runs} runs, ${matchedBowler.wickets} wickets (econ ${matchedBowler.economy}).`;
  }

  return `I can only answer questions using the live recorded match data for ${scorecard.match.title} (currently ${cur.battingTeam} ${cur.runs}/${cur.wickets} in ${cur.overs} overs). Try asking about the score, run rate, top scorer, leading wicket-taker, or a player in this match.`;
}

// ---- G2: AI Innings Summary with 3 highlights ----

export async function generateInningsSummaryHighlights(
  inningsScore: InningsScore,
  batters: BatsmanStat[],
  bowlers: BowlerStat[]
): Promise<string[]> {
  const topBat = [...batters].sort((a, b) => b.runs - a.runs)[0];
  const bestBowl = [...bowlers].sort(
    (a, b) => b.wickets - a.wickets || a.runs - b.runs
  )[0];

  const payload = {
    battingTeam: inningsScore.battingTeam,
    runs: inningsScore.runs,
    wickets: inningsScore.wickets,
    overs: inningsScore.overs,
    runRate: inningsScore.runRate,
    topBatter: topBat ?? null,
    bestBowler: bestBowl ?? null,
  };

  const llmText = await callLlm(
    'Summarize this cricket innings in exactly 3 short bullet highlights using ONLY the JSON data provided. Return 3 lines, each starting with "- ". Never invent stats.',
    JSON.stringify(payload),
    160
  );

  if (llmText) {
    const lines = llmText
      .split('\n')
      .map((l) => l.replace(/^[-*•\d.]+\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 3);
    if (lines.length === 3) return lines;
  }

  const h1 = `${inningsScore.battingTeam} posted ${inningsScore.runs}/${inningsScore.wickets} in ${inningsScore.overs} overs (RR ${inningsScore.runRate}).`;
  const h2 = topBat
    ? `${topBat.name} led the batting with ${topBat.runs} off ${topBat.balls} balls (${topBat.fours}x4, ${topBat.sixes}x6).`
    : `Steady batting effort across the innings.`;
  const h3 = bestBowl
    ? `${bestBowl.name} spearheaded the bowling with ${bestBowl.wickets}/${bestBowl.runs} in ${bestBowl.overs} overs.`
    : `Disciplined bowling display kept the scoring in check.`;

  return [h1, h2, h3];
}
