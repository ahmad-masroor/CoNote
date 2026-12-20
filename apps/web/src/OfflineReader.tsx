import { useState } from 'react';
import type { Block } from '@conote/contracts';
import BlockView, { numberBlocks } from './BlockView';
import type { OfflineCopy } from './offlineCache';

export default function OfflineReader({ copy, onRetry }: { copy: OfflineCopy; onRetry: () => void }) {
  const [openId, setOpenId] = useState(copy.pages[0]?.id);
  const page = copy.pages.find(item => item.id === openId);
  return <main className="dash offline-reader">
    <p className="eyebrow">Offline reading</p>
    <h1 className="display">Saved pages</h1>
    <p className="lede">The server cannot be reached. These are read-only copies of pages you opened recently on this device.</p>
    <div className="offline-actions">
      <button type="button" className="btn dark" onClick={onRetry}>Try to reconnect</button>
    </div>
    <label>Page<select value={openId} onChange={event => setOpenId(event.target.value)}>
      {copy.pages.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
    </select></label>
    {page && <article className="card">
      <h2>{page.title}</h2>
      <p className="dim">Saved {new Date(page.savedAt).toLocaleString()}</p>
      {(() => { const blocks = page.blocks as Block[]; const numbers = numberBlocks(blocks); return blocks.map(block => <BlockView key={block.id} block={block} number={numbers.get(block.id)} />); })()}
    </article>}
  </main>;
}
