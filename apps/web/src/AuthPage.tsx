import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import type { AuthOptions, AuthResponseData, UserSummary } from '@conote/contracts';
import { api, googleSignInUrl, setSession } from './api';
import { cleanCode, readAuthError } from './authLogic';

type Step = 'login' | 'register' | 'register-code' | 'forgot' | 'reset';

const TITLES: Record<Step, string> = {
  login: 'Open your space',
  register: 'Make a workspace',
  'register-code': 'Check your email',
  forgot: 'Reset your password',
  reset: 'Choose a new password'
};
const SUBMIT: Record<Step, string> = {
  login: 'Open space',
  register: 'Make a workspace',
  'register-code': 'Confirm and continue',
  forgot: 'Email me a code',
  reset: 'Save and open space'
};

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export default function AuthPage({ onAuth }: { onAuth: (user: UserSummary) => void }) {
  const [step, setStep] = useState<Step>('login');
  const [form, setForm] = useState({ email: '', password: '', fullName: '', code: '' });
  const [options, setOptions] = useState<AuthOptions>({ google: false, emailCodes: false });
  const [error, setError] = useState(() => readAuthError(location.search));
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'CoNote';
    if (new URLSearchParams(location.search).has('authError')) {
      history.replaceState(history.state, '', location.pathname + location.hash);
    }
    let active = true;
    // Without an answer the page keeps plain email and password, which always works.
    api.get<AuthOptions>('/auth/options').then(value => { if (active) setOptions(value); }, () => undefined);
    return () => { active = false; };
  }, []);

  const set = (key: keyof typeof form) => (event: ChangeEvent<HTMLInputElement>) => {
    const value = key === 'code' ? cleanCode(event.target.value) : event.target.value;
    setForm(current => ({ ...current, [key]: value }));
  };
  const show = (next: Step) => {
    setStep(next); setError(''); setNotice('');
    // A login password must not carry over into the new-password field.
    setForm(current => ({ ...current, code: '', password: next === 'register-code' ? current.password : '' }));
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('');
    try { await work(); }
    catch (x: any) { setError(x.details?.[0]?.message || x.message); }
    setBusy(false);
  };
  const finish = (data: AuthResponseData) => { setSession(data.accessToken); onAuth(data.user); };
  const sendCode = (kind: 'register' | 'password') => api.post(`/auth/${kind}/code`, { email: form.email });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { email, password, fullName, code } = form;
    void run(async () => {
      if (step === 'login') finish(await api.post('/auth/login', { email, password }));
      else if (step === 'forgot') { await sendCode('password'); show('reset'); }
      else if (step === 'reset') finish(await api.post('/auth/password/reset', { email, code, password }));
      else if (step === 'register-code') finish(await api.post('/auth/register', { email, password, fullName, code }));
      else {
        // Ask again here: the first check may have failed while the server was waking up.
        const current = await api.get<AuthOptions>('/auth/options').catch(() => options);
        setOptions(current);
        if (current.emailCodes) { await sendCode('register'); show('register-code'); }
        else finish(await api.post('/auth/register', { email, password, fullName }));
      }
    });
  };
  const resend = () => run(async () => {
    await sendCode(step === 'reset' ? 'password' : 'register');
    setForm(current => ({ ...current, code: '' }));
    setNotice('We sent a new code. The old one no longer works.');
  });

  const login = step === 'login';
  const start = login || step === 'register';
  const enteringCode = step === 'register-code' || step === 'reset';
  return (
    <main className="land">
      <section>
        <p className="brand"><span className="logo" aria-hidden="true">c.</span> CoNote</p>
        <p className="eyebrow">A workspace for shared thinking</p>
        <h1 className="display">Your team’s brain, without the <i>noise.</i></h1>
        <p className="lede">A living home for notes, ideas, and the conversations behind them. Write together, keep the structure, and let good thinking compound.</p>
        <ul className="pillars"><li>Write in blocks</li><li>Think together</li><li>Keep the context</li></ul>
      </section>
      <form className="card auth" onSubmit={submit}>
        <span className="sticky">“one version of the truth”</span>
        <h2>{TITLES[step]}</h2>
        {start && options.google && <>
          <a className="btn google-button" href={googleSignInUrl(location.hash.slice(1) || '/')}><GoogleLogo />Continue with Google</a>
          <div className="auth-divider">or</div>
        </>}
        {step === 'register-code' && <p>We sent a 6-digit code to <strong>{form.email}</strong>. It expires in 10 minutes.</p>}
        {step === 'forgot' && <p>Enter your email and we’ll send a code to reset your password.</p>}
        {step === 'reset' && <p>If <strong>{form.email}</strong> has an account, we sent it a 6-digit code. It expires in 10 minutes.</p>}
        {step === 'register' && <label>Full name<input required maxLength={100} value={form.fullName} onChange={set('fullName')} autoComplete="name" /></label>}
        {!enteringCode && <label>Email<input type="email" required value={form.email} onChange={set('email')} autoComplete="email" /></label>}
        {enteringCode && <label>Code<input key={step} className="code-input" autoFocus required inputMode="numeric" pattern="[0-9]{6}" title="6 digits" value={form.code} onChange={set('code')} autoComplete="one-time-code" /></label>}
        {(start || step === 'reset') && <label>{step === 'reset' ? 'New password' : 'Password'}<input type="password" required minLength={login ? undefined : 8} maxLength={128} value={form.password} onChange={set('password')} autoComplete={login ? 'current-password' : 'new-password'} /></label>}
        {error && <p className="err" role="alert">{error}</p>}
        <p role="status" hidden={!notice}>{notice}</p>
        <button className="btn orange" disabled={busy}>{busy ? 'One moment…' : SUBMIT[step]}</button>
        {login && options.emailCodes && <button type="button" className="link" disabled={busy} onClick={() => show('forgot')}>Forgot password?</button>}
        {enteringCode && <button type="button" className="link" disabled={busy} onClick={() => void resend()}>Send a new code</button>}
        {start
          ? <button type="button" className="link" disabled={busy} onClick={() => show(login ? 'register' : 'login')}>{login ? 'New here? Make a workspace' : 'Have an account? Open your space'}</button>
          : <button type="button" className="link" disabled={busy} onClick={() => show(step === 'register-code' ? 'register' : 'login')}>{step === 'register-code' ? 'Use a different email' : 'Back to login'}</button>}
        <a className="link" href="/privacy.html">Privacy policy</a>
      </form>
    </main>
  );
}
