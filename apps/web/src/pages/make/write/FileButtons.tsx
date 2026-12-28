import { useRef, useState } from 'react';

import type { WriteTab } from '../programs';
import type { Piece } from '../writings';
import { FileProblem, acceptFor, download, exportChoices, exportPiece, fileNameFor, importFile, type FileFormat, type Imported } from './files';
import './FileButtons.css';

type Status = { kind: 'busy'; text: string } | { kind: 'note'; text: string } | { kind: 'problem'; text: string } | null;

/**
 * make·write's Import and Export, in the left panel: Import turns a .txt, .docx or .pdf (and on Scripts a .fountain)
 * into a new piece of this tab's kind; Export downloads the open piece as a file. All in the browser (write/files.ts).
 */
export function FileButtons({ tab, open, onImported }: { tab: WriteTab; open: Piece | null; onImported: (piece: Imported) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>(null);
  const [choosing, setChoosing] = useState(false);

  /** Runs a step; a FileProblem's message is shown, anything else shows a plain message and is thrown on. */
  const run = async (busy: string, step: () => Promise<Status>) => {
    setStatus({ kind: 'busy', text: busy });
    try {
      setStatus(await step());
    } catch (err) {
      setStatus({ kind: 'problem', text: err instanceof FileProblem ? err.message : 'Sorry, something went wrong with that file.' });
      if (!(err instanceof FileProblem)) throw err;
    }
  };

  const pick = (file: File) =>
    run(file.name.toLowerCase().endsWith('.pdf') ? 'Reading the PDF… (PDFs are tricky, so this is a best guess)' : 'Opening…', async () => {
      const got = await importFile(file, tab.id);
      onImported({ title: got.title, text: got.text });
      return got.format === 'pdf'
        ? { kind: 'note', text: 'From a PDF: paragraphs are my best guess, so check your text.' }
        : null;
    });

  const save = (format: FileFormat) => {
    if (!open) throw new Error('FileButtons: Export was chosen with no piece open');
    setChoosing(false);
    const title = open.title.trim() || `Untitled ${tab.one}`;
    return run('Making your file…', async () => {
      download(await exportPiece({ kind: tab.id, title, text: open.text }, format), fileNameFor(title, format));
      return null;
    });
  };

  return (
    <div className="write-files">
      <div className="write-files-row">
        <button type="button" className="write-file-button" onClick={() => picker.current?.click()} disabled={status?.kind === 'busy'}>
          Import
        </button>
        {open && (
          <button type="button" className="write-file-button" aria-expanded={choosing} onClick={() => setChoosing((c) => !c)} disabled={status?.kind === 'busy'}>
            Export
          </button>
        )}
      </div>
      <input
        ref={picker}
        type="file"
        hidden
        accept={acceptFor(tab.id)}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void pick(file);
        }}
      />
      {open && choosing && (
        <ul className="write-file-choices" aria-label={`Export ${title(open, tab)} as`}>
          {exportChoices(tab.id).map((c) => (
            <li key={c.format}>
              <button type="button" onClick={() => void save(c.format)}>
                {c.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {status && (
        <p className={`write-files-status write-files-${status.kind}`} role={status.kind === 'problem' ? 'alert' : 'status'}>
          {status.text}
        </p>
      )}
    </div>
  );
}

const title = (piece: Piece, tab: WriteTab) => piece.title.trim() || `untitled ${tab.one}`;
