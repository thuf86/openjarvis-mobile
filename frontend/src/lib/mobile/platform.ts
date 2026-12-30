import { Capacitor } from '@capacitor/core';

/** True only inside the packaged phone app, never in a phone's browser. */
export const isMobileApp = (): boolean => Capacitor.isNativePlatform();

/** Below Tailwind's `md`: one column, bottom navigation. */
export const isSmallScreen = (): boolean =>
  typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(max-width: 767px)').matches;
