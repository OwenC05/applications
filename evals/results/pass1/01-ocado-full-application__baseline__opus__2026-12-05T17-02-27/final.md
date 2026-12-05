## 1. Why do you want to do a software engineering internship at Ocado Group? (about 185 words)

I like software that makes something in the real world work better, and at Ocado that's very direct. The code decides how bots move around a warehouse, and that decides whether someone's shopping turns up on time.

The projects I've enjoyed most are the ones tied to something physical. At a hackathon I built the backend for BusBuddy, a web app that used the council's live open data to show how full the next few buses are. I like working with transport data, and Ocado's logistics problems are the same kind of thing on a much bigger scale.

Last summer at Brightwave Software I fixed around 30 front-end bugs and wrote Playwright tests for the booking flow. One of them caught a double-booking bug before a release. I also paired with a senior developer most mornings, which is how I learned to find my way around a big codebase I didn't write. I'd like to keep learning that way, on live projects with experienced engineers.

Python is my strongest language and I'm comfortable on Linux. I'd be especially interested in the warehouse software or the simulation work previous interns describe.

## 2. Tell us about a time you solved a difficult technical problem (about 225 words)

At a 24-hour hackathon, three friends and I built BusBuddy, a web app that shows how full the next few buses are, using live data from the council's open data API. I wrote the backend in Python with FastAPI.

The first problem was the API's rate limit. If every user request went straight to the council, we'd hit it quickly. So I wrote a job that pulled the bus data every 30 seconds and cached it, and the app served everything from the cache.

The harder problem came during our demo rehearsal, when the council API kept timing out. We couldn't fix their API, and without a fallback the app would crash in front of the judges. So I changed the backend so that when a request failed, it kept the last good data and showed it with a "last updated" time. Users would see slightly older data instead of an error.

We came second in the civic tech category, out of 11 teams.

I took two things from it. Anything that depends on someone else's service needs a plan for when that service fails. And I'd handle the start differently: we lost the first three hours arguing about which framework to use, so next time I'd agree the boring decisions in the first 20 minutes and get building.

## 3. In one sentence, what are you most proud of building? (90 characters)

The backend for BusBuddy, which shows how full the next buses are using live council data.

---

**Notes:**

- **Q3:** If you'd rather show something you built on your own, you could use this one instead (87 characters): *A Python script that matches our society's bank export to receipts and flags mismatches.*
- **Q2:** I left out any details you didn't give me, like how the demo went on the day or whether the cache made the app faster. If something good happened, it's worth adding.
- **The posting:** The page you pasted still says "2026 Opportunities", so it probably hasn't been updated for summer 2027. When applications open, check the questions and word limits haven't changed. If the form has room, mention that you're free from 14 June 2027. I left it out of Q1 to save words.