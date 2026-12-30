import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { BarChart3, Bot, Cpu, Database, Menu, MessageSquare, MonitorSmartphone, SquarePen, Settings } from 'lucide-react';
import { useAppStore } from '../../lib/store';
import { tx } from '../../lib/i18n';
import { isDeviceModel, modelLabel } from '../../lib/mobile/local-ai';
import { Button } from './ui';

const TABS = [
  { path: '/', icon: MessageSquare, label: 'Chat' },
  { path: '/agents', icon: Bot, label: tx('Agents') },
  { path: '/data-sources', icon: Database, label: tx('Sources') },
  { path: '/dashboard', icon: BarChart3, label: tx('Dashboard') },
  { path: '/settings', icon: Settings, label: tx('Settings') },
];

/** The keyboard shrinks the viewport; the tab bar would only waste that space. */
function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let tallest = window.innerHeight;
    let width = window.innerWidth;
    const update = () => {
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        tallest = window.innerHeight;
      }
      tallest = Math.max(tallest, window.innerHeight);
      setOpen(window.innerHeight < tallest * 0.75);
    };
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return open;
}

export function BottomNav() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const keyboardOpen = useKeyboardOpen();
  if (keyboardOpen) return null;
  return (
    <nav
      aria-label={tx('Main navigation')}
      className="md:hidden flex shrink-0 relative z-10"
      style={{ background: 'var(--color-surface)', borderTop: '1px solid var(--color-border)', paddingBottom: 'var(--safe-bottom)' }}
    >
      {TABS.map((tab) => {
        const active = pathname === tab.path;
        return (
          <button
            key={tab.path} type="button" onClick={() => navigate(tab.path)} aria-current={active ? 'page' : undefined}
            className="flex-1 min-w-0 min-h-14 flex flex-col items-center justify-center gap-1 text-[11px] cursor-pointer"
            style={{ color: active ? 'var(--color-accent)' : 'var(--color-text-secondary)' }}
          >
            <tab.icon size={20} />
            <span className="truncate max-w-full px-0.5">{tab.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

const TITLES: Record<string, string> = {
  '/agents': tx('Agents'),
  '/data-sources': tx('Data Sources'),
  '/dashboard': tx('Dashboard'),
  '/settings': tx('Settings'),
  '/logs': 'Logs',
  '/get-started': tx('Get Started'),
  '/connect': tx('Computer'),
  '/device-models': tx('Models on the phone'),
};

export function TopBar() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const createConversation = useAppStore((s) => s.createConversation);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const modelLoading = useAppStore((s) => s.modelLoading);
  const hasMessages = useAppStore((s) => s.messages.length > 0);
  const iconButton = 'size-11 shrink-0 flex items-center justify-center rounded-lg cursor-pointer';

  return (
    <header
      className="md:hidden flex items-center gap-1 px-1 shrink-0 relative z-10"
      style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}
    >
      <button type="button" className={iconButton} aria-label={tx('Open menu')} onClick={() => setSidebarOpen(true)} style={{ color: 'var(--color-text)' }}>
        <Menu size={20} />
      </button>
      {pathname === '/' ? (
        <button
          type="button" onClick={() => setCommandPaletteOpen(true)}
          className="flex-1 min-w-0 min-h-11 flex items-center justify-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--color-text)' }}
        >
          {isDeviceModel(selectedModel) ? <Cpu size={14} style={{ color: 'var(--color-accent)' }} /> : <MonitorSmartphone size={14} style={{ color: 'var(--color-accent)' }} />}
          <span className="truncate">{modelLoading ? tx('Loading model...') : selectedModel ? modelLabel(selectedModel) : tx('Select model')}</span>
        </button>
      ) : (
        <span className="flex-1 min-w-0 truncate text-center text-sm font-medium" style={{ color: 'var(--color-text)' }}>{TITLES[pathname] ?? 'OpenJarvis'}</span>
      )}
      <button
        type="button" className={iconButton} aria-label={tx('New chat')} style={{ color: 'var(--color-text)' }}
        onClick={() => { if (hasMessages) createConversation(selectedModel); navigate('/'); }}
      >
        <SquarePen size={20} />
      </button>
    </header>
  );
}

/** Shown instead of screens that only exist on the computer's server. */
export function NeedsComputer() {
  const navigate = useNavigate();
  const paired = useAppStore((s) => !!s.settings.apiUrl);
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center gap-4 px-8">
      <MonitorSmartphone size={36} style={{ color: 'var(--color-accent)' }} />
      <div>
        <h1 className="text-lg font-semibold" style={{ color: 'var(--color-text)' }}>
          {paired ? tx('Your computer is not answering') : tx('This screen uses your computer')}
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--color-text-secondary)' }}>
          {paired
            ? tx('Check that it is on, on the same network and running "jarvis mobile".')
            : tx('Connect the app to the OpenJarvis on your computer to use it here.')}
        </p>
      </div>
      <Button tone="primary" onClick={() => navigate('/connect')}>{paired ? tx('Check connection') : tx('Connect')}</Button>
    </div>
  );
}

export function ConnectionLinks() {
  const navigate = useNavigate();
  return (
    <div className="flex max-md:flex-col gap-2 pt-3">
      <Button onClick={() => navigate('/connect')}>{tx('Connect to the computer')}</Button>
      <Button onClick={() => navigate('/device-models')}>{tx('Models on the phone')}</Button>
    </div>
  );
}
