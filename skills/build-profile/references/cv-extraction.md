# CV extraction

Turn a CV or document into atomic, pending facts in the student's own words.

## Rules

1. **Atomic:** one achievement, responsibility, qualification, skill set or eligibility statement per fact. Split a bullet that holds two achievements; keep a bullet that is one achievement with its context together.
2. **Their words:** `content` is the student's text, exactly. Allowed: removing bullet symbols, joining a line that wrapped, fixing an obvious typo the student agrees to. Not allowed: rewording, adding results, "action verb" upgrades, rounding, merging.
3. **Their numbers:** keep every figure, unit and qualifier ("about", "up to", "over") exactly.
4. **Label:** where and when: role or qualification, organisation, dates, joined with " · ". Put context in the label, not in the content. When the content uses relative time ("last summer", "this year"), make the label carry the absolute date (e.g. "Summer 2026"), because the wording goes stale and drafts work out the tense from the label.
5. **Category:** `education`, `experience`, `project`, `leadership`, `skill`, `award`, `interest`, `motivation`, `eligibility`. Pick the closest; it helps searching, and `motivation` (what draws the student to a sector, a kind of work or an employer; what they enjoy; goals and values) is what "why us" answers cite. A CV's profile or personal statement often holds motivation sentences ("I enjoy…", "I want to…"): propose each as its own `motivation` fact, word for word. If there are none, the skill asks one question (SKILL.md, section 3, step 8).
6. **Source:** `cv` for a CV, `document` for anything else the student shares (a transcript, a reference letter they wrote, a portfolio page).
7. **Skip:** home address, phone, email, date of birth, photo, ID numbers, referees, other people's personal details, and generic filler ("References available on request").
8. **Vague bullets** ("Responsible for social media"): propose as written, then list them as interview topics. Never fill the gap yourself.
9. **Updates:** if a fact already exists and the CV has a newer version, propose the new one with `supersedes` set to the old code.

## Example (synthetic)

**CV extract**
```text
EDUCATION
University of Leeds — BSc Computer Science (2025–2028)
• Predicted 2:1. Modules: Algorithms, Databases, Accessible Web Design
• Accessibility audit coursework: found 14 issues on a charity website (72%)

EXPERIENCE
IT Helpdesk Assistant, University Library — Sep 2025–present
• Answer printing, Wi-Fi and account queries, usually 15–20 a shift
• Started an FAQ list of the most common questions

Volunteer, Leeds Student Union Food Bank — 2025–present
• Wrote a Python script that emails coordinators a weekly low-stock list; used every week since Nov 2025
• Help run Saturday collections and social media

SKILLS
Python, Git, SQL (basic), Excel
Right to work: British citizen
```

**Proposed facts**
| category | label | content |
|---|---|---|
| education | BSc Computer Science, University of Leeds · 2025–2028 | Predicted 2:1. |
| education | Modules, BSc Computer Science, University of Leeds | Algorithms, Databases, Accessible Web Design |
| project | Accessibility audit coursework, University of Leeds | Accessibility audit coursework: found 14 issues on a charity website (72%) |
| experience | IT Helpdesk Assistant, University Library · Sep 2025–present | Answer printing, Wi-Fi and account queries, usually 15–20 a shift |
| experience | IT Helpdesk Assistant, University Library · Sep 2025–present | Started an FAQ list of the most common questions |
| project | Volunteer, Leeds Student Union Food Bank · 2025–present | Wrote a Python script that emails coordinators a weekly low-stock list; used every week since Nov 2025 |
| experience | Volunteer, Leeds Student Union Food Bank · 2025–present | Help run Saturday collections |
| experience | Volunteer, Leeds Student Union Food Bank · 2025–present | Help run social media |
| skill | Technical skills (CV) | Python, Git, SQL (basic), Excel |
| eligibility | Right to work (CV) | Right to work: British citizen |

**Interview topics to suggest:** "Help run social media" (what did you post, what changed?); the food bank script (what problem prompted it, what did you decide, any feedback?); the FAQ list (did it reduce queries?).

**What not to do**
| Wrong | Why |
|---|---|
| "Developed and deployed an automated inventory management solution" | Upgraded wording; not the student's words |
| "Handled 20 queries a shift" | Dropped "usually 15–20" |
| "Led the food bank's social media strategy" | Invented scope and title |
| One fact holding the whole Food Bank section | Not atomic; can't cite parts separately |
