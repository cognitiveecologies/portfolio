import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * An optional voice skill: a SKILL.md describing how the writer presents themselves and their work. Set
 * PORTFOLIO_VOICE_SKILL to its path, or put it at skills/voice/SKILL.md (gitignored). Without one, entries are still
 * written, just without a described voice. skills/example-voice/SKILL.md is a template for writing your own.
 */
export const skillPath = () =>
  process.env.PORTFOLIO_VOICE_SKILL || fileURLToPath(new URL('../skills/voice/SKILL.md', import.meta.url));

/** The skill's instructions without its frontmatter, or '' if there is none. Re-read each time, so edits apply at once. */
export function voiceGuide(): string {
  const path = skillPath();
  return existsSync(path) ? stripFrontmatter(readFileSync(path, 'utf8')).trim() : '';
}

export const stripFrontmatter = (md: string) => md.replace(/^---\n[\s\S]*?\n---\n/, '');

/** Appends the voice guide to a system prompt, so any text Claude writes for a portfolio sounds like the writer. */
export function withVoice(system: string): string {
  const guide = voiceGuide();
  return guide
    ? `${system}\n\n<voice_guide>\nThis describes how the writer sounds when presenting themselves and their work. Everything you write must follow it, including its hard rules.\n\n${guide}\n</voice_guide>`
    : system;
}
