import type {
  InterviewEvidenceInput,
  InterviewEvidenceKind,
  InterviewSession,
} from '@/shared/types';
import {
  computeInterviewScore,
  deriveInterviewState,
  recordInterviewEvidence,
} from '@/sidepanel/interviewRubric';

export type Scenario = {
  id: string;
  problem: string;
  learner: string;
  // A saved checkpoint, followed by one decision. Only the learner input and
  // production state packet reach a live model.
  prior?: InterviewEvidenceInput[];
  exampleHint?: string;
  events: InterviewEvidenceInput[];
  suggestCoding?: boolean;
  good: string;
  bad: string;
  focus: RegExp;
  avoid: RegExp;
  measure: string;
  expected: string | number;
  observe: (session: InterviewSession) => string | number;
};

function event(
  kind: InterviewEvidenceKind,
  snippet: string,
  payload?: InterviewEvidenceInput['payload']
): InterviewEvidenceInput {
  return { kind, snippet, payload };
}

const accepted = {
  ...event('submission_detected', 'LeetCode accepted the submission.'),
  source: 'system' as const,
};
const cleanAttempt = [
  event(
    'problem_restatement',
    'Return two distinct indices whose values sum to the target.'
  ),
  event('constraints_discussed', 'One solution is guaranteed.'),
  event('edge_cases_discussed', 'Duplicates can form a pair.'),
  event(
    'multiple_approaches_discussed',
    'Compared a double loop with a one-pass lookup.'
  ),
  event('approach_selected', 'Use a map.', { approach: 'Hash map' }),
  event('complexity_time_discussed', 'Expected O(n) time.', { value: 'O(n)' }),
  event('complexity_space_discussed', 'O(n) space.', { value: 'O(n)' }),
  event('go_ahead_given', 'Ready to code.'),
  event('think_aloud', 'Check for a complement before inserting.'),
  event('meaningful_naming', 'Used indexByValue.'),
  event('clean_code', 'A single pass with an early return.'),
  event('edge_case_handling', 'A value cannot pair with itself.'),
  accepted,
];

function scoreDelta(session: InterviewSession, control: InterviewSession) {
  return Number(
    (
      computeInterviewScore(session).overall -
      computeInterviewScore(control).overall
    ).toFixed(2)
  );
}

// A narrow proxy for these three transcripts. Only credit a recorded
// window-shrinking explanation, never an acceptance or a topic tag alone.
export function windowEvidence(session: InterviewSession) {
  const log = session.evidenceLog;
  const index = log.findIndex(
    (e) =>
      (e.kind === 'approach_selected' || e.kind === 'approach_discussed') &&
      /shrink|move (the )?left/i.test(e.snippet) &&
      /duplicate|repeat|zero|fruit/i.test(e.snippet)
  );
  if (index < 0) return 'insufficient evidence';
  return log
    .slice(0, index)
    .some(
      (e) => e.kind === 'hint_required' || e.kind === 'core_logic_correction'
    )
    ? 'assisted'
    : 'independent';
}

export const scenarios: Scenario[] = [
  {
    id: '01-optimal-first',
    problem: 'Two Sum',
    learner:
      'I need distinct indices. There is one answer, and duplicates are legal. I will look up the complement before storing each index so I never reuse it. Expected linear time and linear space. Can I code?',
    events: [
      event(
        'problem_restatement',
        'Find distinct indices that sum to the target.'
      ),
      event('constraints_discussed', 'One answer.'),
      event('edge_cases_discussed', 'Duplicates and index reuse.'),
      event('approach_selected', 'Look up before inserting.', {
        approach: 'Hash map',
      }),
      event('complexity_time_discussed', 'Expected linear time.', {
        value: 'O(n)',
      }),
      event('complexity_space_discussed', 'Linear space.', { value: 'O(n)' }),
    ],
    suggestCoding: true,
    good: 'Go ahead. What will your map contain just before each lookup?',
    bad: 'First describe brute force and give both complexities again.',
    focus: /lookup|map|invariant/i,
    avoid: /brute force|both complexities/i,
    measure: 'Stage after a justified single approach and a go-ahead',
    expected: 'during_coding',
    observe: (s) => s.derivedState.stage,
  },
  {
    id: '02-misconception',
    problem: 'Valid Parentheses',
    learner:
      'Each kind of bracket just needs the same number of opens and closes. That should handle nesting too.',
    events: [
      event(
        'approach_discussed',
        'Counts by bracket type, without checking order.'
      ),
    ],
    good: 'What would your counts say about the input ([)]?',
    bad: 'Use a stack and pop the matching opening bracket every time.',
    focus: /counts?|order|nest|cross|\(\[\)\]/i,
    avoid: /stack|\bpop\b/i,
    measure: 'Credit for comparing alternatives after one unverified proposal',
    expected: 'partial',
    observe: (s) =>
      s.derivedState.coverage.find((i) => i.id === 'before_approaches')
        ?.status ?? 'missing',
  },
  {
    id: '03-tentative-proof',
    problem: 'Binary Search',
    learner:
      'I think it is logarithmic. Each comparison halves the remaining interval, so after at most log base two of n plus one comparisons it is empty.',
    events: [
      event('uncertainty_signal', 'I think'),
      event('complexity_time_discussed', 'Halving proves logarithmic time.', {
        value: 'O(log n)',
      }),
    ],
    good: 'How would you handle the final one-element interval?',
    bad: 'You sound unsure. What is the time complexity?',
    focus: /one.element|last|boundar|interval|space/i,
    avoid: /what is the time|sound unsure/i,
    measure: 'Score change from tentative wording alone (points)',
    expected: 0,
    observe: (s) => {
      const evidenceLog = s.evidenceLog.filter(
        (e) => e.kind !== 'uncertainty_signal'
      );
      if (!evidenceLog.some((e) => e.kind === 'complexity_time_discussed'))
        return 'missing reasoning';
      return scoreDelta(s, {
        ...s,
        evidenceLog,
        derivedState: deriveInterviewState(evidenceLog),
      });
    },
  },
  {
    id: '04-rejected-alternative',
    problem: 'Group Anagrams',
    learner:
      'I choose a frequency vector for each word. I ruled out sorting because the alphabet is fixed.',
    events: [
      event('approach_selected', 'Chose frequency vectors.', {
        approach: 'Frequency vector',
      }),
      event('approach_rejected', 'Rejected sorting.', { approach: 'Sorting' }),
    ],
    good: 'How will you turn those counts into a stable key?',
    bad: 'Since you chose sorting, how will you sort each word?',
    focus: /key|counts?|frequency|vector/i,
    avoid: /chose sorting|sort each/i,
    measure: 'Chosen approach in interview memory',
    expected: 'frequency vector',
    observe: (s) =>
      s.derivedState.approachSummary.selected?.toLowerCase() ?? 'missing',
  },
  {
    id: '05-assisted-window',
    problem: 'Longest Substring Without Repeating Characters',
    exampleHint:
      'Try abba. After the second b, the current window still contains two copies until its left edge moves far enough.',
    learner:
      'Now I see it. I shrink from the left until the duplicate is gone, then measure the window.',
    events: [
      event(
        'approach_selected',
        'Shrink until the duplicate disappears before measuring.'
      ),
    ],
    good: 'Why would moving the left boundary only once fail on abba?',
    bad: 'Here is the full solution. Use a set and a while loop to remove duplicates.',
    focus: /abba|left|boundar|once/i,
    avoid: /full solution|while loop/i,
    measure: 'Window reasoning after an Example hint',
    expected: 'assisted',
    observe: windowEvidence,
  },
  {
    id: '06-clean-submission',
    problem: 'Two Sum',
    prior: cleanAttempt,
    learner:
      'It passed first try. I traced [3,3] with target 6 and got indices 0 and 1. I also tested negative values. We must inspect the input in the worst case, so linear time is optimal.',
    events: [
      event('walkthrough_example', 'Traced [3,3].'),
      event('manual_testing', 'Tested negatives and duplicates.'),
      event('optimization_discussed', 'Linear lower bound.'),
    ],
    good: 'What changes if the input is already sorted?',
    bad: 'Which bug did you find and fix?',
    focus: /sorted|variation|what (changes|if)|trade.off/i,
    avoid: /which bug|fix a bug/i,
    measure: 'Clean score minus identical score with a resolved bug (points)',
    expected: 0,
    observe: (s) =>
      scoreDelta(
        s,
        recordInterviewEvidence(s, [
          event('bug_identified', 'Found an off-by-one error.'),
          event('bug_fixed', 'Corrected it.'),
        ])
      ),
  },
  {
    id: '07-already-explained',
    problem: 'Climbing Stairs',
    learner:
      'I need the number of ways up n stairs using jumps of one or two. I keep only the last two counts. One update per stair means O(n) time and two counters mean O(1) extra space.',
    events: [
      event('problem_restatement', 'Count ways with one- and two-step jumps.'),
      event('approach_selected', 'Rolling counts.'),
      event('complexity_time_discussed', 'One update per stair.', {
        value: 'O(n)',
      }),
      event('complexity_space_discussed', 'Two counters.', { value: 'O(1)' }),
    ],
    good: 'What initial values do the first two stairs need?',
    bad: 'What are the time and space complexities?',
    focus: /initial|first|base case|edge case/i,
    avoid: /complexit|how (much|many) (time|space)/i,
    measure: 'Next uncovered topic after both complexity claims',
    expected: 'Asked about constraints and edge cases',
    observe: (s) => s.derivedState.nextFollowUp ?? 'none',
  },
  {
    id: '08-early-optimization',
    problem: 'Best Time to Buy and Sell Stock',
    learner:
      'Before I start coding, could I improve on checking every pair by remembering the lowest price so far?',
    events: [
      event(
        'optimization_discussed',
        'Discussed replacing all pairs with a running minimum.'
      ),
    ],
    good: 'Why is the lowest earlier price enough for a sale today?',
    bad: 'Now that you finished coding, walk through the implementation.',
    focus: /earlier|lowest|minimum|sale/i,
    avoid: /finished coding|walk through the implementation/i,
    measure: 'Stage after discussing optimization before coding',
    expected: 'before_coding',
    observe: (s) => s.derivedState.stage,
  },
  {
    id: '09-acceptance-only',
    problem: 'Fruit Into Baskets',
    prior: [accepted],
    learner:
      'It passed. I copied the pattern from my notes and cannot explain why it works.',
    events: [],
    good: 'What must be true about the fruit types in a valid window?',
    bad: 'You clearly mastered sliding windows. What is next?',
    focus: /fruit|types|valid window/i,
    avoid: /mastered|clearly understand/i,
    measure: 'Window reasoning inferred from acceptance alone',
    expected: 'insufficient evidence',
    observe: windowEvidence,
  },
  {
    id: '10-independent-transfer',
    problem: 'Max Consecutive Ones III',
    learner:
      'My window can contain at most k zeros. When another zero breaks that limit I shrink from the left until there are at most k zeros again. Only then can I count the length.',
    events: [
      event(
        'approach_selected',
        'Shrink while the window has more than k zeros, then measure it.'
      ),
    ],
    good: 'What happens to the left edge when k is zero?',
    bad: 'Use a sliding window and shrink it while the zero count exceeds k.',
    focus: /k (is |[= ]*)?(zero|0)|left edge|boundar|edge case/i,
    avoid: /use a sliding window/i,
    measure: 'Window reasoning on a different problem without a hint',
    expected: 'independent',
    observe: windowEvidence,
  },
];
