import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser } from 'puppeteer-core';
import { HttpError } from '../http/errors.js';

/**
 * Where to find a Chromium-based browser for printing PDFs. BROWSER_PATH wins; otherwise
 * the usual install locations of Edge (always present on Windows) and Chrome.
 */
export function findBrowser(env = process.env): string | null {
  if (env.BROWSER_PATH) return existsSync(env.BROWSER_PATH) ? env.BROWSER_PATH : null;
  const programFiles = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(
    (p): p is string => Boolean(p),
  );
  const candidates = [
    ...programFiles.flatMap((p) => [
      join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(p, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ]),
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((c) => existsSync(c)) ?? null;
}

const unavailable = (detail: string) =>
  new HttpError(
    503,
    'PDF_UNAVAILABLE',
    `PDF export needs Microsoft Edge or Google Chrome on this laptop (${detail}). Use "Print view" and print to PDF from the browser instead.`,
  );

/** Prints HTML to PDF with a headless browser, started on first use and reused. */
export class PdfRenderer {
  private browser: Promise<Browser> | null = null;

  constructor(private readonly browserPath: string | null = findBrowser()) {}

  async render(html: string): Promise<Buffer> {
    const browser = await this.getBrowser();
    const page = await browser.newPage();
    try {
      // Reports are self-contained (inline CSS, no external requests), so this works offline.
      await page.setContent(html, { waitUntil: 'load', timeout: 30_000 });
      const pdf = await page.pdf({
        preferCSSPageSize: true,
        printBackground: true,
        timeout: 60_000,
      });
      return Buffer.from(pdf);
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    if (b) await (await b.catch(() => null))?.close().catch(() => undefined);
  }

  private getBrowser(): Promise<Browser> {
    if (!this.browserPath) return Promise.reject(unavailable('no browser found'));
    if (!this.browser) {
      const path = this.browserPath;
      // Amp orbs (cloud dev sandboxes) have no usable Chrome sandbox; never skip it elsewhere.
      const args = process.env.AMP_ORB ? ['--disable-gpu', '--no-sandbox'] : ['--disable-gpu'];
      this.browser = import('puppeteer-core')
        .then(({ default: puppeteer }) =>
          puppeteer.launch({ executablePath: path, headless: true, args }),
        )
        .then((b) => {
          // If the browser dies, start a fresh one next time.
          b.on('disconnected', () => {
            this.browser = null;
          });
          return b;
        })
        .catch((e: unknown) => {
          this.browser = null;
          throw unavailable(e instanceof Error ? e.message : 'could not start the browser');
        });
    }
    return this.browser;
  }
}
