import React, { useEffect, useState } from 'react';

/** The approved Impasse mark (raster; see branding/). Decorative wherever the name is also shown. */
/** @param {{size?:number}} props */
export function Mark({ size = 32 }) {
  const src = size > 48 ? './brand/impasse-mark-96.png' : size > 32 ? './brand/impasse-mark-48.png' : './brand/impasse-mark-32.png';
  return <img className="brand-mark" src={src} width={size} height={size} alt="" />;
}

/** @param {{tone?:string, children?:any}} props */
export function Lozenge({ tone = 'neutral', children }) {
  return <span className={`lozenge ${tone}`}>{children}</span>;
}

/** Small inline icons (16 px, currentColor), so status never relies on colour alone. */
const PATHS = {
  check: 'M6.5 11.2 3.3 8l-1 1 4.2 4.2 7.5-7.5-1-1z',
  cross: 'M4.2 3.1 3.1 4.2 6.9 8l-3.8 3.8 1.1 1.1L8 9.1l3.8 3.8 1.1-1.1L9.1 8l3.8-3.8-1.1-1.1L8 6.9z',
  warn: 'M8 1.5 0.8 14h14.4zM7.25 6h1.5v4.25h-1.5zm0 5.25h1.5v1.5h-1.5z',
  info: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1m.75 10.5h-1.5V7h1.5zM8 5.75a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8',
  back: 'M6.6 3.3 1.9 8l4.7 4.7 1-1L4.6 8.7H14V7.3H4.6l3-3z',
  flask: 'M6 1.5h4V3H9.5v3.4l3.9 6.6c.5.9-.1 2-1.2 2H3.8c-1 0-1.7-1.1-1.2-2l3.9-6.6V3H6zm1.9 5.3L6.2 9.8h3.6L8.1 6.8z',
  plus: 'M7.25 2.5h1.5v4.75h4.75v1.5H8.75v4.75h-1.5V8.75H2.5v-1.5h4.75z',
  minus: 'M2.5 7.25h11v1.5h-11z',
};
/** @param {{name:string, label?:string}} props */
export function Icon({ name, label }) {
  return (
    <svg className={`icon icon-${name}`} viewBox="0 0 16 16" width="16" height="16" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      <path d={PATHS[name]} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}

const BANNER_ICON = { info: 'info', success: 'check', warning: 'warn', error: 'warn', discovery: 'flask' };
/** @param {{tone?:string, title?:any, children?:any, actions?:any}} props */
export function Banner({ tone = 'info', title, children, actions }) {
  return (
    <div className={`banner ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon name={BANNER_ICON[tone] ?? 'info'} />
      <div className="banner-body">
        {title && <strong className="banner-title">{title}</strong>}
        {children && <div>{children}</div>}
        {actions && <div className="banner-actions">{actions}</div>}
      </div>
    </div>
  );
}

/** @param {{lines?:number, label?:string}} props */
export function Skeleton({ lines = 3, label = 'Loading' }) {
  return (
    <div className="skeleton" aria-busy="true" aria-label={label} role="status">
      {Array.from({ length: lines }, (_, i) => <div key={i} className="sk-line" />)}
    </div>
  );
}

/** True only once loading has lasted `ms`, so quick loads don't flash a skeleton. */
export function useDelayed(flag, ms = 300) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!flag) { setOn(false); return undefined; }
    const t = setTimeout(() => setOn(true), ms);
    return () => clearTimeout(t);
  }, [flag, ms]);
  return on;
}

/** Top bar shared by every page: the brand, where you are, and the way back. */
/** @param {{crumbs?:string[], onHome:()=>void, right?:any}} props */
export function TopBar({ crumbs = [], onHome, right }) {
  return (
    <header className="topbar">
      <nav className="crumbs" aria-label="Breadcrumb">
        <button type="button" className="brand-link" onClick={onHome} aria-label="Impasse home">
          <Mark size={24} />
          <span className="brand-name">Impasse</span>
        </button>
        {crumbs.map((c, i) => (
          <span key={i} className="crumb" aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c}</span>
        ))}
      </nav>
      {right}
    </header>
  );
}
