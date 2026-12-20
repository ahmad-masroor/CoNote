import { useEffect, useState } from 'react';
import { Dialog, Icon } from './workspaceUI';

const STEPS = [
  { title: 'Welcome to CoNote', body: 'Pages live in the sidebar. Add one with the plus button, or start from a template with the star button.' },
  { title: 'Write in blocks', body: 'Type / in an empty line to insert headings, lists, code, tables and more.' },
  { title: 'Find anything', body: 'Press Ctrl or Command with K to search pages and run actions. Press ? for keyboard help.' },
  { title: 'Work together', body: 'Invite teammates from Members, comment on blocks, and follow changes under Activity.' }
];
export const TOUR_EVENT = 'conote:tour';
const seenKey = (userId: string) => `conote-tour-seen:${userId}`;

export default function OnboardingTour({ userId }: { userId: string }) {
  const [step, setStep] = useState<number | null>(() => {
    try { return localStorage.getItem(seenKey(userId)) ? null : 0; } catch { return null; }
  });
  useEffect(() => {
    const restart = () => setStep(0);
    addEventListener(TOUR_EVENT, restart);
    return () => removeEventListener(TOUR_EVENT, restart);
  }, []);
  const close = () => {
    setStep(null);
    try { localStorage.setItem(seenKey(userId), '1'); } catch { /* The tour shows again next time. */ }
  };
  const current = step === null ? null : STEPS[step];

  return <Dialog className="dialog-card tour-dialog" aria-labelledby="tour-title" open={current !== null} onDismiss={close}>
    {current && step !== null && <>
      <div className="dialog-head">
        <div><p className="eyebrow">Step {step + 1} of {STEPS.length}</p><h2 id="tour-title">{current.title}</h2></div>
        <button type="button" className="icon-button" aria-label="Skip tour" onClick={close}><Icon name="close" /></button>
      </div>
      <div className="template-form">
        <p>{current.body}</p>
        <div className="template-actions">
          <button type="button" className="btn ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button>
          <button type="button" className="btn orange" data-dialog-focus onClick={() => step === STEPS.length - 1 ? close() : setStep(step + 1)}>
            {step === STEPS.length - 1 ? 'Start writing' : 'Next'}
          </button>
        </div>
      </div>
    </>}
  </Dialog>;
}
