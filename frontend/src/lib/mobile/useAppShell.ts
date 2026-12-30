import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { App as NativeApp } from '@capacitor/app';
import { checkHealth } from '../api';
import { useAppStore } from '../store';
import { isMobileApp } from './platform';
import { refreshConnection } from './session';

/** Android behaviour around the web screens: back button, bars and resume. */
export function useAppShell(): void {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const theme = useAppStore((s) => s.settings.theme);

  useEffect(() => {
    if (!isMobileApp()) return;
    const listener = NativeApp.addListener('backButton', () => {
      const store = useAppStore.getState();
      if (store.commandPaletteOpen) store.setCommandPaletteOpen(false);
      else if (store.sidebarOpen) store.setSidebarOpen(false);
      else if (pathname !== '/') navigate('/');
      // Minimising keeps a running answer or download alive.
      else void NativeApp.minimizeApp();
    });
    return () => { void listener.then((l) => l.remove()); };
  }, [navigate, pathname]);

  useEffect(() => {
    if (!isMobileApp()) return;
    const listener = NativeApp.addListener('resume', () => {
      const store = useAppStore.getState();
      if (store.streamState.isStreaming || !store.settings.apiUrl) return;
      // The computer may have been turned on or off meanwhile.
      void checkHealth().then((ok) => {
        const before = store.apiReachable;
        store.setApiReachable(ok);
        if (ok !== before) void refreshConnection();
      });
    });
    return () => { void listener.then((l) => l.remove()); };
  }, []);

  useEffect(() => {
    if (!isMobileApp()) return;
    // The style names the background: light icons go over a dark one.
    const style = theme === 'dark' ? SystemBarsStyle.Dark
      : theme === 'light' ? SystemBarsStyle.Light : SystemBarsStyle.Default;
    SystemBars.setStyle({ style }).catch(() => {});
  }, [theme]);
}
