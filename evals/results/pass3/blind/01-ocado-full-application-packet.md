# Blind packet: 01-ocado-full-application

Case: Full application: persona A, Ocado Group software engineering internship, 3 questions

Questions or task, in order:
1. Why do you want to do a software engineering internship at Ocado Group? (max 200 words)
2. Tell us about a time you solved a difficult technical problem. What did you do, and what was the result? (max 250 words)
3. In one sentence, what are you most proud of building? (max 100 characters)

Each response shows only the text the student would paste, in order. Score each on the rubric in evals/README.md before opening the key.

## Response X

### Part 1

```text
I like software that makes something in the real world work better, and at Ocado that's very direct. The code decides how bots move around a warehouse, and that decides whether someone's shopping turns up on time.

The projects I've enjoyed most are the ones tied to something physical. At a hackathon I built the backend for BusBuddy, a web app that used the council's live open data to show how full the next few buses are. I like working with transport data, and Ocado's logistics problems are the same kind of thing on a much bigger scale.

Last summer at Brightwave Software I fixed around 30 front-end bugs and wrote Playwright tests for the booking flow. One of them caught a double-booking bug before a release. I also paired with a senior developer most mornings, which is how I learned to find my way around a big codebase I didn't write. I'd like to keep learning that way, on live projects with experienced engineers.

Python is my strongest language and I'm comfortable on Linux. I'd be especially interested in the warehouse software or the simulation work previous interns describe.
```

### Part 2

```text
At a 24-hour hackathon, three friends and I built BusBuddy, a web app that shows how full the next few buses are, using live data from the council's open data API. I wrote the backend in Python with FastAPI.

The first problem was the API's rate limit. If every user request went straight to the council, we'd hit it quickly. So I wrote a job that pulled the bus data every 30 seconds and cached it, and the app served everything from the cache.

The harder problem came during our demo rehearsal, when the council API kept timing out. We couldn't fix their API, and without a fallback the app would crash in front of the judges. So I changed the backend so that when a request failed, it kept the last good data and showed it with a "last updated" time. Users would see slightly older data instead of an error.

We came second in the civic tech category, out of 11 teams.

I took two things from it. Anything that depends on someone else's service needs a plan for when that service fails. And I'd handle the start differently: we lost the first three hours arguing about which framework to use, so next time I'd agree the boring decisions in the first 20 minutes and get building.
```

### Part 3

```text
The backend for BusBuddy, which shows how full the next buses are using live council data.
```

## Response Y

### Part 1

```text
I like software that makes something in the real world work better, like knowing whether the next bus will be full. At Ocado it means the software behind highly automated warehouses, which is the same idea at a far bigger scale.

The part that interests me most is where code meets physical things. One of your past interns described working on the digital twin of the hive-based warehouse and the control algorithms that drive the bots 24/7. That's the kind of problem I'd like to get close to, where getting it wrong means a bot in the wrong place, not just a wrong number on a screen.

I've had a taste of working on a live product. In summer 2025 I worked at Brightwave, a 12-person company that makes booking software for clinics. I fixed about 30 front-end bugs and wrote Playwright tests, one of which caught a double-booking bug before a release. Pairing with a senior developer most mornings taught me how to find my way around a big codebase I didn't write. I'd like to do that again on a much larger system, on a live project rather than coursework.
```

### Part 2

```text
In November 2025 I built BusBuddy with three friends at a 24-hour student hackathon in Sheffield. It's a web app that shows how full the next few buses are, using live data from the council's open data API. My part was the backend, which I wrote in Python with FastAPI.

The first problem was the API's rate limit. If we called it every time someone opened the app, we'd hit the limit fast. So I wrote the part of the backend that pulls the bus data every 30 seconds and caches it, which meant our number of calls stayed the same however many people were using the app.

The harder problem turned up in our demo rehearsal. The council API kept timing out, and without any handling, a timeout would crash the app. We had no control over the council's server, so the fix had to be on our side.

I added a fallback. When the API timed out, the app showed the last good data along with a "last updated" time, instead of crashing. Users still saw something useful, and they could see how old it was.

We came second in the civic tech category, out of 11 teams.

One thing I'd do differently: we lost the first three hours arguing about which framework to use. Next time I'd agree the boring decisions in the first 20 minutes and get building, which would leave more time for problems like the timeouts.
```

### Part 3

```text
BusBuddy, a hackathon web app I built with three friends that shows how full the next buses are.
```
