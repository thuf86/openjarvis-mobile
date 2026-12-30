import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Cpu, MonitorSmartphone } from 'lucide-react';
import { tx } from '../../lib/i18n';

const SEEN_KEY = 'oj-mobile-welcome-seen';

export function Welcome() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(() => !localStorage.getItem(SEEN_KEY));
  if (!open) return null;

  const leave = (path?: string) => {
    localStorage.setItem(SEEN_KEY, '1');
    setOpen(false);
    if (path) navigate(path);
  };

  const options = [
    {
      path: '/connect', icon: MonitorSmartphone, title: tx('Connect to my computer'),
      text: tx('Everything OpenJarvis does: agents, data sources, research and larger models. It needs the computer on.'),
    },
    {
      path: '/device-models', icon: Cpu, title: tx('Use only this phone'),
      text: tx('Offline conversations with a model downloaded to the phone. Works anywhere.'),
    },
  ];

  return (
    <div
      role="dialog" aria-modal="true" aria-label={tx('Welcome to OpenJarvis')}
      className="fixed inset-0 z-[60] overflow-y-auto flex flex-col justify-center px-6"
      style={{ background: 'var(--color-bg)', paddingTop: 'calc(var(--safe-top) + 24px)', paddingBottom: 'calc(var(--safe-bottom) + 24px)' }}
    >
      <div className="w-full max-w-md mx-auto flex flex-col gap-4">
        <img src="/pwa-192x192.png" alt="" className="w-16 h-16 rounded-2xl" />
        <div>
          <h1 className="text-2xl font-semibold" style={{ color: 'var(--color-text)' }}>{tx('Welcome to OpenJarvis')}</h1>
          <p className="text-base mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            {tx('How do you want to start? You can use both later.')}
          </p>
        </div>
        {options.map((o) => (
          <button
            key={o.path} type="button" onClick={() => leave(o.path)}
            className="text-left rounded-xl p-4 flex gap-4 cursor-pointer"
            style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <o.icon size={24} className="shrink-0 mt-0.5" style={{ color: 'var(--color-accent)' }} />
            <span>
              <span className="block text-base font-medium" style={{ color: 'var(--color-text)' }}>{o.title}</span>
              <span className="block text-sm mt-1" style={{ color: 'var(--color-text-secondary)' }}>{o.text}</span>
            </span>
          </button>
        ))}
        <button type="button" onClick={() => leave()} className="min-h-11 text-sm cursor-pointer" style={{ color: 'var(--color-text-secondary)' }}>
          {tx('Decide later')}
        </button>
      </div>
    </div>
  );
}
