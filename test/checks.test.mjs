import test from 'node:test';
import assert from 'node:assert/strict';
import { countWords, countChars, classifyQuestion, checkDraft, phrasesInSamples, AI_PHRASES, SPELLING_PAIRS, DRAFT_CHECK_CODES } from '../src/checks.mjs';

// CPU time this process has used, in ms. Unlike wall time it does not grow while the process
// waits for a core, so a machine busy with other test runs can't inflate it.
const cpuMs = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
/** CPU ms per call of fn. Repeats it until 60 ms have been used: Windows counts CPU time in ~16 ms ticks. */
function cpuPerCall(fn, minMs = 60) {
  const start = cpuMs();
  let calls = 0; let used = 0;
  do { fn(); calls++; used = cpuMs() - start; } while (used < minMs && calls < 1000);
  return used / calls;
}
/**
 * Timing that holds on a loaded machine. Measures the CPU time of `run(n)` and `run(4n)` and
 * compares them: linear work grows about 4x and quadratic about 16x, so a ratio of 10 or less
 * passes, and a ceiling (2 s of CPU per call by default) catches anything pathologically slow.
 * Up to `floorMs` of extra time is never a failure. Each side is the best of up to three
 * rounds; a further round runs only while the result still looks slow, so a GC pause during
 * one round can't fail the test. Returns null when the timing is fine, or a description.
 * (Wall-clock best-of-3 was not enough: with other workers' suites saturating the CPU,
 * linear code showed ratios over 40.)
 */
function scalingProblem(run, n, { label = `n = ${n}`, warmUp = true, maxRatio = 10, ceilingMs = 2000, floorMs = 20 } = {}) {
  const once = size => cpuPerCall(() => run(size));
  if (warmUp) run(n);
  let small = Infinity; let large = Infinity;
  const fine = () => large < ceilingMs && large <= Math.max(small * maxRatio, small + floorMs);
  for (let round = 0; round < 3; round++) {
    small = Math.min(small, once(n));
    large = Math.min(large, once(n * 4));
    if (fine()) return null;
    if (large >= ceilingMs) break; // a real regression: more rounds would only take longer
  }
  return `${label}: ${large.toFixed(1)} ms at 4x against ${small.toFixed(1)} ms (ratio ${(large / small).toFixed(1)}, limit ${maxRatio}; ceiling ${ceilingMs} ms)`;
}

// Synthetic UK application questions across sectors, labelled by hand. Labels follow the
// product meaning of each kind: factual = direct fact; motivation = why this employer/role,
// goals or fit; behavioral = a real past example or personal qualities shown by one;
// technical = explain or apply technical knowledge; commercial = deals, news, markets and
// sector trends; other = optional or personal free text.
const LABELLED = [
  // Technology
  ['Why do you want to work at Google?', 'motivation'],
  ['Describe a time when you had to debug a difficult problem.', 'behavioral'],
  ['Explain the difference between a process and a thread.', 'technical'],
  ['Which programming languages are you most comfortable with?', 'factual'],
  ['How would you design a URL shortening service?', 'technical'],
  ['Tell us about a technical project you are proud of.', 'technical'],
  ['What interests you about our engineering graduate scheme?', 'motivation'],
  ['Give an example of a time you worked in a team to deliver a project.', 'behavioral'],
  ['What is your expected degree classification?', 'factual'],
  ['When are you available to start?', 'factual'],
  // Finance
  ['Why investment banking?', 'motivation'],
  ['Describe a recent deal and why it interested you', 'commercial'],
  ['Walk me through a discounted cash flow valuation.', 'technical'],
  ['What is a recent news story that has affected financial markets?', 'commercial'],
  ['Which division are you interested in and why?', 'motivation'],
  ['Why have you applied to our Spring Insight programme?', 'motivation'],
  ['Tell us about a time you had to work under pressure to meet a deadline.', 'behavioral'],
  ['Pitch us a stock you would invest in.', 'commercial'],
  ['How would interest rate rises affect a bank’s profitability?', 'commercial'],
  ['Do you require visa sponsorship to work in the UK?', 'factual'],
  ['Why do you want to work in M&A?', 'motivation'],
  // Consulting
  ['Why do you want to pursue a career in consulting?', 'motivation'],
  ['Tell us about a time you had to influence others', 'behavioral'],
  ['Describe a situation where you used data to solve a problem.', 'behavioral'],
  ['What are the biggest challenges facing the retail sector?', 'commercial'],
  ['Estimate the market size for electric scooters in London.', 'commercial'],
  ['What attracts you to our firm?', 'motivation'],
  ['What is your greatest achievement to date?', 'behavioral'],
  ['How did you hear about this opportunity?', 'factual'],
  // Law
  ['Why do you want to become a solicitor?', 'motivation'],
  ['Why our firm rather than other City firms?', 'motivation'],
  ['Describe a recent commercial development that will affect our clients.', 'commercial'],
  ['How will artificial intelligence change the legal profession?', 'commercial'],
  ['Which practice areas interest you most and why?', 'motivation'],
  ['Tell us about a time you made a mistake and what you learned.', 'behavioral'],
  ['Do you have any unspent criminal convictions?', 'factual'],
  ['What are your A-level grades?', 'factual'],
  // General graduate schemes, engineering, public sector, healthcare
  ['What are your career goals for the next five years?', 'motivation'],
  ['What are your greatest strengths?', 'behavioral'],
  ["Anything else you'd like us to know?", 'other'],
  ['Tell us about yourself.', 'other'],
  ['What is your right to work status?', 'factual'],
  ['What do you do in your spare time?', 'other'],
  ['Describe a challenge you faced and how you overcame it.', 'behavioral'],
  ['What do you hope to gain from this internship?', 'motivation'],
  ['Please provide any additional information in support of your application.', 'other'],
  ['Are you willing to relocate?', 'factual'],
  ['Why should we hire you?', 'motivation'],
  ['Give an example of when you showed leadership.', 'behavioral'],
  ['Which office would you like to be based in?', 'factual'],
  ['How do you prioritise competing deadlines?', 'behavioral'],
  ['Explain how a PID controller works.', 'technical'],
  ['Why do you want to work in the Civil Service?', 'motivation'],
  ['Describe a time you showed empathy towards a patient or customer.', 'behavioral'],
];

// Written at the same time as LABELLED but never used to tune the rules. Reported
// separately so the accuracy figure is not only measured on the tuning set.
const HOLDOUT = [
  ['What draws you to a career in asset management?', 'motivation'],
  ['Talk us through a time you led a group.', 'behavioral'],
  ['Explain what a hash map is and when you would use one.', 'technical'],
  ['What are your predicted grades?', 'factual'],
  ['Which current affairs story has interested you recently?', 'commercial'],
  ['Why Barclays?', 'motivation'],
  ['How would you value a company with negative earnings?', 'technical'],
  ['Describe an occasion when you went above and beyond for a customer.', 'behavioral'],
  ['What is your nationality?', 'factual'],
  ['What do you know about our clients and the work we do?', 'motivation'],
  ['Is there anything else you would like to tell us?', 'other'],
  ['What impact will rising energy prices have on UK manufacturing?', 'commercial'],
  ['How do you handle criticism?', 'behavioral'],
  ['What would you bring to our team?', 'motivation'],
  ['When do you graduate?', 'factual'],
  ['Tell us about a book you have read recently.', 'other'],
  ['Why are you applying for a role in our Technology division?', 'motivation'],
  ['Describe your experience with SQL.', 'technical'],
  ['What would you do if a colleague was not pulling their weight?', 'behavioral'],
  ['Which sectors do you think will grow over the next decade and why?', 'commercial'],
];

function accuracy(set) {
  const misses = set.filter(([question, label]) => classifyQuestion(question) !== label).map(([question, label]) => `${label} ≠ ${classifyQuestion(question)}: ${question}`);
  return { correct: set.length - misses.length, total: set.length, rate: (set.length - misses.length) / set.length, misses };
}

test('countWords and countChars follow the contract definitions', () => {
  assert.equal(countWords('  one two\nthree\tfour  '), 4);
  assert.equal(countWords(''), 0);
  assert.equal(countWords('   '), 0);
  assert.equal(countWords(undefined), 0);
  assert.equal(countChars('café'), 4);
  assert.equal(countChars('a😀b'), 3, 'an astral emoji is one code point');
  assert.equal(countChars(null), 0);
});

test('classifyQuestion is accurate on at least 40 labelled UK application questions', t => {
  assert.ok(LABELLED.length >= 40);
  const result = accuracy(LABELLED);
  const holdout = accuracy(HOLDOUT);
  t.diagnostic(`labelled accuracy ${result.correct}/${result.total} (${(result.rate * 100).toFixed(1)}%)`);
  t.diagnostic(`holdout accuracy ${holdout.correct}/${holdout.total} (${(holdout.rate * 100).toFixed(1)}%)`);
  for (const miss of [...result.misses, ...holdout.misses]) t.diagnostic(`miss: ${miss}`);
  assert.ok(result.rate >= 0.95, `labelled accuracy too low:\n${result.misses.join('\n')}`);
  assert.ok(holdout.rate >= 0.8, `holdout accuracy too low:\n${holdout.misses.join('\n')}`);
});

test('the brief’s tricky questions are classified as labelled', () => {
  assert.equal(classifyQuestion('Why have you applied to our Spring Insight programme?'), 'motivation');
  assert.equal(classifyQuestion('Tell us about a time you had to influence others'), 'behavioral');
  assert.equal(classifyQuestion('What is your right to work status?'), 'factual');
  assert.equal(classifyQuestion('Describe a recent deal and why it interested you'), 'commercial');
  assert.equal(classifyQuestion('Which division are you interested in and why?'), 'motivation');
  assert.equal(classifyQuestion("Anything else you'd like us to know?"), 'other');
});

test('classifyQuestion tolerates odd input', () => {
  for (const value of [undefined, null, '', '   ', 42, {}]) assert.equal(classifyQuestion(value), 'other');
  assert.equal(classifyQuestion('WHY DO YOU WANT TO JOIN US?'), 'motivation');
});

// ---------------------------------------------------------------------------

const APP = {
  company: 'Acme Software Ltd',
  role: 'Software Engineering Intern',
  questions: [
    { id: 'why', text: 'Why do you want to join Acme?', maxWords: 150, maxChars: null },
    { id: 'team', text: 'Tell us about a time you worked in a team.', maxWords: 200, maxChars: null },
    { id: 'rtw', text: 'What is your right to work status?', maxWords: 100, maxChars: 600 },
  ],
};
const words = n => Array.from({ length: n }, (_, i) => (i === 0 ? 'I' : 'word')).join(' ');
const codes = checks => checks.map(check => `${check.target}:${check.code}`);

const MOTIVATION_GOOD = 'I want to join Acme because its payments platform team publishes its design reviews, and I learned to write clear technical proposals while leading my university hackathon team. I enjoy turning messy requirements into small, testable steps. In summer 2025 I built a booking tool for a local charity that cut double bookings, and I would like to bring that habit of measuring results to a product used by millions of customers. Acme’s graduate scheme rotates through three teams, which suits how I learn best: by shipping real work and getting fast feedback from experienced engineers who review my code.';
const TEAM_GOOD = 'In my second year I worked with three classmates on a timetable app for our department. I noticed we kept duplicating work, so I set up a shared task board and a fifteen-minute check-in every Monday. I took on the database layer and paired with a teammate who was new to SQL. We delivered a week early, the department adopted the app for the following term, and my teammate later told me the pairing sessions gave her the confidence to lead the next project. I learned that a little structure early saves a lot of rework later, and I now set up the same routine whenever I join a new group or start a new piece of coursework with other people.';

// Like a host draft from the store: the draft-level evidenceIds are every fact the answers cite.
const clean = () => ({
  coverLetter: '',
  evidenceIds: ['m1', 'm2', 'm3'],
  answers: [
    { questionId: 'why', text: MOTIVATION_GOOD, evidenceIds: ['m1'], researchIds: ['fact-1'] },
    { questionId: 'team', text: TEAM_GOOD, evidenceIds: ['m2'], researchIds: [] },
    { questionId: 'rtw', text: 'I am a British citizen with the unrestricted right to work in the UK.', evidenceIds: ['m3'], researchIds: [] },
  ],
});

test('a clean draft produces no checks', () => {
  const checks = checkDraft({ application: APP, draft: clean(), profile: { settings: { spelling: 'en-GB' } } });
  assert.deepEqual(checks, []);
});

test('every check has exactly target, code, severity and detail with the contract severities', () => {
  const draft = { coverLetter: 'I am writing to apply. [TODO add more]', answers: [{ questionId: 'why', text: '' }, { questionId: 'team', text: `${words(260)} [CONFIRM]` }] };
  const checks = checkDraft({ application: APP, draft, profile: {} });
  const mustFix = new Set(['missing_question', 'empty_answer', 'over_word_limit', 'over_char_limit', 'placeholder_left', 'behavioral_without_evidence']);
  assert.ok(checks.length >= 5);
  for (const check of checks) {
    assert.deepEqual(Object.keys(check).sort(), ['code', 'detail', 'severity', 'target']);
    assert.equal(check.severity, mustFix.has(check.code) ? 'must_fix' : 'improve', check.code);
    assert.ok(check.detail.length > 10);
  }
});

test('missing, empty and over-limit answers are must-fix', () => {
  const draft = clean();
  draft.answers = [
    { questionId: 'why', text: '   \n ' },
    { questionId: 'team', text: `${TEAM_GOOD} ${words(80)}`, evidenceIds: ['m2'] },
  ];
  const app = { ...APP, questions: [...APP.questions, { id: 'short', text: 'Describe your interest in our firm.', maxWords: null, maxChars: 50 }] };
  draft.answers.push({ questionId: 'short', text: 'I like Acme Software because of their open-source engineering blog posts.', researchIds: ['r'] });
  const checks = checkDraft({ application: app, draft, profile: {} });
  assert.deepEqual(codes(checks).filter(code => /missing|empty|over_/.test(code)), ['why:empty_answer', 'team:over_word_limit', 'rtw:missing_question', 'short:over_char_limit']);
  assert.match(checks.find(check => check.code === 'over_word_limit').detail, /^2\d\d words; the limit is 200/);
  assert.ok(!codes(checks).includes('why:motivation_without_research'), 'an empty answer gets no further checks');
});

test('character limits count code points', () => {
  const app = { company: 'Acme', questions: [{ id: 'q', text: 'What is your nationality?', maxChars: 5 }] };
  assert.deepEqual(checkDraft({ application: app, draft: { answers: [{ questionId: 'q', text: '😀😀😀😀😀' }] } }), []);
  assert.deepEqual(codes(checkDraft({ application: app, draft: { answers: [{ questionId: 'q', text: '😀😀😀😀😀😀' }] } })), ['q:over_char_limit']);
});

test('placeholders are must-fix in answers and the cover letter', () => {
  for (const token of ['[CONFIRM grade]', '[TODO]', '[Answer required: why]', '[INSERT metric]', 'XXX', '[Company name]', '{{company}}', '[confirm]', '[YOUR REASON: why this firm]', '[your name]', '[ Your degree ]']) {
    const draft = clean();
    draft.answers[2].text = `I have the right to work in the UK. ${token}`;
    assert.deepEqual(codes(checkDraft({ application: APP, draft })), ['rtw:placeholder_left'], token);
  }
  const letter = { ...clean(), coverLetter: `Dear Hiring Manager,\n\n${MOTIVATION_GOOD} ${TEAM_GOOD} [INSERT closing]` };
  assert.ok(codes(checkDraft({ application: APP, draft: letter })).includes('coverLetter:placeholder_left'));
  // W7's iteration-4 run left "[YOUR REASON: …]" in a draft for the student to fill in.
  const yours = { ...clean(), coverLetter: `Dear Hiring Manager,\n\n${MOTIVATION_GOOD} [YOUR REASON: what draws you to this team] ${TEAM_GOOD}` };
  assert.deepEqual(checkDraft({ application: APP, draft: yours }).filter(check => check.code === 'placeholder_left').map(check => [check.target, check.detail]),
    [['coverLetter', 'Contains a placeholder ([YOUR). Replace it with real content before sending.']]);
  const fine = clean();
  fine.answers[2].text = 'I have the right to work in the UK [settled status] and hold a full UK passport (XX-free).';
  assert.deepEqual(checkDraft({ application: APP, draft: fine }), []);
});

test('behavioural answers without evidence are must-fix; motivation without research is improve', () => {
  const draft = clean();
  draft.answers[0].researchIds = [];
  draft.answers[1].evidenceIds = [];
  const checks = checkDraft({ application: APP, draft });
  assert.deepEqual(codes(checks), ['why:motivation_without_research', 'team:behavioral_without_evidence']);
  assert.equal(checks[0].severity, 'improve');
  assert.equal(checks[1].severity, 'must_fix');
});

test('under_length uses 60% of words or 50% of characters, and skips factual questions', () => {
  const app = { company: 'Acme', questions: [
    { id: 'w', text: 'Tell us about yourself.', maxWords: 100 },
    { id: 'c', text: 'Tell us about yourself.', maxChars: 1000 },
    { id: 'f', text: 'What is your right to work status?', maxWords: 300 },
    { id: 'ok', text: 'Tell us about yourself.', maxWords: 100 },
    { id: 'opt', text: "Anything else you'd like us to know?", maxWords: 300 },
  ] };
  const answers = [
    { questionId: 'w', text: words(59) }, { questionId: 'c', text: 'I '.repeat(240).trim() },
    { questionId: 'f', text: 'I hold indefinite leave to remain.' }, { questionId: 'ok', text: words(60) },
    { questionId: 'opt', text: 'No, thank you.' },
  ];
  assert.deepEqual(codes(checkDraft({ application: app, draft: { answers } })), ['w:under_length', 'c:under_length']);
});

test('company_not_named accepts common name forms', () => {
  const ask = (company, text) => codes(checkDraft({ application: { company, questions: [{ id: 'q', text: 'Why us?' }] }, draft: { answers: [{ questionId: 'q', text, evidenceIds: ['F1'], researchIds: ['r'] }] } }));
  assert.deepEqual(ask('Acme Software Ltd', 'I want to join Acme Software because of its graduate scheme.'), []);
  assert.deepEqual(ask('Acme Software Ltd', 'I want to join Acme because of its graduate scheme.'), []);
  assert.deepEqual(ask('J.P. Morgan', 'I admire JPMorgan for its research.'), []);
  assert.deepEqual(ask('JPMorgan Chase & Co.', 'I admire JPMorgan Chase for its research.'), []);
  assert.deepEqual(ask('Boston Consulting Group', 'BCG’s case teams appeal to me.'), []);
  assert.deepEqual(ask('Goldman Sachs', 'I admire Goldman’s culture.'), []);
  assert.deepEqual(ask('Bank of England', 'I want to work at a central bank.'), ['q:company_not_named']);
  assert.deepEqual(ask('Acme Software Ltd', 'I want to join your firm because of its graduate scheme.'), ['q:company_not_named']);
  assert.deepEqual(ask('Arm', 'I broke my arm once.'), [], 'permissive: a possible mention never fires');
  assert.deepEqual(codes(checkDraft({ application: { company: '', questions: [{ id: 'q', text: 'Why us?' }] }, draft: { answers: [{ questionId: 'q', text: 'I like you.', evidenceIds: ['F1'], researchIds: ['r'] }] } })), []);
});

test('company_not_named matches on word boundaries and stays linear on pathological input (review L6)', () => {
  const ask = (company, text) => codes(checkDraft({ application: { company, questions: [{ id: 'q', text: 'Why us?' }] }, draft: { answers: [{ questionId: 'q', text, evidenceIds: ['F1'], researchIds: ['r'] }] } }));
  assert.deepEqual(ask('Acme', 'Acmeville is near me.'), ['q:company_not_named'], 'no match inside a longer word');
  assert.deepEqual(ask('Acme', 'I like Nacme.'), ['q:company_not_named']);
  assert.deepEqual(ask('Acme', '"Acme", I said.'), []);
  assert.deepEqual(ask('Acme', 'I like acme_tools.'), ['q:company_not_named'], 'underscore is a word character');
  assert.deepEqual(ask('A&O Shearman', 'I admire A & O Shearman.'), []);
  assert.deepEqual(ask('İş Bank', 'I admire İş Bank.'), []);
  assert.deepEqual(ask('J.P. Morgan', 'I admire J. P. Morgan, J/P not so much.'), []);
  assert.deepEqual(ask('J.P. Morgan', 'I admire J/P/Morgan.'), ['q:company_not_named'], 'only spaces, dots, hyphens, ampersands and apostrophes join letters');
  const long = `Global ${'Very Long Name '.repeat(12)}Holdings`;
  assert.deepEqual(ask(long, `I want to join ${long} because of its scheme.`), [], 'names over 100 characters still match in full');

  // The reviewer's case (a 1,000-character name, 100,000 characters of text) took 23.7 s: a
  // quadratic name regex and a quadratic email mask. Now it is linear (usually 15-25 ms).
  const pathological = size => checkDraft({ application: { company: 'A'.repeat(1000), questions: [{ id: 'q', text: 'Why us?' }] }, draft: { answers: [{ questionId: 'q', text: 'a'.repeat(size), researchIds: ['r'] }] } });
  assert.ok(pathological(100000).some(check => check.code === 'company_not_named'), 'a 100-character prefix of the name is not the whole word');
  assert.equal(scalingProblem(pathological, 25000, { label: 'long name, one long word' }), null);
  const emails = size => checkDraft({ application: { company: 'Northwind', questions: [{ id: 'q', text: 'Why us?' }] }, draft: { answers: [{ questionId: 'q', text: 'contact@'.repeat(size / 8), researchIds: ['r'] }] } });
  assert.equal(scalingProblem(emails, 25000, { label: 'email masking' }), null);
});

test('ai_phrase reports each distinct hit with its matched text, case-insensitively on word boundaries', () => {
  const draft = clean();
  draft.answers[1].text = `${TEAM_GOOD} I am PASSIONATE ABOUT delivery and thrive in a fast-paced environment, which is a Testament To my drive. I want to delve deeper. I am passionate about it.`;
  const checks = checkDraft({ application: APP, draft }).filter(check => check.code === 'ai_phrase');
  assert.deepEqual(checks.map(check => check.detail.match(/"([^"]+)"/)[1]), ['PASSIONATE ABOUT', 'thrive in a fast-paced', 'Testament', 'delve'], 'overlapping phrases count once, in text order');
  assert.match(checks[0].detail, /used 2 times/);
  const near = clean();
  near.answers[1].text = `${TEAM_GOOD} The tapestries were delved... no: compassionate aboutness, esteemedly, delvedeeper.`;
  const nearHits = checkDraft({ application: APP, draft: near }).filter(check => check.code === 'ai_phrase').map(check => check.detail);
  assert.equal(nearHits.length, 2, `only real words match: ${nearHits.join(' | ')}`);
});

test('em dashes fire only at three or more in one answer', () => {
  const two = clean(); two.answers[1].text = `${TEAM_GOOD} One — two — done.`;
  const three = clean(); three.answers[1].text = `${TEAM_GOOD} One — two — three — done.`;
  assert.deepEqual(checkDraft({ application: APP, draft: two }), []);
  const hits = checkDraft({ application: APP, draft: three });
  assert.deepEqual(codes(hits), ['team:ai_phrase']);
  assert.match(hits[0].detail, /3 em dashes/);
});

test('AI_PHRASES covers the brief and the skills avoid list, with labels and safe non-global patterns', () => {
  assert.ok(AI_PHRASES.length >= 60, `${AI_PHRASES.length}`);
  const required = [
    'I am writing to express my interest', 'I am excited to apply', 'I am thrilled', 'I have always been fascinated by', 'from a young age', "in today's fast-paced world",
    'I believe I would be a great fit', 'I look forward to the opportunity to contribute', 'industry-leading', 'world-class', 'renowned', 'esteemed', 'prestigious',
    'cutting-edge', 'innovative company', 'fast-paced environment', 'at the forefront', 'unique opportunity', 'passionate about', 'highly motivated', 'team player',
    'results-driven', 'go-getter', 'proven track record', 'delve', 'leverage (verb)', 'harness', 'foster', 'bolster', 'underscore', 'showcase', 'embark on a journey',
    'unwavering', 'resonate with', 'aligns perfectly with my values', 'realm', 'tapestry', 'testament', 'synergy', 'holistic approach', 'multifaceted', 'elevate',
    'stands as / serves as a …', 'plays a pivotal role', ', highlighting my …', 'not only … but also', "it's not just X, it's Y", 'This experience taught me the importance of',
    'three or more em dashes',
  ];
  const labels = AI_PHRASES.map(entry => entry.label);
  for (const label of required) assert.ok(labels.includes(label), label);
  assert.equal(new Set(labels).size, labels.length, 'labels are unique');
  for (const entry of AI_PHRASES) {
    assert.equal(typeof entry.label, 'string');
    assert.ok(entry.label.length <= 60, entry.label);
    assert.ok(!entry.pattern.global && entry.pattern.ignoreCase && entry.pattern.unicode, entry.label);
    assert.ok(Object.isFrozen(entry));
  }
  const samples = {
    'In today’s rapidly evolving world': "in today's fast-paced world", 'In today\'s fast-paced world': "in today's fast-paced world", 'not only fast but also cheap': 'not only … but also',
    'I’ve always been fascinated by markets': 'I have always been fascinated by', 'Cutting edge research': 'cutting-edge', 'synergies across teams': 'synergy',
    'leveraging my experience': 'leverage (verb)', 'I want to leverage data': 'leverage (verb)', 'This stands as a testament to': 'stands as / serves as a …',
    'Music plays a pivotal role in my life': 'plays a pivotal role', 'I led the team, highlighting my commitment to': ', highlighting my …',
    "It's not just a job, it's a calling": "it's not just X, it's Y", 'This experience taught me the importance of listening': 'This experience taught me the importance of',
    'I believe I would be a great fit': 'I believe I would be a great fit', 'I look forward to the opportunity to contribute': 'I look forward to the opportunity to contribute',
    'a world-renowned firm': 'renowned', 'an innovative company': 'innovative company', 'fostering collaboration': 'foster', 'bolstered': 'bolster',
    'harnessing my skills': 'harness', 'this aligns with my values': 'aligns perfectly with my values', 'in the realm of finance': 'realm', 'elevate my game': 'elevate',
  };
  for (const [text, label] of Object.entries(samples)) assert.ok(AI_PHRASES.find(entry => entry.label === label).pattern.test(text), text);
  const plain = [
    'I built a robust parser using dynamic programming, analysed the competitive landscape and passed my driving test. I care about passion projects.',
    'I served as treasurer of the society. The leveraged buyout used high leverage. I volunteered with a foster care charity.',
    'Elevated blood pressure is a vital sign. We read the Old Testament. This highlights a crucial step. The results highlight how robust it is.',
    'Our innovative design won. I played a key role. I was thrilled? No. The team stood firm.',
  ].join(' ');
  assert.deepEqual(AI_PHRASES.filter(entry => !entry.minCount && entry.pattern.test(plain)).map(entry => entry.label), [], 'common words and legitimate senses are not flagged');
});

test('phrases and spellings the student uses in their own writing samples are not flagged', () => {
  const profile = { settings: { spelling: 'en-GB' }, writingSamples: [
    { id: 's1', label: 'Blog', text: 'I am PASSIONATE about rowing — and early mornings — and cold rivers — honestly. I organized a regatta and organized the kit.', createdAt: '2026-12-01T00:00:00.000Z' },
    { id: 's2', label: 'Essay', text: 'My favorite colour is green. My favourite book is long.' },
  ] };
  const draft = clean();
  draft.answers[1].text = `${TEAM_GOOD} I am passionate about rowing — and coding — and teams — really. I organize events, delve into data, and my favorite color is blue.`;
  const checks = checkDraft({ application: APP, draft, profile }).filter(check => ['ai_phrase', 'spelling_variant'].includes(check.code));
  assert.deepEqual(checks.map(check => check.detail.match(/"([^"]+)"/)?.[1]), ['delve', 'favorite', 'color'],
    'own phrases, own em-dash habit and own consistent spellings pass; mixed spellings (favorite/favourite) and new tells still flag');
  const withoutSamples = checkDraft({ application: APP, draft, profile: { settings: { spelling: 'en-GB' } } }).filter(check => ['ai_phrase', 'spelling_variant'].includes(check.code));
  assert.equal(withoutSamples.length, 6);
  assert.ok(Array.isArray(checkDraft({ application: APP, draft, profile: { writingSamples: [null, { text: 5 }, 'x'] } })));
});

test('generic openings are flagged once, after skipping salutations and address lines', () => {
  const letterBody = `${MOTIVATION_GOOD} ${TEAM_GOOD}`;
  for (const opening of ['I am writing to express my interest in the internship.', 'From a young age I have loved building things.',"I'm excited to apply for this role.", 'I would like to apply for the internship.', 'Please accept my application for the role.', 'My name is Sam and I study maths.', 'As a highly motivated student, I want this.']) {
    const draft = { ...clean(), coverLetter: `Sam Example\n12 Example Road\n5 December 2026\n\nDear Hiring Manager,\n\n${opening} ${letterBody}\n\nYours sincerely,\nSam` };
    const checks = checkDraft({ application: APP, draft }).filter(check => check.target === 'coverLetter');
    assert.deepEqual(codes(checks), ['coverLetter:generic_opening'], opening);
  }
  const answerDraft = clean();
  answerDraft.answers[0].text = `I am writing to explain why I want this. ${MOTIVATION_GOOD}`;
  assert.deepEqual(codes(checkDraft({ application: APP, draft: answerDraft })), ['why:generic_opening']);
  const fine = { ...clean(), coverLetter: `Dear Hiring Manager,\n\nIn summer 2025 I rebuilt a charity’s booking system. ${letterBody}` };
  assert.deepEqual(checkDraft({ application: APP, draft: fine }), []);
});

test('cover letter length is checked between 200 and 450 words and must name the company', () => {
  const short = { ...clean(), coverLetter: 'I want to work at Acme. I build things.' };
  assert.deepEqual(codes(checkDraft({ application: APP, draft: short })), ['coverLetter:cover_letter_length']);
  const long = { ...clean(), coverLetter: `Acme ${words(460)}` };
  assert.deepEqual(codes(checkDraft({ application: APP, draft: long })), ['coverLetter:cover_letter_length']);
  const anonymous = { ...clean(), coverLetter: `${MOTIVATION_GOOD.replaceAll('Acme', 'your company')} ${TEAM_GOOD}` };
  assert.deepEqual(codes(checkDraft({ application: APP, draft: anonymous })), ['coverLetter:company_not_named']);
});

test('not_first_person fires only on non-factual answers over 40 words', () => {
  const third = 'The team delivered the project early after the group reorganised its weekly meetings and split the database work between two students who paired on the hardest queries. The department adopted the tool for the next term, and feedback from staff was positive about its reliability and speed overall in practice.';
  const app = { company: 'Acme', questions: [{ id: 'other', text: 'Tell us about yourself.' }, { id: 'fact', text: 'What is your right to work status?' }, { id: 'tech', text: 'Explain the difference between a process and a thread.' }] };
  const run = text => codes(checkDraft({ application: app, draft: { answers: [{ questionId: 'other', text }, { questionId: 'fact', text }, { questionId: 'tech', text }] } }));
  assert.deepEqual(run(third), ['other:not_first_person']);
  assert.deepEqual(run(third.split(' ').slice(0, 40).join(' ')), [], '40 words is not over 40');
  assert.deepEqual(run(third.replace('two students', 'my two classmates')), []);
  assert.deepEqual(run(third.replace('two students', 'two students (including me)')), []);
});

test('repeated_evidence fires when one fact backs more than two answers, matching codes to IDs', () => {
  const app = { company: 'Acme', questions: ['a', 'b', 'c'].map(id => ({ id, text: 'Tell us about yourself.' })) };
  const profile = { memories: [{ id: 'uuid-1', code: 'F7' }] };
  const draft = { answers: [{ questionId: 'a', text: 'I code.', evidenceIds: ['uuid-1'] }, { questionId: 'b', text: 'I test.', evidenceIds: ['F7'] }, { questionId: 'c', text: 'I ship.', evidenceIds: ['uuid-1', 'uuid-1'] }] };
  const checks = checkDraft({ application: app, draft, profile });
  assert.deepEqual(checks, [{ target: 'draft', code: 'repeated_evidence', severity: 'improve', detail: 'Fact F7 is cited in 3 answers (a, b, c). Use a different example in at least one.' }]);
  draft.answers.pop();
  assert.deepEqual(checkDraft({ application: app, draft, profile }).filter(check => check.code === 'repeated_evidence'), []);
});

test('spelling_variant follows the profile setting and leaves proper nouns alone', () => {
  const draft = clean();
  draft.answers[1].text = `${TEAM_GOOD} I organized the backlog, analyzed the logs and changed the color scheme. Organizing it helped. The World Health Organization and Lincoln Center are names; ORGANIZE is a heading.`;
  const gb = checkDraft({ application: APP, draft, profile: { settings: { spelling: 'en-GB' } } }).filter(check => check.code === 'spelling_variant');
  assert.deepEqual(gb.map(check => check.detail.match(/"([^"]+)"[^"]+"([^"]+)"/).slice(1)), [['organized', 'organised'], ['analyzed', 'analysed'], ['color', 'colour'], ['Organizing', 'Organising']]);
  assert.match(gb[0].detail, /^US spelling "organized"; your profile is set to UK English \(en-GB\)/);
  assert.deepEqual(checkDraft({ application: APP, draft, profile: { settings: { spelling: 'auto' } } }).filter(check => check.code === 'spelling_variant'), []);
  assert.deepEqual(checkDraft({ application: APP, draft, profile: {} }).filter(check => check.code === 'spelling_variant'), []);
  const us = clean();
  us.answers[1].text = `${TEAM_GOOD} I organised the programme, practised daily, held a licence and analysed the behaviour.`;
  const usHits = checkDraft({ application: APP, draft: us, profile: { settings: { spelling: 'en-US' } } }).filter(check => check.code === 'spelling_variant');
  assert.deepEqual(usHits.map(check => check.detail.match(/"([^"]+)"/)[1]), ['organised', 'analysed', 'behaviour'], 'ambiguous programme/practised/licence are not flagged');
});

test('spelling and phrase checks ignore URLs and code spans', () => {
  const draft = clean();
  draft.answers[1].text = `${TEAM_GOOD} See https://example.com/color-tools/organize and \`colorize(delve)\`.`;
  assert.deepEqual(checkDraft({ application: APP, draft, profile: { settings: { spelling: 'en-GB' } } }), []);
});

test('SPELLING_PAIRS holds at least 80 unambiguous pairs with inflections', () => {
  assert.ok(SPELLING_PAIRS.length >= 80, `${SPELLING_PAIRS.length}`);
  const gb = new Set(SPELLING_PAIRS.map(pair => pair[0]));
  const us = new Set(SPELLING_PAIRS.map(pair => pair[1]));
  assert.equal(gb.size, SPELLING_PAIRS.length, 'no duplicate British forms');
  for (const [b, a] of SPELLING_PAIRS) {
    assert.match(b, /^[a-z]+$/); assert.match(a, /^[a-z]+$/);
    assert.ok(!us.has(b) && !gb.has(a), `${b}/${a} is ambiguous`);
  }
  for (const pair of [['organise', 'organize'], ['organisation', 'organization'], ['analyse', 'analyze'], ['colour', 'color'], ['behaviour', 'behavior'], ['centre', 'center'], ['travelled', 'traveled'], ['emphasise', 'emphasize']]) {
    assert.ok(SPELLING_PAIRS.some(([b, a]) => b === pair[0] && a === pair[1]), pair.join('/'));
  }
  for (const word of ['programme', 'program', 'licence', 'license', 'practise', 'practice', 'analyses', 'emphasis', 'advertise', 'cancelled']) {
    assert.ok(!gb.has(word) && !us.has(word), `${word} must not be listed`);
  }
});

test('checkDraft accepts every documented input shape without crashing', () => {
  const shapes = [
    undefined, {}, { application: null, draft: null, profile: null },
    { application: { company: 'Acme' } },
    { application: { questions: 'nope' }, draft: { answers: 'nope', coverLetter: 7 } },
    { application: { company: 'Acme', questions: [null, 3, { id: 'q', text: null, maxWords: '100', maxChars: -5 }] }, draft: { answers: [null, { questionId: 'q', text: 42, evidenceIds: 'x', researchIds: null }] } },
    { application: { company: 'Acme', role: 'Intern', questions: [{ id: 'q', text: 'Why us?' }], research: { companyFacts: [] } }, draft: { answers: [{ questionId: 'q', text: 'I like Acme.' }] }, profile: { settings: { spelling: 'en-GB' } } },
    { application: APP, draft: { coverLetter: 'Short letter.' }, profile: { settings: null } },
  ];
  for (const shape of shapes) assert.ok(Array.isArray(checkDraft(shape)));
  assert.deepEqual(codes(checkDraft({ application: APP })), ['why:missing_question', 'team:missing_question', 'rtw:missing_question']);
  const numeric = checkDraft({ application: { company: 'Acme', questions: [{ id: 3, text: 'What is your nationality?' }] }, draft: { answers: [{ questionId: 3, text: 'British.' }] } });
  assert.deepEqual(numeric, []);
});

test('phrasesInSamples lists the AI_PHRASES labels the student writes themselves, and checkDraft exempts exactly those', () => {
  const profile = { settings: { spelling: 'auto' }, writingSamples: [
    { text: 'I am passionate about rowing. See https://example.com/team-player for the club page.' },
    { text: 'Two dashes — here — only.' },
    { text: 'Three — dashes — in — one sample.' },
  ] };
  // The URL is masked, so "team player" inside it does not count; em dashes count only at 3+ in one sample.
  assert.deepEqual(phrasesInSamples(profile), ['passionate about', 'three or more em dashes']);
  assert.deepEqual(phrasesInSamples({ writingSamples: [{ text: 'Two — dashes — only.' }, { text: 'One — more.' }] }), []);
  for (const odd of [undefined, null, {}, { writingSamples: [null, { text: 5 }, 'x'] }]) assert.deepEqual(phrasesInSamples(odd), []);

  const draft = clean();
  draft.answers[1].text = `${TEAM_GOOD} I am passionate about rowing — and coding — and teams — really, and I am a team player.`;
  const flagged = checkDraft({ application: APP, draft, profile }).filter(check => check.code === 'ai_phrase').map(check => check.detail);
  assert.equal(flagged.length, 1, flagged.join('\n'));
  assert.match(flagged[0], /"team player"/);
  const allowed = new Set(phrasesInSamples(profile));
  assert.ok(AI_PHRASES.filter(entry => allowed.has(entry.label)).every(entry => !flagged.some(detail => detail.includes(entry.label))));
});

// --- Final-round checks from the end-to-end evals (docs/evaluation.md §5, risks 1 and 4) ----------

const MOTIVATION_WITHOUT_FACT = 'Nothing cited says why the student wants this. Ask them for their reasons (a sentence in their own words is enough), or cite a motivation or interest fact. Never write reasons for them.';

test('motivation_without_fact: motivation answers and the cover letter must cite a motivation or interest fact', () => {
  const profile = { memories: [
    { id: 'm-mot', code: 'F1', category: 'motivation' }, { id: 'm-int', code: 'F2', category: 'Interests' },
    { id: 'm-dir', code: 'F3', category: 'Career direction' }, { id: 'm-exp', code: 'F4', category: 'experience' },
    { id: 'm-mots', code: 'F5', category: 'MOTIVATIONS' }, { id: 'm-int1', code: 'F6', category: 'interest' }, { id: 'm-x', code: 'F7' },
  ] };
  const app = { company: 'Acme', questions: [
    { id: 'why', text: 'Why do you want to join Acme?' }, { id: 'team', text: 'Tell us about a time you worked in a team.' }, { id: 'about', text: 'Tell us about yourself.' },
  ] };
  const run = (whyIds, { letterIds, letter = '', withProfile = true } = {}) => checkDraft({ application: app, profile: withProfile ? profile : undefined, draft: {
    coverLetter: letter, ...(letterIds ? { evidenceIds: letterIds } : {}),
    answers: [
      { questionId: 'why', text: 'I want to join Acme because I build tools for small charities.', evidenceIds: whyIds, researchIds: ['r1'] },
      { questionId: 'team', text: 'I led a four-person project.', evidenceIds: ['F4'] },
      { questionId: 'about', text: 'I study maths at Leeds.', evidenceIds: [] },
    ],
  } }).filter(check => check.code === 'motivation_without_fact');

  const flagged = run([]);
  assert.deepEqual(flagged, [{ target: 'why', code: 'motivation_without_fact', severity: 'improve', detail: MOTIVATION_WITHOUT_FACT }], 'nothing cited; non-motivation questions are never flagged');
  for (const ids of [['F4'], ['F7'], ['F99'], ['m-exp']]) assert.equal(run(ids).length, 1, `only non-motivation facts cited: ${ids}`);
  for (const ids of [['F1'], ['m-int'], ['F3'], ['F5'], ['F4', 'F6'], ['m-mot', 'F4']]) assert.deepEqual(run(ids), [], `a motivation or interest fact is cited: ${ids}`);

  const letter = `Dear Hiring Manager,\n\nI want to join Acme. ${'I build tools for charities and measure what they change. '.repeat(25)}`;
  assert.deepEqual(run(['F1'], { letter }).map(check => check.target), ['coverLetter'], 'the cover letter uses the draft-level evidenceIds');
  assert.deepEqual(run(['F1'], { letter, letterIds: ['F4', 'F1'] }), []);
  assert.deepEqual(run(['F1'], { letter, letterIds: ['F4'] }).map(check => check.target), ['coverLetter']);
  assert.deepEqual(run(['F1'], { letter: '   ', letterIds: [] }), [], 'no cover letter, no check');
  assert.deepEqual(run(['F4'], { withProfile: false }), [], 'cited facts that cannot be looked up (no memories) are not judged');
  assert.equal(run([], { withProfile: false }).length, 1, 'nothing cited is flagged even without memories');

  const order = checkDraft({ application: app, profile, draft: { answers: [{ questionId: 'why', text: 'I want to join Acme because I like it.', evidenceIds: [] }] } }).filter(check => check.target === 'why').map(check => check.code);
  assert.deepEqual(order, ['motivation_without_research', 'motivation_without_fact']);
});

test('motivation_without_fact: a first-person reason in a fact counts whatever its category', () => {
  const app = { company: 'Lloyds', questions: [{ id: 'why', text: 'Why do you want to join Lloyds?' }] };
  const letter = `Dear Hiring Manager,\n\nI want to join Lloyds. ${'I build models for clients and measure what they change. '.repeat(25)}`;
  const run = (content, category = 'experience') => checkDraft({ application: app, profile: { memories: [{ id: 'm1', code: 'F1', category, content }] }, draft: {
    coverLetter: letter, evidenceIds: ['F1'], answers: [{ questionId: 'why', text: 'I want to join Lloyds to advise companies.', evidenceIds: ['F1'], researchIds: ['r1'] }],
  } }).filter(check => check.code === 'motivation_without_fact').map(check => check.target);

  const persona = "A commercial banking session at a Lloyds insight day made me realise I'm more interested in advising companies on financing than in trading.";
  assert.deepEqual(run(persona), [], 'the persona\'s "why banking" experience fact counts for the answer and the letter');
  assert.deepEqual(run('Fixed about 30 front-end bugs'), ['why', 'coverLetter'], 'a plain experience fact still flags');

  const reasons = [
    'The placement made me want to work in energy.', 'Tutoring made me decide to train as a teacher.', `I${String.fromCharCode(0x2019)}m interested in climate finance.`,
    'I am drawn to small product teams.', "I'm keen to learn how lenders price risk.", "I've always been fascinated by markets.", 'I became interested in tax after my placement.',
    'I want to advise companies.', 'I hope to qualify as an actuary.', 'I aim to work abroad.', 'I plan to specialise in M&A.', "I've always wanted to build products.", "I'd like to work in healthcare.",
    'I enjoyed the modelling more than the sales calls.', 'I love explaining maths, which is why I want to teach.', 'My goal is to become a chartered accountant.',
    'My long-term ambition is to run a lab.', 'What excites me about software is shipping things people use.', 'What drew me to law was the drafting.',
  ];
  for (const content of reasons) assert.deepEqual(run(content), [], content);

  const notReasons = [
    "I'm not interested in trading.", 'She is interested in finance.', 'The team made me captain.', 'Interested parties met in May.', 'I planned the trip to the London Stock Exchange.',
    'I wanted to cut the bug count, so I wrote tests.', 'My aims were met.', 'What interests the client is cost.', 'Lovelace wrote the first program.', '',
    // A cue with nothing about work near it (review L18): liking something is not a reason to join an employer.
    'I love explaining maths.', 'What excites me is shipping things people use.', 'I want to join the climbing club. It runs a careers fair too.',
  ];
  for (const content of notReasons) assert.deepEqual(run(content), ['why', 'coverLetter'], content);
  assert.deepEqual(run(undefined, 'Interests'), [], 'the category alone still counts');
  assert.deepEqual(run('I like it.', 'motivation'), [], 'a motivation fact counts with or without a cue');
  assert.deepEqual(run(42), ['why', 'coverLetter'], 'non-text content is ignored');
});

test('motivation_without_fact: every row of the review L18 table comes out right', () => {
  const app = { company: 'Northwind', questions: [{ id: 'why', text: 'Why do you want to join Northwind?' }] };
  const counts = content => !checkDraft({ application: app, profile: { memories: [{ id: 'm1', code: 'F1', category: 'experience', content }] }, draft: {
    answers: [{ questionId: 'why', text: 'I want to join Northwind.', evidenceIds: ['F1'], researchIds: ['r1'] }],
  } }).some(check => check.code === 'motivation_without_fact');
  const rows = [
    // [cited experience fact, counts as a reason]
    ['As treasurer I aim to keep the society budget under £500 each term.', false],
    ['I enjoyed the free pizza at the 2024 hackathon.', false],
    ['The night shifts made me want to quit the warehouse job.', false],
    ['I want to note that the society grew 40% while I was president.', false],
    ['Public-sector work matters to me because my mum relies on council services.', true],
    ['I have wanted to work in law since I sat in on a tribunal at 15.', true],
    ['My reason for applying to consulting is the variety of clients.', true],
  ];
  for (const [content, expected] of rows) assert.equal(counts(content), expected, content);
  // The cue and the work word must share a sentence.
  assert.equal(counts('I enjoyed the free pizza. Work was busy.'), false);
  assert.equal(counts('Banking interests me. I love the pace of trading floors.'), true);
});

test('motivation_without_fact: reading fact content stays linear', () => {
  const app = { company: 'Northwind', questions: Array.from({ length: 20 }, (_, i) => ({ id: `q${i}`, text: 'Why do you want to join Northwind?' })) };
  const draft = { coverLetter: 'I want to join Northwind.', evidenceIds: ['F1'], answers: app.questions.map(q => ({ questionId: q.id, text: 'I want to join Northwind.', evidenceIds: ['F1'], researchIds: ['r'] })) };
  const profile = content => ({ memories: [{ id: 'm1', code: 'F1', category: 'experience', content }] });
  const filler = ["I have always been really ", 'made me ', "I'm I've I'd ", 'what my long term ', 'Fixed about 30 front-end bugs with the team. '];
  // Each filler fact is cited by 20 answers and the letter; at 4n they are 6,400 to 36,000
  // characters (the store caps a fact at 100,000).
  const facts = new Map();
  const factsOf = n => { if (!facts.has(n)) facts.set(n, filler.map(text => profile(text.repeat(n)))); return facts.get(n); };
  const runAll = n => { for (const p of factsOf(n)) checkDraft({ application: app, draft, profile: p }); };
  assert.equal(scalingProblem(runAll, 200, { label: 'long fact content' }), null);
  const flagged = checkDraft({ application: app, draft, profile: profile(filler.join('').repeat(500)) }).filter(check => check.code === 'motivation_without_fact');
  assert.equal(flagged.length, 21, 'no cue in any of the filler');
});

test('relative_date: one check per target naming each distinct relative time phrase', () => {
  const app = { company: 'Acme', questions: [{ id: 'about', text: 'Tell us about yourself.' }, { id: 'rtw', text: 'When can you start?' }] };
  const run = (text, letter = '') => checkDraft({ application: app, draft: { coverLetter: letter, evidenceIds: ['F1'], answers: [{ questionId: 'about', text }, { questionId: 'rtw', text: 'I can start in June 2026.' }] } }).filter(check => check.code === 'relative_date');

  assert.deepEqual(run('I volunteered at a food bank last summer.'), [{ target: 'about', code: 'relative_date', severity: 'improve', detail: "'last summer' goes stale and a recruiter can't place it. Use the date from the fact (e.g. 'in summer 2025')." }]);
  const many = run('Last summer I joined a lab. I recently led a study, and last summer I also tutored. This year I chair the society; two years ago I started coding.');
  assert.equal(many.length, 1, 'one check per target');
  assert.equal(many[0].detail, "'Last summer', 'recently', 'This year' and 'two years ago' go stale and a recruiter can't place them. Use the dates from the facts (e.g. 'in summer 2025').");

  const flagged = ['last summer', 'this winter', 'next spring', 'last autumn', 'this fall', 'next year', 'last term', 'this semester', 'next month', 'recently', 'a few weeks ago', 'two months ago', 'three years ago', 'a couple of months ago', 'a year ago', '6 months ago', 'LAST  YEAR'];
  for (const phrase of flagged) assert.equal(run(`I did it ${phrase} with friends.`).length, 1, phrase);

  const plain = [
    'I am currently in my final year.', 'In my last year at school I captained the team.', 'The last term of the series converges.', 'This term refers to the yield curve.',
    'This fall in prices hurt margins.', 'In summer 2025 I interned at Example Bank.', 'Lastly, thisyear is not a word.', 'See https://example.com/last-summer and `last year` in code.',
    'I am recent graduate material.', 'Over the summer of 2024 I learned SQL.',
  ];
  for (const text of plain) assert.deepEqual(run(text), [], text);

  const letter = `Dear Hiring Manager,\n\nI want to join Acme. Next year I graduate. ${'I build tools for charities and measure what they change. '.repeat(25)}`;
  assert.deepEqual(run('Nothing relative here.', letter).map(check => [check.target, check.detail.split(' goes')[0]]), [['coverLetter', "'Next year'"]]);

  const sampled = checkDraft({ application: app, profile: { writingSamples: [{ text: 'Last summer I hiked.' }] }, draft: { answers: [{ questionId: 'about', text: 'Last summer I hiked the Pennine Way.' }] } });
  assert.ok(sampled.some(check => check.code === 'relative_date'), 'staleness is not a matter of voice: writing samples do not exempt it');
});

test('relative_date: the programme applied for and employer news are not the student\'s dated events (review L18)', () => {
  const app = { company: 'Northwind', questions: [{ id: 'about', text: 'Tell us about yourself.' }] };
  const phrases = text => checkDraft({ application: app, draft: { answers: [{ questionId: 'about', text }] } }).filter(check => check.code === 'relative_date').map(check => check.detail.split(/' go(?:es)? stale/u)[0]);
  // The review's rows.
  assert.deepEqual(phrases("I am applying for this summer's internship."), []);
  assert.deepEqual(phrases('Northwind recently opened a Leeds office.'), [], 'employer news, dated by the research it came from');
  assert.deepEqual(phrases('In my last year at school I captained the team.'), []);
  // Programme nouns after "this/next …'s", with up to two words between.
  for (const text of ["I want to join next year's graduate scheme.", "I'd love a place on this year's summer analyst programme.", "I hope to be in next year's intake.", "I'm applying to this year's cohort."]) assert.deepEqual(phrases(text), [], text);
  // Only first-person clauses count: the student's own events are still flagged.
  assert.deepEqual(phrases('Last summer I interned at Example Bank.'), ["'Last summer"]);
  assert.deepEqual(phrases('Last summer, our team won the hackathon.'), ["'Last summer"], 'a group the student was in');
  assert.deepEqual(phrases("I did last year's internship at Northwind."), ["'last year"], "last year's: an event in the past");
  assert.deepEqual(phrases('Northwind recently opened a Leeds office, and last summer I visited it.'), ["'last summer"], 'clauses split at a comma and conjunction');
  assert.deepEqual(phrases('Northwind recently opened a Leeds office. Last summer I visited it.'), ["'Last summer"]);
  assert.deepEqual(phrases('The US recently changed its visa rules.'), [], '"US" is not "us"');
});

test('the new codes are improve checks that checkDraft produces', () => {
  for (const code of ['motivation_without_fact', 'relative_date']) assert.ok(DRAFT_CHECK_CODES.includes(code), code);
  assert.ok(!DRAFT_CHECK_CODES.includes('carried_over'));
});

test('research citation codes are registered for the store but never produced by checkDraft (review M9)', () => {
  // The store computes these from each claim's verification; checkDraft only knows their severity.
  for (const code of ['research_not_found', 'research_withdrawn', 'research_unverified']) assert.ok(!DRAFT_CHECK_CODES.includes(code), code);
  const app = { company: 'Acme', questions: [{ id: 'why', text: 'Why Acme?' }], research: { companyFacts: [{ id: 'c1', text: 'Acme builds tools.', sourceUrls: ['https://example.com/'], verification: { status: 'not_found' } }] } };
  const checks = checkDraft({ application: app, draft: { coverLetterResearchIds: ['c1', 'gone'], answers: [{ questionId: 'why', text: 'I want to join Acme.', researchIds: ['c1', 'gone'] }] } });
  assert.deepEqual(checks.filter(check => check.code.startsWith('research_')), []);
});

test('a realistic full draft stays fast and linear with the new checks', () => {
  const app = { company: 'Northwind Analytics Ltd', questions: Array.from({ length: 20 }, (_, i) => ({ id: `q${i}`, text: i % 2 ? 'Why do you want to join Northwind?' : 'Tell us about a time you solved a problem.', maxWords: 400 })) };
  const sentence = 'Last summer I recently organized a data project at Northwind with three classmates, and it went well. ';
  const draft = n => ({ coverLetter: sentence.repeat(n), evidenceIds: ['F1'], answers: app.questions.map(q => ({ questionId: q.id, text: sentence.repeat(n), evidenceIds: ['F1'], researchIds: ['r'] })) });
  const profile = { settings: { spelling: 'en-GB' }, memories: [{ id: 'm1', code: 'F1', category: 'experience', content: 'Fixed about 30 front-end bugs in a team of four. '.repeat(20) }] };
  // n = 17: 20 answers of about 300 words plus a cover letter (usually about 12 ms); 4n is four
  // times the text. Drafts are built outside the timing.
  const drafts = new Map();
  const draftOf = n => { if (!drafts.has(n)) drafts.set(n, draft(n)); return drafts.get(n); };
  assert.equal(scalingProblem(n => checkDraft({ application: app, draft: draftOf(n), profile }), 17, { label: 'realistic draft' }), null);
  const checks = checkDraft({ application: app, draft: draft(17), profile });
  assert.equal(checks.filter(check => check.code === 'relative_date').length, 21, 'one per answer and one for the letter');
  assert.equal(checks.filter(check => check.code === 'motivation_without_fact').length, 11, 'ten motivation answers and the letter cite only an experience fact');
});

// Guard against super-linear regexes (W6 saw 40,000 characters without spaces take 2.4 s
// on a checks.mjs from before the anchored email mask). Every class below runs through the
// whole of checkDraft, as in W6's case of a long answer plus a cover letter: the text fills the
// motivation answer, the letter and a writing sample, and is the cited fact's content, so
// spelling, AI phrases, openings, first person, the company name, relative dates and the
// motivation cue all read it. The other answers stay short.
test('checkDraft stays fast and about linear on 50,000-character inputs of every kind', () => {
  const C = code => String.fromCodePoint(code);
  let seed = 20261205;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const randomOf = (alphabet, n) => { const chars = [...alphabet]; let out = ''; while (out.length < n) out += chars[Math.floor(random() * chars.length)]; return out.slice(0, n); };
  const repeat = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
  const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
  const PUNCT = '!"#$%&\'()*+,-./:;<=>?@[\]^_`{|}~' + C(0x2014) + C(0x2019) + C(0x201C);
  const EMOJI = Array.from({ length: 64 }, (_, i) => C(0x1F600 + i)).join('');
  const CJK = Array.from({ length: 200 }, (_, i) => C(0x4E00 + i * 37)).join('');
  const classes = {
    'one long letter token': n => repeat('x', n), 'random letters, no spaces': n => randomOf(LETTERS, n),
    alphanumerics: n => randomOf(`${LETTERS}${LETTERS.toUpperCase()}0123456789`, n), digits: n => randomOf('0123456789', n),
    'mixed punctuation': n => randomOf(PUNCT, n), 'one punctuation run': n => repeat('.', n), 'letters and punctuation': n => randomOf(`ab.-_@/:'${C(0x2014)}`, n),
    emoji: n => randomOf(EMOJI, n), CJK: n => randomOf(CJK, n), 'combining marks': n => repeat(`e${C(0x301)}`, n),
    'list words, no spaces': n => repeat('delvetapestrycolourorganiseleveragepassionatenorthwind', n),
    'list words with spaces': n => repeat('delve tapestry colour organise leverage passionate Northwind last summer made me ', n),
    'URL-like': n => `https://example.com/${repeat('a/', n - 20)}`, 'query-string-like': n => `http://x.co/?${repeat('a=1&', n - 13)}`,
    'email-like': n => repeat('a.b@c.', n), 'dotted token before @': n => `${repeat('a.', n - 6)}@b.co`,
    'base64-like': n => randomOf(`${LETTERS}${LETTERS.toUpperCase()}0123456789+/=`, n), 'code spans': n => repeat('`a', n), 'placeholders': n => repeat('[{X', n),
    'whitespace runs': n => `a${repeat(' ', n / 2)}${repeat(C(0xA0), n / 2)}b`, 'company initials': n => repeat('N.A.', n), 'em dashes': n => repeat(C(0x2014), n),
  };
  const app = { company: 'Northwind Analytics Ltd', role: 'Analyst', questions: [
    { id: 'why', text: 'Why do you want to join Northwind?', maxWords: 300 }, { id: 'team', text: 'Tell us about a time you worked in a team.', maxChars: 2000 },
    { id: 'about', text: 'Tell us about yourself.' }, { id: 'tech', text: 'Explain the difference between a process and a thread.' },
  ] };
  const inputs = text => ({
    draft: { coverLetter: text, evidenceIds: ['F1'], answers: app.questions.map((q, i) => ({ questionId: q.id, text: i === 0 ? text : 'I built a small tool with two classmates.', evidenceIds: ['F1'], researchIds: ['r1'] })) },
    profile: { settings: { spelling: 'en-GB' }, writingSamples: [{ text }], memories: [{ id: 'm1', code: 'F1', category: 'experience', content: text }] },
  });
  const check = ({ draft, profile }) => checkDraft({ application: app, draft, profile });
  // One warm-up that reaches every regex; each class then compares 12,500 with 50,000
  // characters (usually 20-140 ms at 50,000). Inputs are built outside the timing.
  check(inputs(Object.values(classes).map(make => make(500)).join(' ')));
  const slow = [];
  for (const [name, make] of Object.entries(classes)) {
    const built = new Map([[12500, inputs(make(12500))], [50000, inputs(make(50000))]]);
    const problem = scalingProblem(size => check(built.get(size)), 12500, { label: name, warmUp: false });
    if (problem) slow.push(problem);
  }
  assert.deepEqual(slow, [], 'each class grows about linearly from 12,500 to 50,000 characters and stays under 2 s');
});
