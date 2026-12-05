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
I like software that makes something in the real world work better, and Ocado's warehouses are a very direct version of that. Control algorithms drive bots around a hive-based warehouse 24/7, and a former intern in the Simulation team worked on the digital twin of that system. The software's decisions end up as bots moving around a real building. So far I've only explored this kind of thing through open data, especially transport data, and I'd like to work on it properly.

The other reason is that interns are put on live projects. At Brightwave last summer, a 12-person company making booking software for dental and physio clinics, I fixed about 30 bugs in the TypeScript and React front end and wrote Playwright end-to-end tests for the booking flow. One of those tests caught a double-booking bug before a release. Pairing with a senior developer most mornings is how I learned to find my way around a big codebase I didn't write. I'd like to use that on Ocado's warehouse software and learn from engineers who work on much bigger systems.
```

### Part 2

```text
At a 24-hour student hackathon in Sheffield, three friends and I built BusBuddy, a web app that shows how full the next few buses are, using live data from the council's open data API. I wrote the backend in Python with FastAPI.

The first problem was the API's rate limit. If every page load called the council directly, we'd soon have hit it. So I wrote the part of the backend that pulled the bus data every 30 seconds and cached it, which kept us under the limit however many people opened the app.

The harder problem came in our demo rehearsal. The council API kept timing out, and when it did, our app crashed. We couldn't fix their API, so I changed how ours handled it. When a fetch failed, the backend kept the last good data and the app showed it with a "last updated" time instead of crashing. [CONFIRM: how you handled the timeout in code, and anything you tried first that didn't work]

The result was an app that stayed up even when its data source didn't, and a user could still see how old the information was. We came second in the civic tech category, out of 11 teams. [CONFIRM: whether the fallback kicked in during the real demo]

The bigger lesson wasn't technical. We lost the first three hours arguing about which framework to use. Next time I'd agree the boring decisions in the first 20 minutes and get building.
```

### Part 3

```text
BusBuddy, a hackathon app showing how full the next buses are, with a Python backend I wrote.
```
