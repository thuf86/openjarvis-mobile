import type { ButtonHTMLAttributes, ReactNode } from 'react';

/** Small building blocks shared by the phone screens, on the app's own tokens. */

export function Page({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="flex-1 overflow-y-auto px-4 py-5 md:px-6 md:py-10">
      <div className="max-w-2xl mx-auto flex flex-col gap-4">
        <header>
          <h1 className="text-lg font-semibold" style={{ color: 'var(--color-text)' }}>{title}</h1>
          {subtitle && <p className="text-sm mt-1" style={{ color: 'var(--color-text-secondary)' }}>{subtitle}</p>}
        </header>
        {children}
      </div>
    </div>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section
      className="rounded-xl p-4 flex flex-col gap-3"
      style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
    >
      {title && <h2 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>{title}</h2>}
      {children}
    </section>
  );
}

type Tone = 'primary' | 'plain' | 'danger';

export function Button({
  tone = 'plain', className = '', style, ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }) {
  const tones: Record<Tone, React.CSSProperties> = {
    primary: { background: 'var(--color-accent)', color: 'var(--color-on-accent)', border: '1px solid transparent' },
    plain: { background: 'var(--color-bg-secondary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' },
    danger: { background: 'transparent', color: 'var(--color-error)', border: '1px solid var(--color-error)' },
  };
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-lg text-sm font-medium cursor-pointer disabled:opacity-50 disabled:cursor-default ${className}`}
      style={{ ...tones[tone], ...style }}
      {...props}
    />
  );
}

export const inputClass = 'w-full min-h-11 px-3 py-2 rounded-lg text-base outline-none';
export const inputStyle: React.CSSProperties = {
  background: 'var(--color-bg-secondary)',
  color: 'var(--color-text)',
  border: '1px solid var(--color-border)',
};

export function Notice({ tone, children }: { tone: 'error' | 'success' | 'info'; children: ReactNode }) {
  const color = tone === 'error' ? 'var(--color-error)' : tone === 'success' ? 'var(--color-success)' : 'var(--color-accent)';
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className="px-3 py-2 rounded-lg text-sm"
      style={{ color: 'var(--color-text)', background: `color-mix(in srgb, ${color} 12%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 35%, transparent)` }}
    >
      {children}
    </div>
  );
}
