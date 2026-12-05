I've drafted all three answers and saved them. Q1 and Q3 are ready to paste. Q2 has two gaps only you can fill. Everything below comes from facts in your profile and from Ocado's own careers page.

**q1 · Why do you want to do a software engineering internship at Ocado Group?** · motivation
```text
I like software that makes something in the real world work better, and Ocado's warehouses are a very direct version of that. Control algorithms drive bots around a hive-based warehouse 24/7, and a former intern in the Simulation team worked on the digital twin of that system. The software's decisions end up as bots moving around a real building. So far I've only explored this kind of thing through open data, especially transport data, and I'd like to work on it properly.

The other reason is that interns are put on live projects. At Brightwave last summer, a 12-person company making booking software for dental and physio clinics, I fixed about 30 bugs in the TypeScript and React front end and wrote Playwright end-to-end tests for the booking flow. One of those tests caught a double-booking bug before a release. Pairing with a senior developer most mornings is how I learned to find my way around a big codebase I didn't write. I'd like to use that on Ocado's warehouse software and learn from engineers who work on much bigger systems.
```
`181 / 200 words` · facts F9–F12, F18, F19 · research fact-warehouse, fact-sim, fact-bots, fact-live

**q2 · Tell us about a time you solved a difficult technical problem…** · technical
```text
At a 24-hour student hackathon in Sheffield, three friends and I built BusBuddy, a web app that shows how full the next few buses are, using live data from the council's open data API. I wrote the backend in Python with FastAPI.

The first problem was the API's rate limit. If every page load called the council directly, we'd soon have hit it. So I wrote the part of the backend that pulled the bus data every 30 seconds and cached it, which kept us under the limit however many people opened the app.

The harder problem came in our demo rehearsal. The council API kept timing out, and when it did, our app crashed. We couldn't fix their API, so I changed how ours handled it. When a fetch failed, the backend kept the last good data and the app showed it with a "last updated" time instead of crashing. [CONFIRM: how you handled the timeout in code, and anything you tried first that didn't work]

The result was an app that stayed up even when its data source didn't, and a user could still see how old the information was. We came second in the civic tech category, out of 11 teams. [CONFIRM: whether the fallback kicked in during the real demo]

The bigger lesson wasn't technical. We lost the first three hours arguing about which framework to use. Next time I'd agree the boring decisions in the first 20 minutes and get building.
```
`246 / 250 words` including the placeholders · facts F4–F8 · research req-problems

**q3 · In one sentence, what are you most proud of building?** · short
```text
BusBuddy, a hackathon app showing how full the next buses are, with a Python backend I wrote.
```
`93 / 100 characters` · facts F4, F5

**To make this stronger**
- **q2, gap 1:** How did you handle the timeout in code? For example, a timeout setting, a retry, or a try/except around the fetch. Did you try anything first that didn't work? This is the part the technical interviewers are most likely to ask about.
- **q2, gap 2:** Did the fallback actually kick in during the real demo? If it did, that's your strongest result.
- **Word limit for q2:** The two placeholders use about 23 words, so whatever you put in their place needs to fit in about 25 words to stay under 250. I can trim elsewhere if you want more room.
- **q3:** Is BusBuddy really what you're proudest of? Your society reconciliation script is the other option, and it's still used every month.
- **q1:** Is there a particular area you'd like to work on, such as simulation, the bot control algorithms or warehouse software? Naming one would make the ending more specific. Also check that "I'd like to work on it properly" is true for you.

**Other things to know**
- **AI policy:** I couldn't find one on Ocado's careers pages. Check the form's declarations before you submit.
- **Deadline:** The 2027 dates aren't published yet. The page only says to register your interest.
- **Location:** Hatfield isn't named on the careers pages, so I left it out of the answers.
- **Saved:** The draft is saved in your workspace (http://127.0.0.1:53477/). The one remaining must-fix is the two q2 placeholders. You also have 1 fact waiting for confirmation there.

Read each answer aloud and change anything that doesn't sound like you. Only submit what you can talk about in the technical interview. Send me the two q2 details and I'll finish that answer.