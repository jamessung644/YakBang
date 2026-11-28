import { useId } from 'react';

/** Decorative objects; each control retains its visible text label. */
export function FeatureIllustration({ kind }: { kind: 'scan' | 'questions' | 'interactions' | 'pill' | 'alarm' }) {
  const id = useId().replace(/:/g, '');
  const fill = (name: string) => `url(#${id}-${name})`;
  return <svg className="feature-illustration" viewBox="0 0 80 80" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={`${id}-blue`} x1="15" y1="12" x2="65" y2="69" gradientUnits="userSpaceOnUse"><stop stopColor="#79b6ff" /><stop offset=".5" stopColor="#3182f6" /><stop offset="1" stopColor="#1b64da" /></linearGradient>
      <linearGradient id={`${id}-paper`} x1="22" y1="14" x2="62" y2="66" gradientUnits="userSpaceOnUse"><stop stopColor="#fff" /><stop offset="1" stopColor="#e1ecfc" /></linearGradient>
      <linearGradient id={`${id}-mint`} x1="18" y1="12" x2="66" y2="66" gradientUnits="userSpaceOnUse"><stop stopColor="#97e5d1" /><stop offset="1" stopColor="#30b798" /></linearGradient>
      <linearGradient id={`${id}-orange`} x1="18" y1="22" x2="60" y2="64" gradientUnits="userSpaceOnUse"><stop stopColor="#ffda77" /><stop offset=".5" stopColor="#ffbc42" /><stop offset="1" stopColor="#f69823" /></linearGradient>
      <linearGradient id={`${id}-lens`} x1="31" y1="32" x2="54" y2="58" gradientUnits="userSpaceOnUse"><stop stopColor="#486fa5" /><stop offset="1" stopColor="#204274" /></linearGradient>
    </defs>
    {kind === 'scan' && <>
      <ellipse cx="41" cy="69" rx="27" ry="4" fill="#1b64da" opacity=".08" />
      <path d="M25 22l4-9h23l5 9" fill={fill('blue')} />
      <rect x="9" y="23" width="64" height="43" rx="13" fill="#175ac1" />
      <rect x="8" y="20" width="64" height="43" rx="13" fill={fill('blue')} />
      <path d="M19 23h11" stroke="#bedcff" strokeWidth="3" strokeLinecap="round" />
      <circle cx="40" cy="42" r="17" fill={fill('paper')} />
      <circle cx="40" cy="42" r="12" fill={fill('lens')} />
      <circle cx="37" cy="39" r="5" fill="#8fbdf5" opacity=".8" />
      <circle cx="61" cy="29" r="3" fill="#d7ebff" />
    </>}
    {kind === 'questions' && <>
      <ellipse cx="42" cy="70" rx="24" ry="4" fill="#16856c" opacity=".08" />
      <g transform="rotate(7 40 40)">
        <rect x="17" y="10" width="48" height="60" rx="12" fill={fill('mint')} />
        <rect x="22" y="15" width="38" height="48" rx="7" fill={fill('paper')} />
        <rect x="31" y="8" width="20" height="10" rx="5" fill="#4bbaa4" />
        <path d="m29 31 3 3 5-6m-8 18 3 3 5-6" stroke="#25a989" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M43 32h9m-9 15h9" stroke="#c3d0df" strokeWidth="4" strokeLinecap="round" />
      </g>
      <circle cx="61" cy="59" r="13" fill={fill('blue')} />
      <path d="m55 59 4 4 8-9" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </>}
    {kind === 'interactions' && <>
      <ellipse cx="40" cy="70" rx="29" ry="4" fill="#b87714" opacity=".08" />
      <path d="M40 22c-2-12 8-15 18-13-1 10-8 17-18 13Z" fill={fill('mint')} />
      <circle cx="35" cy="44" r="26" fill={fill('orange')} />
      <path d="M19 40c1-7 5-12 11-14" stroke="#ffe8a9" strokeWidth="4" strokeLinecap="round" />
      <g transform="rotate(33 58 53)">
        <rect x="48" y="33" width="21" height="40" rx="10.5" fill="#165fc9" opacity=".13" transform="translate(2 2)" />
        <path d="M48 53V43.5a10.5 10.5 0 0 1 21 0V53" fill={fill('paper')} />
        <path d="M48 53h21v9.5a10.5 10.5 0 0 1-21 0V53Z" fill={fill('blue')} />
        <path d="M53 42v6" stroke="white" strokeWidth="3" strokeLinecap="round" />
      </g>
    </>}
    {kind === 'pill' && <g transform="rotate(38 40 40)">
      <rect x="23" y="9" width="34" height="63" rx="17" fill="#1b64da" opacity=".09" transform="translate(3 2)" />
      <path d="M23 40V26a17 17 0 0 1 34 0v14" fill={fill('paper')} />
      <path d="M23 40h34v15a17 17 0 0 1-34 0V40Z" fill={fill('blue')} />
      <path d="M30 25v27" stroke="white" strokeWidth="4" strokeLinecap="round" opacity=".45" />
    </g>}
    {kind === 'alarm' && <>
      <ellipse cx="40" cy="70" rx="24" ry="4" fill="#bd7817" opacity=".08" />
      <circle cx="40" cy="63" r="8" fill="#e59127" />
      <rect x="35" y="10" width="10" height="13" rx="5" fill="#f1ad38" />
      <path d="M19 36a21 21 0 0 1 42 0v13l7 10c1 3-1 5-4 5H16c-3 0-5-2-4-5l7-10V36Z" fill={fill('orange')} />
      <path d="M27 37c0-7 3-12 8-14" stroke="#ffe6a1" strokeWidth="4" strokeLinecap="round" />
      <path d="M24 57h32" stroke="#f9bd53" strokeWidth="3" strokeLinecap="round" />
    </>}
  </svg>;
}
