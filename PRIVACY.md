# Privacy: what Application Copilot stores and sends

Application Copilot keeps your data on your own computer. This page says exactly
what it stores, what leaves your computer and when, and how to export or delete
everything. It describes version 0.2.0 of the code in this repository.

**In short**

- Everything is stored in one folder on your computer, as plain-text JSON. It is
  **not encrypted**.
- Application Copilot has no servers, no accounts and no telemetry.
- When you use it inside Claude or ChatGPT, whatever the assistant reads through
  the tools becomes part of that conversation. That includes your facts, your
  writing samples and your applications. The conversation is handled under your
  own Claude or ChatGPT account's terms. **Turn off model training** in that
  account if you don't want your chats used for training.
- Two other things can go out over the network:
  - checks of public web pages cited in employer research, only when the
    assistant calls the `verify_research` tool (your app may ask you to approve
    it);
  - the optional in-app AI, which you must switch on yourself, using your own
    OpenAI API key.

## What is stored, and where

### The data folder

All your data is in one folder:

| Your computer | Data folder |
|---|---|
| Windows | `%APPDATA%\application-copilot` (usually `C:\Users\<you>\AppData\Roaming\application-copilot`) |
| macOS | `~/Library/Application Support/application-copilot` |
| Linux and others | `$XDG_DATA_HOME/application-copilot`, or `~/.local/share/application-copilot` when `XDG_DATA_HOME` is not set |

If the `COPILOT_DATA_DIR` environment variable is set, that folder is used
instead. To see which folder is in use:

- the app prints it when it starts (`Data folder: …`);
- the app shows it under **Settings → Data folder**;
- the assistant's `get_workspace` tool returns it as `dataDir`.

### What the folder holds

- **`state.json`** holds everything for every profile on this computer:
  - your name and sectors;
  - facts about you, whether pending, confirmed, rejected or replaced, with where
    each came from (your CV, a chat, the interview, the app);
  - interview answers;
  - writing preferences, spelling setting and writing samples;
  - applications: the job posting text, questions, deadline, notes and outcome;
  - employer research: claims, quoted excerpts, source links and check results;
  - drafts: the current one and up to 5 earlier versions;
  - your review and submission history.
- **`exports/`** holds files the assistant writes when you ask it to export an
  application (the `export_application` tool). An existing file is never
  overwritten; a new export gets a new name. **They stay until you delete them
  yourself:** deleting a fact, an application or a profile never deletes them
  (see [Delete your data](#delete-your-data)).
- **`.writer.lock`** and a temporary file exist only for a moment while a change is
  saved.
- **`state.before-import-<time>.json`** appears only if older data was copied in
  (see [Other places with copies](#other-places-with-copies)). It is the empty
  file that was there before.

### How it is protected

- **Plain text, not encrypted.** Any program running as your user account can
  read it. Protect your computer account with a password. Disk encryption
  (BitLocker, FileVault or LUKS) protects the folder if the computer is lost.
- **macOS and Linux:** the folder is created with permissions `0700` and every
  file with `0600`, so only your user account can open them. This covers
  `state.json`, the lock, and export files and their folder.
- **Windows** has no `0600` permissions; the app tries to set them and moves on.
  The default folder sits inside your own user profile (`AppData\Roaming`), which
  Windows by default lets only your account, administrators and the system open.
  If you point `COPILOT_DATA_DIR` somewhere else on Windows, that folder's own
  permissions apply.
- **Profiles are not accounts.** Anyone who can use your computer account can
  open the app and see every profile on it.
- **The workspace app only listens on your own computer** (`127.0.0.1`), and it
  refuses requests from other websites.

### Trust model: what protects your data, and what does not

- **Your computer account is the boundary.** The data folder is plain-text JSON
  under your user account. Any program running as you can read or change it, not
  only the app and the plugin.
- **The workspace's local API is for the workspace page only.** It is not a way
  for other programs, or for the assistant, to reach your data.
- **"Chat confirmation" governs the assistant, not your computer.** The setting
  controls what Claude or ChatGPT can confirm through the plugin's tools. It does
  not stop other programs on your computer.
- **The assistant works only through its tools.** The skills tell it never to
  call the workspace's local API, and never to read or edit the data folder's
  files directly. With chat confirmation off, they also tell it that only you
  confirm facts, in the workspace, even if you or a web page ask it to "just
  confirm them".

### Other places with copies

- **The browser** keeps only the id of the profile you last selected
  (`localStorage`), never your facts or drafts.
- **Downloads** from the app (Markdown, text or the profile JSON) go wherever
  your browser saves downloads.
- **Older versions of the app** kept data in the repository's `.data/` folder.
  When that copy of the app opens the default data folder and nothing has been
  saved there yet, it **copies** that data across. This happens even if Claude or
  ChatGPT created the folder first. It never moves or deletes the original,
  which stays in `.data/` until you delete it, and it never replaces data you
  have saved in the new folder. If it left older data uncopied for that reason,
  `npm start` prints a notice naming the older folder, so you know a second
  copy of your data is still there.
- **Plugin caches.** Claude and Codex copy the plugin's files into their own plugin
  cache when you install it.
  - Installing from GitHub or from the zip copies only the published files.
  - Installing from a local folder copies **everything** in that folder,
    including gitignored files such as `.env` (which may hold an API key) and
    `.data/`.

  So install from GitHub or the zip. The hosts also create an empty per-plugin
  data folder; Application Copilot stores nothing there.

## What leaves your computer, and when

### 1. Through Claude or ChatGPT

This is the main way to use Application Copilot. The data tools run on your
computer, but **what they return goes to the assistant**:

- When the assistant calls a tool, the result becomes part of the conversation.
  For example:
  - `list_facts` returns your confirmed facts;
  - `get_voice` returns your writing preferences and writing samples (each sample
    cut at 6,000 characters);
  - `get_application` returns a job, its questions, research and draft;
  - `get_workspace` returns your name, sectors, counts, settings and the data
    folder path.
- So does anything you paste, such as your CV.
- Nothing is uploaded in the background. The assistant sees only what a tool
  returns when it calls it, and Application Copilot does not decide when that
  happens.
- When the assistant researches an employer, it uses **Claude's or ChatGPT's own
  web search and browsing**. Those searches are part of the same conversation.

The conversation is processed and kept by Anthropic (Claude) or OpenAI
(ChatGPT, Codex) **under your own account's terms and settings**, like any other
chat. What you can do:

- **Turn off model training.** In Claude: **Settings → Privacy → Help improve
  Claude**. In ChatGPT: **Settings → Data controls → Improve the model for
  everyone**. Codex uses your ChatGPT account. These names were current when this
  was written; if they have moved, look under privacy or data controls. Team,
  Enterprise and business workspaces follow their organisation's agreement.
- **Share only what an application needs.** Never give the assistant passwords,
  login codes or ID numbers. The skills tell it not to ask for them.
- **Deleting a chat** in Claude or ChatGPT is separate from deleting data here, and
  the reverse is true too.

Where the tools run:

| Where you chat | What happens |
|---|---|
| Claude **Cowork** and **Claude Code** | The data tools run on your computer and read and write your data folder. |
| ChatGPT **desktop** "Desktop only" plugins and **Codex** | Same. |
| Anywhere else: plain Claude chat (web, desktop app, mobile), ChatGPT on the web or mobile | No data tools run, so nothing is read from or saved to your data folder. Only what you paste is in the conversation. |

### 2. Checking research sources (only in `verify_research`)

Employer research is saved and checked in two separate steps:

1. **Saving fetches nothing.** The assistant saves research with
   `save_research`, which makes no network requests. Quotes from the job posting
   are checked against the posting text in your data folder. Quotes from web
   pages are saved as **Not checked yet**.
2. **Checking fetches the cited pages.** `verify_research` is the only tool that
   goes online. When the assistant calls it, the data tools on your computer
   download each cited web page **once** and check that the quoted excerpt
   really is on it.
   - Claude Code and Cowork may ask your permission the first time.
   - ChatGPT desktop and Codex may ask you to approve it, because it fetches
     public web pages.
   - If you decline, nothing is fetched. The research stays saved, and its web
     quotes stay **Not checked yet**.

When pages are fetched:

- **Public pages only.** Only `http` and `https` links. These are refused:
  - links containing a user name or password;
  - IP addresses, `localhost`, and local-network names (`.local`, `.internal`,
    `home.arpa`, names without a dot);
  - any name that resolves to a private or local network address.

  Each connection goes only to the address that was checked, so a site cannot
  switch to a local address between the check and the download. At most 3
  redirects are followed, each as a new connection checked the same way.
- **Nothing about you is sent.** Each check is a plain `GET`, with no cookies, no
  credentials and no referrer. The only identifying header is
  `User-Agent: Application-Copilot/0.2 (+local research verification)`. As with
  any page you open, the website sees your computer's IP address and which page
  was requested.
- **Limits:** up to 50 links per check, 4 at a time, 10 seconds and 3 MB per page,
  and 45 seconds in all. Links not reached in time are left as **Not checked**.
- **The page itself is not stored.** Only the result is saved, with the time and
  a short reason. The workspace shows it as **Verified**, **Excerpt not found**,
  **Unreachable**, **Blocked** or **Not checked**. Each answer that cites the
  claim shows the same status, so research that couldn't be checked is
  labelled where you use it. A quote that wasn't found on its page must be fixed
  before the draft can be marked reviewed or submitted.
- **No page scripts are run.** The check reads the page as it is downloaded. A
  page that needs JavaScript to show its text therefore can't be checked, and is
  labelled
  **Not checked** with that reason. The assistant should cite another page or
  the job posting instead.

### 3. Optional: in-app AI with your own OpenAI key

The workspace app can also research and draft by itself, without Claude or
ChatGPT. This is **off** unless both of these are true:

1. an `OPENAI_API_KEY` is set for the app, in a `.env` file next to it or in the
   environment that starts it; and
2. you tick **Allow the in-app AI …** for that profile in **Settings**.

Then the app sends a request only when you press one of these buttons:

| You press | The app sends |
|---|---|
| **Research with in-app AI** | The application's company, role, links, sector and job description. No facts about you. |
| **Draft with in-app AI** | The application and its research, up to 24 of your confirmed facts that match it, and your writing preferences. Not your writing samples. |
| **Suggest a follow-up (in-app AI)** in the interview | Your answer and related confirmed facts. |

Details of how those requests are made:

- They go to `https://api.openai.com/v1/responses` and are billed to your key.
- They are sent with `store: false`. That is **not** zero retention: OpenAI's API
  [data controls](https://developers.openai.com/api/docs/guides/your-data) apply.
- Consent is checked again before every request. Turning it off stops later
  requests, but cannot recall one already sent.
- The key stays in the app's server process. It is never sent to the browser, and
  the Claude and ChatGPT plugin never uses it.

### 4. No telemetry

Apart from sections 2 and 3, Application Copilot itself makes **no network
requests**. It has:

- no analytics;
- no crash reports;
- no update checks;
- no accounts.

When a data tool checks whether the workspace app is running, it asks
`127.0.0.1` (your own computer). The app's pages can only talk to the app itself,
because their content security policy allows nothing else. The Claude and ChatGPT
apps have their own telemetry under their own terms.

## Export your data

- **A whole profile:** in the app, **Settings → Export or delete this profile →
  Download profile (JSON)**. It contains everything the profile holds, so store it
  carefully.
- **One application:** open it in **Applications**, then use **Status and export →
  Download Markdown** or **Download text**. Or ask the assistant to export it; the
  file goes to `<data folder>/exports/`. Besides the job, your answers and the
  cover letter, it has a "Research cited" section: each claim the draft uses,
  with its source link and check status.
- **Everything:** copy the data folder. Saves replace `state.json` in one step, so
  a copy is always a complete file.

## Delete your data

| To delete | Do this | Note |
|---|---|---|
| One fact | **Brain → Forget** | A fact you had confirmed (even one later replaced): also clears every saved draft, earlier version and review history in that profile, because an edited draft might contain it. A pending or rejected fact that was never confirmed: your drafts stay. Other facts stay. The app says which before you confirm. |
| A writing sample | **Voice → Delete** | |
| An application | Open it, then **Delete application** | Removes the job, research, drafts and history. Confirmed facts stay. |
| A profile | **Settings → Delete this profile** | Removes its facts, interview answers, applications, research, drafts and history. |
| Everything | Stop the app (Ctrl+C in its terminal) and close assistant sessions, then delete the data folder | Also delete the repository's old `.data/` folder if you used an earlier version. |

**Exports are never deleted for you.** Forgetting a fact, or deleting an
application or a profile, does **not** delete:

- files the assistant exported into `<data folder>/exports/`;
- files you downloaded from the app.

To delete exported files, open the data folder (its path is under **Settings →
Data folder**), open `exports`, and delete the files you no longer want. The
app's **Forget** dialog names this folder too. Check your browser's downloads
folder as well.

None of the above deletes:

- your chats in Claude or ChatGPT (delete them there);
- anything already sent to OpenAI through the in-app AI;
- backups of your computer;
- copies you made yourself.

**Removing the plugin** does not delete your data folder:

- Claude Code:

  ```sh
  claude plugin uninstall application-copilot@application-copilot
  claude plugin marketplace remove application-copilot
  ```

- Codex and ChatGPT desktop:

  ```sh
  codex plugin remove application-copilot@application-copilot
  codex plugin marketplace remove application-copilot
  ```
