// Linux draws the app with WebKitGTK, which is a lot slower than Windows'
// WebView2 on some machines (no GPU driver, VMs, older laptops). The glass
// blur, breathing glows and glowing wire dots are the expensive bits there.
// So on Linux we watch the frame rate while sessions are working, and if it
// stays low we switch those effects to cheaper versions that look nearly the
// same (html[data-lite], see styles.css). Fast machines never notice.

import { useSyncExternalStore } from 'react';
import { useApp } from './store';

const SAMPLE_MS = 2000;
const EVERY_MS = 5000;
/** Below this many frames a second, twice in a row, effects get lighter. */
const SLOW_FPS = 32;

export const isLinux = typeof navigator !== 'undefined' && /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);

declare global {
  interface Window {
    /** Last measured frame rate, for checking performance by hand. */
    __sinnectFps?: number;
  }
}

/** Frames per second over the next `ms`. */
function measure(ms: number): Promise<number> {
  return new Promise((resolve) => {
    let frames = 0;
    const start = performance.now();
    const tick = (now: number) => {
      frames++;
      if (now - start < ms) requestAnimationFrame(tick);
      else resolve((frames * 1000) / (now - start));
    };
    requestAnimationFrame(tick);
  });
}

/** Is something animating right now (a session working)? */
function busy() {
  return Object.values(useApp.getState().sessions).some((s) => s.status === 'working' || s.status === 'thinking' || s.status === 'starting');
}

const listeners = new Set<() => void>();
const isLite = () => !!document.documentElement.dataset.lite;

export function setLite(on: boolean) {
  if (on) document.documentElement.dataset.lite = '1';
  else delete document.documentElement.dataset.lite;
  listeners.forEach((l) => l());
}

/** For effects CSS can't reach, like the rolling numbers: true while lighter effects are on. */
export function useLite(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    isLite,
  );
}

export function startPerfWatch(force = isLinux) {
  if (!force) return;
  let slow = 0;
  const loop = async () => {
    // A hidden window doesn't draw, so its numbers mean nothing.
    if (!document.hidden && busy()) {
      const fps = await measure(SAMPLE_MS);
      window.__sinnectFps = Math.round(fps);
      slow = fps < SLOW_FPS ? slow + 1 : 0;
      if (slow >= 2 && !isLite()) {
        setLite(true);
        console.info(`[sinnect] ${Math.round(fps)} fps: switching to lighter effects`);
      }
    }
    setTimeout(loop, EVERY_MS);
  };
  setTimeout(loop, EVERY_MS);
}
