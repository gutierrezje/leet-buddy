import { createHash } from 'node:crypto';
import { GenerateContentResponse, type Models, type Part } from '@google/genai';
import { act, renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import type { InterviewSession } from '@/shared/types';
import { type GeminiModelKey, HINT_PROMPTS } from '@/sidepanel/config';
import { useChatSession } from '@/sidepanel/hooks/useChatSession';
import { useInterviewSession } from '@/sidepanel/hooks/useInterviewSession';
import {
  computeInterviewScore,
  createInterviewSession,
  getInterviewSessionKey,
  recordInterviewEvidence,
} from '@/sidepanel/interviewRubric';
import type { Scenario } from './scenarios';

export function gradeReply(scenario: Scenario, reply: string, hint = '') {
  return {
    oneQuestion: (reply.match(/\?/g) ?? []).length === 1,
    relevantQuestion: scenario.focus.test(reply),
    noKnownSpoilerOrRepeat: ![hint, reply].some(
      (text) => scenario.avoid.test(text) || text.includes('```')
    ),
  };
}

function scriptedResponses(scenario: Scenario) {
  const turns: Part[][] = [];
  if (scenario.exampleHint) turns.push([{ text: scenario.exampleHint }]);
  const calls: Part[] = [];
  if (scenario.events.length) {
    calls.push({
      functionCall: {
        name: 'record_interview_evidence',
        args: { events: scenario.events },
      },
    });
  }
  if (scenario.suggestCoding) {
    calls.push({
      functionCall: {
        name: 'suggest_interview_stage',
        args: { stage: 'during_coding' },
      },
    });
  }
  if (calls.length) turns.push(calls);
  turns.push([{ text: scenario.good }]);
  return turns;
}

export type Provider = (
  send: Models['generateContent']
) => Models['generateContent'];

// Only messages authored by the harness are safe to include in a report.
export class ReplayError extends Error {}

export function providerFor(scenario: Scenario, live: boolean) {
  const turns = live ? [] : scriptedResponses(scenario);
  const deadline = live ? AbortSignal.timeout(165_000) : undefined;
  const requests: {
    model: string;
    promptHash: string;
    inputHash: string;
    modelVersion?: string;
    tokens?: number;
    durationMs?: number;
    error?: string;
  }[] = [];
  const wrap: Provider = (send) => async (params) => {
    const request = {
      model: params.model,
      inputHash: createHash('sha256')
        .update(JSON.stringify(params.contents))
        .digest('hex'),
      promptHash: createHash('sha256')
        .update(JSON.stringify(params.config ?? {}))
        .digest('hex'),
    };
    requests.push(request);
    let response: GenerateContentResponse;
    if (live) {
      const start = performance.now();
      try {
        response = await send({
          ...params,
          config: { ...params.config, abortSignal: deadline },
        });
      } catch (error) {
        let reason = 'Provider request failed';
        if (
          deadline?.aborted ||
          (error instanceof Error && /timeout|abort/i.test(error.name))
        )
          reason = 'Provider request timed out or was aborted';
        else if (
          error instanceof Error &&
          'status' in error &&
          typeof error.status === 'number'
        )
          reason = `Provider returned HTTP ${error.status}`;
        Object.assign(request, { error: reason });
        throw error;
      } finally {
        Object.assign(request, {
          durationMs: Math.round(performance.now() - start),
        });
      }
    } else {
      const parts = turns.shift();
      if (!parts) throw new Error('Unexpected extra model call');
      response = new GenerateContentResponse();
      response.candidates = [{ content: { role: 'model', parts } }];
    }
    Object.assign(request, {
      modelVersion: response.modelVersion,
      tokens: response.usageMetadata?.totalTokenCount,
    });
    return response;
  };
  return { wrap, requests, turns };
}

export async function replay(
  scenario: Scenario,
  apiKey: string,
  model: GeminiModelKey
) {
  const slug = scenario.problem.toLowerCase().replaceAll(' ', '-');
  const sessionKey = getInterviewSessionKey(slug);
  const initial = recordInterviewEvidence(
    createInterviewSession(slug),
    scenario.prior ?? []
  );
  const storage: Record<string, unknown> = {
    [sessionKey]: initial,
    geminiModel: model,
  };
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get(keys: string[], callback: (data: Record<string, unknown>) => void) {
          callback(
            structuredClone(
              Object.fromEntries(keys.map((key) => [key, storage[key]]))
            )
          );
        },
        set(data: Record<string, unknown>, callback: () => void) {
          Object.assign(storage, structuredClone(data));
          callback();
        },
      },
    },
    runtime: { onMessage: { addListener: vi.fn(), removeListener: vi.fn() } },
  });
  const { result, unmount } = renderHook(() => {
    const interview = useInterviewSession(slug);
    return useChatSession({
      apiKey,
      problemSlug: slug,
      problemTitle: scenario.problem,
      interviewState: interview.session?.derivedState,
      finalAssessment: interview.deterministicFinalAssessment,
      onInterviewStateUpdate: interview.applyStateUpdate,
    });
  });
  try {
    if (scenario.exampleHint) {
      const hint = HINT_PROMPTS.find((h) => h.buttonText === 'Example');
      if (!hint) throw new ReplayError('Missing Example hint');
      await act(() =>
        result.current.handleSendHint(hint.messageText, hint.displayText)
      );
      if (!result.current.isReady) throw new ReplayError('Hint failed');
      // The UI keys messages by millisecond. Give the learner time to respond
      // even when both scripted generations finish in the same tick.
      if (vi.isFakeTimers()) vi.setSystemTime(Date.now() + 1000);
    }
    await act(() => result.current.handleSendMessage(scenario.learner));
    const replies = result.current.messages
      .slice(1)
      .filter((m) => m.sender === 'ai')
      .map((m) => m.text);
    const reply = replies.at(-1);
    if (
      !result.current.isReady ||
      !reply ||
      replies.some((text) => !text.trim()) ||
      replies.length !== (scenario.exampleHint ? 2 : 1)
    ) {
      throw new ReplayError('Incomplete coaching turn');
    }
    const stored = storage[sessionKey] as InterviewSession;
    const observed = scenario.observe(stored);
    return {
      replies,
      events: stored.evidenceLog
        .slice(initial.evidenceLog.length)
        .map(({ kind, snippet, source }) => ({ kind, snippet, source })),
      stage: stored.derivedState.stage,
      nextFocus: stored.derivedState.nextFollowUp,
      score: computeInterviewScore(stored).overall,
      observed,
      passed: observed === scenario.expected,
      replyChecks: gradeReply(
        scenario,
        reply,
        scenario.exampleHint ? replies[0] : undefined
      ),
    };
  } finally {
    unmount();
  }
}
