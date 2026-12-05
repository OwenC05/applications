# Claims and saving

## The claim format

`save_research` takes:

```json
{
  "applicationId": "…",
  "summary": "3–5 sentences: what the employer and team do; what the role asks for.",
  "companyFacts":     [{ "id": "fact-1", "text": "…", "sourceUrls": ["https://…"], "excerpt": "…" }],
  "requirements":     [{ "id": "req-1",  "text": "…", "sourceUrls": ["https://…"], "excerpt": "…" }],
  "hiringPriorities": [{ "id": "pri-1",  "text": "Inferred: …", "sourceUrls": ["https://…"], "excerpt": "…", "supportingClaimIds": ["req-1", "fact-2"] }],
  "unknowns": ["…"],
  "host": "claude"
}
```

- **id:** unique, at most 40 characters. Use `fact-1`, `req-1`, `pri-1`… or meaningful ids (`fact-rotations`). Keep ids stable when you update research, because drafts cite them.
- **text:** your plain statement of what the source supports. One fact per claim. Include the date for anything time-bound.
- **excerpt:** a passage copied **exactly** from the page text, at most 300 characters, that supports `text`. Copy from the fetched or pasted page, not from a search snippet or memory. The checker ignores case, quote style, dash style and whitespace, and accepts "…" between fragments of the same passage, but the words must match.
- **sourceUrls:** the page the excerpt is on (public http or https). One URL is normal. For the posting text saved with the application (`jobDescription`), use `"posting"`: the excerpt is checked against that saved text, so it works for pasted postings and pages behind a login.
- **Press items:** start `text` with "Press report" and the outlet and date ("Press report, Reuters, 3 November 2026: …") and set `publishedAt`. A press item can support a "why us" reason but never be its only source; if no employer page covers it, add "No official source found for …" to `unknowns`.

## Good and bad claims

| Bad | Problem | Good |
|---|---|---|
| text: "Northwind is a leading innovator in smart cities." | Marketing claim, no checkable fact | text: "Northwind's route-planning platform is used by UK councils to schedule bin and recycling collections." excerpt: "Our route-planning platform helps UK councils schedule bin and recycling collections." |
| text: "Interns work on real projects." excerpt: "Join us!" | Excerpt doesn't support the text | excerpt: "Interns spend 12 weeks in one product squad, and every intern ships code to production." |
| text: "Calder Shaw advised on the Tidal Grid deal." (no date) | News without a date | text: "On 14 October 2026, Calder Shaw announced it advised Meridian Renewables on its £2.1bn acquisition of Tidal Grid Holdings." |
| excerpt paraphrased from memory | Fails verification (`not_found`) | excerpt copied from the page text |
| text: "The bank values resilience, teamwork, integrity and innovation and is a great place to work." | Several facts plus opinion in one claim | One claim per value, each with its own excerpt; no opinion |

## Requirements versus inferred priorities

**Requirements** are what the posting or programme page actually asks for. Keep the employer's wording ("Experience of Python, Java or a similar language"). Mark essential versus desirable in the text if the page does.

**Inferred priorities** are your reading of what will matter, built from requirements and company facts:
- Start the text with "Inferred:".
- Cite at least one supporting claim in `supportingClaimIds` (company-fact or requirement ids only).
- Use the excerpt (and URL) of the main supporting source.
- Phrase it as an inference about the role, not about a person: "Inferred: likely to value evidence of explaining technical work to non-technical users (req-3, fact-2)". Never "The hiring manager wants…" or "They secretly prefer…".
- 2–5 is enough. Don't infer things the sources don't point to.

## Unknowns

List what you looked for and didn't find, so the student knows the gaps: "Which squad interns join is not published", "No AI policy found on the careers site or posting", "Deal value not disclosed".

## Verification results and fixes

`save_research` works offline: `"posting"` claims are checked against the saved posting when you save, and web claims are saved as `unchecked`. `verify_research` (`applicationId`, optional `claimIds`) then fetches each web source and sets its status.

| Status | Meaning | Fix |
|---|---|---|
| `unchecked` | Saved, not yet checked online | Call `verify_research`. If it is refused or the student declines, keep the claim, tell the student it is unchecked, and don't make it the main reason. |
| `verified` | Excerpt found on the page | None |
| `not_found` | The page loaded but the excerpt isn't on it | Re-copy the excerpt exactly from the page text (watch for paraphrase, spelling, or text that appears only in an image), or replace the source. `save_research` again with the same ids, then `verify_research`. |
| `unreachable` | The page didn't load (timeout, error) | Try again once; otherwise find another public page for the same fact |
| `blocked` | The URL isn't public (login, private address) | Use a public page for the same fact. For a posting behind a login, save the posting text as the application's `jobDescription` and cite `"posting"` instead of the URL. |
| `skipped` | Not checked: usually a PDF, or a page that needs JavaScript to show its text; `verify_research` can read neither | For a figure or factual claim, find the same fact on an HTML page (the employer's site, newsroom or careers pages). If it exists only in the PDF, keep it and tell the student it couldn't be checked automatically. |

Status becomes `researched` with at least one company fact and one requirement; otherwise `incomplete`. Research stays current for 30 days and is discarded if the role details (company, role, sector, URLs, job description) change; changing only questions, location, deadline or notes keeps it.

## Updating research

To add fresh news or fix a claim, send the full research again (existing claims with the same ids, plus new ones). Drafts that cite removed ids will fail to save, so keep ids that are in use.
