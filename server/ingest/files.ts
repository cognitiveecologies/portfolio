import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { extname, resolve } from 'node:path';

import { UPLOADS_DIR } from '../paths.ts';

/**
 * Saves an uploaded file under data/uploads and pulls out whatever text it holds
 * (PDFs and .docx). Extraction failures are swallowed — the file still saves; it
 * just carries no quotable text. Ported from Process's server/ingest/files.ts.
 */

export interface SavedFile {
  storedPath: string; // relative to UPLOADS_DIR; served at /files/<storedPath>
  absolutePath: string;
  extractedText: string;
}

export async function saveUpload(buffer: Buffer, originalName: string, mime: string): Promise<SavedFile> {
  mkdirSync(UPLOADS_DIR, { recursive: true });
  const ext = extname(originalName) || guessExt(mime);
  const filename = `${randomUUID()}${ext}`;
  const absolutePath = resolve(UPLOADS_DIR, filename);
  writeFileSync(absolutePath, buffer);
  return { storedPath: filename, absolutePath, extractedText: await extractText(buffer, mime, ext) };
}

function guessExt(mime: string): string {
  if (mime === 'application/pdf') return '.pdf';
  if (mime.includes('wordprocessingml')) return '.docx';
  if (mime.startsWith('image/')) return `.${(mime.split('/')[1] ?? 'bin').split('+')[0]}`;
  if (mime.startsWith('text/')) return '.txt';
  return '';
}

async function extractText(buffer: Buffer, mime: string, ext: string): Promise<string> {
  try {
    if (mime === 'application/pdf' || ext === '.pdf') {
      const { extractText: pdfExtract, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { text } = await pdfExtract(pdf, { mergePages: true });
      return typeof text === 'string' ? text : (text as string[]).join('\n\n');
    }
    if (mime.includes('wordprocessingml') || ext === '.docx') {
      const mammoth = await import('mammoth');
      const { value } = await mammoth.extractRawText({ buffer });
      return value;
    }
    if (mime.startsWith('text/') || ext === '.txt' || ext === '.md') {
      return buffer.toString('utf8');
    }
  } catch (error) {
    console.error('[files] extraction failed:', (error as Error).message);
  }
  return '';
}

export const isImage = (mime: string) => mime.startsWith('image/');
