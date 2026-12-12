import type { Page } from '@playwright/test';

/** Visible form controls, buttons, links and images that have no accessible name. */
export async function unnamedControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const visible = (el: Element) => (el as HTMLElement).getClientRects().length > 0;
    const textOf = (id: string) => document.getElementById(id)?.textContent?.trim() ?? '';
    const hasName = (el: Element): boolean => {
      if (el.getAttribute('aria-label')?.trim()) return true;
      const by = el.getAttribute('aria-labelledby');
      if (by && by.split(/\s+/).some((id) => textOf(id))) return true;
      if ('labels' in el && Array.from((el as HTMLInputElement).labels ?? []).some((l) => l.textContent?.trim())) return true;
      if (el.matches('button, a[href]') && el.textContent?.trim()) return true;
      if (el.matches('img') && el.hasAttribute('alt')) return true;
      return false;
    };
    return Array.from(document.querySelectorAll('input:not([type=hidden]), select, textarea, button, a[href], img'))
      .filter(visible)
      .filter((el) => !hasName(el))
      .map((el) => el.outerHTML.slice(0, 140));
  });
}

/** Pixels by which the page is wider than the viewport (0 = no horizontal overflow). */
export async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
}

/**
 * Collects browser console errors and uncaught exceptions. The two unauthenticated session probes
 * (GET /api/organizers/me and GET /api/me answering 401 for anonymous visitors) are expected by contract; the browser
 * logs them as "Failed to load resource", so those exact cases are ignored.
 */
export function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const url = msg.location().url;
    const path = url ? new URL(url).pathname : '';
    const expectedProbe = msg.text().includes('status of 401') && ['/api/organizers/me', '/api/me'].includes(path);
    if (!expectedProbe) errors.push(`console.error: ${msg.text()} (${url})`);
  });
  return errors;
}
