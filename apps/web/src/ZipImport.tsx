import { useState } from 'react';
import { MAX_ZIP_BYTES, type ZipImportReport } from '@conote/contracts';
import { uploadZip } from './api';

export default function ZipImport({ workspaceId }: { workspaceId: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [report, setReport] = useState<ZipImportReport | null>(null);

  async function submit() {
    if (!file || busy) return;
    setBusy(true); setError(''); setReport(null);
    try {
      if (file.size > MAX_ZIP_BYTES) throw new Error('Choose a ZIP up to 10 MB.');
      setReport(await uploadZip(workspaceId, file));
    } catch (failure) {
      setError(failure.message);
    } finally { setBusy(false); }
  }

  return <section className="card zip-import" aria-labelledby="zip-import-heading">
    <h2 id="zip-import-heading">Import a Notion or Markdown ZIP</h2>
    <p className="dim">Each Markdown file becomes a page, folders become sub-pages, and referenced images are attached. Up to 100 pages and 10 MB.</p>
    <label>ZIP file<input type="file" accept=".zip,application/zip" disabled={busy} onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
    <button type="button" className="btn dark" disabled={!file || busy} onClick={() => void submit()}>{busy ? 'Importing…' : 'Import ZIP'}</button>
    {error && <p className="err" role="alert">{error}</p>}
    {report && <div role="status">
      <p><strong>Imported {report.pages.length} pages and {report.attachments} images.</strong></p>
      <ul>{report.pages.map(page => <li key={page.id}><a href={`#/p/${page.id}`}>{page.title}</a></li>)}</ul>
      {report.skipped.length > 0 && <details open>
        <summary>Skipped items ({report.skipped.length})</summary>
        <ul>{report.skipped.map((item, index) => <li key={index}><code>{item.path}</code>: {item.reason}</li>)}</ul>
      </details>}
    </div>}
  </section>;
}
