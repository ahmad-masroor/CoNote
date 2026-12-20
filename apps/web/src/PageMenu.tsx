import { useEffect, useRef, useState } from 'react';
import type {
  Block,
  DuplicatePageResponse,
  ExportPageJsonData,
  Page,
  UserSummary,
  Workspace
} from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import { api, downloadFile } from './api';
import { useToast } from './appShell';
import ShareDialog from './ShareDialog';
import { Dialog, Icon } from './workspaceUI';
import './pageMenu.css';
import type { PageDisplayPreferences } from './pageDisplayPreferences';
import { buildFlashcards, buildQuiz } from './studyTools';
import StudyQuiz from './StudyQuiz';

function safeFileName(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.slice(0, 80) || 'page';
}

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export interface PageMenuProps {
  pageId: string;
  pageTitle: string;
  workspace: Workspace;
  user: UserSummary;
  socket: Socket;
  go: (path: string) => void;
  canWrite: boolean;
  pageIcon: string | null;
  pageCoverUrl: string | null;
  onPageMetadataChange: (metadata: Pick<Page, 'icon' | 'coverUrl'>) => void;
  displayPreferences: PageDisplayPreferences;
  onDisplayPreferencesChange: (preferences: PageDisplayPreferences) => void;
}

export default function PageMenu({
  pageId,
  pageTitle,
  workspace,
  user,
  socket,
  go,
  canWrite,
  pageIcon,
  pageCoverUrl,
  onPageMetadataChange,
  displayPreferences,
  onDisplayPreferencesChange
}: PageMenuProps) {
  const notify = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [includeChildren, setIncludeChildren] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [duplicateError, setDuplicateError] = useState('');
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [iconDraft, setIconDraft] = useState(pageIcon ?? '');
  const [coverDraft, setCoverDraft] = useState(pageCoverUrl ?? '');
  const [appearanceBusy, setAppearanceBusy] = useState(false);
  const [appearanceError, setAppearanceError] = useState('');
  const [exporting, setExporting] = useState<'markdown' | 'json' | null>(null);
  const [studyOpen, setStudyOpen] = useState(false);
  const [studyCards, setStudyCards] = useState<ReturnType<typeof buildFlashcards>>([]);
  const [studyIndex, setStudyIndex] = useState(0);
  const [studyFlipped, setStudyFlipped] = useState(false);
  const [studyLoading, setStudyLoading] = useState(false);
  const [studyError, setStudyError] = useState('');
  const [studyMode, setStudyMode] = useState<'cards' | 'quiz'>('cards');
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    addEventListener('keydown', onKeyDown);
    addEventListener('pointerdown', onPointerDown);
    return () => {
      removeEventListener('keydown', onKeyDown);
      removeEventListener('pointerdown', onPointerDown);
    };
  }, [menuOpen]);

  async function exportMarkdown() {
    setMenuOpen(false);
    if (exporting) return;
    setExporting('markdown');
    try {
      const { blob, fileName } = await downloadFile(`/pages/${pageId}/export?format=markdown`);
      saveBlob(blob, fileName || `${safeFileName(pageTitle)}.md`);
      notify('Markdown export downloaded.');
    } catch (error) {
      notify((error as Error).message || 'Could not export Markdown.', { tone: 'error' });
    } finally {
      setExporting(null);
    }
  }

  async function exportJson() {
    setMenuOpen(false);
    if (exporting) return;
    setExporting('json');
    try {
      const data = await api.get<ExportPageJsonData>(`/pages/${pageId}/export?format=json`);
      saveBlob(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
        `${safeFileName(pageTitle)}.json`
      );
      notify('JSON export downloaded.');
    } catch (error) {
      notify((error as Error).message || 'Could not export JSON.', { tone: 'error' });
    } finally {
      setExporting(null);
    }
  }

  async function duplicatePage() {
    if (!canWrite || duplicating) return;
    setDuplicateError('');
    setDuplicating(true);
    try {
      const result = await api.post<DuplicatePageResponse>(`/pages/${pageId}/duplicate`, {
        includeChildren
      });
      notify(
        `Duplicated ${result.pagesCreated} ${result.pagesCreated === 1 ? 'page' : 'pages'} with ${result.blocksCreated} ${result.blocksCreated === 1 ? 'block' : 'blocks'}.`
      );
      setDuplicateOpen(false);
      setIncludeChildren(false);
      go(`/p/${result.page.id}`);
    } catch (error) {
      const code = (error as { code?: string }).code;
      const message =
        code === 'MAX_PAGE_DEPTH_EXCEEDED'
          ? 'This copy would exceed the 8-level page nesting limit. Try duplicating into a shallower location or without sub-pages.'
          : code === 'DUPLICATE_LIMIT_EXCEEDED'
            ? (error as Error).message || 'This page is too large to duplicate in one step.'
            : (error as Error).message || 'Could not duplicate the page.';
      setDuplicateError(message);
    } finally {
      setDuplicating(false);
    }
  }

  async function saveAppearance() {
    if (!canWrite || appearanceBusy) return;
    setAppearanceBusy(true);
    setAppearanceError('');
    try {
      const updated = await api.patch<Page>(`/pages/${pageId}`, {
        icon: iconDraft.trim() || null,
        coverUrl: coverDraft.trim() || null
      });
      onPageMetadataChange({ icon: updated.icon, coverUrl: updated.coverUrl });
      setAppearanceOpen(false);
      notify('Page appearance saved.');
    } catch (error) {
      setAppearanceError((error as Error).message || 'Could not save page appearance.');
    } finally {
      setAppearanceBusy(false);
    }
  }

  async function openStudyMode() {
    setMenuOpen(false);
    setStudyOpen(true);
    setStudyLoading(true);
    setStudyError('');
    setStudyCards([]);
    setStudyIndex(0);
    setStudyFlipped(false);
    setStudyMode('cards');
    try {
      const blocks = await api.get<Block[]>(`/pages/${pageId}/blocks`);
      setStudyCards(buildFlashcards(blocks));
    } catch (error) {
      setStudyError((error as Error).message || 'Could not load this page for review.');
    } finally {
      setStudyLoading(false);
    }
  }

  return (
    <div className="page-menu-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="btn ghost page-menu-toggle"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls="page-menu"
        onClick={() => setMenuOpen((open) => !open)}
      >
        Page menu
        <span aria-hidden="true"> ▾</span>
      </button>
      {menuOpen && (
        <div className="page-menu-dropdown" id="page-menu" role="menu" aria-label="Page actions">
          <button type="button" role="menuitemcheckbox" aria-checked={displayPreferences.fullWidth} onClick={() => onDisplayPreferencesChange({ ...displayPreferences, fullWidth: !displayPreferences.fullWidth })}>Full width</button>
          <button type="button" role="menuitemcheckbox" aria-checked={displayPreferences.font === 'serif'} onClick={() => onDisplayPreferencesChange({ ...displayPreferences, font: displayPreferences.font === 'serif' ? 'sans' : 'serif' })}>Serif page font</button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              setShareOpen(true);
            }}
          >
            Share…
          </button>
          <button type="button" role="menuitem" onClick={() => void openStudyMode()}>Study this page</button>
          <button type="button" role="menuitem" disabled={exporting !== null} onClick={() => void exportMarkdown()}>
            {exporting === 'markdown' ? 'Exporting Markdown…' : 'Export as Markdown'}
          </button>
          <button type="button" role="menuitem" disabled={exporting !== null} onClick={() => void exportJson()}>
            {exporting === 'json' ? 'Exporting JSON…' : 'Export as JSON'}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              window.print();
            }}
          >
            Print / Save as PDF
          </button>
          {canWrite && (
            <button type="button" role="menuitem" onClick={() => {
              setMenuOpen(false);
              setIconDraft(pageIcon ?? '');
              setCoverDraft(pageCoverUrl ?? '');
              setAppearanceError('');
              setAppearanceOpen(true);
            }}>Page appearance…</button>
          )}
          {canWrite && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setDuplicateError('');
                setDuplicateOpen(true);
              }}
            >
              Duplicate page…
            </button>
          )}
        </div>
      )}

      <ShareDialog
        pageId={pageId}
        pageTitle={pageTitle}
        workspace={workspace}
        user={user}
        socket={socket}
        open={shareOpen}
        onClose={() => setShareOpen(false)}
      />

      <Dialog className="study-dialog" open={studyOpen} onDismiss={() => setStudyOpen(false)} aria-labelledby="study-heading">
        <div className="duplicate-head">
          <div><p className="eyebrow">Local review</p><h2 id="study-heading">{pageTitle}</h2></div>
          <button type="button" className="icon-button" data-dialog-focus aria-label="Close study mode" onClick={() => setStudyOpen(false)}><Icon name="close" /></button>
        </div>
        {studyLoading ? <p role="status">Preparing flashcards…</p> : studyError ? <p className="err" role="alert">{studyError}</p> : studyCards.length ? <>
          <div className="study-modes" role="group" aria-label="Study mode">
            <button type="button" className="btn ghost" aria-pressed={studyMode === 'cards'} onClick={() => setStudyMode('cards')}>Flashcards</button>
            <button type="button" className="btn ghost" aria-pressed={studyMode === 'quiz'} onClick={() => setStudyMode('quiz')}>Quiz</button>
          </div>
          {studyMode === 'quiz' ? <StudyQuiz questions={buildQuiz(studyCards)} /> : <div className="study-review">
          <p className="study-progress" aria-live="polite">Card {studyIndex + 1} of {studyCards.length}</p>
          <button type="button" className="study-card" aria-label={studyFlipped ? 'Show question' : 'Show answer'} onClick={() => setStudyFlipped(value => !value)}>
            <span className="eyebrow">{studyFlipped ? 'Answer' : 'Question'}</span>
            <span>{studyFlipped ? studyCards[studyIndex].answer : studyCards[studyIndex].question}</span>
            <small>Activate to flip</small>
          </button>
          <div className="duplicate-actions">
            <button type="button" className="btn ghost" disabled={studyIndex === 0} onClick={() => { setStudyIndex(index => index - 1); setStudyFlipped(false); }}>Previous</button>
            <button type="button" className="btn dark" disabled={studyIndex === studyCards.length - 1} onClick={() => { setStudyIndex(index => index + 1); setStudyFlipped(false); }}>Next</button>
          </div>
        </div>}
        </> : <p className="study-empty">Add headings with content under them, toggles, or “Term: definition” lines to make study cards. This review uses saved page content and does not change it.</p>}
      </Dialog>

      <Dialog
        className="page-appearance-dialog"
        open={appearanceOpen}
        onDismiss={() => { if (!appearanceBusy) setAppearanceOpen(false); }}
        aria-labelledby="page-appearance-heading"
      >
        <div className="duplicate-head">
          <div><p className="eyebrow">Page details</p><h2 id="page-appearance-heading">Page appearance</h2></div>
          <button type="button" className="icon-button" data-dialog-focus aria-label="Close page appearance" disabled={appearanceBusy} onClick={() => setAppearanceOpen(false)}><Icon name="close" /></button>
        </div>
        <div className="page-appearance-form">
          <label>Page icon<input maxLength={32} value={iconDraft} disabled={appearanceBusy} onChange={event => setIconDraft(event.target.value)} placeholder="Emoji or short symbol" /></label>
          <label>Cover image URL<input type="url" maxLength={2048} value={coverDraft} disabled={appearanceBusy} onChange={event => setCoverDraft(event.target.value)} placeholder="Optional HTTP or HTTPS image URL" /></label>
          {appearanceError && <p className="err" role="alert">{appearanceError}</p>}
          <div className="duplicate-actions">
            <button type="button" className="btn ghost" disabled={appearanceBusy} onClick={() => setAppearanceOpen(false)}>Cancel</button>
            <button type="button" className="btn dark" disabled={appearanceBusy} onClick={() => void saveAppearance()}>{appearanceBusy ? 'Saving...' : 'Save appearance'}</button>
          </div>
        </div>
      </Dialog>

      <Dialog
        className="duplicate-dialog"
        open={duplicateOpen}
        onDismiss={() => {
          if (!duplicating) setDuplicateOpen(false);
        }}
        aria-labelledby="duplicate-heading"
      >
        <div className="duplicate-head">
          <div>
            <p className="eyebrow">Copy page</p>
            <h2 id="duplicate-heading">Duplicate “{pageTitle}”</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            data-dialog-focus
            aria-label="Close duplicate dialog"
            disabled={duplicating}
            onClick={() => setDuplicateOpen(false)}
          >
            <Icon name="close" />
          </button>
        </div>
        <form
          className="duplicate-form"
          onSubmit={(event) => {
            event.preventDefault();
            void duplicatePage();
          }}
        >
          <label className="duplicate-check">
            <input
              type="checkbox"
              checked={includeChildren}
              disabled={duplicating}
              onChange={(event) => setIncludeChildren(event.target.checked)}
            />
            Include sub-pages
          </label>
          <p className="duplicate-hint">
            Copies go beside the original. Limits: up to 100 pages and 2,000 blocks; the copied subtree must stay within 8 nesting levels.
          </p>
          {duplicateError && (
            <p className="err" role="alert">
              {duplicateError}
            </p>
          )}
          <div className="duplicate-actions">
            <button type="button" className="btn ghost" disabled={duplicating} onClick={() => setDuplicateOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn dark" disabled={duplicating}>
              {duplicating ? 'Duplicating…' : 'Duplicate page'}
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
