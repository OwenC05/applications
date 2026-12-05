# Source guide

## Priority and trust

| Rank | Source | Use it for | Watch for |
|---|---|---|---|
| 1 | Official job or programme page; careers site; graduate or early-careers pages | Requirements, programme structure, process, deadlines, AI policy | Postings on job boards may be out of date; prefer the employer's own page |
| 2 | Company about, strategy, values, team or division pages | What the team does, values, products, clients | Marketing language: quote facts, not slogans |
| 3 | Annual report, strategic report, investor-relations pages (listed companies) | Strategy, segments, results, risks | Use the latest report; note the year. Reports and factsheets are often PDFs, which `verify_research` can't check: prefer the same figure on an HTML page, or tell the student it wasn't checked |
| 4 | Official newsroom or press releases | Dated launches, deals, results, partnerships | Check the date on the page |
| 5 | Reputable, dated press (e.g. Financial Times, Reuters, BBC, The Economist, recognised trade press) | News, market context, analysis | Paywalls: excerpt only what you can read; date every item |

**The main "why us" reason** comes from ranks 1–4 or the posting. Press (rank 5) can support it, labelled as press in the claim, but is never the only reason. If a development appears only in the press, tell the student and list "No official source found for …" under unknowns.

**Don't use as sources:** forums, anonymous review sites, content farms, AI-generated summaries, search-result snippets, or your memory. A careers-advice site (e.g. a graduate jobs site's employer profile) is a lead to the employer's own page, not a source for the employer's facts.

## Where to look, by sector

| Sector | Look especially for |
|---|---|
| Tech | Product pages and changelogs; engineering blog; team pages; the internship or graduate programme page (squads, languages, tech stack if published); developer documentation; dated product launches |
| Finance (banking, markets, asset management, insurance) | Divisions and what each does; the programme page (training, rotations); annual report strategy and segment results; recent deals or mandates the firm announced; regulatory developments affecting the division |
| Consulting and professional services | Service lines and industries; case studies (dated); the graduate programme and professional qualifications (e.g. ACA, CFA); firm insights reports; office-specific client sectors |
| Law | Practice areas and the seats or departments trainees rotate through; the firm's own deal and case announcements (dated); training contract and vacation scheme pages; any published AI policy for applications (some chambers and firms ban AI-written applications) |
| Engineering | Major projects (dated), sectors, accreditation (e.g. a graduate scheme accredited towards chartership), safety and sustainability commitments with evidence |
| Public sector | The organisation's published strategy or business plan; the role's essential criteria and behaviours; the recruitment guidance (including AI guidance) |
| Healthcare, research, charity, creative | Mission and strategy documents, annual reviews, recent projects or publications, funding announcements |

## Recency

- Find today's date in the conversation or system context.
- "Recent" means within 12 months. For commercial-awareness answers, prefer the last 6 months.
- Put the date in the claim text: "On 14 October 2026, …". If a page has no date, say "undated" in the claim and prefer a dated source for news.
- A fact with a year attached (results, rankings) is only as current as that year; say which year.

## AI policy: where it hides

Check all of these before recording `none_found`:
1. The posting itself.
2. The application form's instructions and declaration tick-boxes (ask the student to paste them if the form is behind a login).
3. The careers site's application advice or tips pages ("how to apply", "application advice", "hints and tips").
4. The careers FAQ.
5. Candidate guidance and "how we hire" or "our process" pages, including a dedicated "using AI in your application" page and the assessment-invitation guidance (often bans AI in tests and video interviews).

If you couldn't check them (no web access, research limited to a pasted page, or a page that wouldn't load, such as a 403 or a timeout), record `unknown`, not `none_found`, and tell the student which of these pages to check.

Quote the exact line, and put the pages you checked in the application's `notes`, keeping any notes already there (the main one in `aiPolicy.url`). A policy often sits on an advice page rather than the posting: one employer's posting said nothing, while its "application advice" page said "Use AI tools to help structure or check tone but speak in your own voice." Policies vary widely: some employers ban AI-written applications outright, some allow refinement of the candidate's own draft, many allow research and proofreading but not generic or invented content, and most ban AI during tests and interviews.
