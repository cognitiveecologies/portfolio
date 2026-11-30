import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DATA_DIR } from './paths.ts';

/**
 * Talks to Claude through the local Claude Code CLI, so it uses the existing login: no API key, and it only runs
 * when the person asks for something. Ported from Appception's server/claude.ts.
 */

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/**
 * CLAUDE_BIN, then PATH, then the usual install locations. As a last resort on macOS,
 * the newest copy bundled with the Claude desktop app, if there is one.
 */
export function findClaudeBin(): string | null {
  if (process.env.CLAUDE_BIN && existsSync(process.env.CLAUDE_BIN)) return process.env.CLAUDE_BIN;
  for (const dir of (process.env.PATH ?? '').split(':')) {
    const p = join(dir, 'claude');
    if (dir && existsSync(p)) return p;
  }
  for (const p of [join(homedir(), '.local/bin/claude'), join(homedir(), '.npm-global/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude']) {
    if (existsSync(p)) return p;
  }
  if (process.platform !== 'darwin') return null;
  const root = join(homedir(), 'Library', 'Application Support', 'Claude', 'claude-code');
  if (existsSync(root)) {
    for (const v of readdirSync(root).sort(compareVersions).reverse()) {
      const p = join(root, v, 'claude.app/Contents/MacOS/claude');
      if (existsSync(p)) return p;
    }
  }
  return null;
}

const CWD = join(DATA_DIR, 'claude-cwd');

function run(bin: string, system: string, schema: object, userPrompt: string, timeoutMs: number): Promise<string> {
  mkdirSync(CWD, { recursive: true });
  const args = ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(schema), '--tools', '', '--no-session-persistence', '--system-prompt', system];
  if (process.env.CLAUDE_MODEL) args.push('--model', process.env.CLAUDE_MODEL);
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: CWD, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Claude took longer than ${Math.round(timeoutMs / 1000)}s and was stopped.`));
    }, timeoutMs);
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 && !stdout.trim()) reject(new Error(stderr.trim() || `claude exited with code ${code}`));
      else resolve(stdout);
    });
    child.stdin.end(userPrompt);
  });
}

function parseEnvelope(raw: string): any {
  const envelope = JSON.parse(raw);
  if (envelope.is_error) throw new Error(String(envelope.result ?? 'Claude returned an error'));
  let out = envelope.structured_output;
  if (!out && typeof envelope.result === 'string') {
    const m = envelope.result.match(/\{[\s\S]*\}/);
    if (m) out = JSON.parse(m[0]);
  }
  if (!out || typeof out !== 'object') throw new Error('Claude did not return the expected structure.');
  return out;
}

export type Ask = (system: string, schema: object, userPrompt: string, validate?: (out: any) => void, timeoutMs?: number) => Promise<any>;

/** Calls the local claude CLI with a JSON schema; retries once on malformed output. */
export const askStructured: Ask = async (system, schema, userPrompt, validate = () => {}, timeoutMs = 5 * 60_000) => {
  const bin = findClaudeBin();
  if (!bin) throw new Error('Could not find the Claude Code CLI. Install it, or set CLAUDE_BIN to its full path, then restart Portfolio.');
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const out = parseEnvelope(await run(bin, system, schema, userPrompt, timeoutMs));
      validate(out);
      return out;
    } catch (e) {
      lastErr = e;
      if (e instanceof Error && /longer than/.test(e.message)) break;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
};
