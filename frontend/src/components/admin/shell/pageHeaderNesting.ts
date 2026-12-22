import { createContext, useContext } from 'react';

/**
 * Set by a workspace shell (the Revenue Command Center, RV1.3) around the existing pages it wraps. The shell owns
 * the page's one h1 and its breadcrumb, so a PageHeader inside it renders as a section heading (h2, no breadcrumb)
 * and drops a title that only repeats the shell's own. Actions, trust badge and the KPI row are untouched, so no
 * page loses a control. Null outside a shell: PageHeader renders exactly as before.
 */
export interface PageHeaderNesting {
  /** The shell's own title; a nested header with the same title renders without it. */
  shellTitle: string;
}

export const PageHeaderNestingContext = createContext<PageHeaderNesting | null>(null);

export function usePageHeaderNesting(): PageHeaderNesting | null {
  return useContext(PageHeaderNestingContext);
}
