import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function ErrorBanner({ error }: { error: string }) {
  return error ? <div className="err" role="alert">{error}</div> : null;
}

/** Click or drop a file. `onFile` is called once per file chosen. */
export function DropZone({
  label, accept, multiple = true, onFile, busy,
}: {
  label: string; accept?: string; multiple?: boolean; busy?: boolean; onFile: (f: File) => void | Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = (files: FileList | null) => {
    if (files) Array.from(files).forEach((f) => void onFile(f));
  };
  return (
    <div
      className={`dropzone${over ? ' over' : ''}`}
      onClick={() => input.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}
    >
      {busy ? 'Uploading…' : label}
      <input ref={input} type="file" hidden accept={accept} multiple={multiple}
        onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export const STATUS_LABEL: Record<string, string> = {
  developing: 'In development', active: 'Active', complete: 'Complete', archived: 'Archived',
};
export const ITEM_LABEL: Record<string, string> = {
  work: 'The work', draft: 'Draft', image: 'Image', moodboard: 'Mood board',
  document: 'Document', statement: 'Statement', note: 'Note', press: 'Press',
};
export const MILESTONE_LABEL: Record<string, string> = {
  published: 'Published', screened: 'Screened', exhibited: 'Exhibited', performed: 'Performed',
  shortlisted: 'Shortlisted', awarded: 'Awarded', commissioned: 'Commissioned', funded: 'Funded',
  press: 'Press', talk: 'Talk',
};

/** "Added 2, updated 1 · 3 already up to date" for a pull result. */
export function describePull(r: { added: number; updated: number; unchanged: number; skipped: number; conflicts: string[] }): string {
  const parts = [
    r.added && `added ${r.added}`,
    r.updated && `updated ${r.updated}`,
    r.unchanged && `${r.unchanged} already up to date`,
    r.skipped && `${r.skipped} you'd deleted left out`,
  ].filter(Boolean) as string[];
  let text = parts.length ? parts.join(' · ') : 'nothing to pull';
  if (r.conflicts.length) {
    text += `. Changed in both places, so left as you have it: ${r.conflicts.join(', ')}`;
  }
  return text[0].toUpperCase() + text.slice(1);
}
