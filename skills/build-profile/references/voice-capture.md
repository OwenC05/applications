# Voice capture

Drafts should sound like the student. That needs real samples of their writing and a few stated preferences.

## Samples

- Ask for 1–3 pieces the student wrote **themselves**, without AI: a past cover letter or application answer, a personal statement, an essay or report extract, a few work or society emails, a LinkedIn "about" section.
- Best: 150–800 words each, written for a reader (not notes). Formal pieces matter most, because applications are formal.
- Ask them to remove other people's names and contact details first.
- If a sample reads as AI-written (dense with words like "delve", "pivotal", "testament", "showcase"), ask whether they wrote it. Don't store AI text as their voice.
- Save each with `update_voice` → `addSample: { label, text }`. Label with what it is and when: "Cover letter, Boots, 2024". Up to 10 samples; each up to 20,000 characters.
- To replace a sample: `update_voice` with `removeSampleId`, then add the new one.

## Preferences

Ask briefly, and save their answers in their words with `update_voice`:
- **Spelling:** `en-GB` (UK), `en-US` (US) or `auto` (follow the employer's location). UK students applying in the UK: suggest `en-GB`.
- **writingPreferences:** how they want to sound and what to avoid. Examples: "Plain and direct. Never 'passionate'. Contractions are fine. No exclamation marks." Preferences change style only; they never add facts.

## Describe it back

Summarise the voice in one line from the samples, for example: "Short, plain sentences; measured confidence; UK spelling; contractions; no dashes." Ask if that sounds like them, and adjust the preferences if not.

## What not to store

Other people's personal data, confidential employer information, anything the student says is private, and AI-generated text presented as theirs.
