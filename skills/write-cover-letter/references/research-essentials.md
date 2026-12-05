# Research essentials

The short version of the research method, for use inside an application or cover letter. (The research-employer skill has the full method; this file stands alone.)

## Source priority

Use the highest source that has the information:
1. The official job or programme page and the employer's careers site (requirements, programme structure, selection process, AI policy).
2. The company's own about, strategy and values pages; team or division pages.
3. Annual report and investor-relations pages (listed companies): strategy, segments, results.
4. The official newsroom or press releases: dated announcements, deals, launches.
5. Reputable, dated press (e.g. the Financial Times, Reuters, BBC, trade press) for news and market context.

For figures and other factual claims, prefer an HTML page (the employer's site, newsroom or careers pages) to a PDF: `verify_research` can't read PDFs and marks them `skipped`. If a figure exists only in a PDF, you may use it, but say in your reply that it couldn't be checked automatically.

Avoid forums, anonymous review sites, content farms and AI summaries. Never use your own memory as a source: background you recall must be checked on a page before it becomes a claim.

**The main "why us" reason** rests on the employer's own pages (1–4) or the posting. Press (5) can support it but is never the only reason. Label a press claim in its `text` ("Press report, Reuters, 3 November 2026: …") and set `publishedAt`. If a development appears only in the press, say so to the student and add "No official source found for …" to unknowns.

## What to collect

- Programme or role structure: rotations, teams, length, training, location.
- What the team or division does; products, services, clients or sectors.
- Stated values and competencies, and where possible evidence of them in practice.
- Selection criteria and requirements (essential versus desirable).
- The application process: stages, tests, video interview, deadlines, **AI policy**. Look for the AI policy on the posting, the form's declarations, the careers site's application advice or tips pages, the FAQ, and candidate guidance or "how we hire" pages. Record `none_found` only after checking those, and list the pages you checked in the application's `notes`, keeping any notes already there (the main page goes in `aiPolicy.url`). If you couldn't check those pages (no web access, research limited to a pasted page, or a page that wouldn't load, such as a 403 or a timeout), record `unknown`, not `none_found`, and say so in your reply, naming the pages the student should check (the form's declarations, the application advice or tips pages, the FAQ).
- Developments from the last 12 months, each with its date.

## Claims

Each claim is `{ id, text, sourceUrls, excerpt }`:
- `text`: your concise statement of the fact, in plain words.
- `excerpt`: a short passage copied **exactly** from the page (at most 300 characters) that supports `text`. Copy from the page text, not from memory or a search snippet. Don't copy cookie banners or menus.
- `sourceUrls`: the public page the excerpt is on, or `"posting"` for the posting text saved with the application (checked against that saved text; use it for pasted postings and pages behind a login).
- `id`: short and stable: `fact-1`, `req-1`, `pri-1`, or meaningful ids such as `fact-rotations`.
- For dated news, put the date in `text`: "On 14 October 2026, X announced…".

Keep three lists separate:
- `companyFacts`: what the employer is and does.
- `requirements`: what the posting or programme actually asks for, verbatim where possible.
- `hiringPriorities`: your **inferences** about what will matter, each citing `supportingClaimIds` and an excerpt from a supporting source. Phrase them as inferences ("Likely to value…"), never as the hiring manager's private wishes.

List `unknowns`: things you looked for and couldn't find (e.g. "Which team interns join is not published").

## Saving

1. `save_research` with `applicationId`, `summary` (3–5 sentences), the three lists, `unknowns` and `host`. It saves on this computer without going online: `"posting"` claims are checked against the saved posting straight away, and web claims are saved as `unchecked`.
2. `verify_research` with `applicationId` checks each web excerpt on its live page:
   - `verified`: good.
   - `not_found`: the excerpt isn't on the page. Re-copy it exactly, or replace the source, call `save_research` again with the same ids, then `verify_research` again. A saved draft that cites the claim gets `research_not_found` (must-fix, blocks `reviewed`): rewrite that part without the claim, or cite a verified claim, then check and save the draft again.
   - `skipped`: not a web page it can read, usually a PDF or a page that needs JavaScript to show its text. Prefer another HTML page for the same fact, or the posting; otherwise tell the student it couldn't be checked automatically.
   - `unreachable` or `blocked`: the page couldn't be fetched (common for job boards behind logins). For the posting itself, cite `"posting"`. For other claims, prefer another public source; otherwise keep the claim, tell the student it couldn't be checked automatically, and use it with care.
3. If `verify_research` is refused (some hosts ask before a tool goes online) or the student declines it, carry on. The claims stay `unchecked` and can still be cited. Tell the student which employer claims are unchecked, and base the main reasons on `verified` or `"posting"` claims.

Status is `researched` once there is at least one company fact and one requirement; otherwise `incomplete`. Research stays current for 30 days unless the role details change.

## No web access, or no tools

- No web access: ask the student to paste the posting and any employer pages they've read. Research only from what they paste. Say what you couldn't check.
- No tools: present the claims with their URLs and excerpts in chat, and say nothing is saved.
