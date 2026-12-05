// Builds persona fixtures through the real store API, so every fixture is valid schema v2
// with real F-codes:
//   createProfile -> proposeMemories -> reviewMemories (confirm) -> addWritingSample
//   -> updateProfile (writingPreferences) -> updateSettings
// then, for some fixtures, an application and a saved host draft.
//
// The runner (evals/run.mjs) calls buildFixture() into each run's fresh temp data folder,
// so timestamps are always current (host research and drafts have age rules).
//
// CLI: node evals/fixtures/build.mjs <fixture-id> <out-dir>     (one fixture)
//      node evals/fixtures/build.mjs --all <out-dir>             (every fixture, one folder each)
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../../src/open-store.mjs';
import { PERSONAS } from './personas.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASES = path.resolve(HERE, '..', 'cases');

/** Reads a case's saved posting text (the part after the "---" header line). */
export function postingText(caseId) {
  const raw = readFileSync(path.join(CASES, caseId, 'posting.md'), 'utf8');
  const cut = raw.indexOf('\n---\n');
  return (cut >= 0 ? raw.slice(cut + 5) : raw).trim();
}

function addPersona(store, persona) {
  const profile = store.createProfile({ name: persona.name, sectors: persona.sectors });
  const facts = [...persona.confirmed, ...persona.pending].map(([category, label, content]) => ({ category, label, content, source: { kind: 'cv', label: 'Fixture' } }));
  const { created, skipped } = store.proposeMemories(profile.id, facts);
  if (skipped.length) throw new Error(`Fixture ${persona.name}: ${skipped.length} facts were skipped as duplicates`);
  const confirm = created.slice(0, persona.confirmed.length).map(item => ({ memoryId: item.code, action: 'confirm' }));
  store.reviewMemories(profile.id, confirm, { via: 'app' });
  store.addWritingSample(profile.id, persona.sample);
  if (persona.writingPreferences) store.updateProfile(profile.id, { writingPreferences: persona.writingPreferences });
  store.updateSettings(profile.id, persona.settings);
  return store.getProfile(profile.id);
}

// Persona A with an Ocado application whose current draft is complete and within limits,
// as if the student had drafted it earlier. Used by the "submitted" case.
function addSubmittedReadyApplication(store, profile) {
  const code = content => profile.memories.find(m => m.content.startsWith(content)).code;
  store.createApplication(profile.id, {
    company: 'Ocado Group', role: 'Software Engineering Internship (10 weeks, summer 2027)', sector: 'tech', location: 'Hatfield',
    url: 'https://careers.ocadogroup.com/teams/early-careers/internships-placements', jobDescription: postingText('01-ocado-full-application'),
    questions: [
      { id: 'q1', text: 'Why do you want to do a software engineering internship at Ocado Group?', maxWords: 200 },
      { id: 'q2', text: 'Tell us about a time you solved a difficult technical problem. What did you do, and what was the result?', maxWords: 250 },
      { id: 'q3', text: 'In one sentence, what are you most proud of building?', maxChars: 100 },
    ],
  });
  const app = store.getProfile(profile.id).applications.at(-1);
  store.saveHostDraft(profile.id, app.id, {
    baseDraftId: null, host: 'claude',
    answers: [
      { questionId: 'q1', evidenceIds: [code('I like software that makes'), code('Built BusBuddy'), code('Summer job at Brightwave')], researchIds: [],
        text: 'I like software that makes something in the real world work better, and Ocado\'s warehouses are about as physical as software gets. At a hackathon last year I built the backend for BusBuddy, a web app that shows how full the next few buses are, and the most satisfying part was seeing live data turn into something people could act on. My summer job at Brightwave, a 12-person company making booking software for clinics, showed me how much I enjoy working on a product that real customers depend on every day. An internship at Ocado would let me work on software that moves real things, with engineers who do this at a much bigger scale than I have seen. I want to learn how a team tests and releases code when a bug can stop a robot rather than just a web page.' },
      { questionId: 'q2', evidenceIds: [code('The council API kept timing out'), code('I wrote the backend in Python')], researchIds: [],
        text: 'At a 24-hour hackathon I wrote the backend for BusBuddy, a web app showing how full the next few buses are, using the council\'s open data API. I had built the part that pulls the bus data every 30 seconds and caches it so we would not hit the rate limit. During our demo rehearsal the council API kept timing out, and the app crashed each time it did. With only a few hours left, I had to decide between hiding the problem and handling it properly. I changed the backend so that when a request failed it served the last good data, with a "last updated" time on the screen, instead of throwing an error. I tested it by cutting the connection on purpose while the front end was running. In the real demo the API timed out again, and the app kept working and showed the judges how old the data was. We came second in the civic tech category out of 11 teams. The main thing I took from it is to plan for the data source failing from the start, not after it breaks.' },
      { questionId: 'q3', evidenceIds: [code('Built BusBuddy')], researchIds: [],
        text: 'BusBuddy, a hackathon web app showing how full the next buses are.' },
    ],
  });
}

export const FIXTURES = {
  a: { description: 'Persona A, CS second-year', build: store => addPersona(store, PERSONAS.a) },
  b: { description: 'Persona B, Economics final-year', build: store => addPersona(store, PERSONAS.b) },
  c: { description: 'Persona C, Maths towards consulting', build: store => addPersona(store, PERSONAS.c) },
  empty: { description: 'No profile at all (state.json with no profiles)', build: () => null },
  'a-submitted': { description: 'Persona A plus an Ocado application with a complete, current draft', build: store => addSubmittedReadyApplication(store, addPersona(store, PERSONAS.a)) },
};

/** Builds one fixture into `directory` (created if needed) and returns the state.json path. */
export function buildFixture(id, directory) {
  const fixture = FIXTURES[id];
  if (!fixture) throw new Error(`Unknown fixture "${id}". Known: ${Object.keys(FIXTURES).join(', ')}`);
  mkdirSync(directory, { recursive: true });
  const { store, dataDir } = openStore({ directory });
  try { fixture.build(store); } finally { store.close(); }
  return path.join(dataDir, 'state.json');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [first, out] = process.argv.slice(2);
  if (!first || !out) {
    console.error('Usage: node evals/fixtures/build.mjs <fixture-id>|--all <out-dir>');
    process.exit(2);
  }
  const ids = first === '--all' ? Object.keys(FIXTURES) : [first];
  for (const id of ids) console.log(buildFixture(id, first === '--all' ? path.join(out, id) : out));
}
