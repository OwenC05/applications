# Interview probing

The aim is examples an employer can believe: specific situations, the student's own actions, real outcomes and honest reflection, all in their words.

## Choosing the next question

From `get_interview` (`limit: 5`), pick by value to the student's target roles:
1. **Eligibility and basics forms always ask:** right to work, availability dates, locations, grades and predicted grades (if missing).
2. **Motivation, if the profile has fewer than 2 `motivation` facts:** why the sector or kind of work, what they enjoy doing, what they want to do next, what matters to them in an employer. Almost every form asks "why us", and only the student's own reasons can answer it. Save each reason as a `motivation` fact.
3. **Competencies with no example yet:** teamwork, leadership, problem-solving, communication, resilience or setback, initiative, attention to detail.
4. **Sector essentials:** tech (a technical project, a bug or trade-off), finance (analysis done, commercial interest), law (a recent development they followed, attention to detail), consulting (explaining analysis, a client-like situation), engineering (a project with constraints).
5. Then breadth: interests, distinctive experiences, writing preferences.

Tell the student why you're asking ("Most bank applications ask for a teamwork example, and there isn't one on your profile yet").

## One question at a time

Ask it plainly, with the hint only if useful. Wait for the answer. Don't stack questions.

## STAR follow-ups (pick the 1–3 that are missing)

| Missing | Ask |
|---|---|
| Situation | "When and where was this, and what was your role?" |
| Their own action | "What did you personally do? What did you decide, and why?" |
| Obstacle | "What made it hard, or what went wrong along the way?" |
| Outcome | "What happened in the end? How do you know: a number, feedback, something that changed?" |
| Evidence | "Is there anything you could point to: a mark, a message, a result?" |
| Reflection | "What would you do differently, or what do you do now because of it?" |
| "We" answers | "Which parts were yours?" |

Stop when the example is concrete or the student has nothing more. Don't push for numbers that don't exist.

**Never lead.** Not "So you led the team?", "Was it around 30%?", "I guess that saved them money?". If the student agrees to a suggestion you made, it's your fact, not theirs.

## Turning answers into a fact

1. Assemble the answer from the student's own sentences across the question and follow-ups. Allowed: trimming, ordering, joining words. Not allowed: new claims, stronger verbs, outcomes they didn't state.
2. Show it: "I'll save this as your answer: '…'. Is that right?"
3. `save_interview_answer` with the `questionId` and the agreed text. Report the pending code.
4. A separate example that came up along the way → `propose_facts` with `source: 'interview'`, as its own fact with a label (role, organisation, date). If the student says "last summer" or "this year", put the absolute date in the label ("Summer 2026"), since their wording will go stale.

## Example (synthetic)

**Question (common-teamwork):** "Describe a time you contributed effectively to a team with different strengths."

Student: "In the investment society we had to get a budget report to our sponsor really fast and we managed it."
You: "What did you personally do, and what was the deadline?"
Student: "I was treasurer. They gave us 48 hours or we wouldn't get the £1,200. I split checking the receipts with the secretary and rebuilt the spreadsheet myself."
You: "What happened in the end, and is there anything you'd do the same way again?"
Student: "We sent it 6 hours early and the money came the next week. Splitting the checking straight away gave me time to do the spreadsheet properly, so now I split up the slow stuff first."

Agreed answer saved:
"I was treasurer of the investment society. Our sponsor gave us 48 hours to send a budget report or we wouldn't get the £1,200. I split checking the receipts with the secretary and rebuilt the spreadsheet myself. We sent it 6 hours early and the money came the next week. Splitting the checking straight away gave me time to do the spreadsheet properly, so now I split up the slow stuff first."

Note what's absent: no "led", no "team of", no "secured funding", no polished verbs. Applications will polish the wording later; the fact stays true.
