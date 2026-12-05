# Writing method

How the Application Copilot skills write applications, and where the method comes from. The skills in `skills/` are the operational version; this page is the human-readable summary. Sources were read on 5 December 2026.

## The skills

| Skill | Does | Main tools |
|---|---|---|
| `apply-to-job` | Intake → research → evidence → plan → draft in the student's voice → self-critique → `check_draft` → `save_draft` → paste-ready answers and gaps | `get_workspace`, `list_applications`, `save_application`, `get_application`, `save_research`, `list_facts`, `get_voice`, `check_draft`, `save_draft` |
| `write-cover-letter` | A 250–400-word letter: specific opening, why them, why me, close; UK conventions | as above, saving `coverLetter` |
| `research-employer` | Official sources first; verbatim excerpts; requirements kept apart from inferred priorities; dated news; AI policy; unknowns | `get_application`, `save_application`, `save_research` |
| `build-profile` | CV → atomic facts; adaptive STAR interview; writing samples and voice; confirmation | `create_profile`, `propose_facts`, `get_interview`, `save_interview_answer`, `update_voice`, `confirm_facts`, `open_workspace` |

Each skill also works without the tools (web or mobile chat): same method, from pasted material, and it says that nothing is saved.

## The method in ten rules

1. **Only confirmed facts.** Every personal claim cites a confirmed fact (`F12`); every employer claim cites a sourced research claim. Nothing is invented or inflated, and "helped" never becomes "led". Missing facts become batched questions or visible `[CONFIRM: …]` placeholders.
2. **Eligibility is answered, not written.** Right to work, grades, availability, location and notice period come straight from facts, or the student is asked.
3. **The employer's AI policy decides what the assistant may do.** Ban → stop and offer only what's allowed. "Draft it yourself first" → feedback on the student's draft only. Conditional or silent → normal workflow, with the student owning the final text. Tests and interviews are always the student's alone.
4. **Specific beats impressive.** Motivation answers join 2–3 researched specifics to the student's real experience and must fail the swap test (they stop working with a competitor's name).
5. **Show the student's own actions.** Competency answers use STAR or CAR, about half the words on what the student did ("I", not "we"), confirmed results only, and a short reflection tied to the role.
6. **Commercial awareness is dated and reasoned.** One sourced development from the last 12 months, the commercial driver, implications for the employer or its clients, then the student's own view.
7. **Use the space, never exceed it.** 85–100% of a word limit, 90–98% of a character limit; substance, not padding. Sensible defaults when no limit is given.
8. **Sound like the student.** Mirror their samples' formality, sentence length, rhythm, vocabulary and confidence; avoid clichés and known AI tells; UK conventions when spelling is en-GB.
9. **Cover letters complement the CV.** 250–400 words, one page, a named reader where possible, four parts (opening with a hook, why them, why me, close), correct sign-off.
10. **Research is checkable.** Official sources first, short exact excerpts, inferences labelled as inferences, unknowns listed.

## Sources

### Skill format
- Agent Skills specification: name and description rules, progressive disclosure, references one level deep. https://agentskills.io/specification
- Claude, Create custom skills: name ≤ 64 characters matching the folder; description ≤ 1,024 characters; `SKILL.md` under 500 lines; dollar amounts can be read as argument placeholders in Claude Code. https://claude.com/docs/skills/how-to.md
- Claude Code skills: descriptions truncated at 1,536 characters in the listing; spec-only frontmatter for claude.ai uploads. https://code.claude.com/docs/en/skills
- OpenAI, Build skills (ChatGPT and Codex): same open standard; descriptions should say when the skill should and should not trigger, front-loaded in case they are shortened. https://developers.openai.com/codex/skills and https://developers.openai.com/plugins/build/skills

### Application and cover-letter craft
- Prospects, *How to write a cover letter*: tailor every letter; three to five paragraphs, no more than one A4 page; back claims with examples; don't repeat the CV; remove the employer's name to test tailoring; "Yours sincerely" with a named contact, "Yours faithfully" with a general greeting; avoid "Although I don't have any experience…". https://www.prospects.ac.uk/careers-advice/cvs-and-cover-letters/cover-letters
- Prospects, *Competency-based interviews*: STARR (situation, task, action, result, reflection); highlight your individual contribution; avoid hypothetical answers; "avoid embellishing the truth at all costs"; reuse an example only with a shifted emphasis. https://www.prospects.ac.uk/careers-advice/interview-tips/competency-based-interviews
- TARGETjobs, *How do you answer job application questions?*: answers are typically capped at about 250 words; "why us" must be rooted in employer research; STAR for competency questions; quantify results only where true. https://targetjobs.co.uk/careers-advice/cvs-applications-and-tests/how-do-you-answer-job-application-questions
- TARGETjobs, property motivation questions: if the answer still makes sense pasted into a rival's form, it isn't tailored; don't copy the employer's marketing copy. https://targetjobs.co.uk/careers-advice/construction-and-property/tricky-property-application-questions-why-property-why-employer-and-why-job
- TARGETjobs, *Why commercial law?*: the firm-name swap test; avoid "global reputation"; discuss recent deals linked to the seats trainees take. https://targetjobs.co.uk/careers-advice/law/law-application-form-questions-examples-how-answer-why-commercial-law
- TARGETjobs, *"Why do you want to work for us?" (IT)*: thin research produces "empty flattery and waffle"; a recruiter at Ocado wants candidates to tell them something that isn't on the homepage. https://targetjobs.co.uk/careers-advice/information-technology/why-do-you-want-work-us-application-and-interview-answers-it-companies-want
- TARGETjobs, *Commercial awareness*: link current affairs to how the employer makes money and to the role; application forms may ask about the business's main challenges. https://targetjobs.co.uk/careers-advice/law/commercial-awareness-and-how-achieve-it-trainee-solicitors-and-law-recruiters
- University of Warwick Careers, *Covering letters*: "Dear Hiring Manager" or a team greeting when no name is available. https://warwick.ac.uk/services/careers/applications/coveringletters
- UK university careers services on word limits (Oxford, Exeter, Warwick, Ulster, Dundee, via search): stay within the limit, write close to it, don't pad; forms may truncate over-length answers. (Summaries only; full pages not all fetched.)

### AI use in applications
- Prospects Early Careers Survey via the Institute of Student Employers (June 2026): 73% of 5,000 respondents had used AI in applying; 46% to write a CV or cover letter; employers worry about authenticity. https://ise.org.uk/knowledge/insights/569/students_use_ai_to_compete_yet_oppose_ai_assessment
- Civil Service Careers, *A candidate's guide to AI in recruitment*: AI may help refine ideas, research and check clarity; must not inflate or invent experience, create generic responses, or complete assessments. https://www.civil-service-careers.gov.uk/artificial-intelligence-and-recruitment/
- Anthropic, *Guidance on candidates' AI usage* (July 2025): write the first draft yourself, then refine with AI; no AI in take-home assessments or live interviews unless stated; never use AI to create experiences. https://www.anthropic.com/candidate-ai-guidance
- A&O Shearman, *How to use AI responsibly in the application process*: don't misrepresent skills; don't use responses word for word; be ready to discuss how you used AI. https://careers.aoshearman.com/en/how-to-use-ai-responsibly-application-process
- LawCareers.Net, *Using AI in law firm applications* (January 2026): policies range from encouragement (Shoosmiths) to bans (Pupillage Gateway, some chambers); some forms require a declaration or ask how AI was used. https://lawcareers.net/Explore/Oracle/13012026-Using-AI-in-law-firm-applications
- Deloitte UK, *Early careers FAQ*: candidates must read its Integrity & AI guidance before assessments. https://www.deloitte.com/uk/en/careers/early-careers/early-careers-faq.html
- Goldman Sachs asks campus candidates not to use AI during interviews (Fortune, 11 June 2025; secondary report). https://fortune.com/2025/06/11/goldman-sachs-students-ai-chatgpt-interviews-amazon-anthropic/

### Writing that reads as AI-generated
- Wikipedia, *Signs of AI writing* (WikiProject AI Cleanup advice page, not policy): puffed-up significance, superficial "-ing" analysis, negative parallelisms, rule of three, overused vocabulary that changes by model generation, em-dash overuse in older models and over-correction in newer ones; detectors and human judgement are both unreliable. https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing
- Kobak et al., "Delving into LLM-assisted writing in biomedical publications through excess vocabulary", *Science Advances* 11(27), 2025. https://doi.org/10.1126/sciadv.adt3813
- Reinhart et al., "Do LLMs write like humans? Variation in grammatical and rhetorical styles", *PNAS* 122(8), 2025. https://doi.org/10.1073/pnas.2422455122

## Contested points and the choices made

| Question | Disagreement | Choice in the skills |
|---|---|---|
| Should students use AI at all? | Employers range from bans to encouragement. | Follow each employer's policy (rule 3); tell the student what was found. |
| How full should an answer be? | Careers services say "close to the limit" without a fixed figure. | 85–100% of words, 90–98% of characters: a product choice. The tools only flag under 60% (words) or 50% (characters). |
| STAR, STARR or CAR? | Different names for the same idea; Prospects adds Reflection. | STAR or CAR plus a short reflection. |
| Sign-off after "Dear Hiring Manager" | Prospects: general greeting → "Yours faithfully". Warwick: job title or team → "Yours sincerely". | Default "Yours faithfully"; accept the student's preference. Named person → "Yours sincerely" (all agree). |
| Opening paragraph | Prospects suggests stating the role, where it was advertised and availability. Our checks flag "I am writing to…" openings. | Name the role in the first sentence or two, but lead with a specific hook. |
| Values in "why us" | Some guides suggest saying a value "resonates". | A value counts only with evidence of it in practice plus the student's link to it. |
| Sample answers praising reputation | Some published examples use "stellar reputation" and similar. | Not used: they fail the swap test. |
| Quantifying results | Guides urge numbers. | Only confirmed numbers; otherwise describe the observable outcome or feedback, or ask. |
| -ise or -ize in UK English | Both are correct (Oxford spelling uses -ize). | -ise by default; -ize only if the student's own samples use it consistently. |
| Lists of AI tells | They change with each model generation and can't prove authorship. | Used as style hygiene alongside the student's samples, not as detection. |
