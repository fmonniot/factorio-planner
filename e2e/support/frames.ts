import type { Page } from '@playwright/test'

/**
 * Resolves after the browser has rendered two frames and run timers queued with `setTimeout(0)`: React has committed
 * what the last action caused. Not for a test that installed `page.clock`, which fakes `requestAnimationFrame`.
 */
export const nextFrames = (page: Page) =>
  page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))))
