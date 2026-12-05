/**
 * CV text → proposed facts (contract §4). A deterministic heuristic, not a model: it finds
 * section headings, bullets and entry titles, and copies the student's own words. It never
 * rewrites, summarises or invents text: every `content` is a substring of the input once
 * whitespace is collapsed (enforced in code, not only by the heuristics).
 */

const MAX_INPUT_CHARS = 200_000;

// Section kinds. Entry sections group bullets under a title (role, organisation, dates)
// and also emit the title itself as a fact. List sections emit one fact per line or
// bullet; a "Label: items" line becomes a fact labelled with its prefix.
const INFO = {
  education: { kind: 'entry', title: 'Qualification', name: 'Education' },
  experience: { kind: 'entry', title: 'Role', name: 'Experience' },
  projects: { kind: 'entry', title: 'Project', name: 'Projects' },
  leadership: { kind: 'entry', title: 'Position', name: 'Leadership' },
  activities: { kind: 'entry', title: 'Activity', name: 'Activities' },
  volunteering: { kind: 'entry', title: 'Volunteering role', name: 'Volunteering' },
  skills: { kind: 'list', item: 'Skills' },
  interests: { kind: 'list', item: 'Interests' },
  awards: { kind: 'list', item: 'Award' },
  certifications: { kind: 'list', item: 'Certification' },
  publications: { kind: 'list', item: 'Publication' },
  other: { kind: 'list', item: 'CV' },
};

const ALIAS_LIST = {
  education: ['education', 'academic background', 'academic history', 'academic qualifications', 'qualifications', 'education & qualifications', 'academic record', 'education & training', 'relevant coursework', 'coursework', 'relevant modules', 'modules'],
  experience: ['experience', 'work experience', 'professional experience', 'relevant experience', 'employment', 'employment history', 'work history', 'career history', 'internships', 'internship experience', 'industry experience', 'professional history', 'research experience', 'work & leadership experience'],
  projects: ['projects', 'personal projects', 'technical projects', 'academic projects', 'selected projects', 'key projects', 'project experience', 'side projects', 'research', 'research projects'],
  skills: ['skills', 'technical skills', 'key skills', 'core skills', 'skills & interests', 'skills & languages', 'skills & competencies', 'core competencies', 'competencies', 'it skills', 'computer skills', 'languages', 'language skills', 'technical proficiencies', 'tools & technologies', 'additional skills', 'skills summary', 'skills & certifications', 'additional information'],
  leadership: ['leadership', 'leadership experience', 'positions of responsibility', 'position of responsibility', 'responsibilities', 'leadership & activities', 'leadership & involvement', 'positions held', 'leadership roles'],
  activities: ['activities', 'extracurricular activities', 'extra-curricular activities', 'extracurriculars', 'extra-curriculars', 'co-curricular activities', 'societies', 'clubs & societies', 'societies & clubs', 'involvement', 'campus involvement', 'sports', 'sport', 'activities & interests', 'extracurricular'],
  awards: ['awards', 'honours', 'honors', 'achievements', 'awards & achievements', 'awards & honours', 'awards & honors', 'honours & awards', 'honors & awards', 'prizes', 'scholarships', 'scholarships & awards', 'academic achievements', 'accomplishments', 'achievements & awards'],
  certifications: ['certifications', 'certificates', 'certification', 'licences & certifications', 'licenses & certifications', 'courses', 'online courses', 'training', 'professional development', 'certifications & training', 'courses & certifications'],
  interests: ['interests', 'hobbies', 'hobbies & interests', 'interests & hobbies', 'personal interests', 'outside interests', 'other interests'],
  volunteering: ['volunteering', 'volunteer experience', 'volunteer work', 'voluntary work', 'voluntary experience', 'community involvement', 'community service', 'volunteering & community'],
  publications: ['publications', 'papers', 'research publications', 'publications & presentations', 'presentations'],
};
// Sections whose text is not imported. `warn` ones may hold claims, so the student is told.
const IGNORED = {
  profile: true, 'personal profile': true, 'personal statement': true, summary: true, 'professional summary': true, objective: true,
  'career objective': true, 'about me': true, 'career summary': true, references: false, referees: false, contact: false,
  'contact details': false, 'contact information': false, 'personal details': false, 'personal information': false,
};
const ALIASES = new Map();
for (const [category, names] of Object.entries(ALIAS_LIST)) for (const name of names) ALIASES.set(name, category);
for (const name of Object.keys(IGNORED)) ALIASES.set(name, null);
const COMPACT_ALIASES = new Map([...ALIASES].map(([name, category]) => [name.replace(/[^a-z]/gu, ''), category]));
// Last-word keywords for unlisted headings in CAPITALS or ending with a colon ("RELEVANT EXPERIENCE").
const KEYWORDS = {
  experience: 'experience', employment: 'experience', internships: 'experience', project: 'projects', projects: 'projects',
  skill: 'skills', skills: 'skills', award: 'awards', awards: 'awards', honours: 'awards', honors: 'awards', achievements: 'awards',
  prizes: 'awards', education: 'education', qualifications: 'education', interests: 'interests', hobbies: 'interests',
  activities: 'activities', societies: 'activities', leadership: 'leadership', responsibility: 'leadership', responsibilities: 'leadership',
  volunteering: 'volunteering', certifications: 'certifications', certificates: 'certifications', courses: 'certifications', publications: 'publications',
};

// Bullet glyphs seen in Word and PDF pastes, including private-use Symbol/Wingdings code points.
const BULLET = /^(?:[•●○◦▪▫■□‣∙·⁃➢➤►▶✓✔❖✦★\uF0A7\uF0B7\uF076\uF0D8\uF0FC\uF0A8]\s*|[-*–—+]\s+|\d{1,2}[.)]\s+)/u;
const MONTH = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const YEAR = /(?<![\d£$€,.])(?:19[5-9]\d|20[0-4]\d)(?!\d)/u;
const MONTH_TO_NOW = new RegExp(`\\b(?:${MONTH})\\b\\.?\\s*[-–—]\\s*(?:present|current|now)\\b`, 'iu');
const PAGE_NOISE = /^(?:page\s*)?\d{1,3}(?:\s*(?:of|\/)\s*\d{1,3})?$|^[-–—]\s*\d{1,3}\s*[-–—]$|^(?:curriculum vitae|cv|r[ée]sum[ée])$/iu;
const DANGLING = /(?:[,&/(:–—-]|\b(?:a|an|the|and|or|of|to|in|on|at|for|with|by|from|as|into|across|over|per|via|my|our|their|his|her|its|than|that|which|who|including)\b)$/iu;
const LABEL_COLON = /^([\p{L}][\p{L}\p{N} &/'’()+.-]{0,40}?)\s*:\s+(\S.*)$/u;

const isBlank = line => !line;
const bulletText = line => { const match = BULLET.exec(line); return match ? line.slice(match[0].length).trim() : null; };
const hasDate = line => YEAR.test(line) || MONTH_TO_NOW.test(line);
const endsSentence = line => /[.!?]["'”’)]*$/u.test(line);
const wordCount = line => line.split(' ').filter(Boolean).length;
function labelColon(line) {
  const match = LABEL_COLON.exec(line);
  return match && wordCount(match[1]) <= 5 ? { label: match[1].trim(), rest: match[2].trim() } : null;
}
const titleCandidate = line => bulletText(line) === null && !labelColon(line) && wordCount(line) <= 16 && !endsSentence(line) && !/^\p{Ll}/u.test(line);

function headingOf(line, allowKeyword) {
  let text = line.replace(/^[^\p{L}]+|[^\p{L})]+$/gu, '');
  if (/^(?:\p{L} ){2,}\p{L}$/u.test(text)) text = text.replace(/ /gu, '');
  if (!text || text.length > 50) return null;
  const key = text.toLowerCase().replace(/\s+and\s+/gu, ' & ').replace(/\s*&\s*/gu, ' & ').replace(/\s+/gu, ' ');
  const found = ALIASES.has(key) ? ALIASES.get(key) : COMPACT_ALIASES.get(key.replace(/[^a-z]/gu, ''));
  if (found !== undefined) return found === null ? { ignored: key, warn: IGNORED[key] ?? false, name: text } : { category: found, name: text };
  if (allowKeyword && !/\d/u.test(text)) {
    const words = key.split(' ');
    const caps = text === text.toUpperCase() && /\p{Lu}/u.test(text);
    if ((caps || /:\s*$/u.test(line)) && words.length <= 3 && KEYWORDS[words.at(-1)]) return { category: KEYWORDS[words.at(-1)], name: text };
  }
  return null;
}

function shortLabel(text) {
  const label = text.replace(/\s+/gu, ' ').trim();
  if (label.length <= 200) return label;
  const cut = label.slice(0, 199);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 100)).trimEnd()}…`;
}

/**
 * Parses pasted CV text into proposed facts. Deterministic: the same text always gives
 * the same facts.
 * @param {string} text the CV as plain text (e.g. pasted from a PDF or Word document)
 * @param {{ maxFacts?: number }} [options] cap on facts returned (default 150)
 * @returns {{ facts: {category: string, label: string, content: string}[], warnings: string[] }}
 *   `category` is the section (education, experience, projects, skills, leadership,
 *   activities, awards, certifications, interests, volunteering, publications, or other);
 *   `label` names the entry (role/organisation/dates) or the skills group.
 */
export function parseCv(text, { maxFacts = 150 } = {}) {
  if (typeof text !== 'string' || !text.trim()) return { facts: [], warnings: ['No CV text was provided. Paste the text of your CV.'] };
  const warnings = [];
  const cap = Number.isSafeInteger(maxFacts) && maxFacts > 0 ? maxFacts : 150;
  let source = text;
  if (source.length > MAX_INPUT_CHARS) {
    source = source.slice(0, MAX_INPUT_CHARS);
    warnings.push(`The CV text is very long; only the first ${MAX_INPUT_CHARS.toLocaleString('en-GB')} characters were read.`);
  }
  const haystack = source.replace(/\s+/gu, ' ');
  const lines = source.split(/\r\n|[\n\r\f\v\u2028\u2029]/u).map(line => line.replace(/\s+/gu, ' ').trim());

  const firstHeading = lines.findIndex(line => line && bulletText(line) === null && headingOf(line, false));
  const structured = firstHeading !== -1;
  // Lines above the first heading (name, contact details) are not facts. When they repeat
  // later they are page headers from a PDF, so they are dropped there too.
  const header = new Set(lines.slice(0, Math.max(firstHeading, 0)).filter(Boolean).map(line => line.toLowerCase()));
  const noise = index => PAGE_NOISE.test(lines[index]) || (index > firstHeading && header.has(lines[index].toLowerCase()));

  const facts = [];
  const seen = new Set();
  let dropped = 0;
  // Joins line fragments only where they were adjacent in the input (no dropped page
  // number or header between them); otherwise the fragments stay separate.
  const containedRuns = parts => {
    const runs = [];
    let current = '';
    for (const part of parts) {
      const next = current ? `${current} ${part}` : part;
      if (!current || haystack.includes(next)) current = next;
      else { runs.push(current); current = part; }
    }
    if (current) runs.push(current);
    return runs;
  };
  const emit = (category, label, content) => {
    const key = `${category}\n${content.toLowerCase()}`;
    if (!content || seen.has(key)) return;
    seen.add(key);
    if (facts.length >= cap) { dropped++; return; }
    facts.push({ category, label: shortLabel(label), content });
  };

  let section = structured ? null : { category: 'other' };
  let entry = null;
  let last = null;
  const warnedSections = new Set();

  const flush = () => {
    if (!entry) return;
    const info = INFO[entry.category];
    // "Jul 2025 –" + "Aug 2025" reads as one date range, so no comma after a dangling separator.
    const titleLabel = entry.title.length ? entry.title.reduce((label, part) => `${label}${/[-–—/,(]$/u.test(label) ? ' ' : ', '}${part}`) : null;
    if (entry.title.length && info.kind === 'entry') for (const run of containedRuns(entry.title)) emit(entry.category, info.title, run);
    for (const item of entry.items) {
      for (const run of containedRuns(item.parts)) {
        if (info.kind === 'entry') { emit(entry.category, titleLabel ?? info.name, run); continue; }
        // "Languages: Python, Java | Tools: Git" holds two groups, each with its own label.
        const pieces = run.split(/\s+\|\s+|;\s+/u);
        const groups = pieces.length > 1 && pieces.every(piece => labelColon(piece)) ? pieces : [run];
        for (const group of groups) {
          const labelled = labelColon(group);
          if (labelled) emit(entry.category, labelled.label, labelled.rest);
          else emit(entry.category, titleLabel ?? info.item, group);
        }
      }
    }
    entry = null;
    last = null;
  };
  const ensureEntry = () => { if (!entry) entry = { category: section.category, title: [], titleHasDate: false, items: [] }; };
  const nextMeaningful = from => { let k = from; while (k < lines.length && (isBlank(lines[k]) || noise(k))) k++; return k < lines.length ? k : -1; };
  const titleRun = start => {
    const parts = []; const indexes = []; let lastDate = -1; let j = start;
    while (j < lines.length && parts.length < 5 && !isBlank(lines[j])) {
      if (noise(j)) { j++; continue; }
      if (!titleCandidate(lines[j]) || headingOf(lines[j], true)) break;
      parts.push(lines[j]); indexes.push(j);
      if (hasDate(lines[j])) lastDate = parts.length - 1;
      j++;
    }
    if (!parts.length) return null;
    if (lastDate >= 0) return { parts: parts.slice(0, lastDate + 1), end: indexes[lastDate], hasDate: true };
    const next = nextMeaningful(j);
    return next !== -1 && bulletText(lines[next]) !== null ? { parts, end: indexes.at(-1), hasDate: false } : null;
  };
  const continues = line => {
    if (!last) return false;
    const previous = last.parts.at(-1);
    if (endsSentence(previous)) return false;
    if (/^\p{Ll}/u.test(line) || DANGLING.test(previous)) return true;
    return /^[\d%(&+£$€]/u.test(line) && !hasDate(line);
  };

  for (let i = structured ? firstHeading : 0; i < lines.length; i++) {
    const line = lines[i];
    if (isBlank(line)) { last = null; continue; }
    if (noise(i)) continue;
    const bullet = bulletText(line);
    if (bullet === null && structured) {
      const heading = headingOf(line, section !== null);
      if (heading) { flush(); section = heading; continue; }
    }
    if (!section) continue;
    if (section.ignored) {
      if (section.warn && !warnedSections.has(section.name)) {
        warnedSections.add(section.name);
        warnings.push(`Skipped the "${section.name}" section: summaries are not imported as facts. Add anything specific in it as a fact yourself.`);
      }
      continue;
    }
    if (bullet === null && continues(line)) { last.parts.push(line); continue; }
    if (bullet !== null) {
      if (bullet) { ensureEntry(); last = { parts: [bullet] }; entry.items.push(last); }
      continue;
    }
    if (!structured) { last = null; continue; }
    // "Interests: chess, rowing" under a Skills heading starts the Interests list, unless
    // it sits inside an entry ("Skills: Python" under a job title stays with that job).
    const inline = labelColon(line) && headingOf(labelColon(line).label, false);
    if (inline?.category && inline.category !== section.category && INFO[inline.category].kind === 'list' && !entry?.title.length) { flush(); section = inline; }
    const kind = INFO[section.category].kind;
    if (kind === 'entry' && titleCandidate(line)) {
      const run = titleRun(i);
      if (run) {
        // A date line split from its role/organisation line ("Retail Assistant  Mar 2024 –
        // Present" then "Example Supermarket, Leeds") joins the same title.
        if (entry?.title.length && !entry.items.length && entry.titleHasDate !== run.hasDate && entry.title.length + run.parts.length <= 5) {
          entry.title.push(...run.parts);
          entry.titleHasDate ||= run.hasDate;
        } else {
          flush();
          entry = { category: section.category, title: run.parts, titleHasDate: run.hasDate, items: [] };
        }
        i = run.end;
        last = null;
        continue;
      }
    }
    if (kind === 'list' && titleCandidate(line)) {
      const next = nextMeaningful(i + 1);
      if (next !== -1 && bulletText(lines[next]) !== null) { flush(); entry = { category: section.category, title: [line], titleHasDate: false, items: [] }; last = null; continue; }
    }
    ensureEntry();
    last = { parts: [line] };
    entry.items.push(last);
  }
  flush();

  if (!structured) {
    warnings.push(facts.length
      ? 'No CV section headings (such as Education, Experience or Skills) were found, so only bullet points were imported, filed under "other". Check each fact and its category.'
      : 'No CV structure was found (no section headings such as Education or Experience, and no bullet points), so nothing was imported. Paste the CV with its headings, or add facts one at a time.');
  } else if (!facts.length && !dropped) {
    warnings.push('CV headings were found but no entries under them, so nothing was imported.');
  }
  if (dropped) warnings.push(`Stopped at ${cap} facts; ${dropped} more were not imported. Import the rest separately or add them yourself.`);
  return { facts, warnings };
}
