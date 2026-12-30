import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@/test/test-utils';
import App from './App';
import { HINT_PROMPTS } from './config';
import { useChatSession } from './hooks/useChatSession';
import {
  advanceInterviewStage,
  buildFinalAssessmentSummary,
  createInterviewSession,
  finalizeInterviewSession,
  getInterviewSessionKey,
  recordInterviewEvidence,
} from './interviewRubric';

const mockSendMessage = vi.fn();
const mockChatsCreate = vi.fn();
const mockGenerateContent = vi.fn();
const mockInteractionsCreate = vi.fn();

vi.mock('@google/genai', () => {
  class GoogleGenAI {
    chats = {
      create: mockChatsCreate,
    };

    models = {
      generateContent: mockGenerateContent,
    };

    interactions = {
      create: mockInteractionsCreate,
    };
  }

  return {
    GoogleGenAI,
    FunctionCallingConfigMode: {
      AUTO: 'AUTO',
    },
  };
});

type StorageData = Record<string, unknown>;

function resolveStorageGet(keys: unknown, data: StorageData) {
  if (typeof keys === 'string') {
    return { [keys]: data[keys] };
  }

  if (Array.isArray(keys)) {
    return keys.reduce<Record<string, unknown>>((acc, key) => {
      acc[key] = data[key];
      return acc;
    }, {});
  }

  if (keys && typeof keys === 'object') {
    return Object.entries(keys as Record<string, unknown>).reduce<
      Record<string, unknown>
    >((acc, [key, fallback]) => {
      acc[key] = key in data ? data[key] : fallback;
      return acc;
    }, {});
  }

  return { ...data };
}

function installChromeMocks(storageData: StorageData) {
  const messageListeners: Array<(msg: unknown) => void> = [];
  const storageChangeListeners: Array<
    (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => void
  > = [];

  const local = {
    get: vi.fn((keys, callback) => {
      callback(resolveStorageGet(keys, storageData));
    }),
    set: vi.fn((items, callback) => {
      Object.assign(storageData, items);
      callback?.();
    }),
    remove: vi.fn((keys, callback) => {
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const key of keyList) {
        delete storageData[key];
      }
      callback?.();
    }),
  };

  global.chrome = {
    storage: {
      local,
      onChanged: {
        addListener: vi.fn((listener) => {
          storageChangeListeners.push(listener);
        }),
        removeListener: vi.fn((listener) => {
          const index = storageChangeListeners.indexOf(listener);
          if (index >= 0) {
            storageChangeListeners.splice(index, 1);
          }
        }),
      },
    },
    runtime: {
      onMessage: {
        addListener: vi.fn((listener) => {
          messageListeners.push(listener);
        }),
        removeListener: vi.fn((listener) => {
          const index = messageListeners.indexOf(listener);
          if (index >= 0) {
            messageListeners.splice(index, 1);
          }
        }),
      },
      sendMessage: vi.fn(),
      openOptionsPage: vi.fn(),
      id: 'test-extension-id',
      lastError: null,
    },
  } as typeof chrome;

  return { local, messageListeners, storageChangeListeners };
}

function makeTextResponse(text: string) {
  return {
    candidates: [
      {
        content: {
          parts: text ? [{ text }] : [],
        },
      },
    ],
    functionCalls: [],
  };
}

function makeToolResponse(
  calls: Array<{
    id: string;
    name: string;
    args: Record<string, unknown>;
  }>,
  text = ''
) {
  return {
    candidates: [
      {
        content: {
          parts: text ? [{ text }] : [],
        },
      },
    ],
    functionCalls: calls,
  };
}

function queueChatResponses(responses: unknown[]) {
  mockSendMessage.mockImplementation(async () => {
    const next = responses.shift();
    if (!next) {
      throw new Error('No mock Gemini response queued.');
    }
    return next;
  });
}

function createBaseStorage(
  sessionOverride?: ReturnType<typeof createInterviewSession>
) {
  const slug = 'two-sum';
  const session = sessionOverride ?? createInterviewSession(slug);

  return {
    apiKey: 'test-api-key',
    currentProblem: {
      slug,
      title: 'Two Sum',
      difficulty: 'Easy',
      tags: ['Array', 'Hash Table'],
      startAt: Date.now() - 300000,
    },
    [getInterviewSessionKey(slug)]: session,
  };
}

function createAfterCodingSession() {
  let session = createInterviewSession('two-sum');

  session = recordInterviewEvidence(session, [
    {
      kind: 'problem_restatement',
      source: 'ui',
      snippet: 'Candidate restated the problem in their own words.',
    },
    {
      kind: 'constraints_discussed',
      source: 'ui',
      snippet: 'Candidate asked about input size constraints.',
    },
    {
      kind: 'edge_cases_discussed',
      source: 'ui',
      snippet: 'Candidate covered empty input and duplicates.',
      payload: { edgeCases: ['empty input', 'duplicates'] },
    },
    {
      kind: 'approach_discussed',
      source: 'ui',
      snippet: 'Candidate described a brute force solution.',
      payload: { approach: 'Brute force' },
    },
    {
      kind: 'approach_discussed',
      source: 'ui',
      snippet: 'Candidate described a hash map solution.',
      payload: { approach: 'Hash map' },
    },
    {
      kind: 'multiple_approaches_discussed',
      source: 'ui',
      snippet: 'Candidate compared brute force and hash map tradeoffs.',
    },
    {
      kind: 'complexity_time_discussed',
      source: 'ui',
      snippet: 'Candidate said the time complexity is O(n).',
      payload: { value: 'O(n)' },
    },
    {
      kind: 'complexity_space_discussed',
      source: 'ui',
      snippet: 'Candidate said the space complexity is O(n).',
      payload: { value: 'O(n)' },
    },
  ]);

  session = advanceInterviewStage(
    session,
    'during_coding',
    'ui',
    'Before-coding requirements are satisfied.'
  );

  session = recordInterviewEvidence(session, [
    {
      kind: 'think_aloud',
      source: 'ui',
      snippet: 'Candidate explained each line while coding.',
    },
    {
      kind: 'meaningful_naming',
      source: 'ui',
      snippet: 'Candidate used descriptive names like indexByValue.',
    },
    {
      kind: 'clean_code',
      source: 'ui',
      snippet: 'Candidate kept the implementation clean and linear.',
    },
    {
      kind: 'edge_case_handling',
      source: 'ui',
      snippet: 'Candidate handled missing complements and duplicates.',
    },
  ]);

  return recordInterviewEvidence(session, [
    {
      kind: 'submission_detected',
      source: 'system',
      snippet: 'An accepted submission was detected.',
    },
    {
      kind: 'walkthrough_example',
      source: 'ui',
      snippet: 'Candidate walked through the solution on sample input.',
    },
    {
      kind: 'manual_testing',
      source: 'ui',
      snippet: 'Candidate manually tested edge cases.',
    },
    {
      kind: 'bug_identified',
      source: 'ui',
      snippet: 'Candidate found an off-by-one bug.',
    },
    {
      kind: 'bug_fixed',
      source: 'ui',
      snippet: 'Candidate fixed the loop bound.',
    },
    {
      kind: 'optimization_discussed',
      source: 'ui',
      snippet: 'Candidate discussed memory tradeoffs.',
    },
  ]);
}

describe('Interview LLM state transitions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockChatsCreate.mockReturnValue({
      sendMessage: mockSendMessage,
    });
    mockGenerateContent.mockResolvedValue(makeTextResponse('Hint text'));
    mockInteractionsCreate.mockResolvedValue({});
  });

  function renderChatSession(session = createInterviewSession('two-sum')) {
    installChromeMocks(createBaseStorage(session));
    const onInterviewStateUpdate = vi.fn();
    const finalAssessment =
      session.derivedState.stage === 'after_coding'
        ? buildFinalAssessmentSummary(session)
        : undefined;
    const hook = renderHook(
      ({ problemSlug, problemTitle }) =>
        useChatSession({
          apiKey: 'test-api-key',
          problemSlug,
          problemTitle,
          interviewState: session.derivedState,
          finalAssessment,
          onInterviewStateUpdate,
        }),
      { initialProps: { problemSlug: session.slug, problemTitle: 'Two Sum' } }
    );
    expect(hook.result.current.isReady).toBe(true);
    return { ...hook, onInterviewStateUpdate };
  }

  it('rebuilds active interview memory from evidence when a saved checklist is stale', async () => {
    const session = recordInterviewEvidence(createInterviewSession('two-sum'), [
      { kind: 'approach_selected', snippet: 'Hash map' },
      { kind: 'approach_rejected', snippet: 'Sorting' },
      { kind: 'optimization_discussed', snippet: 'Use one pass.' },
    ]);
    // Prior versions treated a rejected alternative as the latest choice
    // and jumped to review on any optimization discussion.
    session.derivedState.approachSummary.selected = 'Sorting';
    session.derivedState.stage = 'after_coding';
    session.derivedState.stageLabel = 'After Coding';
    installChromeMocks(createBaseStorage(session));
    queueChatResponses([makeTextResponse('What will you store?')]);
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Interview' }));
    expect(await screen.findByText('Before Coding')).toBeInTheDocument();
    expect(screen.getByText('Chosen approach: Hash map')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Chat' }));
    await user.type(
      screen.getByPlaceholderText('Ask a question...'),
      'Ready.{enter}'
    );
    await screen.findByText('What will you store?');
    const prompt = mockSendMessage.mock.calls[0][0].message;
    expect(prompt).toContain('Current interview state: Before Coding');
    expect(prompt).toContain('Chosen approach: Hash map');
  });

  it('records evidence and advances stages via LLM tool calls', async () => {
    const storageData = createBaseStorage();
    installChromeMocks(storageData);

    queueChatResponses([
      makeToolResponse([
        {
          id: 'call-1',
          name: 'record_interview_evidence',
          args: {
            events: [
              {
                kind: 'problem_restatement',
                snippet: 'Candidate restated the problem clearly.',
                confidence: 0.92,
              },
            ],
          },
        },
      ]),
      makeToolResponse([
        {
          id: 'call-2',
          name: 'record_interview_evidence',
          args: {
            events: [
              {
                kind: 'constraints_discussed',
                snippet: 'Candidate asked about constraints.',
              },
              {
                kind: 'edge_cases_discussed',
                snippet: 'Candidate covered empty input and duplicates.',
                payload: { edgeCases: ['empty input', 'duplicates'] },
              },
              {
                kind: 'approach_discussed',
                snippet: 'Candidate compared brute force and hash map.',
                payload: { approach: 'Hash map' },
              },
              {
                kind: 'multiple_approaches_discussed',
                snippet: 'Candidate compared two viable approaches.',
              },
              {
                kind: 'complexity_time_discussed',
                snippet: 'Candidate said the time complexity is O(n).',
                payload: { value: 'O(n)' },
              },
              {
                kind: 'complexity_space_discussed',
                snippet: 'Candidate said the space complexity is O(n).',
                payload: { value: 'O(n)' },
              },
            ],
          },
        },
      ]),
      makeToolResponse([
        {
          id: 'call-3',
          name: 'suggest_interview_stage',
          args: {
            stage: 'during_coding',
            reason: 'The candidate has satisfied the pre-coding requirements.',
          },
        },
      ]),
      makeTextResponse(
        'GO-AHEAD: You can start coding now. Talk through your implementation.'
      ),
    ]);

    render(<App />);
    const user = userEvent.setup();

    await waitFor(() => {
      expect(screen.getByText('Two Sum')).toBeInTheDocument();
      expect(mockChatsCreate).toHaveBeenCalled();
    });

    const input = screen.getByPlaceholderText('Ask a question...');
    await user.type(
      input,
      'I explained the approach and I am ready to start coding.{enter}'
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          'GO-AHEAD: You can start coding now. Talk through your implementation.'
        )
      ).toBeInTheDocument();
    });

    const storedSession = storageData[
      getInterviewSessionKey('two-sum')
    ] as ReturnType<typeof createInterviewSession>;

    expect(storedSession.derivedState.stage).toBe('during_coding');
    expect(
      storedSession.derivedState.coverage.find(
        (item) => item.id === 'before_restate'
      )?.status
    ).toBe('done');
    expect(
      storedSession.derivedState.coverage.find(
        (item) => item.id === 'before_constraints'
      )?.status
    ).toBe('done');
  });

  function evidenceResponse(text: string, id = 'evidence') {
    return makeToolResponse(
      [
        {
          id,
          name: 'record_interview_evidence',
          args: {
            events: [
              { kind: 'approach_discussed', snippet: 'Use a hash map.' },
            ],
          },
        },
      ],
      text
    );
  }

  it('shows a question sent alongside a tool when the final reply is empty', async () => {
    installChromeMocks(createBaseStorage());
    const question = 'What does nums.length return?';
    queueChatResponses([evidenceResponse(question), makeTextResponse('')]);
    render(<App />);
    const user = userEvent.setup();
    await screen.findByText('Two Sum');
    await user.type(
      screen.getByPlaceholderText('Ask a question...'),
      'I would use a hash map.{enter}'
    );
    expect(await screen.findByText(question)).toBeInTheDocument();
    expect(mockSendMessage).toHaveBeenCalledTimes(2);
  });

  it.each([
    'Check `map?.size`.',
    'What does your map store?',
  ])('keeps the final go-ahead after a tool reply containing "%s"', async (earlier) => {
    const { result } = renderChatSession();
    const goAhead = 'Your approach is justified. Go ahead and code it.';
    queueChatResponses([evidenceResponse(earlier), makeTextResponse(goAhead)]);
    await act(() => result.current.handleSendMessage('Can I start coding?'));
    expect(result.current.messages.at(-1)?.text).toBe(goAhead);
  });

  it('shows the final answer without appending an earlier question', async () => {
    const { result } = renderChatSession();
    const answer = 'Use [3, 3] with target 6.';
    queueChatResponses([
      evidenceResponse('What does your map store?', 'first'),
      evidenceResponse('What input would you test?', 'second'),
      makeTextResponse(answer),
    ]);
    await act(() =>
      result.current.handleSendMessage('I would use a hash map.')
    );
    expect(result.current.messages.at(-1)?.text).toBe(answer);
  });

  it('falls back to the last successful text when the final reply is blank', async () => {
    const { result } = renderChatSession();
    const guidance = 'Go ahead and code your approach.';
    queueChatResponses([
      evidenceResponse('What does your map store?', 'first'),
      evidenceResponse(guidance, 'second'),
      evidenceResponse('', 'third'),
      makeTextResponse('  '),
    ]);
    await act(() => result.current.handleSendMessage('Can I start coding?'));
    expect(result.current.messages.at(-1)?.text).toBe(guidance);
  });

  it('prefers the final question over a question from a tool call', async () => {
    const { result } = renderChatSession();
    const question = 'Which tradeoff would you choose?';
    queueChatResponses([
      evidenceResponse('What would you test first?'),
      makeTextResponse(question),
    ]);
    await act(() =>
      result.current.handleSendMessage('I would use a hash map.')
    );
    expect(result.current.messages.at(-1)?.text).toBe(question);
  });

  it.each([
    'I could not record that change.',
    '',
  ])('drops pending text if a later tool fails and returns "%s"', async (reply) => {
    const { result } = renderChatSession();
    queueChatResponses([
      evidenceResponse('Which case would you test?'),
      makeToolResponse(
        [
          {
            id: 'invalid',
            name: 'record_interview_evidence',
            args: { events: [] },
          },
        ],
        'I recorded it. What would you do next?'
      ),
      makeTextResponse(reply),
    ]);
    await act(() => result.current.handleSendMessage('I have an approach.'));
    expect(result.current.messages.at(-1)?.text).toBe(reply);
  });

  it('keeps prior questions out of the completed interview summary', async () => {
    const session = createAfterCodingSession();
    const assessment = buildFinalAssessmentSummary(session);
    const { result } = renderChatSession(session);
    queueChatResponses([
      evidenceResponse('What would you optimize next?'),
      makeToolResponse(
        [
          {
            id: 'complete',
            name: 'complete_interview',
            args: {
              recommendation: assessment.recommendation,
              summary: assessment.summaryToken,
            },
          },
        ],
        'What would you improve next time?'
      ),
      makeTextResponse(''),
    ]);
    await act(() =>
      result.current.handleInterviewEvent('finish_and_rate', {
        previousStageLabel: 'After Coding',
        scoreSummary: assessment.summaryToken,
      })
    );
    expect(result.current.messages.at(-1)?.text).toBe(
      `Interview completed. Recommendation: ${assessment.recommendation}.`
    );
  });

  it('completes the interview with the recommendation returned by complete_interview', async () => {
    const session = createAfterCodingSession();
    expect(session.derivedState.stage).toBe('after_coding');
    const deterministicAssessment = buildFinalAssessmentSummary(session);
    const storageData = createBaseStorage(session);
    installChromeMocks(storageData);

    queueChatResponses([
      makeToolResponse([
        {
          id: 'complete-1',
          name: 'complete_interview',
          args: {
            recommendation: 'Hire',
            summary: deterministicAssessment.summaryToken,
          },
        },
      ]),
      makeTextResponse(
        'Recommendation: Hire. Good communication and a correct solution.'
      ),
    ]);

    render(<App />);
    const user = userEvent.setup();

    await waitFor(() => {
      expect(screen.getByText('Two Sum')).toBeInTheDocument();
      expect(mockChatsCreate).toHaveBeenCalled();
    });

    await user.click(screen.getByRole('button', { name: 'Interview' }));
    await user.click(screen.getByRole('button', { name: 'Finish & Rate' }));

    await waitFor(() => {
      expect(screen.getByText('Recommendation: Hire')).toBeInTheDocument();
    });

    const storedSession = storageData[
      getInterviewSessionKey('two-sum')
    ] as ReturnType<typeof createInterviewSession>;

    expect(storedSession.derivedState.stage).toBe('completed');
    expect(storedSession.finalAssessment?.recommendation).toBe('Hire');
    expect(storedSession.finalAssessment?.rationale).toContain(
      'Recommendation: Hire.'
    );
    expect(mockSendMessage).toHaveBeenCalledTimes(2);

    const firstPrompt = mockSendMessage.mock.calls[0]?.[0]?.message;
    expect(firstPrompt).toContain('Deterministic assessment token');
    expect(firstPrompt).toContain(deterministicAssessment.summaryToken);
  });

  it('falls back to the deterministic completion message when the LLM does not call complete_interview', async () => {
    const session = createAfterCodingSession();
    expect(session.derivedState.stage).toBe('after_coding');
    const deterministicAssessment = buildFinalAssessmentSummary(session);
    const storageData = createBaseStorage(session);
    installChromeMocks(storageData);

    queueChatResponses([
      makeTextResponse(
        'I apologize, it seems I encountered an internal issue when trying to finalize the interview.'
      ),
    ]);

    render(<App />);
    const user = userEvent.setup();

    await waitFor(() => {
      expect(screen.getByText('Two Sum')).toBeInTheDocument();
      expect(mockChatsCreate).toHaveBeenCalled();
    });

    await user.click(screen.getByRole('button', { name: 'Interview' }));
    await user.click(screen.getByRole('button', { name: 'Finish & Rate' }));
    await user.click(screen.getByRole('button', { name: 'Chat' }));

    await waitFor(() => {
      expect(
        screen.getByText(
          `Interview completed. Recommendation: ${deterministicAssessment.recommendation}.`
        )
      ).toBeInTheDocument();
    });

    expect(
      screen.queryByText(/encountered an internal issue/i)
    ).not.toBeInTheDocument();

    const storedSession = storageData[
      getInterviewSessionKey('two-sum')
    ] as ReturnType<typeof createInterviewSession>;

    expect(storedSession.derivedState.stage).toBe('completed');
    expect(storedSession.finalAssessment?.recommendation).toBe(
      deterministicAssessment.recommendation
    );
  });

  it.each(HINT_PROMPTS)('attributes a delivered $buttonText hint once', async ({
    messageText,
    displayText,
  }) => {
    const { result, onInterviewStateUpdate } = renderChatSession();
    mockGenerateContent.mockResolvedValueOnce({
      text: 'Try a pair of equal values.',
    });
    await act(() => result.current.handleSendHint(messageText, displayText));
    const reply = result.current.messages.at(-1);
    expect(reply).toMatchObject({
      sender: 'ai',
      text: 'Try a pair of equal values.',
      isHint: true,
      isLoading: false,
    });
    expect(onInterviewStateUpdate).toHaveBeenCalledTimes(1);
    expect(onInterviewStateUpdate).toHaveBeenCalledWith({
      events: [
        expect.objectContaining({
          kind: 'hint_required',
          source: 'ui',
          turnId: reply?.id,
          snippet: expect.stringContaining(displayText),
        }),
      ],
    });
  });

  it('does not attribute empty or failed hint requests', async () => {
    const { result, onInterviewStateUpdate } = renderChatSession();
    mockGenerateContent.mockResolvedValueOnce({ text: '  ' });
    await act(() =>
      result.current.handleSendHint('Give me a hint.', 'Example hint')
    );
    mockGenerateContent.mockRejectedValueOnce(new Error('Network error'));
    await act(() =>
      result.current.handleSendHint('Give me a hint.', 'Example hint')
    );
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(onInterviewStateUpdate).not.toHaveBeenCalled();
  });

  it('does not attribute a late hint to a different problem session', async () => {
    const { result, rerender, onInterviewStateUpdate } = renderChatSession();
    let resolveResponse!: (response: { text: string }) => void;
    mockGenerateContent.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveResponse = resolve;
      })
    );
    let pendingHint!: Promise<void>;
    act(() => {
      pendingHint = result.current.handleSendHint(
        'Give me a hint.',
        'Example hint'
      );
    });
    rerender({
      problemSlug: 'valid-parentheses',
      problemTitle: 'Valid Parentheses',
    });
    resolveResponse({ text: 'Track the most recent occurrence.' });
    await act(() => pendingHint);
    expect(onInterviewStateUpdate).not.toHaveBeenCalled();
  });

  it('does not attribute hints after the interview is completed', async () => {
    const { result, onInterviewStateUpdate } = renderChatSession(
      finalizeInterviewSession(createAfterCodingSession())
    );
    mockGenerateContent.mockResolvedValueOnce({ text: 'Try a map.' });
    await act(() =>
      result.current.handleSendHint('Give me a hint.', 'DSA hint')
    );
    expect(onInterviewStateUpdate).not.toHaveBeenCalled();
  });
});
