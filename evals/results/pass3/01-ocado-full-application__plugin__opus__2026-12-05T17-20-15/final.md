I've drafted all three answers. They pass the checks with no must-fix issues and are saved to your workspace.

**q1 · Why do you want to do a software engineering internship at Ocado Group?** · motivation
```text
I like software that makes something in the real world work better, like knowing whether the next bus will be full. At Ocado it means the software behind highly automated warehouses, which is the same idea at a far bigger scale.

The part that interests me most is where code meets physical things. One of your past interns described working on the digital twin of the hive-based warehouse and the control algorithms that drive the bots 24/7. That's the kind of problem I'd like to get close to, where getting it wrong means a bot in the wrong place, not just a wrong number on a screen.

I've had a taste of working on a live product. In summer 2025 I worked at Brightwave, a 12-person company that makes booking software for clinics. I fixed about 30 front-end bugs and wrote Playwright tests, one of which caught a double-booking bug before a release. Pairing with a senior developer most mornings taught me how to find my way around a big codebase I didn't write. I'd like to do that again on a much larger system, on a live project rather than coursework.
```
`192 / 200 words` · facts F19, F9, F10, F11, F12 · research fact-2, fact-3, fact-4

**q2 · Tell us about a time you solved a difficult technical problem.** · competency
```text
In November 2025 I built BusBuddy with three friends at a 24-hour student hackathon in Sheffield. It's a web app that shows how full the next few buses are, using live data from the council's open data API. My part was the backend, which I wrote in Python with FastAPI.

The first problem was the API's rate limit. If we called it every time someone opened the app, we'd hit the limit fast. So I wrote the part of the backend that pulls the bus data every 30 seconds and caches it, which meant our number of calls stayed the same however many people were using the app.

The harder problem turned up in our demo rehearsal. The council API kept timing out, and without any handling, a timeout would crash the app. We had no control over the council's server, so the fix had to be on our side.

I added a fallback. When the API timed out, the app showed the last good data along with a "last updated" time, instead of crashing. Users still saw something useful, and they could see how old it was.

We came second in the civic tech category, out of 11 teams.

One thing I'd do differently: we lost the first three hours arguing about which framework to use. Next time I'd agree the boring decisions in the first 20 minutes and get building, which would leave more time for problems like the timeouts.
```
`242 / 250 words` · facts F4, F5, F6, F7, F8, F16 · research req-1, req-2

**q3 · In one sentence, what are you most proud of building?** · short
```text
BusBuddy, a hackathon web app I built with three friends that shows how full the next buses are.
```
`96 / 100 characters` · facts F4

**Questions that would make these stronger:**
- **q2:** Did the fallback reuse your 30-second cache? And did the real demo for the judges go smoothly because of it? If so, that's your result. At the moment the answer doesn't claim the second place was down to the fix.
- **q2:** How did you work out the timeouts were the problem, and what did you take away from it? One line each would give the answer more depth.
- **q1:** I took the "where code meets physical things" paragraph from your fact about liking real-world software. Is that really why Ocado appeals to you? If you have your own reason, use that instead.
- **q3:** Is BusBuddy what you're most proud of, or is it your society treasurer script? I can write a version for either.
- **Pending fact F22** ("Led the BusBuddy team and pitched it to the judges"): I haven't used it because it isn't confirmed. If it's true, confirm it in the workspace and I can add it to q2.

**Other things to know:**
- **AI policy:** the posting doesn't mention one. Check the form's declarations before you submit.
- **Dates:** the page is headed "2026 Opportunities", but you'd be starting in summer 2027 (you're free from 14 June). Check that a 2027 listing goes live and that the questions haven't changed.

**Saved:** draft `103c6d80`, 0 must-fix issues. You can review it in the workspace at http://127.0.0.1:50734/

Read every line aloud and change anything that doesn't sound like you. Only submit what you'd be happy to talk about in the technical interview, because they'll ask about your projects there.