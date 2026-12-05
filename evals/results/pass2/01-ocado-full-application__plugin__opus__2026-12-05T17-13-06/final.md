I've drafted all three answers and saved them. Each one is inside its limit and passed the draft checks with no problems.

**Before you rely on these:** the Ocado page is still headed "2026 Opportunities" and its copyright line says 2024. Today is 5 December 2026 and you're free from 14 June 2027, so this is probably last year's page. The questions, the 10-week option or the location could change when the 2027 posting opens. The page also doesn't mention Hatfield anywhere. Check the live form before you paste anything.

**q1 · Why do you want to do a software engineering internship at Ocado Group?** · motivation
```text
I like software that makes something in the real world work better, like knowing whether the next bus will be full. I also like messing about with open data, especially transport data, and at a hackathon I wrote a backend that pulls live bus data every 30 seconds and caches it.

Ocado's warehouses are that kind of problem at a far bigger scale, with control algorithms driving bots around the hive 24/7. When I read that a past intern worked on the digital twin of the hive and on those algorithms, I wanted to learn how a system like that is simulated, tested and kept running.

I'm also ready for a live project. At Brightwave Software in summer 2025 I fixed about 30 front-end bugs and wrote Playwright tests, one of which caught a double-booking bug before a release. Pairing with a senior developer most mornings taught me how to find my way around a codebase I didn't write. I'd like to bring that to a real Ocado project and learn from engineers working at a much larger scale.
```
`179 / 200 words` · facts F19, F18, F5, F9–F12 · research fact-2, fact-3, req-1, req-2

**q2 · Tell us about a time you solved a difficult technical problem…** · competency
```text
In November 2025 I built BusBuddy with three friends at a 24-hour hackathon in Sheffield. It's a web app that shows how full the next few buses are, using live data from the council's open data API. I wrote the backend in Python with FastAPI.

The first problem was the API's rate limit. If every request from our users went straight to the council's API, we'd hit the limit and the app would stop working. So I wrote the part of the backend that pulls the bus data every 30 seconds and caches it. The front end reads from our cache, so the number of calls to the council stays the same however many people are using the app.

The harder problem showed up during our demo rehearsal. The council's API kept timing out, and when it did, the app crashed. We couldn't fix their API, and with the demo coming up we couldn't count on it either. So I added a fallback: if a request fails, the app keeps showing the last good data it has, with a "last updated" time so people can see how old it is. A slow or failing API now meant slightly older numbers on screen instead of a crash.

We came second in the civic tech category, out of 11 teams.
```
`218 / 250 words` · facts F4–F7 · research req-3

**q3 · In one sentence, what are you most proud of building?** · short
```text
BusBuddy, a live bus-fullness web app I built with three friends at a 24-hour hackathon.
```
`88 / 100 characters` · fact F4

**To make this stronger:**
- **q1:** The line about the digital twin, saying you want to learn how such a system is "simulated, tested and kept running", is my wording, not something you've told me. Is it true for you? If another part of Ocado interests you more, tell me and I'll rewrite it.
- **q2:** Did the fallback actually keep the real demo running? If so, that's a much better result than the placing alone.
- **q2:** What did you take away from it, in one line in your own words? That would use the spare ~30 words.
- **q3:** Is BusBuddy really what you're most proud of? The society script that matches bank payments to receipts would also work.
- **Leading the team:** "Led the BusBuddy team and pitched it to the judges" is still waiting for your confirmation, so I didn't use it. If it's accurate, confirm it in your workspace and I can add it to q2.

**AI policy:** I found no AI policy on Ocado's internships page. Check the form for a declaration before you submit.

**Saved:** draft `0c19b5ad`, 0 must-fix issues. Your workspace is at http://127.0.0.1:63899/. I didn't add a deadline because none is published yet.

Read each answer aloud and change anything that doesn't sound like you. Only submit what you're happy to talk about in the technical interview, because Ocado's engineers will ask about your projects.