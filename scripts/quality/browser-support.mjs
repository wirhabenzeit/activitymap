import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { chromium } from 'playwright-core';

// The headless shell composites in software by default. That path cuts a
// hole in the WebGL map canvas for an opaque sticky layer drawn above it, at
// the wrong offset, which captures show as a white band across the map.
// Compositing on the GPU path over SwiftShader needs no graphics hardware.
export const GPU_COMPOSITING_ARGS = [
  '--enable-gpu',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
];

export function launchBrowser({ args = [] } = {}) {
  return chromium.launch({
    headless: true,
    args,
    ...(process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : {}),
  });
}

// Standalone proofs may create a route after startup; retry only discovery404.
// Harness cold compilation runs separately, before browser assertion budgets.
export async function waitForFixtureRoute(
  url,
  timeoutMs = 120000,
  parentSignal,
) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = parentSignal
    ? AbortSignal.any([parentSignal, timeout])
    : timeout;
  while (true) {
    const response = await fetch(url, { signal });
    await response.arrayBuffer();
    if (response.ok) return;
    if (response.status !== 404)
      throw new Error(`Fixture route failed (${response.status}): ${url}`);
    await delay(200, undefined, { signal });
  }
}

/**
 * Select visible, non-whitespace row text and return the selection plus a
 * viewport point inside it. Whitespace-only text, controls, hidden content and
 * `user-select: none` candidates can have visible rects but no real text
 * selection, so skip them and keep looking. Throw with diagnostics only after
 * every candidate is exhausted.
 */
export async function selectVisibleText(locator) {
  return locator.evaluate((element) => {
    const rejected = [];
    const reject = (node, details) =>
      rejected.push({
        text: (node.textContent ?? '').trim().slice(0, 40),
        tag: node.parentElement?.tagName,
        className:
          typeof node.parentElement?.className === 'string'
            ? node.parentElement.className
            : node.parentElement?.getAttribute('class'),
        ...details,
      });
    const nonselectable = (node) => {
      for (
        let current = node.parentElement;
        current && current !== element.parentElement;
        current = current.parentElement
      ) {
        const style = getComputedStyle(current);
        if (style.userSelect === 'none' || style.webkitUserSelect === 'none')
          return `user-select:none on ${current.tagName}`;
        if (style.visibility === 'hidden' || style.display === 'none')
          return `${style.visibility}/${style.display} on ${current.tagName}`;
      }
      return null;
    };
    const walker = element.ownerDocument.createTreeWalker(
      element,
      NodeFilter.SHOW_TEXT,
    );
    const selection = element.ownerDocument.getSelection();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.textContent ?? '';
      const start = value.search(/\S/);
      const parent = node.parentElement;
      if (start < 0 || !parent) continue;
      if (
        parent.closest(
          '[aria-hidden="true"], [hidden], [inert], .sr-only, a, button, input, select, textarea, [contenteditable="true"], [role="button"], [role="checkbox"], [role="switch"], [role="menuitem"], [data-context-probe]',
        )
      ) {
        reject(node, { reason: 'hidden content or control' });
        continue;
      }
      const selectableReason = nonselectable(node);
      if (selectableReason) {
        reject(node, { reason: selectableReason });
        continue;
      }
      const range = element.ownerDocument.createRange();
      range.setStart(node, start);
      range.setEnd(node, Math.min(value.length, start + 3));
      const rect = [...range.getClientRects()].find(
        (candidate) =>
          candidate.width > 2 &&
          candidate.height > 2 &&
          candidate.bottom > 0 &&
          candidate.right > 0 &&
          candidate.top < window.innerHeight &&
          candidate.left < window.innerWidth,
      );
      if (!rect) {
        reject(node, { reason: 'no on-screen rect larger than 2px' });
        continue;
      }
      selection?.removeAllRanges();
      selection?.addRange(range);
      const text = selection?.toString() ?? '';
      if (text.trim())
        return {
          text,
          clientX: rect.left + Math.min(rect.width / 2, 2),
          clientY: rect.top + Math.min(rect.height / 2, 2),
        };
      reject(node, {
        reason: 'empty selection after addRange',
        rangeCount: selection?.rangeCount,
        collapsed: selection?.isCollapsed,
      });
    }
    selection?.removeAllRanges();
    throw new Error(
      `No selectable row text; rejected candidates: ${JSON.stringify(
        rejected.slice(0, 10),
      )}`,
    );
  });
}

// Register before scenario-specific routes: Playwright gives later fixture
// handlers precedence. Unmocked APIs/actions and remote hosts never reach a server.
export async function recordBrowserEvidence(context, { base, output }) {
  await mkdir(output, { recursive: true });
  const events = [];
  await context.tracing.start({
    screenshots: true,
    snapshots: true,
    sources: true,
  });
  context.on('page', (page) => {
    page.on('console', (message) =>
      events.push({
        type: 'console',
        level: message.type(),
        text: message.text(),
      }),
    );
    page.on('pageerror', (error) =>
      events.push({ type: 'pageerror', text: error.message }),
    );
    page.on('requestfailed', (request) =>
      events.push({
        type: 'requestfailed',
        url: request.url(),
        error: request.failure(),
      }),
    );
  });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (
      url.origin !== base.origin ||
      url.pathname.startsWith('/api/') ||
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method())
    ) {
      events.push({ type: 'blocked', url: url.href, method: request.method() });
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          schemaVersion: '1',
          error: {
            code: 'fixture_unavailable',
            message: 'No fixture response configured',
            retryable: false,
            requestId: 'browser-fixture',
          },
        }),
      });
      return;
    }
    await route.continue();
  });
  let finished = false;
  const finish = async (error) => {
    if (finished) return;
    finished = true;
    if (error) {
      await Promise.allSettled(
        context.pages().map(async (page, index) => {
          await page.screenshot({
            path: join(output, `failure-${index}.png`),
            timeout: 5000,
          });
          await writeFile(
            join(output, `failure-${index}.html`),
            await page.content(),
          );
        }),
      );
      await writeFile(
        join(output, 'failure.txt'),
        error.stack ?? String(error),
      );
    }
    await writeFile(
      join(output, 'browser-events.json'),
      JSON.stringify(events, null, 2),
    );
    await context.tracing
      .stop({ path: join(output, 'trace.zip') })
      .catch(() => undefined);
    for (const [name, handler] of handlers) process.off(name, handler);
  };
  const handlers = ['SIGINT', 'SIGTERM'].map((name) => {
    const handler = async () => {
      await finish(new Error(`Browser verification interrupted by ${name}`));
      await context.browser()?.close();
      process.exit(name === 'SIGINT' ? 130 : 143);
    };
    process.once(name, handler);
    return [name, handler];
  });
  return { finish };
}
