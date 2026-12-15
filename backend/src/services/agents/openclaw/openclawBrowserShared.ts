import path from 'path';
import fs from 'fs/promises';

// Shared by the OpenClaw browser posting strategies (moved, unchanged).
export const BROWSER_PROFILES_DIR = '/data/browser-profiles';
export const SCREENSHOTS_DIR = '/data/screenshots';

/**
 * Clear stale Chromium lock files from a persistent browser profile.
 * These files survive container restarts and crashed processes, causing
 * "profile appears to be in use by another Chromium process" errors.
 */
export async function clearStaleLocks(profileDir: string): Promise<void> {
  const lockFiles = ['SingletonLock', 'SingletonCookie', 'SingletonSocket'];
  for (const f of lockFiles) {
    try { await fs.unlink(path.join(profileDir, f)); } catch { /* doesn't exist */ }
  }
}

export interface BrowserPostResult {
  post_url: string;
  screenshot_path: string | null;
  session_id: string;
}

export interface BrowserPostConfig {
  headless: boolean;
  screenshot_on_post: boolean;
  min_delay_ms: number;
  max_delay_ms: number;
}

export function randomDelay(min: number, max: number): Promise<void> {
  const ms = Math.floor(Math.random() * (max - min)) + min;
  return new Promise(r => setTimeout(r, ms));
}
