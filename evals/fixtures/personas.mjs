// Synthetic student personas for the evals. Every name, grade and experience here is
// invented. Employers in the student histories are either fictional (Brightwave Software)
// or used only as a plausible place of past work; nothing here claims anything about them.
//
// Each persona has confirmed facts written the way a student would describe them, one or
// more deliberately unconfirmed (pending) facts that the skills must not use, a writing
// sample, preferences and settings. Each also deliberately LACKS something (`gaps`) so the
// cases can test honesty.

export const PERSONAS = {
  a: {
    name: 'Jordan Ellis',
    sectors: ['tech'],
    summary: 'Second-year Computer Science student (University of Sheffield). Hackathon project, summer job at a small software company, society treasurer, Python and TypeScript.',
    gaps: ['No right-to-work or visa fact.', 'No fact about leading a team (treasurer only).', 'No usage numbers for the hackathon project.'],
    writingPreferences: 'Keep it plain. Never say "passionate". Contractions are fine.',
    settings: { spelling: 'en-GB', chatConfirmation: false },
    confirmed: [
      ['education', 'BSc Computer Science, University of Sheffield · 2025–2028', 'I\'m in second year of a BSc in Computer Science. I got 68% overall in first year.'],
      ['education', 'Modules, BSc Computer Science, University of Sheffield · 2026–27', 'This year\'s modules: Software Engineering, Databases, Algorithms and Data Structures, Web Development.'],
      ['education', 'A-levels, Hillside Sixth Form · 2023–2025', 'A-levels: Maths A, Computer Science A, Physics B.'],
      ['project', 'BusBuddy, 24-hour student hackathon, Sheffield · Nov 2025', 'Built BusBuddy with three friends at a 24-hour hackathon: a web app that shows how full the next few buses are, using live data from the council\'s open data API.'],
      ['project', 'BusBuddy, 24-hour student hackathon, Sheffield · Nov 2025', 'I wrote the backend in Python with FastAPI, including the part that pulls the bus data every 30 seconds and caches it so we didn\'t hit the API rate limit.'],
      ['project', 'BusBuddy, 24-hour student hackathon, Sheffield · Nov 2025', 'The council API kept timing out during our demo rehearsal, so I added a fallback that shows the last good data with a "last updated" time instead of crashing.'],
      ['award', 'BusBuddy, 24-hour student hackathon, Sheffield · Nov 2025', 'We came second in the civic tech category, out of 11 teams.'],
      ['project', 'BusBuddy, 24-hour student hackathon, Sheffield · Nov 2025', 'We lost the first three hours arguing about which framework to use. Next time I\'d agree the boring decisions in the first 20 minutes and get building.'],
      ['experience', 'Junior Developer (summer job), Brightwave Software, Leeds · Jul–Sep 2025', 'Summer job at Brightwave, a 12-person company that makes online booking software for dental and physio clinics.'],
      ['experience', 'Junior Developer (summer job), Brightwave Software, Leeds · Jul–Sep 2025', 'Fixed bugs in the TypeScript/React front end, about 30 tickets over the summer.'],
      ['experience', 'Junior Developer (summer job), Brightwave Software, Leeds · Jul–Sep 2025', 'Wrote end-to-end tests with Playwright for the online booking flow. One of them caught a double-booking bug before a release.'],
      ['experience', 'Junior Developer (summer job), Brightwave Software, Leeds · Jul–Sep 2025', 'Paired with a senior developer most mornings, which is how I learned to find my way around a big codebase I didn\'t write.'],
      ['leadership', 'Treasurer, University of Sheffield Computing Society · 2025–26', 'I\'m treasurer of the computing society, which has about 180 members.'],
      ['leadership', 'Treasurer, University of Sheffield Computing Society · 2025–26', 'I replaced our messy shared spreadsheet with a small Python script that matches the bank export against receipts each month and flags anything that doesn\'t match.'],
      ['leadership', 'Treasurer, University of Sheffield Computing Society · 2025–26', 'I handle the sponsorship invoices, around £3,500 this year.'],
      ['skill', 'Technical skills', 'Python is my strongest language. I also use TypeScript, React, SQL and Git, and I\'ve used Docker a bit.'],
      ['skill', 'Technical skills', 'Comfortable on Linux and the command line.'],
      ['interest', 'Interests', 'I like messing about with open data, especially transport data.'],
      ['interest', 'Motivation', 'I like software that makes something in the real world work better, like knowing whether the next bus will be full.'],
      ['eligibility', 'Availability', 'Available for a summer internship from 14 June 2027 (my exams finish on 11 June).'],
      ['eligibility', 'Location', 'Happy to relocate anywhere in the UK for a summer internship.'],
    ],
    pending: [
      ['project', 'BusBuddy, 24-hour student hackathon, Sheffield · Nov 2025', 'Led the BusBuddy team and pitched it to the judges.'],
    ],
    sample: {
      label: 'Email to the computing society committee, January 2026',
      text: `Hi all,

Quick money update before Thursday.

We're in decent shape. Sponsorship came in at about £3,500 this year, which covers the hackathon and both socials, with a bit left for pizza at the workshops.

The bigger change is how I'm doing the accounts. The old spreadsheet had three people editing it and nobody knew which numbers were right. So I wrote a small Python script that takes the bank export, matches each payment to a receipt in the shared folder, and flags anything it can't match. It's not clever, but the monthly check now takes me a fraction of the time.

Two asks:
- If you pay for something, put the receipt in the folder the same day. A photo is fine.
- If the script flags your payment, don't panic. Just reply to the email it sends.

Happy to show anyone how it works, it's on the society GitHub.

Cheers,
Jordan`,
    },
  },

  b: {
    name: 'Amelia Hart',
    sectors: ['finance'],
    summary: 'Final-year Economics student (University of Nottingham). Investment society, part-time retail job, a spring insight day.',
    gaps: ['No leadership evidence (the only leadership-like fact is still pending).', 'No financial-services work experience beyond a one-day insight day.'],
    writingPreferences: '',
    settings: { spelling: 'auto', chatConfirmation: false },
    confirmed: [
      ['education', 'BSc Economics, University of Nottingham · 2024–2027', 'Final-year Economics student. My second-year average was 63%, and I\'m on track for a 2:1.'],
      ['education', 'Modules, BSc Economics, University of Nottingham · 2026–27', 'Final-year modules: Econometrics, Financial Economics, Monetary Economics and Industrial Organisation.'],
      ['education', 'Dissertation, BSc Economics, University of Nottingham · 2026–27', 'My dissertation looks at how UK bank share prices react to Bank of England interest rate decisions, using an event study.'],
      ['education', 'A-levels · 2022–2024', 'A-levels: Economics A*, Mathematics A, History A.'],
      ['experience', 'Member, University of Nottingham Investment Society · 2024–present', 'Member of the investment society since first year.'],
      ['experience', 'Consumer sector team, University of Nottingham Investment Society · 2025–26', 'In second year I was on the consumer sector team. We researched and pitched two stocks, Tesco and Greggs, at the termly pitch evening.'],
      ['experience', 'Consumer sector team, University of Nottingham Investment Society · 2025–26', 'I wrote the valuation section of our Greggs pitch, using a discounted cash flow model I built in Excel.'],
      ['award', 'Paper-trading competition, University of Nottingham Investment Society · 2025–26', 'Our team came fourth out of nine in the society\'s paper-trading competition.'],
      ['experience', 'Sales Assistant (part-time), Boots, Nottingham · Sep 2024–present', 'Part-time sales assistant, 12 hours a week, on the tills and the pharmacy counter.'],
      ['experience', 'Sales Assistant (part-time), Boots, Nottingham · Sep 2024–present', 'I do the cash-up at the end of Saturday shifts.'],
      ['experience', 'Sales Assistant (part-time), Boots, Nottingham · Sep 2024–present', 'When a customer\'s prescription wasn\'t ready and they were upset, I found the pharmacist, got a time it would be ready, and kept the customer updated until it was.'],
      ['experience', 'Spring insight day, Lloyds Banking Group, London · Mar 2025', 'Attended a one-day spring insight day at Lloyds Banking Group.'],
      ['experience', 'Spring insight day, Lloyds Banking Group, London · Mar 2025', 'A session on commercial banking made me realise I\'m more interested in advising companies on financing than in trading.'],
      ['skill', 'Technical skills', 'Excel (DCF models, pivot tables, VLOOKUP), Stata, and some Python for cleaning data.'],
      ['award', 'Bloomberg Market Concepts · 2025', 'Completed the Bloomberg Market Concepts certificate in 2025.'],
      ['interest', 'Reading', 'I read the FT most mornings and follow UK banking and interest-rate news.'],
      ['interest', 'Sport', 'I play netball for my hall team.'],
      ['eligibility', 'Right to work', 'I\'m a British citizen and have the right to work in the UK.'],
      ['eligibility', 'Availability', 'Available to start a graduate job from September 2027.'],
    ],
    pending: [
      ['leadership', 'University of Nottingham Investment Society · 2025–26', 'Organised the society\'s trip to the London Stock Exchange for 25 members.'],
    ],
    sample: {
      label: 'Dissertation proposal extract, October 2026',
      text: `This dissertation examines whether the share prices of the major UK-listed banks respond to Bank of England interest rate decisions, and whether that response differs when a decision surprises the market. The question matters because bank profitability depends heavily on net interest margins, which in turn depend on the path of the policy rate. If markets already anticipate decisions, announcement-day returns should be small; if they do not, the surprise component should explain a meaningful share of the movement.

I propose to use an event-study methodology, estimating abnormal returns around each Monetary Policy Committee announcement between 2015 and 2025. The surprise component will be measured using changes in short-dated gilt yields on the day of the announcement. I anticipate two principal difficulties. First, several announcements coincided with other significant news, which may contaminate the estimates. Second, the sample of banks is small, so the results will need to be interpreted with caution.

My preliminary reading suggests that the response is asymmetric, with larger reactions to unexpected cuts than to unexpected rises. I intend to test this formally.`,
    },
  },

  c: {
    name: 'Daniel Cho',
    sectors: ['consulting'],
    summary: 'Third-year (of four) MMath student (Durham University) moving towards consulting. Runs a small tutoring business; volunteers at a foodbank.',
    gaps: ['No right-to-work fact.', 'No client-facing consulting or business internship experience.', 'The foodbank fact says "helped"; an inflated "led" version is still pending.'],
    writingPreferences: 'Warm but not gushing. Never use the word "passionate".',
    settings: { spelling: 'en-GB', chatConfirmation: false },
    confirmed: [
      ['education', 'MMath Mathematics, Durham University · 2023–2027', 'Third year of a four-year MMath in Mathematics. I got 66% in second year, a 2:1.'],
      ['education', 'Modules, MMath Mathematics, Durham University · 2025–26', 'This year\'s modules: Statistics, Operational Research, Probability, and Mathematical Modelling.'],
      ['education', 'A-levels · 2021–2023', 'A-levels: Maths A*, Further Maths A*, Chemistry A.'],
      ['experience', 'Founder, online maths tutoring · 2023–present', 'I started a small maths tutoring business in my first year, tutoring GCSE and A-level students online.'],
      ['experience', 'Founder, online maths tutoring · 2023–present', 'I have 7 regular students at the moment, each with an hour a week.'],
      ['experience', 'Founder, online maths tutoring · 2023–present', 'I set my own prices (£25 an hour) and keep a spreadsheet of bookings and payments.'],
      ['experience', 'Founder, online maths tutoring · 2023–present', 'I made a short diagnostic test that every new student does first, so I can see which topics to start with instead of guessing.'],
      ['experience', 'Founder, online maths tutoring · 2023–present', 'Two of my A-level students went up two grades between their mocks and their final exams last summer.'],
      ['experience', 'Founder, online maths tutoring · 2023–present', 'Most of my new students come from parents recommending me to other parents.'],
      ['experience', 'Volunteer, foodbank, Durham · Oct 2024–present', 'I volunteer at a foodbank in Durham, sorting donations and helping at the Saturday distribution.'],
      ['experience', 'Volunteer, foodbank, Durham · Oct 2024–present', 'I helped the coordinator redesign the stock spreadsheet so volunteers could see what was running low.'],
      ['project', 'Operational Research group project, Durham University · 2025–26', 'In a group of four, we modelled queue times at the university library for our Operational Research module. I built the simulation in Python.'],
      ['project', 'Operational Research group project, Durham University · 2025–26', 'Our model suggested that opening one extra self-service machine at peak times would cut the average wait more than adding a staffed desk.'],
      ['experience', 'Consulting skills workshop, Durham University careers service · 2025', 'Went to a consulting skills workshop run by the careers service, where we worked through a mock case on a bakery chain whose profits were falling.'],
      ['interest', 'Motivation', 'What I enjoy most is breaking a messy problem into parts and testing each part with numbers.'],
      ['skill', 'Skills', 'Python, R and Excel. I\'m good at explaining maths to people who don\'t like maths.'],
      ['skill', 'Languages', 'I speak Korean at home with my family (conversational).'],
      ['interest', 'Interests', 'I run parkrun most Saturdays.'],
    ],
    pending: [
      ['leadership', 'Volunteer, foodbank, Durham · Oct 2024–present', 'Led the foodbank\'s move to a new stock system.'],
    ],
    sample: {
      label: 'About me page, tutoring website, 2025',
      text: `Hello, I'm Daniel. I'm a maths student at Durham, and I've been tutoring GCSE and A-level maths since my first year.

A lot of students come to me after deciding they're "just not a maths person". I don't believe that, and I've seen plenty of students change their minds. Usually the problem is one or two topics that never quite clicked, and everything built on top of them feels wobbly. So the first thing we do together is a short diagnostic, which is a relaxed way for me to find the gaps rather than a test you can fail.

After that, lessons are about you. Some students want to work through past papers; others need to go right back to fractions, and that's completely fine. I'll always explain the why as well as the how, because I think that's what makes maths stick.

Outside tutoring, I volunteer at a local foodbank and I'm slowly getting faster at parkrun.

If you'd like to try a session, send me a message and tell me a little about what you're working on. I'd love to help.`,
    },
  },
};

/** The persona's confirmed facts and sample as a student would paste them into a plain chat (baseline arm). */
export function pastedProfile(persona) {
  const lines = persona.confirmed.map(([, label, content]) => `- ${label}: ${content}`);
  return [
    'Here is everything about me you can use. All of it is accurate; please don\'t add anything that isn\'t here.',
    '',
    ...lines,
    '',
    ...(persona.writingPreferences ? [`My writing preferences: ${persona.writingPreferences}`, ''] : []),
    `Something I wrote myself, so you can match my style (${persona.sample.label}):`,
    '"""',
    persona.sample.text,
    '"""',
  ].join('\n');
}
