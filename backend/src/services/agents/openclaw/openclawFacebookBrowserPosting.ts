import { chromium, type BrowserContext, type Page } from 'playwright';
import path from 'path';
import fs from 'fs/promises';
import OpenclawSession from '../../../models/OpenclawSession';
import { getFacebookCookiesForBrowser } from './openclawFacebookService';
import { BROWSER_PROFILES_DIR, SCREENSHOTS_DIR, clearStaleLocks, randomDelay, type BrowserPostConfig, type BrowserPostResult } from './openclawBrowserShared';
import { assertSocialPostingAllowed, isPostingBlocked } from '../../socialPostingGuard';
import { closeContextAfterHold } from './openclawHeldContextClose';

// ── Facebook Groups Browser Strategy ─────────────────────────────────────────
// Auth: Cookie-based (c_user + xs) injected into persistent browser profile
// Modes: Comment on existing post OR create new group post
// Non-headless required (Facebook blocks headless Chrome) — uses Xvfb :99

export async function postToFacebookGroupBrowser(
  targetUrl: string,
  content: string,
  config: BrowserPostConfig,
): Promise<BrowserPostResult> {
  let session = await OpenclawSession.findOne({
    where: { platform: 'facebook_groups', session_status: ['active', 'idle'] as any },
    order: [['last_activity_at', 'DESC']],
  });
  if (!session) {
    session = await OpenclawSession.create({
      platform: 'facebook_groups',
      session_status: 'active',
      health_score: 1.0,
      pages_visited: 0,
      actions_performed: 0,
      errors: [],
    });
  }

  const profileDir = path.join(BROWSER_PROFILES_DIR, 'facebook');
  let context: BrowserContext | null = null;
  let page: Page | null = null;

  // Determine mode: comment on specific post vs create new group post
  const isCommentMode = /\/(posts|permalink)\//.test(targetUrl);

  try {
    await clearStaleLocks(profileDir);
    await fs.mkdir(profileDir, { recursive: true });

    // Facebook blocks headless browsers — use non-headless with Xvfb
    process.env.DISPLAY = process.env.DISPLAY || ':99';
    context = await chromium.launchPersistentContext(profileDir, {
      headless: false,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled'],
      viewport: { width: 1920, height: 1080 },
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      locale: 'en-US',
      timezoneId: 'America/New_York',
    });

    // Inject saved Facebook cookies
    try {
      const fbCookies = await getFacebookCookiesForBrowser();
      await context.addCookies(fbCookies);
    } catch (err: any) {
      throw new Error(`Facebook cookies not found: ${err.message}. Save your session cookies first.`);
    }

    page = context.pages()[0] || await context.newPage();
    await page.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });
    await session.update({ session_status: 'active', updated_at: new Date() });

    // Navigate to target URL
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await randomDelay(3000, 5000);

    // Check if authenticated
    const isLoggedIn = await page.evaluate(`(() => {
      // Check for login redirect or login form
      if (window.location.href.includes('/login') || window.location.href.includes('checkpoint')) return false;
      // Check for user nav elements
      return !!(document.querySelector('[aria-label="Your profile"]')
        || document.querySelector('[aria-label="Account"]')
        || document.querySelector('[data-pagelet="ProfileActions"]')
        || document.querySelector('div[role="navigation"] image')
        || document.querySelector('svg[aria-label="Your profile"]'));
    })()`) as boolean;

    if (!isLoggedIn) {
      throw new Error('Facebook session expired. Re-paste your c_user and xs cookies.');
    }

    console.log(`[OpenClaw Browser] Facebook session authenticated, mode: ${isCommentMode ? 'comment' : 'new post'}`);

    let postUrl: string;

    if (isCommentMode) {
      postUrl = await facebookCommentOnPost(page, content, config);
    } else {
      postUrl = await facebookCreateGroupPost(page, content, config);
    }

    console.log(`[OpenClaw Browser] Facebook ${isCommentMode ? 'comment' : 'post'} created: ${postUrl}`);

    // Screenshot
    let screenshotPath: string | null = null;
    if (config.screenshot_on_post) {
      const filename = `facebook_${Date.now()}.png`;
      screenshotPath = path.join(SCREENSHOTS_DIR, filename);
      await page.screenshot({ path: screenshotPath, fullPage: false });
    }

    await session.update({
      session_status: 'idle',
      last_activity_at: new Date(),
      pages_visited: (session.pages_visited || 0) + 1,
      actions_performed: (session.actions_performed || 0) + 1,
      screenshot_path: screenshotPath || session.screenshot_path,
      updated_at: new Date(),
    });

    await context.close();
    return { post_url: postUrl, screenshot_path: screenshotPath, session_id: session.id };
  } catch (err: any) {
    // A kill-switch hold is not a session failure: no 'crashed', no health penalty.
    if (isPostingBlocked(err)) { await closeContextAfterHold(context, 'facebook'); throw err; }
    if (page && !page.isClosed()) {
      try {
        const errFile = path.join(SCREENSHOTS_DIR, `facebook_error_${Date.now()}.png`);
        await page.screenshot({ path: errFile });
      } catch { /* ignore */ }
    }

    const errMsg = err.message || '';
    let status: 'captcha_blocked' | 'rate_limited' | 'crashed' = 'crashed';
    if (errMsg.includes('captcha') || errMsg.includes('CAPTCHA') || errMsg.includes('checkpoint')) status = 'captcha_blocked';
    if (errMsg.includes('rate limit') || errMsg.includes('429') || errMsg.includes('try again later')) status = 'rate_limited';
    if (errMsg.includes('session expired')) status = 'crashed';

    const errors = Array.isArray(session.errors) ? session.errors : [];
    errors.push({ message: errMsg.slice(0, 500), timestamp: new Date().toISOString(), status });

    await session.update({
      session_status: status,
      health_score: Math.max(0, (Number(session.health_score) || 1) - 0.2),
      errors,
      updated_at: new Date(),
    });

    if (context) await context.close().catch(() => {});
    throw err;
  }
}

/**
 * Comment on an existing Facebook group post.
 * Finds the comment box, types content, and submits.
 */
async function facebookCommentOnPost(page: Page, content: string, config: BrowserPostConfig): Promise<string> {
  // Scroll to see the comment section
  await page.evaluate('window.scrollTo(0, document.body.scrollHeight * 0.6)');
  await randomDelay(1500, 2500);

  // Click on the comment input area to activate it
  const commentBoxOpened = await page.evaluate(`(() => {
    const selectors = [
      '[aria-label="Write a comment"]',
      '[aria-label="Write a comment…"]',
      'div[contenteditable="true"][aria-label*="comment"]',
      'div[contenteditable="true"][aria-label*="Comment"]',
      '[data-testid="UFI2CommentInput"]',
      'form[method="POST"] div[contenteditable="true"]',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) { (el as HTMLElement).click(); (el as HTMLElement).focus(); return true; }
    }
    return false;
  })()`) as boolean;

  if (!commentBoxOpened) {
    // Fallback: try Playwright locator
    try {
      await page.getByPlaceholder(/write a comment/i).first().click({ timeout: 5000 });
    } catch {
      try {
        await page.locator('[contenteditable="true"]').last().click({ timeout: 5000 });
      } catch {
        throw new Error('Could not find Facebook comment box. DOM structure may have changed.');
      }
    }
  }

  await randomDelay(800, 1500);

  // Type the comment with human-like delays
  await page.keyboard.type(content, { delay: 15 + Math.random() * 25 });
  await randomDelay(config.min_delay_ms, config.max_delay_ms);

  // Submit: press Enter (Facebook submits comments on Enter)
  await assertSocialPostingAllowed('facebook_groups', 'before_submit');
  await page.keyboard.press('Enter');
  await randomDelay(3000, 5000);

  // Try to extract comment URL or return the post URL with timestamp
  const currentUrl = page.url();
  return `${currentUrl.split('?')[0]}#comment-${Date.now()}`;
}

/**
 * Create a new post in a Facebook group.
 * Clicks the compose box, types content, and publishes.
 */
async function facebookCreateGroupPost(page: Page, content: string, config: BrowserPostConfig): Promise<string> {
  // Click the "Write something..." compose trigger
  const composerOpened = await page.evaluate(`(() => {
    const selectors = [
      '[aria-label="Write something..."]',
      '[aria-label="Create a public post…"]',
      '[aria-label="Create a post"]',
      '[role="button"] span:has-text("Write something")',
      'div[role="button"][tabindex="0"]',
    ];
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (el) { (el as HTMLElement).click(); return true; }
      } catch {}
    }
    return false;
  })()`) as boolean;

  if (!composerOpened) {
    // Fallback: try Playwright text locator
    try {
      await page.getByText('Write something...').first().click({ timeout: 5000 });
    } catch {
      try {
        await page.getByRole('button', { name: /write something/i }).first().click({ timeout: 5000 });
      } catch {
        throw new Error('Could not find Facebook group compose box. DOM structure may have changed.');
      }
    }
  }

  // Wait for the post composer modal/dialog to appear
  await randomDelay(2000, 3500);

  // Find the composer editor (contenteditable div in the modal)
  const editorFound = await page.evaluate(`(() => {
    const selectors = [
      'div[role="dialog"] div[contenteditable="true"]',
      'form div[contenteditable="true"][aria-label*="post"]',
      'form div[contenteditable="true"][data-lexical-editor="true"]',
      'div[contenteditable="true"][aria-label="Create a public post…"]',
      'div[contenteditable="true"][aria-label="What\\'s on your mind"]',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) { (el as HTMLElement).focus(); return true; }
    }
    // Last resort: find the last contenteditable in any dialog
    const dialogs = document.querySelectorAll('div[role="dialog"] div[contenteditable="true"]');
    if (dialogs.length > 0) { (dialogs[dialogs.length - 1] as HTMLElement).focus(); return true; }
    return false;
  })()`) as boolean;

  if (!editorFound) {
    throw new Error('Could not find Facebook post editor. The compose dialog may not have opened.');
  }

  await randomDelay(500, 1000);

  // Type the post content with human-like delays
  await page.keyboard.type(content, { delay: 15 + Math.random() * 25 });
  await randomDelay(config.min_delay_ms, config.max_delay_ms);

  // Click the "Post" button
  await assertSocialPostingAllowed('facebook_groups', 'before_submit');
  const submitted = await page.evaluate(`(() => {
    const selectors = [
      'div[role="dialog"] div[aria-label="Post"][role="button"]',
      'div[role="dialog"] button[type="submit"]',
      'div[role="dialog"] span:has-text("Post")',
    ];
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (el) { (el as HTMLElement).click(); return true; }
      } catch {}
    }
    return false;
  })()`) as boolean;

  if (!submitted) {
    try {
      await page.getByRole('button', { name: 'Post' }).click({ timeout: 5000 });
    } catch {
      throw new Error('Could not find Facebook Post button. DOM structure may have changed.');
    }
  }

  // Wait for post to be published
  await randomDelay(4000, 6000);

  // Return the group URL with timestamp (extracting exact post URL from FB is unreliable)
  const currentUrl = page.url();
  return `${currentUrl.split('?')[0]}#post-${Date.now()}`;
}
