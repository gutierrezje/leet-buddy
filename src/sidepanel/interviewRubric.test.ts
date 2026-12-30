import { describe, expect, it } from 'vitest';
import {
  advanceInterviewStage,
  computeInterviewScore,
  createInterviewSession,
  finalizeInterviewSession,
  recordInterviewEvidence,
} from './interviewRubric';

function createReadyForCodingSession() {
  return recordInterviewEvidence(createInterviewSession('two-sum'), [
    {
      kind: 'problem_restatement',
      source: 'ui',
      snippet: 'Candidate restated the problem.',
    },
    {
      kind: 'constraints_discussed',
      source: 'ui',
      snippet: 'Candidate asked about input bounds.',
    },
    {
      kind: 'edge_cases_discussed',
      source: 'ui',
      snippet: 'Candidate covered empty input.',
      payload: { edgeCases: ['empty input'] },
    },
    {
      kind: 'approach_discussed',
      source: 'ui',
      snippet: 'Candidate described brute force.',
      payload: { approach: 'Brute force' },
    },
    {
      kind: 'approach_discussed',
      source: 'ui',
      snippet: 'Candidate described hash map.',
      payload: { approach: 'Hash map' },
    },
    {
      kind: 'multiple_approaches_discussed',
      source: 'ui',
      snippet: 'Candidate compared two approaches.',
    },
    {
      kind: 'complexity_time_discussed',
      source: 'ui',
      snippet: 'Candidate said time is O(n).',
      payload: { value: 'O(n)' },
    },
    {
      kind: 'complexity_space_discussed',
      source: 'ui',
      snippet: 'Candidate said space is O(n).',
      payload: { value: 'O(n)' },
    },
  ]);
}

function createStrongSession() {
  let session = createReadyForCodingSession();
  session = advanceInterviewStage(
    session,
    'during_coding',
    'ui',
    'Ready to start coding.'
  );
  session = recordInterviewEvidence(session, [
    {
      kind: 'think_aloud',
      source: 'ui',
      snippet: 'Candidate narrated the implementation.',
    },
    {
      kind: 'meaningful_naming',
      source: 'ui',
      snippet: 'Candidate used descriptive names.',
    },
    {
      kind: 'clean_code',
      source: 'ui',
      snippet: 'Candidate kept the implementation clean.',
    },
    {
      kind: 'edge_case_handling',
      source: 'ui',
      snippet: 'Candidate handled duplicate values.',
    },
  ]);
  session = advanceInterviewStage(
    session,
    'after_coding',
    'ui',
    'Ready to review.'
  );
  return recordInterviewEvidence(session, [
    {
      kind: 'walkthrough_example',
      source: 'ui',
      snippet: 'Candidate walked through a sample input.',
    },
    {
      kind: 'manual_testing',
      source: 'ui',
      snippet: 'Candidate manually tested edge cases.',
    },
    {
      kind: 'bug_identified',
      source: 'ui',
      snippet: 'Candidate spotted an off-by-one issue.',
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

describe('interviewRubric evidence pipeline', () => {
  it('requires more than naming an approach to start coding', () => {
    const proposed = recordInterviewEvidence(createInterviewSession('pairs'), [
      { kind: 'problem_restatement', snippet: 'Find two matching indices.' },
      { kind: 'constraints_discussed', snippet: 'There is one answer.' },
      { kind: 'edge_cases_discussed', snippet: 'Allow duplicate values.' },
      { kind: 'approach_selected', snippet: 'Look up the complement first.' },
    ]);
    expect(
      advanceInterviewStage(proposed, 'during_coding', 'llm', 'Ready')
    ).toBe(proposed);
    const explained = recordInterviewEvidence(proposed, [
      { kind: 'complexity_time_discussed', snippet: 'One pass takes O(n).' },
      { kind: 'complexity_space_discussed', snippet: 'Store up to n values.' },
    ]);
    expect(
      explained.derivedState.coverage.find(
        (item) => item.id === 'before_approaches'
      )?.status
    ).toBe('done');
    expect(
      advanceInterviewStage(explained, 'during_coding', 'llm', 'Ready')
        .derivedState.stage
    ).toBe('during_coding');
  });

  it('changes the chosen approach only on selection or withdrawal', () => {
    const discussed = recordInterviewEvidence(
      createInterviewSession('groups'),
      [
        { kind: 'approach_discussed', snippet: 'Sorting' },
        { kind: 'approach_rejected', snippet: 'Sorting' },
      ]
    );
    expect(discussed.derivedState.approachSummary.selected).toBeUndefined();
    const chosen = recordInterviewEvidence(discussed, [
      { kind: 'approach_selected', snippet: 'Counting' },
      { kind: 'approach_discussed', snippet: 'Sorting' },
      { kind: 'approach_rejected', snippet: 'Sorting' },
    ]);
    expect(chosen.derivedState.approachSummary.selected).toBe('Counting');
    expect(
      chosen.derivedState.coverage.find(
        (item) => item.id === 'before_approaches'
      )?.evidence[0]
    ).toBe('Counting');
    const changed = recordInterviewEvidence(chosen, [
      {
        kind: 'approach_selected',
        snippet: 'Use sorting.',
        payload: { approach: 'Sorting' },
      },
    ]);
    expect(changed.derivedState.approachSummary.selected).toBe('Sorting');
    const withdrawn = recordInterviewEvidence(changed, [
      {
        kind: 'approach_rejected',
        snippet: 'Too slow.',
        payload: { approach: 'sorting' },
      },
    ]);
    expect(withdrawn.derivedState.approachSummary.selected).toBeUndefined();
  });

  it('keeps early tests and optimization as evidence without skipping coding', () => {
    const before = recordInterviewEvidence(createInterviewSession('stocks'), [
      { kind: 'walkthrough_example', snippet: 'Trace the sample on paper.' },
      { kind: 'manual_testing', snippet: 'Check descending prices.' },
      { kind: 'optimization_discussed', snippet: 'Track the running minimum.' },
    ]);
    expect(before.derivedState.stage).toBe('before_coding');
    const during = recordInterviewEvidence(before, [
      { kind: 'coding_started', snippet: 'Started the loop.' },
      { kind: 'variation_discussed', snippet: 'Allow multiple sales.' },
    ]);
    expect(during.derivedState.stage).toBe('during_coding');
    const accepted = recordInterviewEvidence(during, [
      { kind: 'submission_detected', snippet: 'Accepted.' },
    ]);
    expect(accepted.derivedState.stage).toBe('after_coding');
    expect(
      accepted.derivedState.coverage.find(
        (item) => item.id === 'after_optimizations'
      )?.status
    ).toBe('done');
  });

  it('keeps tentative phrasing out of both the score and recommendation', () => {
    const strong = createStrongSession();
    const tentative = recordInterviewEvidence(
      strong,
      ['I think', 'Maybe', 'My guess is'].map((snippet) => ({
        kind: 'uncertainty_signal',
        snippet,
      }))
    );
    expect(computeInterviewScore(tentative)).toEqual(
      computeInterviewScore(strong)
    );
  });

  it('requires evidence to resolve an unsupported complexity claim', () => {
    const unsupported = recordInterviewEvidence(
      createInterviewSession('pairs'),
      [
        {
          kind: 'uncertainty_signal',
          snippet: 'I cannot explain why this is linear.',
        },
        {
          kind: 'complexity_space_discussed',
          snippet: 'The map stores n keys.',
        },
      ]
    );
    const justified = recordInterviewEvidence(unsupported, [
      {
        kind: 'complexity_time_discussed',
        snippet: 'One constant-time lookup per entry.',
      },
    ]);
    expect(unsupported.derivedState.complexityClaims.time).toBeUndefined();
    expect(computeInterviewScore(unsupported).dsa).toBeLessThan(
      computeInterviewScore(justified).dsa
    );
  });

  it('counts each verification step once, equally for clean and corrected solutions', () => {
    const walkthrough = recordInterviewEvidence(
      createInterviewSession('pairs'),
      [
        { kind: 'submission_detected', snippet: 'Accepted.' },
        { kind: 'walkthrough_example', snippet: 'Traced a duplicate pair.' },
      ]
    );
    const tested = recordInterviewEvidence(walkthrough, [
      { kind: 'manual_testing', snippet: 'Checked negatives.' },
    ]);
    const corrected = recordInterviewEvidence(tested, [
      { kind: 'bug_identified', snippet: 'Wrong boundary.' },
      { kind: 'bug_fixed', snippet: 'Corrected the boundary.' },
    ]);

    expect(computeInterviewScore(walkthrough).testing).toBe(33.33);
    expect(computeInterviewScore(tested).testing).toBe(66.67);
    expect(computeInterviewScore(corrected)).toEqual(
      computeInterviewScore(tested)
    );
    for (const session of [tested, corrected]) {
      const completed = session.derivedState.currentStageChecklist.filter(
        (item) => item.status === 'done'
      );
      expect(completed.map((item) => item.id)).toEqual([
        'after_walkthrough',
        'after_tested_edges',
      ]);
    }
  });

  it.each([
    { report: 'bounds', fix: undefined },
    { report: undefined, fix: 'bounds' },
  ])('matches a single bug when only one event has an ID ($report → $fix)', ({
    report,
    fix,
  }) => {
    const open = recordInterviewEvidence(createStrongSession(), [
      { kind: 'submission_detected', snippet: 'Submitted.' },
      {
        kind: 'bug_identified',
        snippet: 'Misses index zero.',
        payload: report ? { bugId: report } : undefined,
      },
    ]);
    expect(open.derivedState.stage).toBe('after_coding');
    expect(open.derivedState.readyToAdvance).toBe(false);
    expect(computeInterviewScore(open).testing).toBe(75);
    const repaired = recordInterviewEvidence(open, [
      {
        kind: 'bug_fixed',
        snippet: 'Included index zero.',
        payload: fix ? { bugId: fix } : undefined,
      },
    ]);
    expect(repaired.derivedState.readyToAdvance).toBe(true);
    expect(computeInterviewScore(repaired).testing).toBe(100);
  });

  it('does not guess between named bugs or clear one with a different ID', () => {
    const open = recordInterviewEvidence(createStrongSession(), [
      { kind: 'bug_identified', snippet: 'Bounds.', payload: { bugId: 'a' } },
      { kind: 'bug_fixed', snippet: 'Lookup.', payload: { bugId: 'b' } },
      { kind: 'bug_identified', snippet: 'Reuse.', payload: { bugId: 'c' } },
      { kind: 'bug_fixed', snippet: 'Unclear which bug was fixed.' },
    ]);
    expect(
      open.derivedState.coverage.find((item) => item.id === 'after_fixed_bugs')
        ?.evidence
    ).toEqual(['Bounds.', 'Reuse.']);
  });

  it('does not apply a repeated fix to a separate unnamed bug', () => {
    const fix = {
      kind: 'bug_fixed' as const,
      snippet: 'Fixed the loop.',
      payload: { bugId: 'bounds' },
    };
    const session = recordInterviewEvidence(createStrongSession(), [
      { kind: 'bug_identified', snippet: 'Bounds.' },
      fix,
      { kind: 'bug_identified', snippet: 'Reuse.' },
      fix,
    ]);
    expect(
      session.derivedState.coverage.find(
        (item) => item.id === 'after_fixed_bugs'
      )?.evidence
    ).toEqual(['Reuse.']);
  });

  it('keeps a second defect open when only one of two bugs is fixed', () => {
    const open = recordInterviewEvidence(createStrongSession(), [
      {
        kind: 'bug_identified',
        snippet: 'Index reuse.',
        payload: { bugId: 'reuse' },
      },
      {
        kind: 'bug_identified',
        snippet: 'Off by one.',
        payload: { bugId: 'bounds' },
      },
      {
        kind: 'bug_fixed',
        snippet: 'Fixed the lookup.',
        payload: { bugId: 'reuse' },
      },
    ]);
    expect(computeInterviewScore(open).testing).toBeLessThan(100);
    expect(
      open.derivedState.coverage.find((item) => item.id === 'after_fixed_bugs')
        ?.evidence
    ).toEqual(['Off by one.']);
    const fixed = recordInterviewEvidence(open, [
      {
        kind: 'bug_fixed',
        snippet: 'Fixed loop bound.',
        payload: { bugId: 'bounds' },
      },
    ]);
    expect(computeInterviewScore(fixed).testing).toBe(100);
  });

  it('requires testing for a clean submission and keeps unresolved defects visible', () => {
    const accepted = recordInterviewEvidence(createInterviewSession('pairs'), [
      { kind: 'submission_detected', snippet: 'Accepted.' },
    ]);
    expect(computeInterviewScore(accepted).testing).toBe(0);
    const untestedFix = recordInterviewEvidence(accepted, [
      { kind: 'bug_identified', snippet: 'Wrong boundary.' },
      { kind: 'bug_fixed', snippet: 'Corrected the boundary.' },
    ]);
    expect(computeInterviewScore(untestedFix).testing).toBe(0);
    const verified = recordInterviewEvidence(accepted, [
      { kind: 'walkthrough_example', snippet: 'Traced a duplicate pair.' },
      { kind: 'manual_testing', snippet: 'Checked negatives.' },
      { kind: 'optimization_discussed', snippet: 'Already linear.' },
    ]);
    expect(computeInterviewScore(verified).testing).toBe(100);
    expect(verified.derivedState.nextFollowUp).toBeNull();
    expect(verified.derivedState.strengths.join(' ')).not.toMatch(
      /fixed bugs/i
    );
    const broken = recordInterviewEvidence(verified, [
      { kind: 'bug_identified', snippet: 'Index reuse is possible.' },
    ]);
    expect(computeInterviewScore(broken).testing).toBeLessThan(100);
    expect(broken.derivedState.nextFollowUp).toMatch(/bug|defect/i);
    const repaired = recordInterviewEvidence(broken, [
      { kind: 'bug_fixed', snippet: 'Check before inserting.' },
    ]);
    expect(computeInterviewScore(repaired)).toEqual(
      computeInterviewScore(verified)
    );
    const regressed = recordInterviewEvidence(repaired, [
      { kind: 'bug_identified', snippet: 'Misses index zero.' },
    ]);
    expect(computeInterviewScore(regressed).testing).toBeLessThan(100);
  });

  it('derives partial coverage when only one facet is present', () => {
    const session = recordInterviewEvidence(createInterviewSession('two-sum'), [
      {
        kind: 'constraints_discussed',
        source: 'ui',
        snippet: 'Candidate asked about input bounds.',
      },
    ]);

    expect(session.derivedState.stage).toBe('before_coding');
    expect(
      session.derivedState.coverage.find(
        (item) => item.id === 'before_constraints'
      )?.status
    ).toBe('partial');
    expect(session.derivedState.missingAreas).toContain(
      'Asked about constraints and edge cases'
    );
  });

  it('records early coding as a during-coding transition without granting go-ahead credit', () => {
    const session = recordInterviewEvidence(createInterviewSession('two-sum'), [
      {
        kind: 'coding_started',
        source: 'code',
        snippet:
          'Candidate changed code before the interviewer approved coding.',
      },
      {
        kind: 'early_coding_violation',
        source: 'system',
        snippet: 'Coding started before GO-AHEAD.',
      },
    ]);

    expect(session.derivedState.stage).toBe('during_coding');
    expect(
      session.derivedState.coverage.find(
        (item) => item.id === 'before_go_ahead'
      )?.status
    ).toBe('pending');
  });

  it('rejects stage advancement until the current stage is covered', () => {
    const initial = createInterviewSession('two-sum');
    const advanced = advanceInterviewStage(
      initial,
      'during_coding',
      'ui',
      'Attempting to advance too early.'
    );

    expect(advanced).toBe(initial);
    expect(advanced.derivedState.stage).toBe('before_coding');
  });

  it('bounds final recommendations to the deterministic score band', () => {
    const strongSession = createStrongSession();
    const completed = finalizeInterviewSession(strongSession, 'Strong Reject');

    expect(completed.derivedState.stage).toBe('completed');
    expect(completed.finalAssessment?.recommendation).toBe('Strong Hire');
    expect(completed.finalAssessment?.summaryToken).toContain(
      'FINAL_ASSESSMENT::'
    );
  });

  it('caps recommendation when core logic needed correction and hints', () => {
    const session = recordInterviewEvidence(createStrongSession(), [
      {
        kind: 'hint_required',
        source: 'llm',
        snippet: 'Interviewer gave a hint to unblock recurrence choice.',
      },
      {
        kind: 'core_logic_correction',
        source: 'llm',
        snippet: 'Interviewer corrected incorrect subtree merge logic.',
      },
    ]);

    const completed = finalizeInterviewSession(session);
    expect(completed.finalAssessment?.recommendation).toBe('Weak Hire');
  });

  it('downgrades heavily rescued interviews to weak reject at most', () => {
    const session = recordInterviewEvidence(createStrongSession(), [
      {
        kind: 'hint_required',
        source: 'llm',
        snippet: 'Hint 1: guided candidate through base case.',
      },
      {
        kind: 'hint_required',
        source: 'llm',
        snippet: 'Hint 2: guided candidate through recurrence.',
      },
      {
        kind: 'hint_required',
        source: 'llm',
        snippet: 'Hint 3: guided candidate through complexity rationale.',
      },
      {
        kind: 'core_logic_correction',
        source: 'llm',
        snippet: 'Corrected core algorithm structure.',
      },
      {
        kind: 'core_logic_correction',
        source: 'llm',
        snippet: 'Corrected incorrect return composition.',
      },
    ]);

    const completed = finalizeInterviewSession(session);
    expect(completed.finalAssessment?.recommendation).toBe('Weak Reject');
  });

  it('accepts a what-if variation as post-coding follow-up evidence', () => {
    let session = createReadyForCodingSession();
    session = advanceInterviewStage(
      session,
      'during_coding',
      'ui',
      'Ready to start coding.'
    );
    session = recordInterviewEvidence(session, [
      {
        kind: 'think_aloud',
        source: 'ui',
        snippet: 'Candidate narrated the implementation.',
      },
      {
        kind: 'meaningful_naming',
        source: 'ui',
        snippet: 'Candidate used descriptive names.',
      },
      {
        kind: 'clean_code',
        source: 'ui',
        snippet: 'Candidate kept the implementation clean.',
      },
      {
        kind: 'edge_case_handling',
        source: 'ui',
        snippet: 'Candidate handled duplicate values.',
      },
    ]);
    session = advanceInterviewStage(
      session,
      'after_coding',
      'ui',
      'Reviewing.'
    );
    session = recordInterviewEvidence(session, [
      {
        kind: 'walkthrough_example',
        source: 'ui',
        snippet: 'Candidate walked through a sample input.',
      },
      {
        kind: 'manual_testing',
        source: 'ui',
        snippet: 'Candidate manually tested edge cases.',
      },
      {
        kind: 'bug_identified',
        source: 'ui',
        snippet: 'Candidate spotted an off-by-one issue.',
      },
      {
        kind: 'bug_fixed',
        source: 'ui',
        snippet: 'Candidate fixed the loop bound.',
      },
    ]);

    expect(
      session.derivedState.coverage.find(
        (item) => item.id === 'after_optimizations'
      )?.status
    ).toBe('pending');

    session = recordInterviewEvidence(session, [
      {
        kind: 'variation_discussed',
        source: 'ui',
        snippet: 'Candidate discussed a streaming-input variation.',
      },
    ]);

    expect(
      session.derivedState.coverage.find(
        (item) => item.id === 'after_optimizations'
      )?.status
    ).toBe('done');
  });
});
