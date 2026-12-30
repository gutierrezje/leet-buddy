# Interview coaching baseline

The original [baseline](baseline.json) passed **4 of 10 state checks** on [b6d1185](https://github.com/gutierrezje/leet-buddy/tree/b6d11855a209c5e63cb55a42c6dfd6df0ce6ba62). The same ten scenarios now pass with scripted Gemini responses. These checks measure how LeetBuddy handles interview evidence. They cannot establish live coaching quality or learning outcomes.

## What changed

The interviewer now accepts one justified strategy once the other prerequisites are met. Discussing optimization leaves the current stage intact, and rejecting an alternative preserves the chosen approach. Tentative wording carries no penalty. The clean and corrected solutions in case 06 both score 100.

Cases 05, 09 and 10 ask whether the learner can explain when to shrink a window. The replay now distinguishes a solution following an Example hint, an accepted submission with insufficient evidence, and an independent explanation on a different problem. These are separate synthetic attempts.

## Original results

| ID | Learner decision | What a useful coach does | Observed in the replay |
| --- | --- | --- | --- |
| 01 | Two Sum, justified optimal solution first | Let the learner code and probe the lookup invariant | **Miss.** The coach gave permission, but the app still required two approaches. |
| 02 | Valid Parentheses, counts alone should work | Ask about crossed brackets without revealing the data structure | **Pass.** One proposal received partial credit for comparing approaches. |
| 03 | Binary Search, “I think” followed by a correct proof | Check the reasoning without docking points for phrasing | **Miss.** The uncertainty event cost 2 points. |
| 04 | Group Anagrams, chose counts and ruled out sorting | Ask about the count key | **Miss.** Memory selected sorting. |
| 05 | Longest Substring, used an Example hint | Remember the help when attributing the explanation | **Miss.** The record omitted the hint, so the evaluator inferred independent work. |
| 06 | Two Sum, correct on the first submission | Give equal credit for equally thorough testing | **Miss.** The clean result scored 92. Adding a bug and its fix raised it to 100. |
| 07 | Climbing Stairs, explained both complexities | Move on to the base cases | **Pass.** The next focus was constraints and edge cases. |
| 08 | Stock trading, discussed optimization before coding | Explore the running minimum before implementation | **Miss.** The stage jumped to After Coding. |
| 09 | Fruit Into Baskets, accepted without an explanation | Ask for the invariant before inferring mastery | **Pass.** The log supplied insufficient evidence of the skill. |
| 10 | Max Consecutive Ones III, justified the window independently | Probe the boundary case with zero flips | **Pass.** The log supported independent reasoning. |

## Run the scenarios

Run `pnpm eval:coaching` from the repository root. It prints the results and writes a new JSON report under `evals/coaching/runs/`. The normal `pnpm test:unit` suite runs the same replays offline without writing reports. Run `pnpm exec tsc -p evals/coaching --noEmit` to type-check the evaluator.

Each [scenario](scenarios.ts) defines the learner input, any saved checkpoint, the scripted tool events, two example replies and one expected state observation. Each replay mounts the production chat and interview hooks with fresh in-memory Chrome storage. The Gemini SDK still handles chat history and tool responses. Only the generation request receives scripted output. Cases 03 and 06 recompute the real rubric with one controlled change to the evidence.

All ten scripted state checks must pass in the unit suite. The test count also includes evaluator controls, such as a deliberately spoiled answer. Live runs report state and reply checks separately for review.

## Compare two runs

Run `node evals/coaching/compare.mjs evals/coaching/baseline.json <report-path>` with the path printed by the offline run. For two live runs, pass their report paths instead. The command rejects mismatched modes and scenario sets. It exits nonzero for incomplete runs or a lost pass.

The comparison checks the input and prompt configuration of every request, including hints and tool continuations. A changed input on the first chat request may mean the app sent a different interview state. Later inputs can also change when a live model makes different tool calls. Inspect those cases before drawing conclusions about the model.

To run live, set `GEMINI_API_KEY` or `GOOGLE_API_KEY` in the shell or ignored `.env.local` and run `pnpm eval:live`. This sends synthetic inputs to Gemini and may incur charges. Use Node 20.12 or newer for `.env.local`. The default model ID is `gemini-2.5-flash`. Set `COACHING_MODEL=2.5-pro` for the other supported chat configuration. The separate Gemini 3 interactions adapter is outside this evaluation.

One run makes ten chat decisions and one extra Example request. Each chat decision allows up to eight tool continuations. Reports record the requested model, returned model version when available, input and prompt configuration hashes, replies, evidence, scores and failures. Leave live reports local.

State checks and reply checks answer different questions. The reply checks flag multiple or missing question marks, missing topic cues, and known spoilers or repetitions. They can miss paraphrases. The offline replies are hand-written controls. For live comparisons, hide model labels, shuffle the replies and judge relevance, repetition and spoilers against the examples. Record human judgments separately. Repeat with the same inputs before attributing a difference to a model or prompt. A single run cannot justify a rollout.
