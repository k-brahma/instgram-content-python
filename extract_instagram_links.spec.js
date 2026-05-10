const { test } = require('playwright/test');
const fs = require('fs');
const path = require('path');

const loadDotEnv = () => {
  const dotenvPath = path.join(process.cwd(), '.env');
  if (!fs.existsSync(dotenvPath)) {
    return;
  }

  const lines = fs.readFileSync(dotenvPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const separatorIndex = line.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }
    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
};

loadDotEnv();

const INSTAGRAM_USERNAME = process.env.INSTAGRAM_ID || process.env.INSTAGRAM_USERNAME;
const PROFILE_URL =
  process.env.PROFILE_URL || (INSTAGRAM_USERNAME ? `https://www.instagram.com/${INSTAGRAM_USERNAME}/` : null);
const LIMIT = Number(process.env.LIMIT || process.env.INSTAGRAM_LIMIT || '12');
const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

test.use({
  userAgent: CHROME_UA,
  extraHTTPHeaders: {
    'accept-language': 'en-US,en;q=0.9',
  },
  launchOptions: {
    args: ['--disable-blink-features=AutomationControlled'],
  },
});

test('extract instagram post links', async ({ page }) => {
  if (!PROFILE_URL) {
    throw new Error('PROFILE_URL または INSTAGRAM_ID を指定してください。');
  }

  const links = new Set();
  let stableRounds = 0;
  const ensureLoaded = async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await page.goto(PROFILE_URL, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(3000);
      const bodyText = await page.locator('body').innerText();
      if (!bodyText.includes('Something went wrong')) {
        return;
      }
      await page.waitForTimeout(2000 * attempt);
    }
  };

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => undefined,
    });
  });
  await ensureLoaded();

  while (links.size < LIMIT && stableRounds < 4) {
    const before = links.size;
    const hrefs = await page.locator('a').evaluateAll((anchors) =>
      anchors
        .map((anchor) => anchor.getAttribute('href'))
        .filter(
          (href) =>
            href &&
            (/^\/[A-Za-z0-9._]+\/p\/[A-Za-z0-9_-]+\/?$/.test(href) ||
              /^\/[A-Za-z0-9._]+\/reel\/[A-Za-z0-9_-]+\/?$/.test(href) ||
              /^\/p\/[A-Za-z0-9_-]+\/?$/.test(href) ||
              /^\/reel\/[A-Za-z0-9_-]+\/?$/.test(href)),
        ),
    );

    for (const href of hrefs) {
      links.add(new URL(href, 'https://www.instagram.com').toString());
    }

    if (links.size === before) {
      stableRounds += 1;
    } else {
      stableRounds = 0;
    }

    await page.mouse.wheel(0, 4000);
    await page.waitForTimeout(2000);
  }

  if (links.size === 0) {
    const sampleText = await page.locator('body').innerText();
    const sampleLinks = await page.locator('a').evaluateAll((anchors) =>
      anchors
        .map((anchor) => anchor.getAttribute('href'))
        .filter(Boolean)
        .slice(0, 50),
    );
    console.log(`BODY_TEXT::${JSON.stringify(sampleText.slice(0, 1000))}`);
    console.log(`ANCHORS::${JSON.stringify(sampleLinks)}`);
  }

  console.log(`POST_LINKS::${JSON.stringify(Array.from(links).slice(0, LIMIT))}`);
});
