import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCv } from '../src/cv.mjs';

const fixture = name => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const CATEGORIES = new Set(['education', 'experience', 'projects', 'skills', 'leadership', 'activities', 'awards', 'certifications', 'interests', 'volunteering', 'publications', 'other']);
const normalise = text => text.replace(/\s+/gu, ' ');

/** Invariants every parse must hold: no invented text, sensible shapes, no duplicates. */
function assertFaithful(text, result) {
  const haystack = normalise(text);
  const keys = new Set();
  for (const fact of result.facts) {
    assert.deepEqual(Object.keys(fact).sort(), ['category', 'content', 'label']);
    assert.ok(CATEGORIES.has(fact.category), fact.category);
    assert.ok(fact.content && haystack.includes(fact.content), `invented content: ${fact.content}`);
    assert.equal(fact.content, fact.content.trim());
    assert.ok(typeof fact.label === 'string' && fact.label.trim() && fact.label.length <= 200, fact.label);
    const key = `${fact.category}\n${fact.content.toLowerCase()}`;
    assert.ok(!keys.has(key), `duplicate: ${fact.content}`);
    keys.add(key);
  }
  assert.ok(Array.isArray(result.warnings) && result.warnings.every(warning => typeof warning === 'string'));
}
const triples = result => result.facts.map(fact => [fact.category, fact.label, fact.content]);

test('UK student CV: sections, entry titles, bullets, wrapped lines and skills groups', () => {
  const text = fixture('cv-uk-student.txt');
  const result = parseCv(text);
  assertFaithful(text, result);
  const bristol = 'University of Bristol — BSc Computer Science Sep 2024 – Jun 2027';
  const intern = 'Software Engineering Intern, Northwind Analytics, London Jun 2025 – Aug 2025';
  const shop = 'Sales Assistant, Example Books Ltd, Bristol Oct 2024 – Present';
  const treasurer = 'Treasurer, University of Bristol Computing Society Sep 2025 – Present';
  const ambassador = 'Student Ambassador, University of Bristol 2024 – 2025';
  assert.deepEqual(triples(result), [
    ['education', 'Qualification', bristol],
    ['education', bristol, 'Predicted: First Class Honours (year 1 average 74%)'],
    ['education', bristol, 'Relevant modules: Algorithms, Databases, Software Engineering, Machine Learning'],
    ['education', 'Qualification', 'Example Sixth Form College, London Sep 2022 – Jun 2024'],
    ['education', 'Example Sixth Form College, London Sep 2022 – Jun 2024', 'A-Levels: Mathematics (A*), Further Mathematics (A), Physics (A)'],
    ['experience', 'Role', intern],
    ['experience', intern, 'Built a Python service that cleaned supplier data and cut manual reporting time by 40%'],
    ['experience', intern, 'Wrote 120 unit tests with pytest, raising coverage of the billing module from 55% to 81%'],
    ['experience', intern, 'Presented findings to the head of data and four analysts at the end of the internship'],
    ['experience', 'Role', shop],
    ['experience', shop, 'Serve around 60 customers per weekend shift and handle cash reconciliation'],
    ['experience', shop, 'Trained three new starters on the till system'],
    ['projects', 'Project', 'Timetable Planner (Python, Flask, PostgreSQL)'],
    ['projects', 'Timetable Planner (Python, Flask, PostgreSQL)', 'Led a team of four to build a web app that lets students compare module timetables'],
    ['projects', 'Timetable Planner (Python, Flask, PostgreSQL)', 'Designed the database schema and wrote the API endpoints'],
    ['projects', 'Project', 'Budget Bot'],
    ['projects', 'Budget Bot', 'Built a Telegram bot that tracks shared household spending for six housemates'],
    ['skills', 'Programming', 'Python, Java, SQL, JavaScript (React)'],
    ['skills', 'Tools', 'Git, Docker, Linux, Excel (pivot tables, VLOOKUP)'],
    ['skills', 'Languages', 'English (native), Spanish (conversational)'],
    ['leadership', 'Position', treasurer],
    ['leadership', treasurer, 'Manage a £4,000 annual budget and sponsorship invoices'],
    ['leadership', 'Position', ambassador],
    ['leadership', ambassador, 'Led campus tours for groups of up to 25 prospective students'],
    ['interests', 'Interests', 'Rowing (college novice crew), chess, film photography'],
  ]);
  assert.deepEqual(result.warnings, ['Skipped the "PROFILE" section: summaries are not imported as facts. Add anything specific in it as a fact yourself.']);
  assert.doesNotMatch(JSON.stringify(result), /example\.com|07700|Available on request|ALEX EXAMPLE/u, 'contact details and references are not facts');
});

test('US résumé: multi-line titles, list sections and an inline Certifications group', () => {
  const text = fixture('cv-us-resume.txt');
  const result = parseCv(text);
  assertFaithful(text, result);
  const facts = triples(result);
  assert.deepEqual(facts.filter(([category]) => category === 'education'), [
    ['education', 'Qualification', 'Example State University, Boston, MA B.S. in Economics, Minor in Computer Science — Expected May 2027'],
    ['education', 'Example State University, Boston, MA, B.S. in Economics, Minor in Computer Science — Expected May 2027', "GPA: 3.8/4.0; Dean's List (all semesters)"],
    ['education', 'Example State University, Boston, MA, B.S. in Economics, Minor in Computer Science — Expected May 2027', 'Relevant Coursework: Econometrics, Corporate Finance, Data Structures'],
  ]);
  const analyst = 'Summit Ridge Capital — Summer Analyst Boston, MA, June 2025 – August 2025';
  assert.deepEqual(facts.filter(([, label]) => label === analyst).map(([, , content]) => content), [
    'Built a three-statement model for a $40M healthcare services target',
    'Screened 150+ companies using Capital IQ and summarized findings for two VPs',
    'Automated a weekly comps update in Excel VBA, saving the team ~3 hours per week',
  ]);
  assert.ok(facts.some(([category, label, content]) => category === 'experience' && label === 'Role' && content === 'Campus Dining Services — Student Supervisor Boston, MA September 2023 – May 2025'));
  assert.deepEqual(facts.filter(([category]) => category === 'leadership').map(([, label]) => label), [
    'Position', 'Investment Club, Example State University — Portfolio Manager 2024 – Present', 'Position', 'Habitat for Humanity — Volunteer 2023 – 2024',
  ]);
  assert.deepEqual(facts.filter(([category]) => ['awards', 'skills', 'certifications'].includes(category)), [
    ['awards', 'Award', "Dean's List (6 semesters)"],
    ['awards', 'Award', 'First Place, University Case Competition (2025)'],
    ['skills', 'Technical', 'Excel (advanced), PowerPoint, Python (pandas), SQL, Bloomberg Terminal'],
    ['certifications', 'Certifications', 'Bloomberg Market Concepts (2024); Wall Street Prep Financial Modeling (2025)'],
  ]);
  assert.equal(result.facts.length, 17);
  assert.deepEqual(result.warnings, []);
});

test('messy PDF paste: broken lines, bullet glyphs, a split date column and page noise', () => {
  const text = fixture('cv-messy-pdf.txt');
  assert.ok(text.includes(String.fromCodePoint(0xF0B7)), 'fixture uses the private-use Symbol bullet');
  const result = parseCv(text);
  assertFaithful(text, result);
  assert.deepEqual(triples(result), [
    ['education', 'Qualification', 'University of Leeds BA Economics and Finance 2023 – 2026'],
    ['education', 'University of Leeds, BA Economics and Finance, 2023 – 2026', 'Expected: 2:1'],
    ['experience', 'Role', 'Finance Intern Example Bank plc, Leeds Jul 2025 – Aug 2025'],
    ['experience', 'Finance Intern, Example Bank plc, Leeds, Jul 2025 – Aug 2025', 'Reconciled daily trade breaks across two desks and escalated discrepancies to the operations manager'],
    ['experience', 'Finance Intern, Example Bank plc, Leeds, Jul 2025 – Aug 2025', 'Built an Excel tracker for 300+ client onboarding cases'],
    ['experience', 'Role', 'Retail Assistant Mar 2024 – Present Example Supermarket, Leeds'],
    ['experience', 'Retail Assistant Mar 2024 – Present, Example Supermarket, Leeds', 'Handled customer complaints and stock rotation on weekend shifts'],
    ['experience', 'Retail Assistant Mar 2024 – Present, Example Supermarket, Leeds', 'Named employee of the month in November 2024'],
    ['skills', 'Skills', 'Excel • Python • SQL • Bloomberg'],
    ['skills', 'Languages', 'English, Hindi (fluent)'],
    ['activities', 'Activities', 'Member, Leeds Economics Society'],
    ['activities', 'Activities', 'Five-a-side football captain (2024–25)'],
  ]);
  assert.doesNotMatch(JSON.stringify(result.facts), /Page 2|- 1 -|Priya|Curriculum/u, 'page numbers and repeated page headers are dropped');
  assert.deepEqual(parseCv(text.replace(/\n/gu, '\r\n')), result, 'CRLF line endings parse the same');
  assert.deepEqual(parseCv(text), result, 'deterministic');
});

test('a page break inside a bullet never produces text that is not in the CV', () => {
  const text = 'EXPERIENCE\nAnalyst, Example Ltd   2025\n• Built a reporting tool that cut\n2\nreporting time by 40% for the team\n• Second point.';
  const result = parseCv(text);
  assertFaithful(text, result);
  assert.deepEqual(result.facts.map(fact => fact.content), ['Analyst, Example Ltd 2025', 'Built a reporting tool that cut', 'reporting time by 40% for the team', 'Second point.']);
});

test('skills lines split into labelled groups; job-level "Skills:" lines stay with the job', () => {
  const text = [
    'SKILLS', 'Languages: Python, Java | Tools: Git, Docker', 'Soft skills: leadership; teamwork', 'Python • SQL • Excel',
    'Programming: Python, Java, SQL,', 'TypeScript, Go',
    'EXPERIENCE', 'Developer Intern, Example Co   2024', '• Built APIs', 'Skills: Go, gRPC',
  ].join('\n');
  const result = parseCv(text);
  assertFaithful(text, result);
  assert.deepEqual(triples(result), [
    ['skills', 'Languages', 'Python, Java'],
    ['skills', 'Tools', 'Git, Docker'],
    ['skills', 'Soft skills', 'leadership; teamwork'],
    ['skills', 'Skills', 'Python • SQL • Excel'],
    ['skills', 'Programming', 'Python, Java, SQL, TypeScript, Go'],
    ['experience', 'Role', 'Developer Intern, Example Co 2024'],
    ['experience', 'Developer Intern, Example Co 2024', 'Built APIs'],
    ['experience', 'Developer Intern, Example Co 2024', 'Skills: Go, gRPC'],
  ]);
});

test('heading variants: decorations, colons, letter spacing, aliases and capitalised keywords', () => {
  const text = [
    'Sam Example', '== Education ==', 'BSc Maths, Example University   2023 – 2026',
    'Work History:', 'Barista, Example Cafe   2022', '- Made coffee',
    'RELEVANT PROJECTS', 'Chess engine', '* Wrote a chess engine in Rust',
    'H O B B I E S', 'Climbing, baking',
    'Volunteer Experience', 'Food bank helper   2021', '- Sorted donations',
    'Honours & Awards', 'Example Prize for Mathematics (2024)',
  ].join('\n');
  const result = parseCv(text);
  assertFaithful(text, result);
  assert.deepEqual(result.facts.map(fact => fact.category), ['education', 'experience', 'experience', 'projects', 'projects', 'interests', 'volunteering', 'volunteering', 'awards']);
  assert.deepEqual(result.facts.find(fact => fact.category === 'interests'), { category: 'interests', label: 'Interests', content: 'Climbing, baking' });
});

test('the 150-fact cap holds and is reported', () => {
  const bullets = Array.from({ length: 200 }, (_, i) => `• Completed task number ${i + 1} for the team.`);
  const text = ['EXPERIENCE', 'Assistant, Example Ltd   2024', ...bullets].join('\n');
  const result = parseCv(text);
  assertFaithful(text, result);
  assert.equal(result.facts.length, 150);
  assert.deepEqual(result.warnings, ['Stopped at 150 facts; 51 more were not imported. Import the rest separately or add them yourself.']);
  const small = parseCv(text, { maxFacts: 10 });
  assert.equal(small.facts.length, 10);
  assert.match(small.warnings[0], /^Stopped at 10 facts; 191 more/u);
  assert.equal(parseCv(text, { maxFacts: -1 }).facts.length, 150, 'invalid caps fall back to 150');
});

test('unstructured text yields warnings instead of guesses', () => {
  const prose = parseCv('I am a second-year student who likes coding, rowing and chess. I worked in a café last summer.');
  assert.deepEqual(prose.facts, []);
  assert.equal(prose.warnings.length, 1);
  assert.match(prose.warnings[0], /^No CV structure was found/u);

  const text = 'Sam Example\n• Built a budgeting app used by 40 students\n• Captained the college chess team';
  const bulletsOnly = parseCv(text);
  assertFaithful(text, bulletsOnly);
  assert.deepEqual(triples(bulletsOnly), [['other', 'CV', 'Built a budgeting app used by 40 students'], ['other', 'CV', 'Captained the college chess team']]);
  assert.match(bulletsOnly.warnings[0], /^No CV section headings/u);

  const empty = parseCv('EDUCATION\n\nSKILLS\n');
  assert.deepEqual(empty, { facts: [], warnings: ['CV headings were found but no entries under them, so nothing was imported.'] });
  for (const value of [undefined, null, '', '   ', 42]) {
    assert.deepEqual(parseCv(value), { facts: [], warnings: ['No CV text was provided. Paste the text of your CV.'] });
  }
});
