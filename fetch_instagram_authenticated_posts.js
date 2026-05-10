const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

function loadDotEnv(dotenvPath = '.env') {
  const fullPath = path.join(process.cwd(), dotenvPath);
  if (!fs.existsSync(fullPath)) {
    return;
  }

  const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) {
      continue;
    }
    const separatorIndex = line.indexOf('=');
    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function parseArgs(argv) {
  const options = {
    username: process.env.INSTAGRAM_ID || null,
    outputDir: process.env.INSTAGRAM_OUTPUT_DIR || 'output',
    limit: null,
    maxIdleRounds: 12,
    scrollWaitMs: 1800,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--limit') {
      options.limit = Number(argv[index + 1]);
      index += 1;
    } else if (arg === '--output-dir') {
      options.outputDir = argv[index + 1];
      index += 1;
    } else if (arg === '--max-idle-rounds') {
      options.maxIdleRounds = Number(argv[index + 1]);
      index += 1;
    } else if (arg === '--scroll-wait-ms') {
      options.scrollWaitMs = Number(argv[index + 1]);
      index += 1;
    } else if (!arg.startsWith('--') && !options.username) {
      options.username = arg;
    }
  }

  if (!options.username) {
    throw new Error('INSTAGRAM_ID または username を指定してください。');
  }
  if (options.limit !== null && (!Number.isFinite(options.limit) || options.limit <= 0)) {
    throw new Error('--limit は正の整数で指定してください。');
  }
  if (!Number.isFinite(options.maxIdleRounds) || options.maxIdleRounds <= 0) {
    throw new Error('--max-idle-rounds は正の整数で指定してください。');
  }
  if (!Number.isFinite(options.scrollWaitMs) || options.scrollWaitMs <= 0) {
    throw new Error('--scroll-wait-ms は正の整数で指定してください。');
  }
  return options;
}

function getRequiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} が .env にありません。`);
  }
  return value;
}

function buildCookies() {
  return [
    ['sessionid', getRequiredEnv('INSTAGRAM_SESSIONID')],
    ['csrftoken', getRequiredEnv('INSTAGRAM_CSRFTOKEN')],
    ['ds_user_id', getRequiredEnv('INSTAGRAM_DS_USER_ID')],
    ['mid', getRequiredEnv('INSTAGRAM_MID')],
    ['ig_did', getRequiredEnv('INSTAGRAM_IG_DID')],
    ['rur', getRequiredEnv('INSTAGRAM_RUR')],
  ].map(([name, value]) => ({
    name,
    value,
    domain: '.instagram.com',
    path: '/',
    secure: true,
    httpOnly: name === 'sessionid' || name === 'csrftoken',
    sameSite: 'None',
  }));
}

function getFriendlyName(request) {
  const form = new URLSearchParams(request.postData() || '');
  return form.get('fb_api_req_friendly_name');
}

function epochToIso(epochSeconds) {
  if (!epochSeconds) {
    return null;
  }
  return new Date(epochSeconds * 1000).toISOString();
}

function extractPostUrl(node, fallbackUsername) {
  if (node.link) {
    return node.link;
  }
  const permalinkType = node.product_type === 'clips' ? 'reel' : 'p';
  const username = node.user?.username || fallbackUsername;
  return `https://www.instagram.com/${username}/${permalinkType}/${node.code}/`;
}

function normalizeNode(node, fallbackUsername) {
  return {
    shortcode: node.code,
    post_url: extractPostUrl(node, fallbackUsername),
    pk: node.pk || null,
    media_id: node.id || null,
    owner_id: node.owner_id || node.user?.pk || null,
    owner_username: node.user?.username || fallbackUsername || null,
    owner_full_name: node.user?.full_name || null,
    taken_at: node.taken_at || null,
    taken_at_iso: epochToIso(node.taken_at),
    media_type: node.media_type || null,
    product_type: node.product_type || null,
    caption: node.caption?.text || null,
    title: node.title || null,
    like_count: node.like_count ?? null,
    comment_count: node.comment_count ?? null,
    view_count: node.view_count ?? null,
    is_paid_partnership: node.is_paid_partnership ?? null,
    has_audio: node.has_audio ?? null,
    original_width: node.original_width ?? null,
    original_height: node.original_height ?? null,
    accessibility_caption: node.accessibility_caption || null,
    location_name: node.location?.name || null,
    location_pk: node.location?.pk || null,
    display_uri: node.display_uri || null,
    thumbnail_url: node.image_versions2?.candidates?.[0]?.url || null,
    video_url: node.video_versions?.[0]?.url || null,
    carousel_media_count: node.carousel_media_count ?? 0,
  };
}

function csvEscape(value) {
  if (value === null || value === undefined) {
    return '';
  }
  const text = String(value);
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function writeCsv(records, outputPath) {
  const headers = [
    'shortcode',
    'post_url',
    'pk',
    'media_id',
    'owner_id',
    'owner_username',
    'owner_full_name',
    'taken_at',
    'taken_at_iso',
    'media_type',
    'product_type',
    'caption',
    'title',
    'like_count',
    'comment_count',
    'view_count',
    'is_paid_partnership',
    'has_audio',
    'original_width',
    'original_height',
    'accessibility_caption',
    'location_name',
    'location_pk',
    'display_uri',
    'thumbnail_url',
    'video_url',
    'carousel_media_count',
  ];

  const lines = [headers.join(',')];
  for (const record of records) {
    lines.push(headers.map((header) => csvEscape(record[header])).join(','));
  }
  fs.writeFileSync(outputPath, `${lines.join('\n')}\n`, 'utf8');
}

function sortRecords(records) {
  return [...records].sort((left, right) => {
    const leftTime = left.taken_at || 0;
    const rightTime = right.taken_at || 0;
    return rightTime - leftTime;
  });
}

function saveCheckpoint({ outputDir, username, totalCount, targetCount, posts }) {
  const sorted = sortRecords([...posts.values()].map((node) => normalizeNode(node, username)));
  const links = sorted.map((record) => record.post_url);
  const meta = {
    username,
    total_count: totalCount,
    collected_count: sorted.length,
    target_count: targetCount,
    updated_at: new Date().toISOString(),
  };

  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, 'authenticated_post_links.json'), JSON.stringify(links, null, 2), 'utf8');
  fs.writeFileSync(path.join(outputDir, 'authenticated_posts.json'), JSON.stringify(sorted, null, 2), 'utf8');
  fs.writeFileSync(path.join(outputDir, 'authenticated_posts.meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  writeCsv(sorted, path.join(outputDir, 'authenticated_posts.csv'));
}

async function ensureProfileLoaded(page, profileUrl, username) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    await page.goto(profileUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(4000);
    const bodyText = await page.locator('body').innerText();
    if (bodyText.includes(username) && bodyText.includes('posts')) {
      return;
    }
    await page.waitForTimeout(1500 * attempt);
  }
  throw new Error('プロフィールページの読み込みに失敗しました。');
}

async function fetchTotalCount(page, username) {
  return page.evaluate(async (currentUsername) => {
    const response = await fetch(`/api/v1/users/web_profile_info/?username=${currentUsername}`, {
      credentials: 'include',
      headers: {
        'x-requested-with': 'XMLHttpRequest',
        'x-ig-app-id': '936619743392459',
      },
    });
    if (!response.ok) {
      throw new Error(`web_profile_info failed: ${response.status}`);
    }
    const data = await response.json();
    return {
      count: data?.data?.user?.edge_owner_to_timeline_media?.count || 0,
      userId: data?.data?.user?.id || null,
    };
  }, username);
}

async function main() {
  loadDotEnv();
  const options = parseArgs(process.argv.slice(2));
  const username = options.username;
  const profileUrl = `https://www.instagram.com/${username}/`;
  const baseOutputDir = path.join(options.outputDir, username);
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-blink-features=AutomationControlled'],
  });

  try {
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
      extraHTTPHeaders: { 'accept-language': 'en-US,en;q=0.9' },
    });
    await context.addCookies(buildCookies());

    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', {
        get: () => undefined,
      });
    });

    const posts = new Map();
    let lastCursor = null;
    let lastHasNextPage = true;

    page.on('response', async (response) => {
      const friendlyName = getFriendlyName(response.request());
      if (!friendlyName || !/^PolarisProfilePosts(Query|TabContentQuery_connection)$/.test(friendlyName)) {
        return;
      }

      try {
        const payload = await response.json();
        const connection = payload?.data?.xdt_api__v1__feed__user_timeline_graphql_connection;
        const edges = connection?.edges || [];
        for (const edge of edges) {
          const node = edge?.node;
          if (node?.code) {
            posts.set(node.code, node);
          }
        }
        lastCursor = connection?.page_info?.end_cursor || lastCursor;
        lastHasNextPage = connection?.page_info?.has_next_page ?? lastHasNextPage;
      } catch (error) {
        // Ignore parse failures and continue scrolling.
      }
    });

    await ensureProfileLoaded(page, profileUrl, username);
    const profileInfo = await fetchTotalCount(page, username);
    const totalCount = profileInfo.count;
    const targetCount = options.limit === null ? totalCount : Math.min(options.limit, totalCount);

    let previousCount = 0;
    let idleRounds = 0;
    let scrollRounds = 0;

    while (posts.size < targetCount && idleRounds < options.maxIdleRounds) {
      await page.mouse.wheel(0, 9000);
      await page.waitForTimeout(options.scrollWaitMs);
      scrollRounds += 1;

      if (posts.size > previousCount) {
        previousCount = posts.size;
        idleRounds = 0;
        saveCheckpoint({
          outputDir: baseOutputDir,
          username,
          totalCount,
          targetCount,
          posts,
        });
      } else {
        idleRounds += 1;
      }

      if (scrollRounds % 5 === 0) {
        console.log(`progress: ${posts.size}/${targetCount} collected (idle=${idleRounds}, has_next_page=${lastHasNextPage}, cursor=${lastCursor || 'n/a'})`);
      }
    }

    saveCheckpoint({
      outputDir: baseOutputDir,
      username,
      totalCount,
      targetCount,
      posts,
    });

    console.log(`total_posts: ${totalCount}`);
    console.log(`collected_posts: ${posts.size}`);
    console.log(`target_posts: ${targetCount}`);
    console.log(`json: ${path.join(baseOutputDir, 'authenticated_posts.json')}`);
    console.log(`csv: ${path.join(baseOutputDir, 'authenticated_posts.csv')}`);
    console.log(`links: ${path.join(baseOutputDir, 'authenticated_post_links.json')}`);

    if (posts.size < targetCount) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(`取得に失敗しました: ${error.message}`);
  process.exit(1);
});
