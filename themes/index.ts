import { readdirSync, statSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Theme } from '../shared/portfolio-doc.ts';

/**
 * Every folder in themes/ containing a render.ts is a theme. Adding a look is adding a folder — see CONTRACT.md.
 * A theme that fails to load is reported and skipped, so one broken theme can't take the others down.
 */
const root = fileURLToPath(new URL('.', import.meta.url));

export const THEMES = new Map<string, Theme>();

for (const dir of readdirSync(root).sort()) {
  const file = join(root, dir, 'render.ts');
  if (!statSync(join(root, dir)).isDirectory() || !existsSync(file)) continue;
  try {
    const mod = (await import(file)) as { theme?: Theme };
    if (!mod.theme?.meta?.slug || typeof mod.theme.render !== 'function') throw new Error('does not export a theme');
    THEMES.set(mod.theme.meta.slug, mod.theme);
  } catch (e) {
    console.error(`[themes] skipping "${dir}": ${(e as Error).message}`);
  }
}

export const DEFAULT_THEME = 'editorial';

/** For pickers: the default first, then the rest by name. */
export const orderedThemes = (): Theme[] =>
  [...THEMES.values()].sort((a, b) => Number(b.meta.slug === DEFAULT_THEME) - Number(a.meta.slug === DEFAULT_THEME) || a.meta.name.localeCompare(b.meta.name));

export const getTheme = (slug: string): Theme => THEMES.get(slug) ?? THEMES.get(DEFAULT_THEME)!;
