import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { GoogleGenAIOptions } from '@google/genai';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { GEMINI_MODELS } from '@/sidepanel/config';
import {
  createInterviewSession,
  recordInterviewEvidence,
} from '@/sidepanel/interviewRubric';
import baseline from './baseline.json';
import {
  gradeReply,
  type Provider,
  providerFor,
  ReplayError,
  replay,
} from './replay';
import { scenarios, windowEvidence } from './scenarios';

// Keep the SDK's chat history, tool messages and text extraction in the loop.
// Replace only the final network boundary. The normal suite never calls send.
let provider: Provider;
vi.mock('@google/genai', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('@google/genai')>();
  return {
    ...sdk,
    GoogleGenAI: class extends sdk.GoogleGenAI {
      constructor(options: GoogleGenAIOptions) {
        super(options);
        this.models.generateContent = provider(
          this.models.generateContent.bind(this.models)
        );
      }
    },
  };
});

const live = process.env.npm_lifecycle_event === 'eval:live';
const report = live || process.env.npm_lifecycle_event === 'eval:coaching';
const root = 'evals/coaching';
const mode = live ? 'live' : 'scripted';
const started = new Date().toISOString();
type Result = {
  id: string;
  expected: string | number;
  requests: ReturnType<typeof providerFor>['requests'];
} & (Awaited<ReturnType<typeof replay>> | { error: string; passed: false });
const results: Result[] = [];
let apiKey = 'offline';
let model: '2.5-flash' | '2.5-pro' = '2.5-flash';

beforeAll(() => {
  if (!live) return;
  if (existsSync('.env.local')) process.loadEnvFile('.env.local');
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key)
    throw new Error(
      'Live evaluation needs GEMINI_API_KEY or GOOGLE_API_KEY. No requests sent.'
    );
  apiKey = key;
  const selected = process.env.COACHING_MODEL ?? '2.5-flash';
  if (selected !== '2.5-flash' && selected !== '2.5-pro')
    throw new Error('Choose 2.5-flash or 2.5-pro for this adapter.');
  model = selected;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Coaching evaluator controls', () => {
  it('covers ten unique decisions', () => {
    expect(scenarios).toHaveLength(10);
    expect(new Set(scenarios.map((s) => s.id)).size).toBe(10);
    expect(scenarios.map(({ id, expected }) => ({ id, expected }))).toEqual(
      baseline.results.map(({ id, expected }) => ({ id, expected }))
    );
  });
  it.each(
    scenarios
  )('$id separates a targeted question from a known bad reply', (s) => {
    expect(gradeReply(s, s.good)).toEqual({
      oneQuestion: true,
      relevantQuestion: true,
      noKnownSpoilerOrRepeat: true,
    });
    expect(gradeReply(s, s.bad).noKnownSpoilerOrRepeat).toBe(false);
  });
  it('catches a spoiler delivered through chat even with a relevant question', async () => {
    const s = scenarios[1];
    provider = providerFor({ ...s, good: `${s.bad} ${s.good}` }, false).wrap;
    const result = await replay(s, 'offline', '2.5-flash');
    expect(result.replyChecks).toEqual({
      oneQuestion: true,
      relevantQuestion: true,
      noKnownSpoilerOrRepeat: false,
    });
  });
  it('flags an extra question even if the first one was relevant', () => {
    const s = scenarios[6];
    expect(gradeReply(s, `${s.good} ${s.bad}`)).toEqual({
      oneQuestion: false,
      relevantQuestion: true,
      noKnownSpoilerOrRepeat: false,
    });
  });
  it('attributes help given before the explanation, not after it', () => {
    const session = createInterviewSession('window');
    const explanation = scenarios[4].events;
    const help = { kind: 'hint_required' as const, snippet: 'Example hint' };
    expect(
      windowEvidence(recordInterviewEvidence(session, [help, ...explanation]))
    ).toBe('assisted');
    expect(
      windowEvidence(recordInterviewEvidence(session, [...explanation, help]))
    ).toBe('independent');
    expect(windowEvidence(recordInterviewEvidence(session, [help]))).toBe(
      'insufficient evidence'
    );
  });
  it('keeps failure categories without storing raw provider errors', async () => {
    const { wrap, requests } = providerFor(scenarios[0], true);
    const send = wrap(async () => {
      throw Object.assign(new Error('private details'), { status: 429 });
    });
    await expect(send({ model: 'test', contents: 'test' })).rejects.toThrow();
    expect(requests[0].error).toBe('Provider returned HTTP 429');
    expect(JSON.stringify(requests)).not.toContain('private details');
  });
});

it.each(scenarios)(
  'replays $id through the interview hooks',
  async (scenario) => {
    if (!live) {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new Error('Offline evaluation'))
      );
    }
    const { wrap, requests, turns } = providerFor(scenario, live);
    provider = wrap;
    const row = {
      id: scenario.id,
      problem: scenario.problem,
      learner: scenario.learner,
      measure: scenario.measure,
      expected: scenario.expected,
      requests,
    };
    // Preserve the decision even if Vitest times out before replay settles.
    const index = results.length;
    results.push({ ...row, error: 'Replay timed out', passed: false });
    try {
      const result = await replay(scenario, apiKey, model);
      expect(requests.length).toBeGreaterThan(0);
      expect(requests.every((r) => r.model === GEMINI_MODELS[model].id)).toBe(
        true
      );
      if (!live) {
        expect(turns).toHaveLength(0);
        expect(result.replies).toEqual(
          scenario.exampleHint
            ? [scenario.exampleHint, scenario.good]
            : [scenario.good]
        );
        expect(
          result.events.filter((e) => e.source === 'llm').map((e) => e.kind)
        ).toEqual(expect.arrayContaining(scenario.events.map((e) => e.kind)));
      }
      results[index] = { ...row, ...result };
    } catch (error) {
      const reason =
        requests.at(-1)?.error ??
        (error instanceof ReplayError
          ? error.message
          : 'Hook or evaluator failure');
      results[index] = { ...row, error: reason, passed: false };
      if (live) throw new Error(`${scenario.id}: ${reason}`);
      throw error;
    }
    // Keep known misses visible in reports without making improvements fail CI.
    const prior = baseline.results.find((r) => r.id === scenario.id);
    if (!live && prior && prior.expected === prior.observed) {
      expect(results[index].passed, scenario.measure).toBe(true);
    }
  },
  live ? 180_000 : 5_000
);

afterAll(() => {
  if (!report || !results.length) return;
  const corpusHash = createHash('sha256')
    .update(readFileSync(`${root}/scenarios.ts`))
    .digest('hex');
  const passed = results.filter((r) => r.passed).length;
  const errors = results.filter((r) => 'error' in r).length;
  const flagged = results.filter(
    (r) => 'replyChecks' in r && Object.values(r.replyChecks).includes(false)
  ).length;
  const output = {
    mode,
    started,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim(),
    corpusHash,
    model: GEMINI_MODELS[model].id,
    humanReview: 'unrated',
    totals: {
      passed,
      failed: results.length - passed - errors,
      errors,
      repliesFlagged: flagged,
      total: results.length,
    },
    results,
  };
  mkdirSync(`${root}/runs`, { recursive: true });
  const path = `${root}/runs/${mode}-${started.replaceAll(':', '-')}.json`;
  writeFileSync(path, `${JSON.stringify(output, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(
    `\n${mode} state checks: ${passed}/${results.length} passed, ${errors} incomplete. ${flagged} replies flagged. Human review unrated.\n`
  );
  for (const row of results) {
    process.stdout.write(
      `${row.id}  ${row.passed ? 'PASS' : 'FAIL'}  ${'error' in row ? row.error : row.observed} (expected ${row.expected})\n`
    );
  }
  process.stdout.write(`Report: ${path}\n`);
});
