import { useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { ApprovalBell } from './ApprovalBell';
import { Sidebar } from './Sidebar/Sidebar';
import { SystemPulse } from './SystemPulse';
import { BottomNav, NeedsComputer, TopBar } from './Mobile/Navigation';
import { isMobileApp } from '../lib/mobile/platform';
import { useAppStore } from '../lib/store';
import { checkHealth } from '../lib/api';
import { tx } from '../lib/i18n';

// Screens backed entirely by the server, useless in the app without it.
const SERVER_SCREENS = ['/agents', '/data-sources', '/dashboard'];

export function Layout() {
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const apiReachable = useAppStore((s) => s.apiReachable);
  const setApiReachable = useAppStore((s) => s.setApiReachable);
  const apiUrl = useAppStore((s) => s.settings.apiUrl);
  const { pathname } = useLocation();
  const mobileApp = isMobileApp();

  useEffect(() => {
    const check = () => checkHealth().then(setApiReachable);
    check();
    const interval = setInterval(check, 30000);
    const onFocus = () => check();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [setApiReachable, apiUrl]);

  const navigate = useNavigate();

  return (
    <div className="flex flex-col h-full w-full overflow-hidden relative" style={{ paddingTop: 'calc(var(--safe-top) + 3px)' }}>
      <div className="hud-backdrop" aria-hidden="true" />
      <SystemPulse apiReachable={apiReachable} />
      <TopBar />
      <ApprovalBell />

      {/* Health check banner */}
      {apiReachable === false && (!mobileApp || (!!apiUrl && pathname === '/')) && (
        <div
          className="flex items-center gap-3 px-4 py-2 text-sm shrink-0"
          style={{
            background: 'color-mix(in srgb, var(--color-error) 8%, transparent)',
            borderBottom: '1px solid color-mix(in srgb, var(--color-error) 15%, transparent)',
            color: 'var(--color-text)',
          }}
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ background: 'var(--color-error)' }}
          />
          <span>{tx('Cannot reach OpenJarvis backend')}</span>
          <button
            onClick={() => navigate(mobileApp ? '/connect' : '/settings')}
            className="text-sm underline cursor-pointer ml-auto shrink-0"
            style={{ color: 'var(--color-accent)' }}
          >
            {tx('Change URL')}
          </button>
        </div>
      )}

      {/* The open menu must cover the bars above and below it. */}
      <div className={`flex flex-1 min-h-0 relative ${sidebarOpen ? 'max-md:z-30' : ''} z-10`}>
        <Sidebar />
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-20 bg-black/40 md:hidden"
            onClick={() => useAppStore.getState().setSidebarOpen(false)}
          />
        )}
        <main className="flex-1 flex flex-col min-w-0 h-full relative overflow-hidden" style={{ background: 'transparent' }}>
          <div className="flex-1 flex flex-col min-w-0 min-h-0 relative z-[2]">
            {mobileApp && !apiReachable && SERVER_SCREENS.includes(pathname)
              ? <NeedsComputer />
              : <Outlet />}
          </div>
        </main>
      </div>
      <BottomNav />
    </div>
  );
}
