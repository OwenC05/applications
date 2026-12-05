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
  generic_opening: 'improve', carried_over: 'improve',
});

/** Number of whitespace-separated words, exactly as the contract defines it. */
export function countWords(text) {
  if (typeof text !== 'string') return 0;
  return text.trim().split(/\s+/u).filter(Boolean).length;
}

/** Number of Unicode code points (an emoji or accented letter counts once, as forms usually count it). */
export function countChars(text) {
  if (typeof text !== 'string') return 0;
  let count = 0;
  for (const _ of text) count++;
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

function phrasePattern(phrase) {
  const source = phrase.trim().split(/\s+/u).map(word => word
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/'/g, "['’]")
    .replace(/-/g, '[-‐‑ ]?')).join('\\s+');
  return new RegExp(`${BOUND_START}${source}${BOUND_END}`, 'iu');
}
const p = (phrase, source) => Object.freeze({ phrase, pattern: source ? new RegExp(`${BOUND_START}(?:${source})${BOUND_END}`, 'iu') : phrasePattern(phrase) });

/**
 * Curated phrases that read as generic or machine-written in application prose. Each
 * entry is `{ phrase, pattern, minCount? }`; `pattern` is case-insensitive, Unicode-aware
 * and bounded by word edges (non-global, so `.test()` is safe). `minCount` (em dashes
 * only) means the entry fires only when it occurs that many times in one text.
 * Deliberately conservative: legitimate subject words ("robust", "dynamic programming",
 * "competitive landscape") are not listed.
 */
export const AI_PHRASES = Object.freeze([
  p('I am writing to express my interest', "i(?:\\s+am|['’]m)\\s+writing\\s+to\\s+express\\s+my\\s+(?:keen\\s+|strong\\s+|sincere\\s+|great\\s+)?interest"),
  p('I would like to express my interest', "i\\s+would\\s+like\\s+to\\s+express\\s+my\\s+(?:keen\\s+|strong\\s+|sincere\\s+)?interest"),
  p('passionate about'),
  p('deeply passionate'),
  p('I have always been fascinated', "i(?:\\s+have|['’]ve)\\s+always\\s+been\\s+(?:fascinated|passionate|captivated|enthralled|intrigued)"),
  p('ever since I was a child', 'ever\\s+since\\s+i\\s+was\\s+(?:a\\s+child|young|little|a\\s+kid)'),
  p('from a young age'),
  p('fast-paced environment', 'fast[-‐‑ ]?paced\\s+(?:environment|world|industry|setting|workplace)'),
  p('leverage my skills', 'leverag(?:e|ing)\\s+my\\s+(?:skills?|experience|expertise|knowledge|background|abilities|strengths)'),
  p('delve', 'delv(?:e|es|ed|ing)'),
  p('tapestry', 'tapestr(?:y|ies)'),
  p('testament to'),
  p('unique opportunity'),
  p('esteemed'),
  p('cutting-edge', 'cutting[-‐‑ ]edge'),
  p('synergy', 'synerg(?:y|ies|istic)'),
  p("in today's rapidly evolving", "in\\s+today['’]s\\s+(?:rapidly|ever|fast|increasingly|highly|constantly)[-‐‑ ]?(?:evolving|changing|paced|competitive|digital|connected)"),
  p('not only … but also', 'not\\s+only\\s+[^.!?\\n]{1,120}?\\s+but\\s+also'),
  p('ever-evolving landscape', '(?:ever[-‐‑ ](?:evolving|changing)|rapidly\\s+(?:evolving|changing)|constantly\\s+(?:evolving|changing))\\s+(?:landscape|world|industry|field|environment)'),
  p('valuable asset'),
  p('make a meaningful impact', 'make\\s+a\\s+(?:meaningful|lasting|real|significant|tangible)\\s+(?:impact|difference|contribution)'),
  p('hit the ground running'),
  p('team player'),
  p('self-starter', 'self[-‐‑ ]starter'),
  p('go-getter', 'go[-‐‑ ]getter'),
  p('think outside the box', '(?:think|thinking)\\s+outside\\s+(?:of\\s+)?the\\s+box'),
  p('results-driven', 'results[-‐‑ ](?:driven|oriented|focused)'),
  p('proven track record'),
  p('wealth of experience', 'wealth\\s+of\\s+(?:experience|knowledge|expertise)'),
  p('honed my skills', 'hon(?:e|ed|ing)\\s+my'),
  p('invaluable experience', 'invaluable\\s+(?:experience|insights?|skills|lessons|opportunity)'),
  p('aligns perfectly with', 'align(?:s|ed)?\\s+(?:perfectly|seamlessly|flawlessly)\\s+with'),
  p('resonates with me', 'resonat(?:e|es|ed)\\s+(?:deeply\\s+|strongly\\s+)?with\\s+me'),
  p('navigate the complexities', 'navigat(?:e|ing)\\s+the\\s+(?:complexities|intricacies)'),
  p('foster a culture of', 'foster(?:s|ed|ing)?\\s+a\\s+culture\\s+of'),
  p('ideal candidate', '(?:an|the)\\s+ideal\\s+candidate'),
  p('perfect fit', 'a\\s+perfect\\s+fit'),
  p('thrive under pressure', 'thriv(?:e|es|ed|ing)\\s+(?:under\\s+pressure|in\\s+(?:a\\s+)?(?:fast[-‐‑ ]?paced|dynamic|high[-‐‑ ]pressure))'),
  p('pivotal role'),
  p('crucial role'),
  p('embark on', 'embark(?:s|ed|ing)?\\s+(?:on|upon)'),
  p('exciting journey', '(?:exciting|incredible|rewarding|transformative|fulfilling)\\s+journey'),
  p('unwavering', 'unwavering(?:ly)?'),
  p('commitment to excellence', '(?:commitment\\s+to|pursuit\\s+of|strive\\s+for|striving\\s+for|dedication\\s+to)\\s+excellence'),
  p('relentless pursuit'),
  p('myriad', 'myriad'),
  p('plethora'),
  p('multifaceted', 'multi[-‐‑ ]?faceted'),
  p('intricacies'),
  p('underscore', 'underscor(?:e|es|ed|ing)'),
  p('showcase my', 'showcas(?:e|ing)\\s+my'),
  p('harness the power of', 'harness(?:ing)?\\s+the\\s+power\\s+of'),
  p('unlock my full potential', 'unlock(?:ing)?\\s+(?:my|your|their|its|the)\\s+(?:full\\s+)?potential'),
  p('game-changer', 'game[-‐‑ ]?chang(?:er|ers|ing)'),
  p('paradigm shift'),
  p('at the forefront of'),
  p('elevate my', 'elevat(?:e|ing)\\s+my'),
  p('in the realm of'),
  p('vibrant culture', 'vibrant\\s+(?:culture|community|team|environment|workplace)'),
  p('bustling'),
  p('meticulous attention to detail'),
  p('keen eye for detail', '(?:keen|sharp)\\s+eye\\s+for\\s+detail'),
  p('I possess', 'i\\s+(?:believe\\s+i\\s+)?possess'),
  p('in conclusion'),
  p('it is worth noting', "(?:it\\s+is|it['’]s)\\s+(?:worth\\s+noting|important\\s+to\\s+note)"),
  p('dream job', 'dream\\s+(?:job|company|firm|role|career)'),
  p('to the next level'),
  p('wear many hats'),
  p('above and beyond'),
  p('second to none'),
  p('world-class', 'world[-‐‑ ]class'),
  p('prestigious'),
  p('industry-leading', 'industry[-‐‑ ]leading'),
  p('quick learner', '(?:quick|fast|rapid)\\s+learner'),
  p('valuable insights', 'valuable\\s+insights?'),
  p('nuanced understanding'),
  p('comprehensive understanding'),
  p('holistic approach', 'holistic\\s+(?:approach|understanding|view|perspective)'),
  p('innovative solutions'),
  p('drive innovation', 'driv(?:e|es|ing)\\s+innovation'),
  p('excited by the prospect of', 'excited\\s+(?:about|by)\\s+the\\s+prospect\\s+of'),
  Object.freeze({ phrase: 'three or more em dashes', pattern: /—/iu, minCount: 3 }),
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

function buildSpellingPairs() {
  const pairs = [];
  for (const entry of ISE_STEMS) {
    const [stem, extra] = entry.split(':');
    const us = `${stem.slice(0, -1)}z`;
    for (const suffix of ['e', 'es', 'ed', 'ing', ...extra.split(',').filter(Boolean)]) pairs.push([stem + suffix, us + suffix]);
  }
  for (const token of EXPLICIT.trim().split(/\s+/u)) pairs.push(token.split(':'));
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
  };
})();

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
  return text.replace(/`[^`\n]*`/gu, blank).replace(/\b(?:https?:\/\/|www\.)\S+/giu, blank).replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu, blank);
}

const PLACEHOLDERS = [
  { label: '[CONFIRM', regex: /\[\s*confirm/iu }, { label: '[TODO', regex: /\[\s*todo/iu }, { label: '[Answer required', regex: /\[\s*answer required/iu },
  { label: '[INSERT', regex: /\[\s*insert/iu }, { label: 'XXX', regex: /XXX/u }, { label: '[Company', regex: /\[\s*company/iu }, { label: '{{', regex: /\{\{/u },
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
 * Matches inside an already-flagged generic opening are skipped.
 */
function phraseHits(text, opening) {
  const masked = maskNonProse(text);
  const spans = [];
  const counted = [];
  AI_PHRASES.forEach((entry, index) => {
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
function spellingHits(text, spelling) {
  const index = SPELLING_INDEX[spelling];
  if (!index) return [];
  const masked = maskNonProse(text);
  const seen = new Map();
  for (const match of masked.matchAll(index.regex)) {
    const found = text.slice(match.index, match.index + match[0].length);
    // Capitalised mid-sentence words are usually proper nouns ("World Health Organization",
    // "Lincoln Center"); all-caps words are usually headings or acronyms. Leave both alone.
    if (found.length > 1 && found === found.toUpperCase()) continue;
    if (found[0] !== found[0].toLowerCase() && !atSentenceStart(text, match.index)) continue;
    const key = found.toLowerCase();
    if (!seen.has(key)) seen.set(key, { found, suggestion: matchCase(found, index.wrong.get(key)) });
  }
  return [...seen.values()].map(hit => ({ ...hit, wrongName: index.wrongName, rightName: index.rightName }));
}

const FIRST_PERSON = /(?<![\p{L}\p{N}_])(?:i|me|my|mine|myself|i['’](?:m|ve|d|ll))(?![\p{L}\p{N}_])/iu;
const LEGAL_SUFFIX = /\s*(?:,\s*)?\b(?:ltd|limited|plc|llp|llc|inc|incorporated|corp|corporation|co|company|group|holdings|international|uk|gmbh|s\.?a|ag|n\.?v|lp)\.?$/iu;
const GENERIC_FIRST_WORDS = new Set(['bank', 'banks', 'group', 'capital', 'global', 'international', 'the', 'british', 'national', 'first', 'royal', 'united', 'general', 'american', 'european', 'london', 'new', 'standard', 'central', 'state', 'city', 'great', 'north', 'south', 'east', 'west', 'university', 'department', 'ministry', 'office', 'health', 'digital', 'data', 'tech', 'technology', 'software', 'systems', 'partners', 'associates', 'consulting', 'advisory', 'law', 'legal', 'energy', 'financial', 'investment', 'investments', 'asset', 'management', 'insurance', 'securities', 'media', 'home', 'world', 'open', 'smart', 'blue', 'green', 'red', 'black', 'white', 'one', 'all']);

/** Name forms that count as "naming the company": full name, without legal suffix, initials, distinctive first word. */
function companyNameForms(company) {
  const forms = new Set();
  let name = company.replace(/\s+/gu, ' ').trim();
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
function namesCompany(text, company) {
  const compactText = text.normalize('NFKC');
  return companyNameForms(company.normalize('NFKC')).some(form => {
    // Letters must appear in order; spaces, dots, hyphens, ampersands and apostrophes
    // between them are optional, so "J.P. Morgan", "JP Morgan" and "JPMorgan" all match.
    const letters = [...form.replace(/[^\p{L}\p{N}]/gu, '')];
    if (!letters.length) return false;
    const source = letters.map(char => char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join("[\\s.&'’-]*");
    return new RegExp(`${BOUND_START}${source}${BOUND_END}`, 'iu').test(compactText);
  });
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
  const checks = [];
  const add = (target, code, detail) => checks.push({ target, code, severity: SEVERITY[code], detail });

  const proseChecks = (target, text, { kind = 'other', isCoverLetter = false } = {}) => {
    const opening = genericOpening(text);
    if (opening) add(target, 'generic_opening', `Opens with a stock phrase (${quote(opening.text)}). Start with something specific about you or ${company || 'the employer'} instead.`);
    for (const hit of phraseHits(text, opening)) {
      if (hit.entry.minCount) add(target, 'ai_phrase', `Uses ${hit.count} em dashes (—). Three or more in one ${isCoverLetter ? 'letter' : 'answer'} reads as machine-written; use commas, full stops or brackets for some of them.`);
      else add(target, 'ai_phrase', `Generic or AI-sounding phrase ${quote(hit.text)}${hit.count > 1 ? ` (used ${hit.count} times)` : ''}. Replace it with something specific and plain.`);
    }
    for (const hit of spellingHits(text, spelling)) add(target, 'spelling_variant', `${hit.wrongName} spelling ${quote(hit.found)}; your profile is set to ${hit.rightName}, which uses ${quote(hit.suggestion)}.`);
    if ((kind === 'motivation' || isCoverLetter) && company && !namesCompany(text, company)) add(target, 'company_not_named', `Never names ${company}. Say why this employer specifically.`);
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
    proseChecks('coverLetter', coverLetter, { isCoverLetter: true });
  }

  for (const [ref, targets] of evidenceUse) {
    if (targets.length <= 2) continue;
    const memory = canonicalEvidence(ref);
    add('draft', 'repeated_evidence', `Fact ${memory?.code ?? ref} is cited in ${targets.length} answers (${targets.join(', ')}). Use a different example in at least one.`);
  }
  return checks;
}
