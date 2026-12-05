// Removes the user's home folder (every spelling: C:\Users\x, C:/Users/x, /c/Users/x, the
// C--Users-x project-folder slug, and JSON-escaped at any depth) from text before it is written to evals/results, which is committed.
import os from 'node:os';

export const toPosix = (p, platform = process.platform) => (platform === 'win32'
  ? p.replace(/^([A-Za-z]):[\\/]/u, (_, d) => `/${d.toLowerCase()}/`).replace(/\\/gu, '/')
  : p);

const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

export function scrub(text, home = os.homedir()) {
  if (!home || home.length <= 3) return String(text);
  // Any path separator run (one or more backslashes, or a slash) between the parts of the home folder.
  const parts = home.split(/[\\/]+/u).filter(Boolean);
  const drive = /^[A-Za-z]:$/u.test(parts[0]) ? parts.shift().slice(0, 1) : null;
  const sep = '(?:\\\\+|/)';
  const body = parts.map(escapeRe).join(sep);
  const pattern = drive
    ? `(?:${escapeRe(drive)}:${sep}|/${escapeRe(drive.toLowerCase())}/|/${escapeRe(drive.toUpperCase())}/)${body}`
    : `${sep}?${body}`;
  // Claude Code's project-folder slug: every character that isn't a letter or digit becomes "-"
  // (C:\Users\x\AppData becomes C--Users-x-AppData).
  const slug = escapeRe(home.replace(/[^A-Za-z0-9]/gu, '-'));
  return String(text).replace(new RegExp(pattern, 'giu'), '<home>').replace(new RegExp(slug, 'giu'), '<home-slug>');
}
