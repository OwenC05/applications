/**
 * Deterministic draft checks (contract §4). Pure: no I/O, no clock, no randomness.
 *
 * Every check aims to fire only when a careful human editor would agree. Where the
 * heuristics are unsure they stay quiet: a missed improvement is cheaper than a
 * false alarm that teaches the student to ignore the checks.
 */

const BOUND_START = '(?<![\\p{L}\\p{N}_])';
const BOUND_END = '(?![\\p{L}\\p{N}_])';
const SEVERITY = Object.freeze({
  missing_question: 'must_fix', empty_answer: 'must_fix', over_word_limit: 'must_fix', over_char_limit: 'must_fix',
  placeholder_left: 'must_fix', behavioral_without_evidence: 'must_fix',
  under_length: 'improve', motivation_without_research: 'improve', company_not_named: 'improve', ai_phrase: 'improve',
  spelling_variant: 'improve', repeated_evidence: 'improve', not_first_person: 'improve', cover_letter_length: 'improve',
  generic_opening: 'improve', motivation_without_fact: 'improve', relative_date: 'improve', carried_over: 'improve',
  // Research citations (review M9): the store computes these from each claim's verification.
  research_not_found: 'must_fix', research_withdrawn: 'must_fix', research_unverified: 'improve',
});
// Codes listed above for their severity that only the store computes.
const STORE_CODES = new Set(['carried_over', 'research_not_found', 'research_withdrawn', 'research_unverified']);

/**
 * The codes `checkDraft` itself produces. Any other code on a saved draft was added by the
 * store (`carried_over`, `ai_policy_banned`, `evidence_withdrawn`, `role_changed`,
 * `research_not_found`, …) and cannot be recomputed from the draft text.
 */
export const DRAFT_CHECK_CODES = Object.freeze(Object.keys(SEVERITY).filter(code => !STORE_CODES.has(code)));

/** Number of whitespace-separated words, exactly as the contract defines it. */
export function countWords(text) {
  if (typeof text !== 'string') return 0;
  return text.trim().split(/\s+/u).filter(Boolean).length;
}

/** Number of Unicode code points (an emoji or accented letter counts once, as forms usually count it). */
export function countChars(text) {
  if (typeof text !== 'string') return 0;
  // UTF-16 length minus one per surrogate pair: same as counting code points, without an iterator.
  let count = text.length;
  for (let i = 0; i < text.length - 1; i++) {
    const high = text.charCodeAt(i);
    if (high >= 0xD800 && high <= 0xDBFF) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xDC00 && low <= 0xDFFF) { count--; i++; }
    }
  }
  return count;
}

// ---------------------------------------------------------------------------
// Question classification
//
// Rules run in a fixed order and the first family that matches wins:
//   1. other (strong)  "Anything else…?", "additional information": optional free text.
//   2. factual         right to work, visas, grades, dates, availability, how you heard.
//                      Skipped when the question also asks "why" (then it is motivation),
//                      except for immigration questions, which are always factual.
//   3. behavioral      "a time you…", "an example of…", "a situation where…": a past
//                      example is needed, so it must cite confirmed evidence.
//   4. commercial      deals, news, markets, sector trends and challenges, pitches.
//                      Runs after (3) so "a time you spotted a market trend" stays behavioral.
//   5. motivation      why this employer/role/sector/programme, what attracts you, goals, fit.
//   6. technical       explain/design/calculate/walk through, or a technical subject plus an
//                      explanatory verb.
//   7. behavioral      weaker signals: achievements, strengths, weaknesses, handling pressure.
//   8. other           everything else (tell us about yourself, hobbies, a book you read).
// ---------------------------------------------------------------------------

const OTHER_STRONG = [
  /\banything else\b/, /\bis there anything\b/, /\badditional (information|comments?|details)\b/,
  /\b(any|do you have any) (other )?(further )?(questions|comments) for us\b/,
];
const FACTUAL_IMMIGRATION = [
  /\bright to work\b/, /\b(visa|visas|sponsorship|work permit|immigration|settled status|pre-settled status)\b/,
  /\b(eligible|eligibility|entitled) to work\b/, /\bnationality\b/, /\bcitizenship\b/,
];
const FACTUAL = [
  /\b(predicted|expected|achieved|actual|final|current) (grades?|degree( classification)?|classification|results?|gpa|average)\b/,
  /\b(ucas|a[- ]levels?|gcses?|ib diploma|ib points|degree classification|grade point average|gpa|highers)\b/,
  /\bwhat (grades?|degree|classification|results?)\b/,
  /\b(graduation|graduating) (date|year)\b/, /\bwhen (do|will|did) you graduate\b/, /\byear of (study|graduation)\b/,
  /\bwhat year (of|are you)\b/, /\b(penultimate|final)[- ]year (student|undergraduate)\b.*\?$/,
  /\b(start date|notice period|available to start|availability)\b/, /\bwhen (can|could|would) you start\b/,
  /\b(how|where) did you (hear|find out|learn) (about|of)\b/,
  /\bhave you (previously|ever|already) (applied|worked for|interned with|been employed)\b/,
  /\b(criminal (record|convictions?)|unspent convictions?)\b/,
  /\b(willing|able|happy|prepared) to (relocate|travel)\b/, /\bpreferred (location|office|start date)\b/,
  /\bwhich (office|location|city) (would|do|are)\b/,
  /\b(salary expectations?|expected salary)\b/, /\b(extenuating|mitigating) circumstances\b/, /\bdriving licen[cs]e\b/,
  /\b(which|what) (programming |coding |spoken |foreign )?languages (do|can|are|have) you\b/,
  /\breasonable adjustments?\b/, /\b(full name|email address|phone number|contact details|date of birth|home address)\b/,
  /\b(which|what) (university|school|course|degree|subject)s? (are|do|did|have|will) you\b/,
];
const BEHAVIORAL_STRONG = [
  /\b(tell|talk) (us|me) (about|through) (a|an|one) (time|occasion|situation|example|instance)\b/,
  /\b(describe|give|share|provide|outline|discuss|detail) (us )?(with )?(a|an|one|two|some)? ?(specific |recent |real |real-life |concrete )?(example|instance|occasion|situation|time)s?\b/,
  /\ba time (when |where |that )?(you|your)\b/, /\b(an )?(occasion|situation|instance) (when|where|in which|that)\b/,
  /\bexamples? of (a time |when |where |how |an occasion )?(you|your)\b/,
  /\bwhen have you\b/, /\bhave you ever\b/,
  /\bhow have you (demonstrated|shown|developed|used|handled|dealt|applied|built|led)\b/,
];
const COMMERCIAL = [
  /\bcommercial (awareness|issue|trend|challenge|development|news|story|topic)s?\b/,
  /\b(a|an|one|the|recent|current|significant|major|notable) (\w+ )?(deal|transaction|merger|acquisition|ipo|buyout|news story|news item|story|development|trend|headline|current affairs|business (news|story|event))s?\b(?! (you|your) )/,
  /\b(news|business|financial|market|economic|industry|sector) (story|stories|article|event|events|development|developments|trend|trends|headline)\b/,
  /\b(trends?|challenges?|issues?|threats?|opportunit(y|ies)|risks?|developments?|changes?|disruption) (facing|affecting|shaping|impacting|for|in|within) (the |our |this |a |your |uk |global )?(\w+ )?(industry|industries|sector|sectors|market|markets|economy|firm|firms|business|profession|clients)\b/,
  /\b(how|why) (has|have|will|would|might|could|does|do|is|are) .{1,80}\b(affect|impact|disrupt|shape|change|transform|influence)s? (the |our |this |a |uk |global )?(\w+ )?(industry|sector|market|markets|business|firm|profession|economy|clients|legal|banking|consulting|retail)\b/,
  /\b(pitch|recommend) (us |me )?(a|an|one) (stock|share|investment|company|trade|idea|business)\b/,
  /\b(which|what) (company|stock|share|asset)s? would you (invest|buy|recommend|short)\b/, /\bwould you invest\b/,
  /\b(interest rates?|inflation|recession|monetary policy|geopolitic\w*|tariffs?|exchange rates?)\b/,
  /\bmarket (size|sizing|share|conditions|volatility|entry)\b/, /\bsize of the\b.*\bmarket\b/,
  /\bregulatory (change|changes|development|developments|environment)\b/, /\bbusiness model\b/, /\bcompetitors?\b/,
];
const MOTIVATION = [
  /\bwhy (do|did|have|would|are|were|will) you (want|wish|like|apply|applied|applying|choose|chosen|chose|select|selected|interested|considering|pursuing|pursue|decide|decided|keen|drawn|attracted|see)\b/,
  /\bwhy (are|were) you (so )?(interested|drawn|attracted|applying|keen|excited)\b/,
  /\bwhy (this|our|the|us|a career|work|working|join|joining|apply|applying)\b/,
  /^why [\p{L}\p{N}&.'’ -]{1,40}\??$/u,
  /\bwhy (should|would) we (hire|choose|select|recruit|offer|pick)\b/,
  /\bwhat (attracts|attracted|draws|drew|interests|interested|excites|excited|motivates|motivated|appeals to|inspired|inspires|led) (you|to you)\b/,
  /\bwhat (makes|made) you (want|choose|chose|decide|interested|apply|a good|the right|the best|suitable|stand out|a strong)\b/,
  /\b(motivation|motivations|motivated|reasons?) (for|to|behind) (apply|applying|join|joining|choosing|this|your|pursuing)\b/,
  /\bwhat do you (hope|expect|want|wish|aim) to (gain|learn|achieve|get|develop|take away)\b/,
  /\bwhere do you see yourself\b/, /\b(career|long-term|future|professional) (goals|aspirations|plans|ambitions|objectives)\b/,
  /\b(which|what) (\w+ )?(division|divisions|team|teams|area|areas|practice|practices|department|departments|business area|business line|stream|track|function|office|seat|seats|desk|group|programme|pathway|rotation)s? .{0,80}\bwhy\b/,
  /\bwhat do you know about (us|our|the firm|the company|the bank|the organisation|the organization|this firm|this company)\b/,
  /\b(good|great|strong|right) fit\b/, /\bfit (for|with) (this|the|our)\b/, /\bsuitab(le|ility) for\b/,
  /\bwhat (would|could|will) you bring to\b/, /\bwhat can you (offer|bring)\b/,
  /\binterested in (this|the|our|working|a career|joining|applying)\b/,
];
const TECH_TERMS = /\b(algorithms?|data structures?|complexity|big[- ]o|system design|apis?|databases?|sql|python|java|javascript|typescript|c\+\+|c#|rust|golang|programming|coding|code|software|machine learning|neural networks?|cloud|aws|azure|kubernetes|docker|git|linux|statistics|statistical|regression|excel|vba|financial model(l)?ing|valuation|value a|dcf|discounted cash flows?|wacc|ebitda|balance sheet|income statement|cash flow statement|accounting|derivatives?|options? pricing|bonds?|yield curve|duration|black[- ]scholes|enterprise value|lbo|leveraged buyout|circuits?|cad|matlab|technical|technology stack|hash (maps?|tables?)|threads?|processes|recursion|encryption|network(ing)? protocols?|tcp|http|pid controller|thermodynamics|stress analysis)\b/;
const TECHNICAL = [
  /\b(what is|what's|what are) the difference between\b/, /\bdifference between\b/,
  /\bwalk (us|me) through\b/,
  /\bhow would you (design|build|implement|value|price|calculate|estimate|model|test|debug|optimi[sz]e|scale|structure|architect|code|program|forecast)\b/,
  /\bhow (does|do|would|could|might|is|are) (a|an|the|you) .{0,60}\b(work|works|calculated|built|priced|valued|measured|implemented)\b/,
];
const TECH_FRAMING = /\b(explain|describe|outline|discuss|tell (us|me) about|talk (us|me) through|what is|what's|what are|how (does|do|would|is|are|can)|define|calculate|estimate|which|design)\b/;
const BEHAVIORAL_WEAK = [
  /\b(greatest|biggest|proudest|most significant|main) (achievement|accomplishment|challenge|failure|mistake|setback|strength|weakness|regret)s?\b/,
  /\b(your|an|one) (achievement|accomplishment)s?\b/, /\bproud of\b/,
  /\b(strengths?|weakness|weaknesses)\b/,
  /\b(challenge|setback|obstacle|difficulty|problem|conflict|mistake|failure|disagreement)s? (you|that you|you've|you have) (faced|overcame|overcome|encountered|had|made|solved|resolved|experienced)\b/,
  /\bdescribe (a|an|one|your) (challenge|setback|failure|mistake|conflict|disagreement|difficult|achievement|accomplishment|leadership|teamwork)\b/,
  /\bhow (do|would|did) you (handle|deal with|manage|cope with|respond to|react to|prioriti[sz]e|resolve|approach working)\b/,
  /\bwhat (would|did) you do (if|when)\b/,
  /\bdemonstrat(e|es|ed|ing) (your|that you|how you)\b/,
];

function normaliseQuestion(text) {
  return String(text ?? '').toLowerCase().replace(/[‘’‛`´]/gu, "'").replace(/[“”„]/gu, '"').replace(/\s+/gu, ' ').trim();
}

/**
 * Classifies an application question so checks can apply the right expectations.
 * @param {string} text question text
 * @returns {'factual'|'motivation'|'behavioral'|'technical'|'commercial'|'other'}
 */
export function classifyQuestion(text) {
  const q = normaliseQuestion(text);
  if (!q) return 'other';
  const any = rules => rules.some(rule => rule.test(q));
  if (any(OTHER_STRONG)) return 'other';
  if (any(FACTUAL_IMMIGRATION)) return 'factual';
  if (!/\bwhy\b/.test(q) && any(FACTUAL)) return 'factual';
  if (any(BEHAVIORAL_STRONG)) return 'behavioral';
  if (any(COMMERCIAL)) return 'commercial';
  if (any(MOTIVATION)) return 'motivation';
  if (any(TECHNICAL) || (TECH_TERMS.test(q) && TECH_FRAMING.test(q))) return 'technical';
  if (any(BEHAVIORAL_WEAK)) return 'behavioral';
  return 'other';
}

// ---------------------------------------------------------------------------
// Generic and AI-sounding phrases
// ---------------------------------------------------------------------------

function phrasePattern(label) {
  const source = label.trim().split(/\s+/u).map(word => word
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/'/g, "['’]")
    .replace(/-/g, '[-‐‑ ]?')).join('\\s+');
  return new RegExp(`${BOUND_START}${source}${BOUND_END}`, 'iu');
}
const p = (label, source) => Object.freeze({ label, pattern: source ? new RegExp(`${BOUND_START}(?:${source})${BOUND_END}`, 'iu') : phrasePattern(label) });

/**
 * Curated phrases that read as generic or machine-written in application prose, aligned
 * with the skills' avoid list. Each entry is `{ label, pattern, minCount? }`:
 * - `label` is short and human-readable (show `AI_PHRASES.map(entry => entry.label)` to a model);
 * - `pattern` is case-insensitive, Unicode-aware and bounded by word edges (non-global, so
 *   `.test()` is safe);
 * - `minCount` (em dashes only) means it fires only at that many uses in one text.
 * Multi-word phrases are listed freely. Single words only when they are clearly filler
 * ("delve", "tapestry", "synergy"); common words such as "crucial", "vital", "robust" or
 * "highlight" are never flagged alone, and verbs with a legitimate noun sense ("leverage"
 * in finance, "foster care") are matched only in their filler use.
 */
export const AI_PHRASES = Object.freeze([
  // Openers and closers
  p('I am writing to express my interest', "i(?:\\s+am|['’]m)\\s+writing\\s+to\\s+express\\s+my\\s+(?:keen\\s+|strong\\s+|sincere\\s+|great\\s+)?interest"),
  p('I would like to express my interest', "i\\s+would\\s+like\\s+to\\s+express\\s+my\\s+(?:keen\\s+|strong\\s+|sincere\\s+)?interest"),
  p('I am excited to apply', "i(?:\\s+am|['’]m)\\s+(?:so\\s+|very\\s+|really\\s+|incredibly\\s+|extremely\\s+)?excited\\s+to\\s+apply"),
  p('I am thrilled', "i(?:\\s+am|['’]m)\\s+(?:so\\s+|absolutely\\s+|truly\\s+|really\\s+)?thrilled"),
  p('I have always been fascinated by', "i(?:\\s+have|['’]ve)\\s+always\\s+been\\s+(?:fascinated|passionate|captivated|enthralled|intrigued)"),
  p('ever since I was a child', 'ever\\s+since\\s+i\\s+was\\s+(?:a\\s+child|young|little|a\\s+kid)'),
  p('from a young age'),
  p("in today's fast-paced world", "in\\s+today['’]s\\s+(?:rapidly|ever|fast|increasingly|highly|constantly)[-‐‑ ]?(?:evolving|changing|paced|competitive|digital|connected)"),
  p('I believe I would be a great fit', 'i\\s+(?:believe|think|feel|am\\s+confident)\\s+(?:that\\s+)?i\\s+(?:would|will)\\s+be\\s+(?:a\\s+)?(?:great|perfect|ideal|excellent|strong|good|natural)\\s+fit'),
  p('I look forward to the opportunity to contribute', 'look(?:ing)?\\s+forward\\s+to\\s+the\\s+(?:opportunity|chance)\\s+to\\s+contribute'),
  // Hype about the employer
  p('industry-leading', 'industry[-‐‑ ]leading'),
  p('world-class', 'world[-‐‑ ]class'),
  p('renowned', '(?:world[-‐‑ ]?)?renowned'),
  p('esteemed'),
  p('prestigious'),
  p('cutting-edge', 'cutting[-‐‑ ]edge'),
  p('innovative company', '(?:an?|your|the)\\s+(?:truly\\s+|highly\\s+|incredibly\\s+)?innovative\\s+(?:company|firm|organi[sz]ation|business|bank|culture|environment|team|leader|workplace)'),
  p('innovative solutions'),
  p('fast-paced environment', 'fast[-‐‑ ]?paced\\s+(?:environment|world|industry|setting|workplace)'),
  p('at the forefront', 'at\\s+the\\s+(?:very\\s+)?forefront(?:\\s+of)?'),
  p('unique opportunity'),
  p('vibrant culture', 'vibrant\\s+(?:culture|community|team|environment|workplace)'),
  p('ever-evolving landscape', '(?:ever[-‐‑ ](?:evolving|changing)|rapidly\\s+(?:evolving|changing)|constantly\\s+(?:evolving|changing))\\s+(?:landscape|world|industry|field|environment)'),
  p('bustling'),
  // Hype about the student
  p('passionate about'),
  p('deeply passionate'),
  p('highly motivated', 'highly[-‐‑ ]motivated'),
  p('team player'),
  p('results-driven', 'results[-‐‑ ](?:driven|oriented|focused)'),
  p('go-getter', 'go[-‐‑ ]getter'),
  p('self-starter', 'self[-‐‑ ]starter'),
  p('proven track record'),
  p('quick learner', '(?:quick|fast|rapid)\\s+learner'),
  p('wealth of experience', 'wealth\\s+of\\s+(?:experience|knowledge|expertise)'),
  p('thrive under pressure', 'thriv(?:e|es|ed|ing)\\s+(?:under\\s+pressure|in\\s+(?:a\\s+)?(?:fast[-‐‑ ]?paced|dynamic|high[-‐‑ ]pressure))'),
  p('think outside the box', '(?:think|thinking)\\s+outside\\s+(?:of\\s+)?the\\s+box'),
  p('hit the ground running'),
  p('wear many hats'),
  p('above and beyond'),
  p('second to none'),
  p('valuable asset'),
  p('ideal candidate', '(?:an|the)\\s+ideal\\s+candidate'),
  p('perfect fit', 'a\\s+perfect\\s+fit'),
  p('keen eye for detail', '(?:keen|sharp)\\s+eye\\s+for\\s+detail'),
  p('meticulous attention to detail'),
  p('I possess', 'i\\s+(?:believe\\s+i\\s+)?possess'),
  p('dream job', 'dream\\s+(?:job|company|firm|role|career)'),
  // AI vocabulary used as filler
  p('delve', 'delv(?:e|es|ed|ing)'),
  p('leverage (verb)', '(?:to|will|can|could|would|i|we|and)\\s+leverage|leverag(?:e|es|ed|ing)\\s+(?:my|our|their|his|her|its|this|these|those|your)'),
  p('harness', 'harness(?:es|ed|ing)?\\s+(?:the\\s+power\\s+of|my|our|their|the|this|these|its|his|her)'),
  p('foster', 'foster(?:s|ed|ing)?\\s+(?:a\\s+(?:culture|sense|spirit|collaborative|strong)|an\\s+(?:environment|atmosphere|inclusive|open)|collaboration|innovation|growth|teamwork|relationships|inclusion|inclusivity|creativity|connections|engagement|trust)'),
  p('bolster', 'bolster(?:s|ed|ing)?'),
  p('underscore', 'underscor(?:e|es|ed|ing)'),
  p('showcase', 'showcas(?:e|es|ed|ing)\\s+(?:my|our|their|his|her|the|this|these|its)'),
  p('embark on a journey', 'embark(?:s|ed|ing)?\\s+(?:on|upon)'),
  p('exciting journey', '(?:exciting|incredible|rewarding|transformative|fulfilling)\\s+journey'),
  p('unwavering', 'unwavering(?:ly)?'),
  p('resonate with', 'resonat(?:e|es|ed|ing)\\s+(?:deeply\\s+|strongly\\s+|so\\s+much\\s+)?with'),
  p('aligns perfectly with my values', 'align(?:s|ed|ing)?\\s+(?:perfectly|seamlessly|flawlessly)\\s+with|align(?:s|ed)?\\s+(?:closely\\s+|strongly\\s+)?with\\s+my\\s+(?:own\\s+|personal\\s+|core\\s+)?values'),
  p('realm', '(?:the\\s+)?realms?\\s+of'),
  p('tapestry', 'tapestr(?:y|ies)'),
  p('testament', '(?<!(?:old|new)\\s)testaments?'),
  p('synergy', 'synerg(?:y|ies|istic)'),
  p('holistic approach', 'holistic\\s+(?:approach|understanding|view|perspective|manner|way|outlook)'),
  p('multifaceted', 'multi[-‐‑ ]?faceted'),
  p('elevate', 'elevat(?:e|es|ed|ing)\\s+(?:my|our|the|their|your|this|its)'),
  p('myriad'),
  p('plethora'),
  p('intricacies'),
  p('navigate the complexities', 'navigat(?:e|ing)\\s+the\\s+(?:complexities|intricacies)'),
  p('unlock my full potential', 'unlock(?:ing)?\\s+(?:my|your|their|its|the)\\s+(?:full\\s+)?potential'),
  p('game-changer', 'game[-‐‑ ]?chang(?:er|ers|ing)'),
  p('paradigm shift'),
  p('nuanced understanding'),
  p('comprehensive understanding'),
  p('valuable insights', 'valuable\\s+insights?'),
  p('invaluable experience', 'invaluable\\s+(?:experience|insights?|skills|lessons|opportunity)'),
  p('honed my skills', 'hon(?:e|ed|ing)\\s+my'),
  p('make a meaningful impact', 'make\\s+a\\s+(?:meaningful|lasting|real|significant|tangible)\\s+(?:impact|difference|contribution)'),
  p('drive innovation', 'driv(?:e|es|ing)\\s+innovation'),
  p('excited by the prospect of', 'excited\\s+(?:about|by)\\s+the\\s+prospect\\s+of'),
  p('commitment to excellence', '(?:commitment\\s+to|pursuit\\s+of|strive\\s+for|striving\\s+for|dedication\\s+to)\\s+excellence'),
  p('relentless pursuit'),
  p('to the next level'),
  p('in conclusion'),
  p('it is worth noting', "(?:it\\s+is|it['’]s)\\s+(?:worth\\s+noting|important\\s+to\\s+note)"),
  // Patterns
  p('stands as / serves as a …', '(?:stands?|stood|standing)\\s+as\\s+(?:a|an|the)(?:\\s+testament\\s+to)?|(?:serves?|served|serving)\\s+as\\s+(?:a|an)\\s+(?:testament|reminder|catalyst|cornerstone|bridge|beacon|springboard|foundation|reflection|platform|gateway)(?:\\s+(?:to|of|for))?'),
  p('plays a pivotal role', '(?:play(?:s|ed|ing)?\\s+an?\\s+(?:pivotal|crucial|vital|instrumental)\\s+role)|pivotal\\s+roles?|crucial\\s+role'),
  p(', highlighting my …', '(?<=,\\s{0,3})(?:highlighting|showcasing|underscoring|emphasi[sz]ing|reinforcing)\\s+(?:my|our|their|the|a|an|how)'),
  p('not only … but also', 'not\\s+only\\s+[^.!?\\n]{1,120}?\\s+but\\s+also'),
  p("it's not just X, it's Y", "(?:it|this)(?:['’]s|\\s+is)\\s+not\\s+(?:just|only|simply)\\s+(?:about\\s+)?[^.!?\\n]{1,80}?[,;:—–-]\\s*(?:it|this)(?:['’]s|\\s+is)"),
  p('This experience taught me the importance of', '(?:this|that|the)\\s+(?:experience|role|project|internship|opportunity|placement)\\s+(?:has\\s+|really\\s+)?taught\\s+me\\s+the\\s+(?:importance|value)\\s+of'),
  Object.freeze({ label: 'three or more em dashes', pattern: /—/iu, minCount: 3 }),
]);

// ---------------------------------------------------------------------------
// British and American spelling
// ---------------------------------------------------------------------------

// -ise verbs: the stem (ending in "is") plus extra suffixes beyond e/es/ed/ing.
// Only verbs where the -ize form is not also the usual British spelling of a different
// word. Words spelt -ise in both varieties (advertise, advise, comprise, compromise,
// exercise, supervise, surprise, revise, enterprise, expertise) are never listed.
const ISE_STEMS = [
  'organis:ation,ations,ational,er,ers', 'recognis:able,ably', 'realis:ation,ations', 'prioritis:ation', 'specialis:ation,ations,t',
  'optimis:ation,ations', 'maximis:ation', 'minimis:ation', 'summaris:', 'emphasis:', 'apologis:', 'criticis:', 'standardis:ation',
  'customis:ation,able', 'utilis:ation', 'categoris:ation', 'finalis:', 'visualis:ation,ations', 'characteris:ation', 'capitalis:ation',
  'mobilis:ation', 'modernis:ation', 'authoris:ation,ations', 'centralis:ation', 'memoris:', 'publicis:', 'socialis:', 'stabilis:ation',
  'synthesis:', 'sympathis:', 'familiaris:', 'globalis:ation', 'industrialis:ation', 'digitis:ation', 'monetis:ation', 'incentivis:',
  'energis:', 'jeopardis:', 'legitimis:', 'scrutinis:', 'revolutionis:', 'hospitalis:ation', 'popularis:', 'hypothesis:', 'theoris:',
  'normalis:ation', 'harmonis:ation', 'commercialis:ation', 'conceptualis:ation', 'contextualis:', 'rationalis:ation', 'neutralis:',
  'privatis:ation', 'randomis:ation', 'personalis:ation', 'itemis:', 'patronis:',
];
// Explicit pairs [en-GB, en-US]. Each line is one word family with its inflections.
// Excluded as ambiguous: programme/program, licence/license, practise/practice,
// cheque/check, tyre/tire, kerb/curb, storey/story, draught/draft, metre/meter,
// grey/gray, judgement/judgment, ageing/aging, catalogue, dialogue, analogue,
// artefact, cancelled, "analyses" (also a plural noun), labour (Labor proper nouns),
// harbour (Pearl Harbor), maths/math (code identifiers).
const EXPLICIT = `
colour:color colours:colors coloured:colored colouring:coloring colourful:colorful
behaviour:behavior behaviours:behaviors behavioural:behavioral behaviourally:behaviorally
favour:favor favours:favors favoured:favored favouring:favoring favourite:favorite favourites:favorites favourable:favorable favourably:favorably unfavourable:unfavorable
honour:honor honours:honors honoured:honored honouring:honoring honourable:honorable
neighbour:neighbor neighbours:neighbors neighbouring:neighboring neighbourhood:neighborhood neighbourhoods:neighborhoods
rumour:rumor rumours:rumors
endeavour:endeavor endeavours:endeavors endeavoured:endeavored endeavouring:endeavoring
flavour:flavor flavours:flavors flavoured:flavored
vapour:vapor odour:odor odours:odors vigour:vigor rigour:rigor armour:armor saviour:savior parlour:parlor splendour:splendor candour:candor demeanour:demeanor humour:humor humoured:humored savour:savor savoury:savory
centre:center centres:centers centred:centered centring:centering
theatre:theater theatres:theaters fibre:fiber fibres:fibers litre:liter litres:liters calibre:caliber sombre:somber spectre:specter lustre:luster
kilometre:kilometer kilometres:kilometers centimetre:centimeter centimetres:centimeters millimetre:millimeter millimetres:millimeters
manoeuvre:maneuver manoeuvres:maneuvers manoeuvred:maneuvered manoeuvring:maneuvering
analyse:analyze analysed:analyzed analysing:analyzing analyser:analyzer paralyse:paralyze paralysed:paralyzed catalyse:catalyze catalysed:catalyzed
defence:defense defences:defenses defenceless:defenseless offence:offense offences:offenses pretence:pretense
paediatric:pediatric paediatrics:pediatrics paediatrician:pediatrician paediatricians:pediatricians
anaemia:anemia anaemic:anemic anaesthetic:anesthetic anaesthetics:anesthetics anaesthesia:anesthesia anaesthetist:anesthetist
haemoglobin:hemoglobin haematology:hematology haemorrhage:hemorrhage leukaemia:leukemia oestrogen:estrogen
orthopaedic:orthopedic orthopaedics:orthopedics gynaecology:gynecology oesophagus:esophagus diarrhoea:diarrhea
enrol:enroll enrols:enrolls enrolment:enrollment enrolments:enrollments
fulfil:fulfill fulfils:fulfills fulfilment:fulfillment instalment:installment instalments:installments
skilful:skillful skilfully:skillfully wilful:willful
travelled:traveled travelling:traveling traveller:traveler travellers:travelers
modelled:modeled modelling:modeling labelled:labeled labelling:labeling fuelled:fueled fuelling:fueling
counselling:counseling counsellor:counselor counsellors:counselors levelled:leveled levelling:leveling
signalled:signaled signalling:signaling channelled:channeled channelling:channeling totalled:totaled
jewellery:jewelry marvellous:marvelous woollen:woolen
aluminium:aluminum plough:plow ploughed:plowed sceptical:skeptical sceptic:skeptic sceptics:skeptics scepticism:skepticism
moustache:mustache pyjamas:pajamas aeroplane:airplane aeroplanes:airplanes cosy:cozy mould:mold moulds:molds moulded:molded moulding:molding
`;

// Word families ("organise", "organised", "organisation" …) let one writing sample that
// uses a variant cover its inflections too.
const SPELLING_FAMILY = new Map();
function buildSpellingPairs() {
  const pairs = [];
  const add = (gb, us, family) => { pairs.push([gb, us]); SPELLING_FAMILY.set(gb, family); SPELLING_FAMILY.set(us, family); };
  for (const entry of ISE_STEMS) {
    const [stem, extra] = entry.split(':');
    const us = `${stem.slice(0, -1)}z`;
    for (const suffix of ['e', 'es', 'ed', 'ing', ...extra.split(',').filter(Boolean)]) add(stem + suffix, us + suffix, `ise:${stem}`);
  }
  let head = '';
  for (const token of EXPLICIT.trim().split(/\s+/u)) {
    const [gb, us] = token.split(':');
    let shared = 0;
    while (shared < gb.length && gb[shared] === head[shared]) shared++;
    if (!head || shared < Math.max(5, head.length - 3)) head = gb;
    add(gb, us, `word:${head}`);
  }
  return Object.freeze(pairs.map(pair => Object.freeze(pair)));
}

/**
 * Unambiguous `[en-GB, en-US]` spelling pairs, inflections included. Used by the
 * `spelling_variant` check, which fires only when the profile picks en-GB or en-US.
 */
export const SPELLING_PAIRS = buildSpellingPairs();

const SPELLING_INDEX = (() => {
  const toGb = new Map(); const toUs = new Map();
  for (const [gb, us] of SPELLING_PAIRS) { toGb.set(us, gb); toUs.set(gb, us); }
  const alternation = words => [...words].sort((a, b) => b.length - a.length).join('|');
  return {
    'en-GB': { wrong: toGb, regex: new RegExp(`${BOUND_START}(?:${alternation(toGb.keys())})${BOUND_END}`, 'giu'), wrongName: 'US', rightName: 'UK English (en-GB)' },
    'en-US': { wrong: toUs, regex: new RegExp(`${BOUND_START}(?:${alternation(toUs.keys())})${BOUND_END}`, 'giu'), wrongName: 'UK', rightName: 'US English (en-US)' },
    any: new RegExp(`${BOUND_START}(?:${alternation([...toGb.keys(), ...toUs.keys()])})${BOUND_END}`, 'giu'),
    gb: new Set(toUs.keys()),
  };
})();

// The text of each writing sample, with URLs, email addresses and code spans blanked out.
function maskedSamples(profile) {
  return asArray(profile?.writingSamples).map(sample => (isText(sample?.text) ? maskNonProse(sample.text) : '')).filter(Boolean);
}

/**
 * Labels of the AI_PHRASES entries that the student's own writing samples use. An entry with
 * `minCount` (em dashes) counts only when one sample reaches that count. checkDraft never
 * flags these phrases, so the get_voice tool shows the same list. Never throws for odd input.
 * @param {{ writingSamples?: {text: string}[] }|null|undefined} profile
 * @returns {string[]} labels in AI_PHRASES order
 */
export function phrasesInSamples(profile) {
  const samples = maskedSamples(profile);
  return AI_PHRASES
    .filter((entry, index) => samples.some(sample => [...sample.matchAll(AI_PHRASE_GLOBAL[index])].length >= (entry.minCount ?? 1)))
    .map(entry => entry.label);
}

/**
 * What the student's own writing samples show about their voice:
 * - `phrases`: labels of the AI_PHRASES entries the samples use (see phrasesInSamples);
 * - `spelling`: per word family, how often the samples use the British and US variants.
 * A phrase or spelling the student writes that way themselves is their voice, not an AI tell.
 */
function voiceOf(profile) {
  const samples = maskedSamples(profile);
  const phrases = new Set(phrasesInSamples(profile));
  const spelling = new Map();
  for (const sample of samples) {
    for (const match of sample.matchAll(SPELLING_INDEX.any)) {
      const word = match[0].toLowerCase();
      const family = SPELLING_FAMILY.get(word);
      if (!spelling.has(family)) spelling.set(family, { gb: 0, us: 0 });
      spelling.get(family)[SPELLING_INDEX.gb.has(word) ? 'gb' : 'us']++;
    }
  }
  return { phrases, spelling };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const isText = value => typeof value === 'string';
const asArray = value => (Array.isArray(value) ? value : []);
const limitOf = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
const quote = text => `"${String(text).replace(/\s+/gu, ' ').trim()}"`;

/** Blanks out URLs, email addresses and `code spans` (same length) so word checks ignore them. */
function maskNonProse(text) {
  const blank = match => ' '.repeat(match.length);
  // The email pattern starts only at the beginning of a token: without the lookbehind it
  // retries from every character of a long word and goes quadratic.
  return text.replace(/`[^`\n]*`/gu, blank).replace(/\b(?:https?:\/\/|www\.)\S+/giu, blank).replace(/(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu, blank);
}

const PLACEHOLDERS = [
  { label: '[CONFIRM', regex: /\[\s*confirm/iu }, { label: '[TODO', regex: /\[\s*todo/iu }, { label: '[Answer required', regex: /\[\s*answer required/iu },
  { label: '[INSERT', regex: /\[\s*insert/iu }, { label: 'XXX', regex: /XXX/u }, { label: '[Company', regex: /\[\s*company/iu }, { label: '{{', regex: /\{\{/u },
  { label: '[YOUR', regex: /\[\s*your(?![\p{L}\p{N}_])/iu }, // "[YOUR REASON: …]", left for the student to fill in
];
function placeholderFound(text) {
  return PLACEHOLDERS.filter(item => item.regex.test(text)).map(item => item.label);
}

const SALUTATION = /^(?:dear\b|to whom\b|hi\b|hello\b|re:|subject:|ref:)/iu;
const GENERIC_OPENINGS = [
  /^i(?:\s+am|['’]m)\s+writing\s+(?:to|in|with\s+regard|regarding|because|as)\b/iu,
  /^i(?:\s+am|['’]m)\s+(?:so\s+|very\s+|extremely\s+|really\s+|truly\s+|incredibly\s+)?(?:excited|thrilled|delighted|pleased|eager|keen|happy|honou?red)\s+(?:to\s+(?:apply|be\s+applying|submit|present|express|have\s+the\s+opportunity|put\s+myself\s+forward)|about\s+the\s+opportunity|for\s+the\s+opportunity)\b/iu,
  /^i\s+(?:would|wish)\s+(?:like\s+)?to\s+(?:apply|express|submit|take\s+this\s+opportunity|be\s+considered|put\s+myself\s+forward)\b/iu,
  /^please\s+(?:accept|find|consider)\s+(?:this|my|the|enclosed|attached)\b/iu,
  /^my\s+name\s+is\b/iu,
  /^it\s+is\s+with\s+(?:great|much|immense|genuine)\s+(?:pleasure|enthusiasm|excitement|interest)\b/iu,
  /^i\s+(?:was|am)\s+(?:so\s+|very\s+)?(?:thrilled|excited|delighted)\s+to\s+(?:see|discover|learn|come\s+across|find|read)\b/iu,
  /^(?:ever\s+since\s+i\s+was|from\s+a\s+young\s+age|since\s+i\s+was\s+(?:a\s+child|young|little))\b/iu,
  /^as\s+an?\s+(?:highly\s+|extremely\s+|very\s+)?(?:motivated|passionate|dedicated|driven|ambitious|enthusiastic|hard[-‐ ]?working)\s+(?:and\s+[\p{L}-]+\s+)?(?:individual|student|graduate|person|candidate|undergraduate)\b/iu,
  /^in\s+today['’]s\s+(?:rapidly|ever|fast|increasingly|constantly)\b/iu,
];

/** Finds where the body text starts (after salutation/address/date lines) and tests generic openings there. */
function genericOpening(text) {
  let offset = 0;
  const lines = text.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    const words = countWords(trimmed);
    const skippable = !trimmed || SALUTATION.test(trimmed) || (words <= 8 && !/[.!?]["'”’)]?$/u.test(trimmed) && lines.length > 1 && !/^[a-z]/u.test(trimmed));
    if (!skippable) break;
    offset += line.length + 1;
    if (offset >= text.length) return null;
  }
  const body = text.slice(offset).replace(/^\s+/u, '');
  const start = text.length - text.slice(offset).replace(/^\s+/u, '').length;
  for (const pattern of GENERIC_OPENINGS) {
    const match = pattern.exec(body);
    if (match) {
      const sentenceEnd = body.search(/[.!?](?:\s|$)/u);
      return { start, end: start + (sentenceEnd === -1 ? body.length : sentenceEnd + 1), text: match[0] };
    }
  }
  return null;
}

const AI_PHRASE_GLOBAL = AI_PHRASES.map(entry => new RegExp(entry.pattern.source, `${entry.pattern.flags}g`));

/**
 * Phrase hits in order of first appearance, one per AI_PHRASES entry. Overlapping matches
 * ("thrive in a fast-paced environment") count once, for the earliest and longest match.
 * Matches inside an already-flagged generic opening are skipped, and so are entries the
 * student uses in their own writing samples (`voice.phrases`).
 */
function phraseHits(text, opening, voice, masked = maskNonProse(text)) {
  const spans = [];
  const counted = [];
  AI_PHRASES.forEach((entry, index) => {
    if (voice.phrases.has(entry.label)) return;
    const matches = [...masked.matchAll(AI_PHRASE_GLOBAL[index])].filter(match => !(opening && match.index >= opening.start && match.index < opening.end));
    if (entry.minCount) { if (matches.length >= entry.minCount) counted.push({ entry, count: matches.length, start: matches[0].index, text: '—' }); return; }
    for (const match of matches) spans.push({ entry, start: match.index, end: match.index + match[0].length });
  });
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const byEntry = new Map();
  let reach = -1;
  for (const span of spans) {
    if (span.start < reach) continue;
    reach = span.end;
    const hit = byEntry.get(span.entry);
    if (hit) hit.count++;
    else byEntry.set(span.entry, { entry: span.entry, count: 1, start: span.start, text: text.slice(span.start, span.end) });
  }
  return [...byEntry.values(), ...counted].sort((a, b) => a.start - b.start);
}

function atSentenceStart(text, index) {
  for (let i = index - 1; i >= 0; i--) {
    const char = text[i];
    if (char === ' ' || char === '\t' || /["'“‘(\[]/u.test(char)) continue;
    return /[\n.!?:;•*\-–—]/u.test(char);
  }
  return true;
}
function matchCase(model, word) {
  if (model === model.toUpperCase()) return word.toUpperCase();
  if (model[0] === model[0].toUpperCase()) return word[0].toUpperCase() + word.slice(1);
  return word;
}
function spellingHits(text, spelling, voice, masked = maskNonProse(text)) {
  const index = SPELLING_INDEX[spelling];
  if (!index) return [];
  const seen = new Map();
  for (const match of masked.matchAll(index.regex)) {
    const found = text.slice(match.index, match.index + match[0].length);
    // Capitalised mid-sentence words are usually proper nouns ("World Health Organization",
    // "Lincoln Center"); all-caps words are usually headings or acronyms. Leave both alone.
    if (found.length > 1 && found === found.toUpperCase()) continue;
    if (found[0] !== found[0].toLowerCase() && !atSentenceStart(text, match.index)) continue;
    const key = found.toLowerCase();
    // The student's own samples consistently use this variant: it is their spelling.
    const own = voice.spelling.get(SPELLING_FAMILY.get(key));
    if (own && (spelling === 'en-GB' ? own.us > 0 && own.gb === 0 : own.gb > 0 && own.us === 0)) continue;
    if (!seen.has(key)) seen.set(key, { found, suggestion: matchCase(found, index.wrong.get(key)) });
  }
  return [...seen.values()].map(hit => ({ ...hit, wrongName: index.wrongName, rightName: index.rightName }));
}

const FIRST_PERSON = /(?<![\p{L}\p{N}_])(?:i|me|my|mine|myself|i['’](?:m|ve|d|ll))(?![\p{L}\p{N}_])/iu;
const LEGAL_SUFFIX = /\s*(?:,\s*)?\b(?:ltd|limited|plc|llp|llc|inc|incorporated|corp|corporation|co|company|group|holdings|international|uk|gmbh|s\.?a|ag|n\.?v|lp)\.?$/iu;
const GENERIC_FIRST_WORDS = new Set(['bank', 'banks', 'group', 'capital', 'global', 'international', 'the', 'british', 'national', 'first', 'royal', 'united', 'general', 'american', 'european', 'london', 'new', 'standard', 'central', 'state', 'city', 'great', 'north', 'south', 'east', 'west', 'university', 'department', 'ministry', 'office', 'health', 'digital', 'data', 'tech', 'technology', 'software', 'systems', 'partners', 'associates', 'consulting', 'advisory', 'law', 'legal', 'energy', 'financial', 'investment', 'investments', 'asset', 'management', 'insurance', 'securities', 'media', 'home', 'world', 'open', 'smart', 'blue', 'green', 'red', 'black', 'white', 'one', 'all']);

const MAX_COMPANY_CHARS = 100;

/** Name forms that count as "naming the company": full name, without legal suffix, initials, distinctive first word. */
function companyNameForms(company) {
  const forms = new Set();
  let name = company.replace(/\s+/gu, ' ').trim();
  // Real names are short; a pathological one is cut at a word boundary to bound the work.
  if (name.length > MAX_COMPANY_CHARS) name = name.slice(0, MAX_COMPANY_CHARS).replace(/\s+\S*$/u, '') || name.slice(0, MAX_COMPANY_CHARS);
  if (!name) return [];
  forms.add(name);
  for (let i = 0; i < 3; i++) { const stripped = name.replace(LEGAL_SUFFIX, '').trim(); if (!stripped || stripped === name) break; name = stripped; forms.add(name); }
  for (const form of [...forms]) {
    const words = form.split(/[\s&/-]+/u).filter(Boolean);
    if (words.length < 2) continue;
    const initials = words.filter(word => !/^(of|and|the|for|de|du|von|van)$/iu.test(word)).map(word => word[0]).join('');
    if (initials.length >= 2) forms.add(initials);
    const first = words[0].replace(/[^\p{L}\p{N}]/gu, '');
    if (first.length >= 4 && !GENERIC_FIRST_WORDS.has(first.toLowerCase())) forms.add(first);
  }
  return [...forms];
}
// Character kinds for name matching: word characters; combining marks (ignored, e.g. the dot
// "İ" keeps when lower-cased); joiners (spaces, dots, hyphens, ampersands, apostrophes); and
// anything else, which ends a run. ASCII is classified by code; other characters by property.
const WORD = 1; const MARK = 2; const JOINER = 3; const OTHER = 0;
const WORD_CHAR = /^[\p{L}\p{N}_]$/u; const MARK_CHAR = /^\p{M}$/u; const JOINER_CHAR = /^[\s.&'’-]$/u;
function charKind(source, index, code, width) {
  if (code < 128) {
    if ((code >= 97 && code <= 122) || (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || code === 95) return WORD;
    return code === 32 || (code >= 9 && code <= 13) || code === 46 || code === 38 || code === 39 || code === 45 ? JOINER : OTHER;
  }
  const char = source.slice(index, index + width);
  return WORD_CHAR.test(char) ? WORD : MARK_CHAR.test(char) ? MARK : JOINER_CHAR.test(char) ? JOINER : OTHER;
}
/**
 * The text lower-cased and compacted in one linear pass: runs of word characters joined only
 * by spaces, dots, hyphens, ampersands or apostrophes lose their joiners ("J.P. Morgan" →
 * "jpmorgan"), and any other character ends a run, which shows as "|" so nothing can match
 * across it. `starts` lists the offsets where words start; `isEnd` flags where they end.
 * A plain character loop with flat arrays, so text that is mostly punctuation, with tens of
 * thousands of tiny runs, stays cheap.
 */
function compactText(text) {
  const source = text.normalize('NFKC').toLowerCase();
  const parts = []; const starts = []; const ends = [];
  let length = 0; let inRun = false; let gap = true; let segment = -1;
  const flush = at => { if (segment !== -1) { parts.push(source.slice(segment, at)); length += at - segment; segment = -1; } };
  for (let i = 0; i < source.length;) {
    const code = source.codePointAt(i); const width = code > 0xFFFF ? 2 : 1;
    const kind = charKind(source, i, code, width);
    if (kind === WORD) {
      if (segment === -1) {
        if (gap) { if (inRun) ends.push(length); starts.push(length); }
        segment = i;
      }
      gap = false; inRun = true;
    } else {
      flush(i);
      if (kind === JOINER) gap = true;
      else if (kind === OTHER) {
        if (inRun) { ends.push(length); parts.push('|'); length += 1; inRun = false; }
        gap = true;
      }
    }
    i += width;
  }
  flush(source.length);
  if (inRun) ends.push(length);
  const isEnd = new Uint8Array(length + 1);
  for (const end of ends) isEnd[end] = 1;
  return { text: parts.join(''), starts, isEnd };
}
/**
 * Whether the text names the company in any of its forms. Letters must appear in order;
 * spaces, dots, hyphens, ampersands and apostrophes between them are optional, so
 * "J.P. Morgan", "JP Morgan" and "JPMorgan" all match; a match must start and end on word
 * boundaries. Linear in the text: each form is compared only at word starts.
 */
function namesCompany(text, company) {
  const forms = [...new Set(companyNameForms(company.normalize('NFKC')).map(form => form.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean))];
  if (!forms.length) return false;
  const compact = compactText(text);
  return forms.some(form => compact.starts.some(start => compact.isEnd[start + form.length] === 1 && compact.text.startsWith(form, start)));
}

// Fact categories that hold the student's own reasons: "motivation" and "interest" (the
// profile skill's categories, singular or plural) and "Career direction", the interview
// section whose motivation, direction and values answers are saved under that name.
const MOTIVATION_CATEGORIES = new Set(['motivation', 'motivations', 'interest', 'interests', 'career direction']);
// Students often file their key reason under another category ("A session at an insight day
// made me realise I'm more interested in advising companies than in trading" is an
// experience). These first-person cues mark a fact's content as a reason of their own. Each
// needs "I", "me" or "my" next to the verb, so third-person or negated wording ("I'm not
// interested in") does not count. Fixed words and single optional adverbs: linear in the text.
const APOS = "['’]";
const MOTIVATION_CUE = new RegExp(`${BOUND_START}(?:${[
  'made\\s+me\\s+(?:more\\s+)?(?:realise|realize|want|decide|choose|keen|interested)',
  `I(?:${APOS}m|\\s+am|(?:${APOS}ve|\\s+have)(?:\\s+always)?\\s+been|\\s+(?:became|got|grew|was|feel|felt))?(?:\\s+(?:really|more|most|particularly|especially|genuinely|very|increasingly|now|also|always))?\\s+(?:interested|drawn|keen|passionate|fascinated)\\s+(?:in|to|on|about|by)`,
  'I(?:\\s+(?:really|also|still|now|eventually|ultimately))?\\s+(?:want|hope|aim|plan|intend)\\s+to',
  // "I have wanted to … since", "I've always wanted to"; plain "I wanted to" is usually a story
  // ("I wanted to cut the bug count, so...").
  `I(?:(?:${APOS}ve|\\s+have)(?:\\s+(?:always|long))?|\\s+always)\\s+wanted\\s+to`,
  `I(?:${APOS}d|\\s+would)\\s+(?:really\\s+)?(?:like|love)\\s+to`,
  'I(?:\\s+(?:really|also|particularly|especially|genuinely))?\\s+(?:enjoy|enjoyed|love|loved)',
  'my\\s+(?:(?:long[\\s-]term|main|ultimate|career)\\s+)?(?:goal|aim|ambition)\\s+is',
  'what\\s+(?:excites|excited|interests|interested|motivates|motivated|drives|drew|draws|attracts|attracted)\\s+me',
  // "… matters to me because", "is important to me", "means a lot to me", "I care about".
  '(?:matters?|mattered)\\s+(?:so\\s+much\\s+|a\\s+lot\\s+|deeply\\s+)?to\\s+me',
  '(?:is|are|was|were)\\s+(?:really\\s+|very\\s+|so\\s+|deeply\\s+)?important\\s+to\\s+me',
  'means?\\s+(?:a\\s+lot|so\\s+much|everything|a\\s+great\\s+deal)\\s+to\\s+me',
  'I\\s+(?:really\\s+|deeply\\s+|genuinely\\s+)?care\\s+(?:deeply\\s+|a\\s+lot\\s+)?about',
  // "My reason for applying to consulting is…", "the reason I chose law", "why I applied".
  'my\\s+(?:main\\s+|real\\s+|key\\s+|biggest\\s+)?reasons?\\s+for\\s+(?:applying|choosing|wanting|joining|pursuing|studying|going\\s+into|moving\\s+into)',
  `(?:the\\s+reason|why)\\s+I(?:${APOS}m|\\s+am)?\\s+(?:want|wanted|chose|choose|applied|apply|applying)`,
].join('|')})${BOUND_END}`, 'giu');
// A cue is about the student's reasons only when it is about work. "I enjoyed the free pizza"
// or "As treasurer I aim to keep the society budget down" are not reasons to join an
// employer, so a cue counts only with one of these words in its sentence, within NEAR
// characters: the job, career, sector, employer, role, team or field.
const WORK_WORD = new RegExp(`${BOUND_START}(?:${[
  'work(?:s|ed|ing)?', 'jobs?', 'careers?', 'professions?', 'professional', 'vocation', 'sectors?', 'industr(?:y|ies)', 'fields?', 'disciplines?',
  'employers?', 'compan(?:y|ies)', 'firms?', 'organi[sz]ations?', 'business(?:es)?', 'clients?', 'customers?', 'roles?', 'positions?', 'teams?',
  'departments?', 'internships?', 'placements?', 'apprenticeships?', 'traineeships?', 'schemes?', 'programmes?', 'programs?',
  'bank\\p{L}*', 'financ\\p{L}*', 'fintech', 'invest\\p{L}*', 'trad(?:e|es|ing|ers?)', 'markets?', 'lend(?:ing|ers?)', 'insurance', 'actuar\\p{L}*',
  'account(?:ing|ancy|ants?)', 'audit\\p{L}*', 'tax(?:ation)?', 'advis\\p{L}*', 'advice', 'consult\\p{L}*', 'm&a', 'mergers?', 'acquisitions?',
  'law', 'legal', 'lawyers?', 'solicitors?', 'barristers?', 'tribunals?', 'engineer\\p{L}*', 'tech', 'technolog\\p{L}*', 'software', 'data', 'products?',
  'design\\p{L}*', 'research\\p{L}*', 'scien\\p{L}*', 'labs?', 'laborator(?:y|ies)', 'health\\p{L}*', 'medic\\p{L}*', 'nurs(?:e|es|ing)', 'pharma\\p{L}*',
  'clinical', 'teach\\p{L}*', 'educat\\p{L}*', 'public[\\s-]sector', 'public\\s+services?', 'civil\\s+service', 'government', 'polic(?:y|ies)', 'council',
  'charit(?:y|ies)', 'non[\\s-]?profits?', 'nhs', 'energy', 'climate', 'sustainab\\p{L}*', 'environmental', 'infrastructure', 'construction',
  'architect\\p{L}*', 'property', 'retail', 'logistics', 'manufactur\\p{L}*', 'marketing', 'sales', 'media', 'journalis\\p{L}*', 'publishing',
  'analy[st]\\p{L}*', 'economics?', 'economists?', 'strategy',
].join('|')})${BOUND_END}`, 'iu');
// A cue followed by leaving ("made me want to quit the warehouse job") or by a turn of phrase
// ("I want to note that…") is not a reason to join anything.
const NOT_A_REASON_AFTER = /^\s+(?:to\s+)?(?:quit|leave|stop|give\s+up|avoid|escape|drop\s+out|resign|get\s+out|note|mention|say|add|point\s+out|highlight|stress|emphasi[sz]e|explain|clarify|share|thank|apologi[sz]e|ask|check|confirm|make\s+(?:it\s+)?clear|flag|record)(?![\p{L}\p{N}_])/iu;
const SENTENCE_BREAK = /[.!?](?=\s|$)|[;\n]/gu;
const NEAR = 100;
/** Whether the text holds a first-person motivation cue about work (see MOTIVATION_CUE and WORK_WORD). */
function hasMotivationCue(text) {
  for (const match of text.matchAll(MOTIVATION_CUE)) {
    const start = match.index; const end = start + match[0].length;
    if (NOT_A_REASON_AFTER.test(text.slice(end, end + 40))) continue;
    // The cue's sentence, at most NEAR characters either side of it.
    const windowStart = Math.max(0, start - NEAR);
    let from = windowStart; let to = Math.min(text.length, end + NEAR);
    for (const brk of text.slice(windowStart, start).matchAll(SENTENCE_BREAK)) from = windowStart + brk.index + brk[0].length;
    const next = text.slice(end, to).search(/[.!?](?=\s|$)|[;\n]/u);
    if (next !== -1) to = end + next;
    if (WORK_WORD.test(text.slice(from, start)) || WORK_WORD.test(text.slice(end, to))) return true;
  }
  return false;
}
/**
 * A cited fact counts as the student's reason when its category is a motivation one, or its
 * content holds a first-person motivation cue near a work, career, sector or employer word.
 */
const isMotivationFact = memory => MOTIVATION_CATEGORIES.has(String(memory?.category ?? '').toLowerCase().replace(/[\s_-]+/gu, ' ').trim())
  || (typeof memory?.content === 'string' && hasMotivationCue(memory.content));
const MOTIVATION_WITHOUT_FACT = 'Nothing cited says why the student wants this. Ask them for their reasons (a sentence in their own words is enough), or cite a motivation or interest fact. Never write reasons for them.';

// Relative time words go stale: "last summer" is wrong a year later, and a recruiter can't place it.
const RELATIVE_DATE = new RegExp(`${BOUND_START}(?:(?:last|this|next)\\s+(?:summer|winter|spring|autumn|fall|year|term|semester|month)|recently|(?:a\\s+few|a\\s+couple\\s+of|several|a|one|two|three|four|five|six|seven|eight|nine|ten|\\d{1,2})\\s+(?:weeks?|months?|years?)\\s+ago)${BOUND_END}`, 'giu');
const POSSESSIVE_BEFORE = /(?:^|[^\p{L}\p{N}_])(?:my|our|your|his|her|their)\s+$/u;
// "this summer's internship", "next year's graduate scheme": the programme being applied for.
const PROGRAMME_AFTER = /^['’]s\s+(?:[\p{L}-]+\s+){0,2}(?:internships?|placements?|programmes?|programs?|schemes?|intakes?|cohorts?)(?![\p{L}\p{N}_])/u;
/**
 * Uses of the same words that are not a dated event: "my last year at school", "the last term
 * of the series", "this fall in prices", "this summer's internship".
 */
function notAPointInTime(masked, start, phrase) {
  const before = masked.slice(Math.max(0, start - 12), start).toLowerCase();
  const after = masked.slice(start + phrase.length, start + phrase.length + 60).toLowerCase();
  const words = phrase.toLowerCase().split(/\s+/u);
  const unit = words[words.length - 1];
  if (words[0] === 'last' && POSSESSIVE_BEFORE.test(before)) return true;
  if ((words[0] === 'this' || words[0] === 'next') && PROGRAMME_AFTER.test(after)) return true;
  if (unit === 'term' && (/(?:^|[^\p{L}\p{N}_])the\s+$/u.test(before) || /^\s+(?:in|of|for|refers|means|describes|covers|is\s+used|was\s+coined)(?![\p{L}\p{N}_])/u.test(after))) return true;
  if (unit === 'fall' && /^\s+(?:in|of|on|to|from|by|was|is|has)(?![\p{L}\p{N}_])/u.test(after)) return true;
  return false;
}
// The student, or a group they were part of. Case-sensitive, so "US" and "ME" (places) don't count.
const FIRST_PERSON_WORD = /(?<![\p{L}\p{N}_])(?:I|[Mm](?:e|y|ine|yself)|[Ww]e|[Uu]s|[Oo]urs?|[Oo]urselves)(?![\p{L}\p{N}_])/gu;
// Clauses end where sentences do, and at a comma before a conjunction (", and last summer I…").
const CLAUSE_BREAK = /[.!?](?=\s|$)|[;\n]|,\s+(?:and|but|while|whereas|so|yet|although|though)(?=\s)/giu;
/** Maps a text position to the index of its clause. */
function clauseIndex(text) {
  const breaks = [];
  for (const match of text.matchAll(CLAUSE_BREAK)) breaks.push(match.index);
  return position => {
    let low = 0; let high = breaks.length;
    while (low < high) { const mid = (low + high) >> 1; if (breaks[mid] < position) low = mid + 1; else high = mid; }
    return low;
  };
}
/**
 * The distinct relative time phrases in a text, as written, in order of first use. Only
 * clauses in the first person count: "Last summer I interned at…" is the student's own
 * dated event, while "Northwind recently opened a Leeds office" is employer news, dated by
 * the research it came from.
 */
function relativeDates(text, masked = maskNonProse(text)) {
  const seen = new Map();
  let clauseOf = null; let personal = null;
  for (const match of masked.matchAll(RELATIVE_DATE)) {
    if (notAPointInTime(masked, match.index, match[0])) continue;
    if (!clauseOf) {
      clauseOf = clauseIndex(masked);
      personal = new Set();
      for (const word of masked.matchAll(FIRST_PERSON_WORD)) personal.add(clauseOf(word.index));
    }
    if (!personal.has(clauseOf(match.index))) continue;
    const phrase = text.slice(match.index, match.index + match[0].length).replace(/\s+/gu, ' ');
    if (!seen.has(phrase.toLowerCase())) seen.set(phrase.toLowerCase(), phrase);
  }
  return [...seen.values()];
}
function relativeDateDetail(phrases) {
  const quoted = phrases.map(phrase => `'${phrase}'`);
  if (quoted.length === 1) return `${quoted[0]} goes stale and a recruiter can't place it. Use the date from the fact (e.g. 'in summer 2025').`;
  return `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]} go stale and a recruiter can't place them. Use the dates from the facts (e.g. 'in summer 2025').`;
}

function wordLabel(n, unit) { return `${n} ${unit}${n === 1 ? '' : 's'}`; }

/**
 * Runs every deterministic draft check. Never throws for odd input: missing or malformed
 * fields are treated as empty.
 * @param {{ application?: object, draft?: object|null, profile?: object|null }} input
 *   application `{company, role, questions:[{id,text,maxWords,maxChars}], research?}`;
 *   draft `{coverLetter?, answers:[{questionId,text,evidenceIds?,researchIds?}]}`;
 *   profile `{settings?:{spelling}, memories?}` (memories only turn IDs into F-codes in details).
 * @returns {{target: string, code: string, severity: 'must_fix'|'improve', detail: string}[]}
 *   Ordered by question, then cover letter, then draft-wide checks.
 */
export function checkDraft({ application, draft, profile } = {}) {
  const app = application && typeof application === 'object' ? application : {};
  const current = draft && typeof draft === 'object' ? draft : {};
  const company = isText(app.company) ? app.company.trim() : '';
  const spelling = profile?.settings?.spelling;
  const memories = asArray(profile?.memories);
  const voice = voiceOf(profile);
  const checks = [];
  const add = (target, code, detail) => checks.push({ target, code, severity: SEVERITY[code], detail });

  const proseChecks = (target, text, { kind = 'other', isCoverLetter = false } = {}) => {
    const opening = genericOpening(text);
    if (opening) add(target, 'generic_opening', `Opens with a stock phrase (${quote(opening.text)}). Start with something specific about you or ${company || 'the employer'} instead.`);
    const masked = maskNonProse(text); // once per text, shared by the phrase, spelling and date checks
    for (const hit of phraseHits(text, opening, voice, masked)) {
      if (hit.entry.minCount) add(target, 'ai_phrase', `Uses ${hit.count} em dashes (—). Three or more in one ${isCoverLetter ? 'letter' : 'answer'} reads as machine-written; use commas, full stops or brackets for some of them.`);
      else add(target, 'ai_phrase', `Generic or AI-sounding phrase ${quote(hit.text)}${hit.count > 1 ? ` (used ${hit.count} times)` : ''}. Replace it with something specific and plain.`);
    }
    for (const hit of spellingHits(text, spelling, voice, masked)) add(target, 'spelling_variant', `${hit.wrongName} spelling ${quote(hit.found)}; your profile is set to ${hit.rightName}, which uses ${quote(hit.suggestion)}.`);
    if ((kind === 'motivation' || isCoverLetter) && company && !namesCompany(text, company)) add(target, 'company_not_named', `Never names ${company}. Say why this employer specifically.`);
    const relative = relativeDates(text, masked);
    if (relative.length) add(target, 'relative_date', relativeDateDetail(relative));
  };
  // A motivation answer or cover letter must rest on the student's own reasons. Cited ids
  // resolve against profile.memories (id or F-code); without memories they can't be read,
  // so the check runs only when nothing is cited or the facts are known.
  const motivationFact = (target, evidenceIds) => {
    if (evidenceIds.length && !memories.length) return;
    if (!evidenceIds.some(ref => isMotivationFact(canonicalEvidence(ref)))) add(target, 'motivation_without_fact', MOTIVATION_WITHOUT_FACT);
  };

  const answers = new Map();
  for (const answer of asArray(current.answers)) {
    if (answer && typeof answer === 'object' && (isText(answer.questionId) || typeof answer.questionId === 'number') && !answers.has(String(answer.questionId))) answers.set(String(answer.questionId), answer);
  }
  const evidenceUse = new Map();
  const canonicalEvidence = ref => memories.find(memory => memory && (memory.id === ref || memory.code === ref));

  asArray(app.questions).forEach((question, index) => {
    if (!question || typeof question !== 'object') return;
    const id = question.id === undefined || question.id === null ? `q${index + 1}` : String(question.id);
    const kind = classifyQuestion(question.text);
    const answer = answers.get(id);
    if (!answer) { add(id, 'missing_question', 'No answer for this question yet.'); return; }
    const text = isText(answer.text) ? answer.text : '';
    if (!text.trim()) { add(id, 'empty_answer', 'This answer is empty.'); return; }
    const words = countWords(text); const chars = countChars(text);
    const maxWords = limitOf(question.maxWords); const maxChars = limitOf(question.maxChars);
    if (maxWords && words > maxWords) add(id, 'over_word_limit', `${wordLabel(words, 'word')}; the limit is ${maxWords}. Cut at least ${words - maxWords}.`);
    if (maxChars && chars > maxChars) add(id, 'over_char_limit', `${wordLabel(chars, 'character')}; the limit is ${maxChars}. Cut at least ${chars - maxChars}.`);
    const placeholders = placeholderFound(text);
    if (placeholders.length) add(id, 'placeholder_left', `Contains a placeholder (${placeholders.join(', ')}). Replace it with real content before submitting.`);
    const evidenceIds = asArray(answer.evidenceIds).filter(ref => isText(ref) && ref.trim());
    const researchIds = asArray(answer.researchIds).filter(ref => isText(ref) && ref.trim());
    if (kind === 'behavioral' && !evidenceIds.length) add(id, 'behavioral_without_evidence', 'This question asks for a real example, but the answer cites no confirmed fact. Cite the fact it is based on, or confirm one first.');
    // Factual questions ("What is your right to work status?") and optional free-text
    // boxes ("Anything else you'd like us to know?") are legitimately short.
    if (kind !== 'factual' && !OTHER_STRONG.some(rule => rule.test(normaliseQuestion(question.text)))) {
      const shortWords = maxWords && words < 0.6 * maxWords;
      const shortChars = maxChars && chars < 0.5 * maxChars;
      if (shortWords) add(id, 'under_length', `Uses ${words} of ${maxWords} words. There is room to add a specific detail or result.`);
      else if (shortChars) add(id, 'under_length', `Uses ${chars} of ${maxChars} characters. There is room to add a specific detail or result.`);
    }
    if (kind === 'motivation' && !researchIds.length) add(id, 'motivation_without_research', 'A motivation answer with no cited research. Tie it to something specific the employer has published.');
    if (kind === 'motivation') motivationFact(id, evidenceIds);
    // Technical explanations ("Explain the difference between a process and a thread")
    // are correctly impersonal, so they are exempt along with factual answers.
    if (kind !== 'factual' && kind !== 'technical' && words > 40 && !FIRST_PERSON.test(text)) add(id, 'not_first_person', 'Never uses "I", "my" or "me". Write in your own voice about what you did.');
    proseChecks(id, text, { kind });
    for (const ref of new Set(evidenceIds.map(ref => canonicalEvidence(ref)?.id ?? ref))) {
      if (!evidenceUse.has(ref)) evidenceUse.set(ref, []);
      evidenceUse.get(ref).push(id);
    }
  });

  const coverLetter = isText(current.coverLetter) ? current.coverLetter : '';
  if (coverLetter.trim()) {
    const placeholders = placeholderFound(coverLetter);
    if (placeholders.length) add('coverLetter', 'placeholder_left', `Contains a placeholder (${placeholders.join(', ')}). Replace it with real content before sending.`);
    const words = countWords(coverLetter);
    if (words < 200) add('coverLetter', 'cover_letter_length', `${wordLabel(words, 'word')}. Most cover letters need 200 to 450 words to make a specific case.`);
    else if (words > 450) add('coverLetter', 'cover_letter_length', `${wordLabel(words, 'word')}. Aim for 450 or fewer; recruiters skim.`);
    // The cover letter's own citations (coverLetterEvidenceIds) when the draft has them; older
    // drafts have only the draft-level evidenceIds, the union of everything cited.
    motivationFact('coverLetter', asArray(Array.isArray(current.coverLetterEvidenceIds) ? current.coverLetterEvidenceIds : current.evidenceIds).filter(ref => isText(ref) && ref.trim()));
    proseChecks('coverLetter', coverLetter, { isCoverLetter: true });
  }

  for (const [ref, targets] of evidenceUse) {
    if (targets.length <= 2) continue;
    const memory = canonicalEvidence(ref);
    add('draft', 'repeated_evidence', `Fact ${memory?.code ?? ref} is cited in ${targets.length} answers (${targets.join(', ')}). Use a different example in at least one.`);
  }
  return checks;
}
