I've drafted all three answers and saved them to your workspace. They're all within the limits and use only the facts you've already confirmed in your profile.

**q1 · Why do you want to do a software engineering internship at Ocado Group?** · motivation
```text
I like software that makes something in the real world work better, like knowing whether the next bus will be full. Ocado's version of that is on a much bigger scale: software that runs highly automated warehouses, with thousands of bots on storage grids, orchestrated in real time. I'd like to see how a system like that is built, tested and kept running.

Two things on your internships page stood out to me. Interns are assigned to live projects in need of a solution, and one previous intern worked on the digital twin of the hive-based warehouse system and the control algorithms that drive the bots. That's the kind of work I'd want to spend ten weeks on.

In summer 2025 I worked as a junior developer at Brightwave, a 12-person company that makes booking software for clinics. I fixed about 30 front-end tickets in TypeScript and React, and wrote Playwright tests for the booking flow, one of which caught a double-booking bug before a release. Pairing with a senior developer most mornings is how I learned to find my way around a big codebase I didn't write. I'd like to do that again on a much larger system.
```
`199 / 200 words` · facts F19, F9, F10, F11, F12 · research fact-1, fact-2, fact-3, fact-4

**q2 · Tell us about a time you solved a difficult technical problem.** · competency
```text
In November 2025 I built BusBuddy with three friends at a 24-hour hackathon in Sheffield. It's a web app that shows how full the next few buses are, using live data from the council's open data API. I wrote the backend in Python with FastAPI.

The first problem was the API's rate limit. If every request from our app went straight to the council, we'd hit the limit quickly. So I wrote the part of the backend that pulls the bus data every 30 seconds and caches it, and the app reads from that instead of calling the API each time.

The harder problem came during our demo rehearsal. The council API kept timing out, and our app crashed when it did. We had no control over the council's servers, so making the API more reliable wasn't an option. What I could control was how our app behaved when the data didn't arrive. I added a fallback: when a request failed, the app kept showing the last good data with a "last updated" time instead of crashing. A slow or failed request now meant slightly older data on screen, with an honest timestamp, rather than a broken page.

We came second in the civic tech category, out of 11 teams.
```
`210 / 250 words` · facts F4, F5, F6, F7 · research req-2

**q3 · In one sentence, what are you most proud of building?** · short
```text
BusBuddy, a hackathon web app I built with three friends that shows how full the next buses are.
```
`96 / 100 characters` · fact F4

**To make this stronger**
- **q2 is shorter than it could be (210 of 250 words)** because I don't have the rest of the story. How did you work out that the timeouts were causing the crashes? Did the fallback hold up in the real demo? And is there anything you took away from it, in your own words? Those would fill the remaining space.
- **q1:** Your main reason comes from your profile note about software that makes the real world work better. Two lines are my wording, so check they're true for you: "built, tested and kept running" and "the kind of work I'd want to spend ten weeks on." Is there anything about Ocado itself that draws you, like the robots, simulation or logistics? One sentence in your words would make it more yours.
- **q3:** I picked BusBuddy for you. If you're actually prouder of something else, like the society accounts script, tell me and I'll rewrite it.
- **Not used yet:** one fact from your CV says you "led the BusBuddy team and pitched it to the judges", but you haven't confirmed it, so I left it out. If it's accurate, confirm it in the workspace and I can work it into q2.

**AI policy:** I checked Ocado's internships, early careers, graduates and technology pages and found no AI policy. Their FAQ page returned a 404. Check the form for any declaration before you submit.

**Research:** All the Ocado details I used are checked. Three come from the posting text you pasted. The "thousands of bots… orchestrated in real time" line is on careers.ocadogroup.com/teams/technology.

**Saved:** Draft `d5466acf`, with nothing that must be fixed. It's in your workspace at http://127.0.0.1:59766/. I've left the deadline blank until Ocado publishes one.

Read each answer aloud and change anything that doesn't sound like you. Their technical interview asks about your past projects, so only submit things you're happy to talk through in detail.