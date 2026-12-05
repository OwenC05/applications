import test from 'node:test';
import assert from 'node:assert/strict';
import { exportApplication, exportFileName } from '../src/export.mjs';

const WHY = 'I want to join Acme because its payments team publishes design reviews, and I learned to write clear proposals while leading my hackathon team.';
const TEAM = 'In my second year I set up a shared task board for a four-person timetable project, and we delivered a week early.';

function fullApplication() {
  return {
    company: 'Acme', role: 'Software Intern', deadline: '2026-12-20', url: 'https://jobs.example.com/acme/123', location: 'London',
    questions: [
      { id: 'why', text: 'Why Acme?', maxWords: 100, maxChars: null },
      { id: 'team', text: 'Tell us about a time you worked in a team.', maxWords: null, maxChars: 1500 },
    ],
    research: {
      mode: 'host', status: 'researched', retrievedAt: '2026-12-01T09:30:00.000Z',
      sources: [{ url: 'https://www.example.com/about', title: 'About Acme' }],
      companyFacts: [{ id: 'fact-1', text: 'Acme builds payments software.', sourceUrls: ['https://www.example.com/about', 'https://www.example.com/news'] }],
      requirements: [], hiringPriorities: [],
    },
    draft: {
      id: 'd1', stale: false, coverLetter: 'Dear Hiring Manager,\n\nI build payment tools.\n\nYours sincerely,\nSam',
      answers: [{ questionId: 'why', text: WHY, evidenceIds: ['m1'], researchIds: ['fact-1'] }, { questionId: 'team', text: TEAM, evidenceIds: ['m2'], researchIds: [] }],
      missingFacts: ['Your predicted degree grade.'],
    },
  };
}

test('markdown export has header, cover letter, counted answers, open items and sources', () => {
  const output = exportApplication({ profile: {}, application: fullApplication(), format: 'markdown' });
  assert.equal(output, `# Acme — Software Intern

- **Deadline:** 2026-12-20
- **Job posting:** <https://jobs.example.com/acme/123>

## Cover letter

Dear Hiring Manager,

I build payment tools.

Yours sincerely,
Sam

## Questions

### 1. Why Acme?

_24 / 100 words · 143 characters_

${WHY}

### 2. Tell us about a time you worked in a team.

_22 words · 114 / 1,500 characters_

${TEAM}

## Open items

- Missing fact: Your predicted degree grade.

## Research sources

Researched 2026-12-01.

- [About Acme](<https://www.example.com/about>)
- <https://www.example.com/news>
`);
});

test('plain-text export has the same parts, unwrapped', () => {
  const app = fullApplication();
  app.draft.answers[1].text = `${TEAM} ${'Long sentence without any line breaks at all. '.repeat(20).trim()}`;
  const output = exportApplication({ application: app, format: 'text' });
  assert.equal(output.split('\n').slice(0, 14).join('\n'), `Acme — Software Intern
Deadline: 2026-12-20
Job posting: https://jobs.example.com/acme/123


COVER LETTER
============

Dear Hiring Manager,

I build payment tools.

Yours sincerely,
Sam`);
  assert.ok(output.includes('\n1. Why Acme?\n(24 / 100 words · 143 characters)\n\n'));
  assert.ok(output.includes(`\n${app.draft.answers[1].text}\n`), 'a long answer stays on one line');
  assert.ok(output.includes('\nOPEN ITEMS\n==========\n\n- Missing fact: Your predicted degree grade.\n'));
  assert.ok(output.includes('\nRESEARCH SOURCES\n================\n\nResearched 2026-12-01.\n- About Acme: https://www.example.com/about\n- https://www.example.com/news\n'));
  assert.doesNotMatch(output, /[*_#<>]{2}|\*\*/u, 'no Markdown syntax in plain text');
});

test('missing optional fields drop their sections', () => {
  const app = { company: 'Acme', role: 'Analyst', questions: [{ id: 'q', text: 'Why Acme?', maxWords: 150 }], research: null, draft: null };
  const md = exportApplication({ application: app });
  assert.equal(md, '# Acme — Analyst\n\n## Questions\n\n### 1. Why Acme?\n\n_0 / 150 words · 0 characters_\n\n_No answer yet._\n\n## Open items\n\n- No draft yet.\n');
  const text = exportApplication({ application: { role: 'Analyst' }, format: 'text' });
  assert.equal(text, 'Analyst\n\n\nOPEN ITEMS\n==========\n\n- No draft yet.\n');
  assert.equal(exportApplication({ application: undefined }), '# Application\n\n## Open items\n\n- No draft yet.\n');
  const noLetter = fullApplication();
  noLetter.draft.coverLetter = '   ';
  noLetter.draft.missingFacts = [];
  noLetter.research = { sources: [], companyFacts: [] };
  const output = exportApplication({ application: noLetter });
  for (const section of ['## Cover letter', '## Open items', '## Research sources']) assert.ok(!output.includes(section), section);
});

test('open items list must-fix checks by question, plus stale drafts, but not improvements', () => {
  const app = fullApplication();
  app.draft.stale = true;
  app.draft.missingFacts = [];
  app.draft.answers[0].text = `${WHY} [CONFIRM grade] ${'more words '.repeat(50)}`;
  app.draft.answers[1].evidenceIds = [];
  const output = exportApplication({ application: app, profile: { settings: { spelling: 'en-GB' } } });
  const open = output.split('## Open items\n\n')[1].split('\n\n## ')[0].trim().split('\n');
  assert.deepEqual(open.map(line => line.replace(/:.*$/u, '')), ['- This draft is out of date', '- Question 1', '- Question 1', '- Question 2']);
  assert.match(open[1], /words; the limit is 100/u);
  assert.match(open[2], /placeholder/u);
  assert.match(open[3], /real example/u);
  assert.ok(output.includes('_126 / 100 words (over limit) ·'));
});

test('markdown is safe to view without escaping ordinary text', () => {
  const app = fullApplication();
  app.company = 'Acme <img src=x onerror=alert(1)>';
  app.url = 'javascript:alert(1)';
  app.draft.coverLetter = 'I *really* like #payments and 3 < 5 & 7 > 2.\n<script>alert(1)</script>\n[click](javascript:alert(1)) and [ok](https://example.com)\n[ref]: javascript:alert(2)\n<!-- hidden -->';
  app.research.sources = [{ url: 'https://example.com/a', title: 'Results [2026] \\ <b>bold</b>' }, { url: 'javascript:alert(3)', title: 'bad' }, { url: 'ftp://example.com/x', title: 'ftp' }];
  const output = exportApplication({ application: app });
  assert.ok(output.startsWith('# Acme &lt;img src=x onerror=alert(1)> — Software Intern\n'));
  assert.ok(output.includes('- **Job posting:** javascript:alert(1)\n'), 'non-http URLs are plain text, not links');
  assert.ok(output.includes('I *really* like #payments and 3 < 5 & 7 > 2.\n&lt;script>alert(1)&lt;/script>\n[click]\\(javascript:alert(1)) and [ok](https://example.com)\n\\[ref]: javascript:alert(2)\n&lt;!-- hidden -->'));
  assert.ok(output.includes('- [Results \\[2026\\] \\\\ &lt;b>bold&lt;/b>](<https://example.com/a>)'));
  assert.doesNotMatch(output, /alert\(3\)|ftp:/u);
  assert.doesNotMatch(output, /<(script|img|b>|!--)/u);
});

test('unknown formats are rejected with status 400', () => {
  assert.throws(() => exportApplication({ application: fullApplication(), format: 'pdf' }), error => error.status === 400 && /markdown/u.test(error.message));
  assert.throws(() => exportFileName(fullApplication(), 'html'), error => error.status === 400);
});

test('exportFileName builds a safe, dated slug', () => {
  const day = new Date(2026, 11, 5, 12, 0, 0);
  assert.equal(exportFileName({ company: 'Acme', role: 'Software Intern' }, 'markdown', day), 'acme-software-intern-2026-12-05.md');
  assert.equal(exportFileName({ company: 'Acme Software', role: 'Software Engineering Intern' }, 'text', day), 'acme-software-engineering-intern-2026-12-05.txt');
  assert.equal(exportFileName({ company: 'Société Générale', role: 'M&A Analyst (Summer 2027)' }, 'markdown', day), 'societe-generale-m-and-a-analyst-summer-2027-2026-12-05.md');
  assert.equal(exportFileName({ company: '../../etc/passwd', role: 'C:\\Windows\\con' }, 'markdown', day), 'etc-passwd-c-windows-con-2026-12-05.md');
  assert.equal(exportFileName({}, 'markdown', day), 'application-2026-12-05.md');
  assert.equal(exportFileName(null, 'text', day), 'application-2026-12-05.txt');
  assert.equal(exportFileName({ company: '株式会社', role: '🚀' }, 'markdown', day), 'application-2026-12-05.md');
  const long = exportFileName({ company: 'A'.repeat(50), role: 'b '.repeat(100) }, 'markdown', day);
  assert.ok(long.length <= 80 + '-2026-12-05.md'.length);
  assert.match(long, /^[a-z0-9-]+\.md$/u);
  assert.match(exportFileName({ company: 'Acme', role: 'Intern' }), /^acme-intern-\d{4}-\d{2}-\d{2}\.md$/u, 'defaults to markdown and today');
});

test('open items keep the store-added checks and always show an AI-policy ban (review L2)', () => {
  const openItems = output => (output.split('## Open items\n\n')[1] ?? '').split('\n\n## ')[0].trim().split('\n').filter(Boolean);
  const BAN = 'AI policy: This employer says applications must not be written with AI. Use your own words; the assistant can only give feedback.';

  // The reviewer's repro: banned policy, plain-text export.
  const banned = fullApplication();
  banned.aiPolicy = { status: 'banned' };
  banned.draft.missingFacts = [];
  banned.draft.checks = [{ target: 'draft', code: 'ai_policy_banned', severity: 'must_fix', detail: 'This employer says applications must not be written with AI. Use your own words; the assistant can only give feedback.' }];
  assert.ok(exportApplication({ application: banned, format: 'text' }).includes(`\nOPEN ITEMS\n==========\n\n- ${BAN}\n`));
  banned.draft.checks = [];
  assert.deepEqual(openItems(exportApplication({ application: banned })), [`- ${BAN}`], 'the ban shows even when the stored checks lack it');
  assert.deepEqual(openItems(exportApplication({ application: { ...banned, draft: null } })), [`- ${BAN}`, '- No draft yet.']);

  // Store-only checks are kept (any severity, de-duplicated); codes checkDraft produces are recomputed instead.
  const app = fullApplication();
  app.draft.missingFacts = [];
  const carried = { target: 'team', code: 'carried_over', severity: 'improve', detail: 'Carried over unchanged from a draft that was out of date. Check it against the current facts, role and research.' };
  app.draft.checks = [
    carried, { ...carried },
    { target: 'why', code: 'evidence_withdrawn', severity: 'must_fix', detail: 'Cites F3, which you have since withdrawn.' },
    { target: 'draft', code: 'role_changed', severity: 'must_fix', detail: 'The role changed after this draft was written.' },
    { target: 'why', code: 'over_word_limit', severity: 'must_fix', detail: 'Stale: 500 words; the limit is 100.' },
    { target: 'why', code: 'ai_phrase', severity: 'improve', detail: 'Stale improvement.' },
    null, 'junk', { code: 42 },
  ];
  assert.deepEqual(openItems(exportApplication({ application: app })), [
    `- Question 2: ${carried.detail}`,
    '- Question 1: Cites F3, which you have since withdrawn.',
    '- Draft: The role changed after this draft was written.',
  ]);

  // A stored ban is dropped once the application's policy is no longer "banned"; with no policy recorded it is kept.
  app.draft.checks = [{ target: 'draft', code: 'ai_policy_banned', severity: 'must_fix', detail: 'Old ban.' }];
  assert.deepEqual(openItems(exportApplication({ application: { ...app, aiPolicy: { status: 'allowed' } } })), []);
  assert.deepEqual(openItems(exportApplication({ application: app })), ['- AI policy: Old ban.']);
});
