# Quickstart: from your CV to your first application

This walkthrough takes about 5 minutes of your own time. The assistant then needs
a few more minutes to research and draft, depending on the job.

**Before you start**, install the plugin and Node.js 24 or newer: see
[Install](../README.md#install) in the README. Then use a chat where the data
tools run: **Claude Cowork**, **Claude Code**, **ChatGPT desktop** or **Codex**.
In a plain Claude chat on the web or on your phone, the same requests work from
what you paste, but nothing is saved.

The screenshots show the app's built-in **synthetic demo** profile, not a real
student. Your own profile starts empty.

## 1. Set up your profile from your CV (about 1 minute)

In a chat, say:

> Set up my profile from my CV

Then paste your CV as text. The assistant:

- creates your profile the first time, asking what to call it and which sectors
  you are applying to;
- turns your CV into short facts, in your own words.

Each fact is **pending** until you confirm it. The assistant may also offer a
short interview to find more examples.

You can also do this in the app: **Brain → Import your CV** lets you paste your CV,
preview the facts it finds, and choose which to add as pending.

## 2. Open your workspace and confirm your facts (about 2 minutes)

Say **"Open my Application Copilot workspace"**. The assistant starts the
workspace app if it isn't running and opens it in your browser, usually at
`http://127.0.0.1:4317/`.

- If you have a copy of the repository, you can start the app yourself with
  `npm start` in that folder. It runs until you stop it with Ctrl+C.
- An app the assistant started stops on its own after 2 hours without use; an
  open workspace page keeps it running. Your data is saved, and the next "Open my
  workspace" starts it again.

![The Overview page: counts of confirmed facts, facts to confirm, active applications and deadlines, a list of next actions, and example prompts to copy](screenshots/overview-desktop.png)

The **Overview** lists what needs you next. Open **Brain**:

![The Brain page: a "To confirm" list where each pending fact has Confirm, Edit then confirm and Reject buttons](screenshots/brain-desktop.png)

For each pending fact, check it is accurate and in your own words, then choose:

- **Confirm**;
- **Edit, then confirm**;
- **Reject**.

**Confirm all N shown** confirms the whole list after showing it to you once more.
Only confirmed facts can be used in drafts, where they are cited by their code
(`F1`, `F2`…).

**Settings → Chat confirmation** can let the assistant confirm a fact in chat
instead. It must show you the fact's exact text and get your "yes" first. It is
off by default.

## 3. Add a writing sample (about 1 minute)

Open **Voice** and paste 1–3 things **you** wrote, not AI-written: an essay
paragraph, a society post, an old cover letter. Remove other people's names
first. Choose your spelling (UK, US or automatic) and add any writing preferences.

You can also do this in chat: "Learn my writing style from this:", then paste the
text. Drafts mirror your samples, and the cliché check never flags a phrase your
own samples use.

## 4. Apply (about 1 minute of your time)

Say:

> Help me apply to <job link>

If the posting or the questions sit behind a login, paste them, with each
question's word or character limit. The assistant then:

1. **Saves the application:** company, role, deadline, every question with its
   limit, and the employer's AI policy if it finds one. If the employer says
   applications must not be written with AI, it stops, tells you, and quotes the
   policy. The app shows where and when the policy was checked.
2. **Researches the employer** from official sources, and saves each claim with a
   short quote from its source.
   - Quotes from the job posting are checked straight away.
   - Quotes from web pages are saved as **Not checked yet**. The assistant then
     asks your computer to check them on the live pages (`verify_research`).
   - Your app may ask you to allow that, because it fetches public web pages. If
     you say no, the research is still saved and those quotes stay unchecked.
   - A page that needs JavaScript to show its text can't be checked this way,
     and is labelled so. The assistant should cite another page, or the
     posting, instead.
3. **Drafts each answer** from your strongest confirmed facts, in your voice, and
   inside the limit. It critiques the draft and rewrites once, then runs the
   checks: limits, leftover placeholders, clichés, spelling and evidence. They
   also flag a "why this job" answer that cites no reason of yours, and relative
   dates such as "last summer". It fixes anything marked must-fix, then saves
   the draft.
4. **Shows you paste-ready answers.** Each comes with its word count and the fact
   codes behind it, plus up to 5 questions that would make it stronger. A gap is
   left as a visible `[CONFIRM: …]` placeholder, never a guess.

Each research claim in the app shows whether its quote was found on the page.
**Not checked yet** means the check hasn't run:

![Research claims with badges: "Verified" when the quoted excerpt was found on the source page, "Excerpt not found" when it was not](screenshots/research-mobile.png)

## 5. Review it, then send it yourself (about 1 minute, plus your editing)

**Applications** lists everything by deadline:

![The Applications list on a phone: each application shows its deadline, status, draft state and research state](screenshots/applications-mobile.png)

Open the application to see the draft:

![A draft in the app: the cover letter with live word and character counts, a Copy button, a list of facts the draft still needs, checks marked Must fix or Improve, and Save edits / Discard edits buttons](screenshots/application-draft-desktop.png)

- **Read every answer** aloud and change anything that doesn't sound like you.
  The counters update as you type.
- **Check the research each answer cites.** Next to each answer and the cover
  letter, every cited claim shows its status in words: **Verified**, **Not
  found on the page**, **Not checked yet**, **Couldn't be fetched**, or
  **Skipped** with the reason. Open the source yourself for any claim that
  wasn't verified.
- **Remove a citation you don't want.** Rewrite the part that uses the claim,
  then open its chip and choose **Remove citation**. It saves the text as it is
  on screen, without that claim.
- **Fix every "Must fix" item.** "Improve" items are suggestions. You can't mark
  the draft reviewed, or submitted, while any of these is left:
  - a placeholder;
  - a fact you removed;
  - research that is no longer saved;
  - research whose quote wasn't found on its page.
- **Save edits** when you are done. The version you replace stays under
  **Previous versions**, so you can restore it.
- **Mark reviewed** when you are happy with this exact version. If a check
  after that finds a cited quote isn't on its page, the application goes back
  to draft for another look.
- **Paste the answers** into the employer's form, with the **Copy** buttons, and
  submit it yourself. Then **Mark submitted**. Nothing is ever submitted for you.
- **Download Markdown** or **Download text** gives you a copy. Its "Research
  cited" section lists every claim the draft uses and whether it was checked.
  Record the **Outcome** later: interview, offer, rejected or withdrawn.

## Next

Other things to ask:

- "Write a cover letter for <company>, <role>"
- "Research <company> for my <role> application"
- "Interview me to find more examples for my applications"
- "Answer this question for my <company> application:", then paste the question

What is stored and what is sent: [PRIVACY.md](../PRIVACY.md). Something not
working: [Troubleshooting](../README.md#troubleshooting).
