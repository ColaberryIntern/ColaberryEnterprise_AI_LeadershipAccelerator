/** Admin shell primitives — the shared chrome for every admin page. */
export { default as PageHeader } from './PageHeader';
export { default as StatCard } from './StatCard';
export { default as StatusBadge } from './StatusBadge';
export { default as SectionCard } from './SectionCard';
export { default as EmptyState } from './EmptyState';
export { default as TrustBadge } from './TrustBadge';
export * from './trust';
export { PageHeaderNestingContext, usePageHeaderNesting, type PageHeaderNesting } from './pageHeaderNesting';
