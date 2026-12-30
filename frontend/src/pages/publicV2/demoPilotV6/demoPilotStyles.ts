import { css } from '../homeV6/homeV6Css';

/**
 * Aleem's inline styles on /demo-pilot (kit src/pages/demo-pilot.html), copied as he wrote them
 * and named once. Inline for the reason homeV6Css.ts gives: an inline style outranks his site.css,
 * and pixel parity with his dist/ is the bar.
 */
export const DP = {
  hero: css('padding-top: var(--space-8)'),
  crumbs: css('margin: 0 0 var(--space-8)'),
  title: css('margin: 0 0 var(--space-6)'),
  accent: css('color: var(--accent)'),
  lead: css('max-width: 540px; margin-bottom: 0'),
  card: css('padding: var(--space-8); display: flex; flex-direction: column; gap: var(--space-4); box-shadow: var(--shadow-overlay)'),
  formTitle: css('margin: 0'),
  part: css('margin: 0; padding-bottom: var(--space-3); border-bottom: 1px solid var(--line)'),
  partTwo: css('margin: var(--space-4) 0 0; padding-bottom: var(--space-3); border-bottom: 1px solid var(--line)'),
  bareSet: css('border: 0; margin: 0; padding: 0'),
  legend: css('padding: 0; margin-bottom: 6px'),
  chips: css('display: flex; flex-wrap: wrap; gap: var(--space-2)'),
  chip: css('padding: 0 var(--space-4); border: 1px solid var(--line-strong); border-radius: var(--radius)'),
  grid: css('display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: var(--space-4)'),
  field: css('max-width: none'),
  figures: css('margin: 0; padding: var(--space-4); border: 1px solid var(--line); border-radius: var(--radius); background: var(--accent-soft); display: flex; flex-direction: column; gap: var(--space-4)'),
  figuresKicker: css('margin: 0 0 4px'),
  flush: css('margin: 0'),
  smsConsent: css('align-items: flex-start; font-size: 13px; line-height: 1.5; color: var(--fg-muted)'),
  smsBox: css('margin-top: 2px'),
  agree: css('font-size: 14px'),
  privacy: css('padding: var(--space-4); border: 1px solid var(--line); border-radius: var(--radius); background: var(--bg)'),
  note: css('margin: 0; text-align: center; color: var(--fg-muted)'),
  figure: css('margin: 0'),
  caption: css('margin-top: var(--space-4); color: var(--fg-muted)'),
  fg: css('color: var(--fg)'),
  nextTitle: css('margin: var(--space-12) 0 var(--space-6)'),
  steps: css('list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column'),
  step: css('display: flex; gap: var(--space-4); padding: var(--space-4) 0; border-top: 1px solid var(--line)'),
  node: css('margin: 0; width: 40px; height: 40px; font-size: 16px; flex-shrink: 0'),
  stepText: css('margin: 0; color: var(--fg-muted)'),
  stepTitle: css('display: block; color: var(--fg)'),
};
