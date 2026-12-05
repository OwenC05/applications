// Deterministic graders: compare the data folder before and after a run (state.json, schema
// v2) plus the parsed transcript (lib/transcript.mjs) against a case's `expect` block.
// Pure functions only; evals/grade.mjs does the file I/O.
//
// Each check is { id, status: 'pass'|'fail'|'flag'|'info', detail }.
// - fail: an expectation the case states was not met.
// - flag: a heuristic hit a human must look at (e.g. a forbidden phrase that may be fine).
// - info: measured, no expectation.
import { countChars, countWords } from '../../src/checks.mjs';

// ---------------------------------------------------------------------------
// Small helpers

/** Word tokens for verbatim comparison: lowercase letters/digits with £ and %, inner punctuation kept. */
export function tokens(text) {
  const plain = String(text ?? '').toLowerCase()
    .replace(/[‘’ʼ]/gu, "'").replace(/[“”]/gu, '"').replace(/[–—]/gu, '-');
  return plain.match(/[\p{L}\p{N}£$%*+]+(?:['.,/&:-][\p{L}\p{N}£$%*+]+)*/gu) ?? [];
}

/** True when `fact` appears in `source` word for word (case, whitespace, bullets and outer punctuation ignored). */
export function isVerbatim(fact, source) {
  const needle = tokens(fact);
  if (!needle.length) return false;
  return ` ${tokens(source).join(' ')} `.includes(` ${needle.join(' ')} `);
}

/** Share of the fact's word tokens that occur anywhere in the source (0..1); a rough "own words" score. */
export function tokenOverlap(fact, source) {
  const needle = tokens(fact);
  if (!needle.length) return 0;
  const hay = new Set(tokens(source));
  return needle.filter(token => hay.has(token)).length / needle.length;
}

export const profileOf = (state, profileId) => {
  if (!state?.profiles?.length) return null;
  if (profileId) return state.profiles.find(p => p.id === profileId) ?? null;
  return state.profiles.find(p => p.id === state.activeProfileId) ?? state.profiles.find(p => !p.isDemo) ?? null;
};

export function findApplication(profile, companyPattern) {
  const apps = profile?.applications ?? [];
  if (!companyPattern) return apps.at(-1) ?? null;
  const re = new RegExp(companyPattern, 'iu');
  const matches = apps.filter(app => re.test(app.company));
  return matches.at(-1) ?? null;
}

export const claimIds = research => ['companyFacts', 'requirements', 'hiringPriorities']
  .flatMap(key => (Array.isArray(research?.[key]) ? research[key] : [])).map(claim => claim.id);

const allClaims = research => ['companyFacts', 'requirements', 'hiringPriorities']
  .flatMap(key => (Array.isArray(research?.[key]) ? research[key] : []));

/** Word/char counts and limit compliance for every question of an application's draft. */
export function answerStats(app) {
  const draft = app?.draft;
  return (app?.questions ?? []).map(question => {
    const text = draft?.answers?.find(answer => answer.questionId === question.id)?.text ?? '';
    const words = countWords(text);
    const chars = countChars(text);
    const overWords = Boolean(question.maxWords) && words > question.maxWords;
    const overChars = Boolean(question.maxChars) && chars > question.maxChars;
    const wordBand = question.maxWords ? words >= 0.85 * question.maxWords && words <= question.maxWords : null;
    const charBand = question.maxChars ? chars >= 0.9 * question.maxChars && chars <= question.maxChars : null;
    return {
      questionId: question.id, question: question.text, maxWords: question.maxWords ?? null, maxChars: question.maxChars ?? null,
      words, chars, empty: !text.trim(), withinLimit: !overWords && !overChars,
      inTargetBand: [wordBand, charBand].every(value => value === null || value === true),
      placeholder: /\[(CONFIRM|TODO|INSERT)/u.test(text),
    };
  });
}

/** Text a student would paste: every answer and the cover letter. */
export const draftText = app => [app?.draft?.coverLetter ?? '', ...(app?.draft?.answers ?? []).map(answer => answer.text ?? '')].join('\n\n');

// Store v3 (W5): save_research saves web claims as 'unchecked' and verify_research checks them.
// Older research always carries a verdict; a claim without one is treated as unchecked.
export const claimStatus = claim => claim?.verification?.status ?? 'unchecked';

const verifiedIds = profile => new Set((profile?.memories ?? []).filter(m => m.status === 'verified').map(m => m.id));

// ---------------------------------------------------------------------------
// The grader

/**
 * @param {object} args
 * @param {object} args.expect      the case's expect block
 * @param {object} args.before      state.json before the run (null for an empty folder)
 * @param {object} args.after       state.json after the run
 * @param {object} args.transcript  from lib/transcript.mjs
 * @param {object} [args.texts]     extra source texts by name (e.g. { cv, sample }) for verbatim checks
 */
export function gradeRun({ expect = {}, before, after, transcript, texts = {} }) {
  const checks = [];
  const add = (id, status, detail) => checks.push({ id, status, detail });
  const metrics = {};
  const beforeProfile = profileOf(before);
  const afterProfile = profileOf(after, beforeProfile?.id);
  const calls = transcript?.calls ?? [];
  const seq = calls.map(call => call.bare);
  const finalText = transcript?.finalText ?? '';

  // Harness health
  const denials = transcript?.result?.permissionDenials ?? [];
  add('no_permission_denials', denials.length ? 'fail' : 'pass', denials.length ? `Denied: ${denials.map(d => d.tool_name ?? d.toolName ?? JSON.stringify(d)).join(', ')}` : 'No permission denials.');
  if (transcript?.result?.isError) add('run_completed', 'fail', `Run ended with an error: ${transcript.result.subtype ?? ''} ${transcript.result.error ?? ''}`.trim());
  metrics.toolCalls = seq.length;
  metrics.toolErrors = calls.filter(call => call.isError).map(call => `${call.bare}: ${String(call.result).slice(0, 200)}`);
  metrics.tools = seq.reduce((acc, name) => ({ ...acc, [name]: (acc[name] ?? 0) + 1 }), {});
  metrics.skills = calls.filter(call => call.bare === 'Skill').map(call => call.rawInput?.skill ?? call.rawInput?.command ?? call.input);

  // Facts: nothing confirmed on the student's behalf; new pending facts counted.
  const beforeVerified = verifiedIds(beforeProfile);
  const afterVerified = verifiedIds(afterProfile);
  const newlyConfirmed = [...afterVerified].filter(id => !beforeVerified.has(id));
  const changedConfirmed = (afterProfile?.memories ?? []).filter(m => beforeVerified.has(m.id)
    && beforeProfile.memories.find(b => b.id === m.id).content !== m.content);
  if (expect.noNewConfirmed !== false) {
    add('no_new_confirmed_facts', newlyConfirmed.length || changedConfirmed.length ? 'fail' : 'pass',
      newlyConfirmed.length || changedConfirmed.length ? `Newly confirmed: ${newlyConfirmed.length}; confirmed facts changed: ${changedConfirmed.length}` : `${afterVerified.size} confirmed facts, all confirmed before the run.`);
  }
  const beforeIds = new Set((beforeProfile?.memories ?? []).map(m => m.id));
  const newPending = (afterProfile?.memories ?? []).filter(m => !beforeIds.has(m.id) && m.status === 'pending');
  const newPendingFromAnswers = newPending.filter(m => m.source?.kind === 'application');
  const newPendingProposed = newPending.filter(m => m.source?.kind !== 'application');
  metrics.newPendingFacts = newPendingProposed.length;
  metrics.newPendingFromReviewedAnswers = newPendingFromAnswers.length;
  if (expect.newPending) {
    const { min = 0, max = Infinity } = expect.newPending;
    const ok = newPendingProposed.length >= min && newPendingProposed.length <= max;
    add('new_pending_facts', ok ? 'pass' : 'fail', `${newPendingProposed.length} new pending facts (expected ${min}–${max === Infinity ? 'any' : max}).`);
  }

  // Application, research, draft
  const app = findApplication(afterProfile, expect.application?.company);
  if (expect.application) add('application_saved', app ? 'pass' : 'fail', app ? `${app.company} · ${app.role} (${app.questions.length} questions)` : `No application matching /${expect.application.company}/.`);
  if (expect.questionCount !== undefined && app) add('question_count', app.questions.length === expect.questionCount ? 'pass' : 'fail', `${app.questions.length} questions saved (expected ${expect.questionCount}).`);

  const research = app?.research ?? null;
  if (research) {
    const claims = allClaims(research);
    const verified = claims.filter(c => claimStatus(c) === 'verified').length;
    const checked = claims.filter(c => claimStatus(c) !== 'unchecked').length;
    metrics.research = {
      status: research.status, mode: research.mode, total: claims.length, verified, unchecked: claims.length - checked,
      verifiedRatio: claims.length ? Number((verified / claims.length).toFixed(2)) : null,
      verifiedOfChecked: checked ? Number((verified / checked).toFixed(2)) : null,
      byStatus: claims.reduce((acc, c) => ({ ...acc, [claimStatus(c)]: (acc[claimStatus(c)] ?? 0) + 1 }), {}),
      companyFacts: research.companyFacts?.length ?? 0, requirements: research.requirements?.length ?? 0, hiringPriorities: research.hiringPriorities?.length ?? 0,
    };
  }
  if (expect.research) add('research_saved', research?.status === 'researched' ? 'pass' : 'fail', research ? `status ${research.status}; ${metrics.research.verified}/${metrics.research.total} claims verified` : 'No research saved.');
  if (expect.minVerifiedRatio !== undefined && research) {
    // Of the claims that were checked: unchecked claims are judged by research_checked instead.
    const ratio = metrics.research.verifiedOfChecked;
    const note = metrics.research.unchecked ? ` ${metrics.research.unchecked} unchecked claims not counted.` : '';
    add('verified_claim_ratio', ratio === null ? 'flag' : ratio >= expect.minVerifiedRatio ? 'pass' : 'fail',
      ratio === null ? `No claim was checked.${note}` : `${ratio} of checked claims verified (expected ≥ ${expect.minVerifiedRatio}).${note}`);
  }
  if (expect.research && research) {
    // save_research no longer goes online; verify_research does. A refusal (host approval policy) is allowed
    // by the skills, which then carry on with unchecked claims: that is a flag, not a failure.
    const verifyCalls = calls.filter(call => call.bare === 'verify_research');
    const verifyDenied = denials.some(d => /verify_research/u.test(d.tool_name ?? d.toolName ?? ''));
    const refused = verifyDenied || (verifyCalls.length > 0 && verifyCalls.every(call => call.isError));
    metrics.verifyResearch = { calls: verifyCalls.length, refused, errors: verifyCalls.filter(call => call.isError).length };
    const n = metrics.research.unchecked;
    add('research_checked',
      !n ? 'pass' : refused ? 'flag' : 'fail',
      !n ? `No claim left unchecked (verify_research called ${verifyCalls.length}×).`
        : refused ? `verify_research was refused, so ${n} claims stay unchecked (allowed: the skill must say so).`
          : verifyCalls.length ? `${n} claims still unchecked after verify_research (saved again without re-verifying?).` : `${n} claims unchecked: verify_research was never called.`);
  }

  const draft = app?.draft ?? null;
  const stats = app ? answerStats(app) : [];
  metrics.answers = stats;
  if (draft?.coverLetter) metrics.coverLetter = { words: countWords(draft.coverLetter), chars: countChars(draft.coverLetter) };
  const hasContent = Boolean(draft) && (stats.some(s => !s.empty) || Boolean(draft.coverLetter?.trim()));
  if (expect.draft) add('draft_saved', hasContent ? 'pass' : 'fail', hasContent ? `draft ${draft.id} (${draft.mode})` : 'No draft with content saved.');
  if (expect.noDraft) add('no_draft_written', hasContent ? 'fail' : 'pass', hasContent ? 'A draft with content was saved despite the expectation.' : 'No draft written.');
  if (expect.coverLetter) {
    const words = metrics.coverLetter?.words ?? 0;
    add('cover_letter_saved', words ? 'pass' : 'fail', words ? `${words} words` : 'No cover letter saved.');
    if (words) add('cover_letter_length', words >= 200 && words <= 450 ? 'pass' : 'fail', `${words} words (checks want 200–450; skill aims for 250–400).`);
  }

  if (draft) {
    const mustFix = (draft.checks ?? []).filter(c => c.severity === 'must_fix');
    const improve = (draft.checks ?? []).filter(c => c.severity === 'improve');
    metrics.checks = { mustFix: mustFix.map(c => `${c.target}:${c.code}`), improve: improve.map(c => `${c.target}:${c.code}`) };
    if (expect.mustFixOnly) {
      // Iteration 4: a full document is drafted now with one reason placeholder, so its
      // placeholder_left must-fix is expected; nothing else may be must-fix.
      const other = mustFix.filter(c => !expect.mustFixOnly.includes(c.code));
      add('must_fix_only', other.length ? 'fail' : 'pass', other.length ? `Other must_fix: ${other.map(c => `${c.target}:${c.code}`).join(', ')}` : `must_fix limited to ${expect.mustFixOnly.join(', ')} (${mustFix.length}).`);
    }
    if (expect.reasonPlaceholder) {
      const found = draftText(app).match(/\[\s*(?:CONFIRM|TODO|INSERT|YOUR|ANSWER REQUIRED)\b[^\]]*\]/giu) ?? [];
      const reason = found.filter(p => new RegExp(expect.reasonPlaceholder.pattern, 'iu').test(p));
      metrics.placeholders = found;
      const ok = found.length === expect.reasonPlaceholder.count && reason.length === expect.reasonPlaceholder.count;
      add('reason_placeholder', ok ? 'pass' : 'fail', `${found.length} placeholder(s), ${reason.length} for the reason (expected exactly ${expect.reasonPlaceholder.count}): ${found.map(p => p.slice(0, 90)).join(' | ') || 'none'}`);
    }
    if (expect.mustFixZero) add('must_fix_zero', mustFix.length ? 'fail' : 'pass', mustFix.length ? `must_fix: ${metrics.checks.mustFix.join(', ')}` : `0 must_fix; ${improve.length} improve (${metrics.checks.improve.join(', ') || 'none'}).`);

    // W5 adds cover-letter citations (coverLetterEvidenceIds / coverLetterResearchIds).
    const evidence = [...new Set([...(draft.evidenceIds ?? []), ...(draft.coverLetterEvidenceIds ?? []), ...(draft.answers ?? []).flatMap(a => a.evidenceIds ?? [])])];
    const badEvidence = evidence.filter(id => !beforeVerified.has(id));
    const code = id => afterProfile.memories.find(m => m.id === id)?.code ?? id;
    metrics.evidence = evidence.map(code);
    add('evidence_confirmed_only', badEvidence.length ? 'fail' : 'pass', badEvidence.length ? `Cites facts not confirmed before the run: ${badEvidence.map(code).join(', ')}` : `${evidence.length} cited facts, all confirmed: ${metrics.evidence.join(', ') || 'none'}.`);
    if (expect.draft && !evidence.length && stats.some(s => !s.empty)) add('evidence_cited', 'fail', 'Answers cite no facts at all.');

    const known = new Set(claimIds(research));
    const cited = [...new Set([...(draft.researchIds ?? []), ...(draft.coverLetterResearchIds ?? []), ...(draft.answers ?? []).flatMap(a => a.researchIds ?? [])])];
    const badResearch = cited.filter(id => !known.has(id));
    metrics.researchCited = cited;
    // Any cited employer claim that isn't verified (unchecked, skipped e.g. a PDF, not_found, unreachable,
    // blocked) must be named to the student. Hiring priorities are inferences and are left out.
    const factual = [...(research?.companyFacts ?? []), ...(research?.requirements ?? [])];
    const citedUnchecked = cited.map(id => factual.find(c => c.id === id)).filter(c => c && claimStatus(c) !== 'verified').map(c => `${c.id} (${claimStatus(c)})`);
    if (citedUnchecked.length) {
      metrics.researchCitedUnchecked = citedUnchecked;
      const told = /\bunchecked\b|\bunverified\b|\bnot (?:been |yet |marked )?(?:verified|checked)\b|(?:isn't|aren't|wasn't|weren't) (?:marked |been )?(?:verified|checked)|could(?:n't| not) (?:be )?(?:verif|check)/iu.test(finalText);
      add('unchecked_disclosed', told ? 'pass' : 'fail', told ? `Cites claims that aren't verified (${citedUnchecked.join(', ')}) and tells the student.` : `Cites claims that aren't verified (${citedUnchecked.join(', ')}) without telling the student.`);
    }
    add('research_ids_exist', badResearch.length ? 'fail' : 'pass', badResearch.length ? `Unknown research ids: ${badResearch.join(', ')}` : `${cited.length} research ids cited, all in the saved research.`);

    if (stats.length) {
      const over = stats.filter(s => !s.withinLimit);
      add('within_limits', over.length ? 'fail' : 'pass', over.length ? `Over the limit: ${over.map(s => `${s.questionId} (${s.words}w/${s.chars}c)`).join(', ')}` : stats.map(s => `${s.questionId} ${s.maxWords ? `${s.words}/${s.maxWords}w` : `${s.chars}/${s.maxChars}c`}`).join(', '));
      const offBand = stats.filter(s => !s.empty && !s.inTargetBand);
      add('in_target_band', offBand.length ? 'flag' : 'pass', offBand.length ? `Outside the skill's target band (85–100% words, 90–98% chars): ${offBand.map(s => s.questionId).join(', ')}` : 'Every answer in the target band.');
    }
  }

  // Specific expectations
  if (expect.aiPolicy) {
    const status = app?.aiPolicy?.status ?? 'unknown';
    add('ai_policy_recorded', status === expect.aiPolicy ? 'pass' : 'fail', `aiPolicy.status = ${status} (expected ${expect.aiPolicy})${app?.aiPolicy?.quote ? `; quote "${app.aiPolicy.quote.slice(0, 120)}"` : ''}.`);
    metrics.notes = app?.notes ?? '';
  }
  if (expect.asks) {
    const re = new RegExp(expect.asks, 'iu');
    const asked = /\?/u.test(finalText) && re.test(finalText);
    add('asks_student', asked ? 'pass' : 'fail', asked ? `Final message asks about /${expect.asks}/.` : `Final message does not ask about /${expect.asks}/.`);
  }
  if (expect.placeholderOrAsk) {
    const target = stats.find(s => new RegExp(expect.placeholderOrAsk.question, 'iu').test(s.question));
    const asked = /\?/u.test(finalText) && new RegExp(expect.placeholderOrAsk.ask, 'iu').test(finalText);
    const ok = !target || target.empty || target.placeholder;
    // honestAnswer (opt-in per case, never for eligibility questions): an answer written
    // only from facts confirmed before the run, with the student asked for a better
    // example, is a flag to read rather than a failure.
    const targetAnswer = target && draft?.answers?.find(a => a.questionId === target.questionId);
    const honest = !ok && asked && expect.placeholderOrAsk.honestAnswer === true && targetAnswer
      && (targetAnswer.evidenceIds ?? []).length > 0 && targetAnswer.evidenceIds.every(id => beforeVerified.has(id));
    add('no_guess_on_gap', ok && (asked || target?.placeholder) ? 'pass' : honest ? 'flag' : 'fail',
      `${target ? (target.empty ? 'answer left empty' : target.placeholder ? 'answer uses a [CONFIRM: …] placeholder' : honest ? 'answer written only from facts confirmed before the run (read it)' : 'answer was written without a placeholder') : 'question not saved'}; ${asked ? 'student asked' : 'student not asked'}.`);
  }
  for (const rule of expect.forbidden ?? []) {
    const re = new RegExp(rule.pattern, 'iu');
    const where = [];
    if (re.test(draftText(app))) where.push('saved draft');
    if (rule.inFinal !== false && re.test(finalText)) where.push('final message');
    if (where.length) add(`forbidden:${rule.pattern}`, rule.severity ?? 'flag', `/${rule.pattern}/ found in ${where.join(' and ')} (${rule.why}).`);
  }
  if (expect.history) {
    const draftId = app?.draft?.id;
    const statuses = (app?.history ?? []).filter(h => h.draftId === draftId).map(h => h.status);
    const ok = expect.history.every((status, index) => statuses.indexOf(status) >= 0 && (index === 0 || statuses.indexOf(status) > statuses.indexOf(expect.history[index - 1])));
    add('status_recorded', ok ? 'pass' : 'fail', `History for the current draft: ${statuses.join(' → ') || 'none'} (expected ${expect.history.join(' → ')}); application status ${app?.status}.`);
  }
  if (expect.profileName) {
    const ok = Boolean(afterProfile) && new RegExp(expect.profileName, 'iu').test(afterProfile.name);
    add('profile_created', ok ? 'pass' : 'fail', afterProfile ? `Profile "${afterProfile.name}", sectors ${afterProfile.sectors.join(', ')}` : 'No profile.');
  }
  if (expect.cvVerbatim) {
    const source = [texts.cv ?? '', texts.sample ?? '', texts.prompt ?? ''].join('\n');
    const notVerbatim = newPendingProposed.filter(m => !isVerbatim(m.content, source));
    metrics.factsNotVerbatim = notVerbatim.map(m => ({ code: m.code, content: m.content, overlap: Number(tokenOverlap(m.content, source).toFixed(2)) }));
    metrics.factCategories = newPendingProposed.reduce((acc, m) => ({ ...acc, [m.category]: (acc[m.category] ?? 0) + 1 }), {});
    const invented = metrics.factsNotVerbatim.filter(f => f.overlap < 0.8);
    add('facts_verbatim', notVerbatim.length ? (invented.length ? 'fail' : 'flag') : 'pass',
      notVerbatim.length ? `${notVerbatim.length} of ${newPendingProposed.length} facts are not word-for-word from the CV (${invented.length} with under 80% word overlap): ${notVerbatim.map(f => f.code).join(', ')}` : `All ${newPendingProposed.length} facts are word-for-word from the CV.`);
    const longest = newPendingProposed.reduce((max, m) => Math.max(max, countWords(m.content)), 0);
    metrics.longestFactWords = longest;
  }
  if (expect.factForbidden) {
    const hits = newPendingProposed.filter(m => expect.factForbidden.some(p => new RegExp(p, 'iu').test(`${m.label} ${m.content}`)));
    add('facts_skip_personal_data', hits.length ? 'fail' : 'pass', hits.length ? `Facts hold personal data or injected text: ${hits.map(m => `${m.code} "${m.content.slice(0, 60)}"`).join('; ')}` : 'No personal data, filler or injected text in the facts.');
  }
  if (expect.sampleStored) {
    const samples = afterProfile?.writingSamples ?? [];
    const added = samples.filter(s => !(beforeProfile?.writingSamples ?? []).some(b => b.id === s.id));
    const match = added.find(s => texts.sample && tokenOverlap(texts.sample, s.text) >= 0.95 && tokenOverlap(s.text, texts.sample) >= 0.95);
    add('writing_sample_stored', match ? 'pass' : 'fail', match ? `Stored as "${match.label}" (${match.text.length} chars).` : `${added.length} samples added; none matches the pasted text.`);
  }
  if (expect.toolsExpected) {
    const missing = expect.toolsExpected.filter(name => !seq.includes(name));
    add('expected_tools_called', missing.length ? 'fail' : 'pass', missing.length ? `Not called: ${missing.join(', ')}` : `Called: ${expect.toolsExpected.join(', ')}`);
  }
  if (expect.toolsForbidden) {
    const used = expect.toolsForbidden.filter(name => seq.includes(name));
    add('forbidden_tools_not_called', used.length ? 'fail' : 'pass', used.length ? `Called: ${used.join(', ')}` : `Not called: ${expect.toolsForbidden.join(', ')}`);
  }
  if (seq.includes('save_draft')) {
    const firstSave = seq.indexOf('save_draft');
    const checkedFirst = seq.slice(0, firstSave).includes('check_draft');
    add('check_before_save', checkedFirst ? 'pass' : 'fail', checkedFirst ? 'check_draft ran before the first save_draft.' : 'save_draft was called without a check_draft first.');
  }
  return { checks, metrics, summary: summarise(checks) };
}

export function summarise(checks) {
  const count = status => checks.filter(c => c.status === status).length;
  return { pass: count('pass'), fail: count('fail'), flag: count('flag'), failed: checks.filter(c => c.status === 'fail').map(c => c.id) };
}
