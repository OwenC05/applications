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
  - checks of public web pages cited in employer research;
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
  overwritten; a new export gets a new name.
- **`.writer.lock`** and a temporary file exist only for a moment while a change is
  saved.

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
- **The assistant works only through its tools.** The skills tell it never to use
  the workspace's local API or to touch the data files.

### Other places with copies

- **The browser** keeps only the id of the profile you last selected
  (`localStorage`), never your facts or drafts.
- **Downloads** from the app (Markdown, text or the profile JSON) go wherever
  your browser saves downloads.
- **Older versions of the app** kept data in the repository's `.data/` folder. The
  first time the app opens the new data folder, it **copies** that data across. It
  never moves or deletes the original, which stays in `.data/` until you delete it.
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

### 2. Checking research sources

When the assistant saves employer research (the `save_research` tool), the data
tools on your computer download each cited web page **once**. They check that the
quoted excerpt really is on the page.

- **Public pages only.** Only `http` and `https` links. These are refused:
  - links containing a user name or password;
  - IP addresses, `localhost`, and local-network names (`.local`, `.internal`,
    `home.arpa`, names without a dot);
  - any name that resolves to a private or local network address.

  At most 3 redirects are followed, and each is checked the same way.
- **Nothing about you is sent.** Each check is a plain `GET`, with no cookies, no
  credentials and no referrer. The only identifying header is
  `User-Agent: Application-Copilot/0.2 (+local research verification)`. As with
  any page you open, the website sees your computer's IP address and which page
  was requested.
- **Limits:** up to 50 links per save, 4 at a time, 10 seconds and 3 MB per page.
- **The page itself is not stored.** Only the result is saved, with the time and
  a short reason. The result is one of: verified, not found, unreachable, blocked
  or skipped.
- **The saved job posting is checked locally.** Excerpts cited from the posting
  are checked against the posting text in your data folder; nothing is fetched.
- **If the assistant saves research with checking turned off,** nothing is fetched
  and the claims show as not checked.
- **Known limitation.** The private-address check and the download each look the
  name up separately. A hostile web address that changes its answer between the
  two lookups (DNS rebinding) could aim a check at a device on your local network.
  The page text never reaches the assistant, but a "verified" or "not found"
  result could hint at what that local page says. This is recorded in the
  project's code review as an open finding.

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
  file goes to `<data folder>/exports/`.
- **Everything:** copy the data folder. Saves replace `state.json` in one step, so
  a copy is always a complete file.

## Delete your data

| To delete | Do this | Note |
|---|---|---|
| One fact | **Brain → Forget** | Also clears every saved draft and review history in that profile, because an edited draft might contain the fact. Other facts stay. |
| A writing sample | **Voice → Delete** | |
| An application | Open it, then **Delete application** | Removes the job, research, drafts and history. Confirmed facts stay. |
| A profile | **Settings → Delete this profile** | Removes its facts, interview answers, applications, research, drafts and history. |
| Everything | Stop the app (Ctrl+C in its terminal) and close assistant sessions, then delete the data folder | Also delete the repository's old `.data/` folder if you used an earlier version. |

**Exports are never deleted for you.** Forgetting a fact, or deleting an
application or a profile, does **not** delete:

- files the assistant exported into `<data folder>/exports/`;
- files you downloaded from the app.

To delete exported files, open the data folder (its path is under **Settings →
Data folder**), open `exports`, and delete the files you no longer want. Check
your browser's downloads folder too.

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
