/**
 * WS2.6 acceptance: /try still renders ManagementPreviewPage, the real workspace, and the marketing
 * page Aleem's free-workspace.html became (TryV2) stays on /free-workspace.
 *
 * App.tsx (about line 216) records why: mounting the marketing page at /try would shadow the
 * product itself. This reads the route table App() actually returns (its element tree, not its
 * source text) and asks react-router which route each address matches, so a moved, swapped or
 * re-wrapped route fails here even if the source still looks right.
 */
import React from 'react';
import { createRoutesFromChildren, matchRoutes, type RouteObject } from 'react-router-dom';
import App from '../../App';
import ManagementPreviewPage from '../../pages/ManagementPreviewPage';
import TryV2 from '../../pages/publicV2/TryV2';
import PublicLayoutV2 from '../../components/publicV2/PublicLayoutV2';

/** The children of the first <Routes> element in App's tree. */
function findRoutesChildren(node: React.ReactNode): React.ReactNode | null {
  if (!React.isValidElement(node)) return null;
  const el = node as React.ReactElement<{ children?: React.ReactNode }>;
  const typeName = (el.type as { name?: string; displayName?: string }).name || (el.type as { displayName?: string }).displayName;
  if (typeName === 'Routes') return el.props.children ?? null;
  let found: React.ReactNode | null = null;
  React.Children.forEach(el.props.children, (child) => {
    if (found === null) found = findRoutesChildren(child);
  });
  return found;
}

let routes: RouteObject[];
beforeAll(() => {
  const children = findRoutesChildren(App() as React.ReactElement);
  expect(children).not.toBeNull();
  routes = createRoutesFromChildren(children);
});

/** The element types along the matched route chain, outermost first. */
function chain(pathname: string): unknown[] {
  const m = matchRoutes(routes, pathname) || [];
  return m.map((x) => (React.isValidElement(x.route.element) ? x.route.element.type : null));
}

describe('/try is the real workspace, untouched by the v6 port (WS2.6)', () => {
  it('renders ManagementPreviewPage', () => {
    const types = chain('/try');
    expect(types[types.length - 1]).toBe(ManagementPreviewPage);
  });

  it('sits outside the public layout (no v6 chrome, no html.ent6)', () => {
    expect(chain('/try')).not.toContain(PublicLayoutV2);
    expect(chain('/try')).toHaveLength(1);
  });

  it('never renders the marketing page', () => {
    expect(chain('/try')).not.toContain(TryV2);
  });

  it('the marketing page is /free-workspace, inside the public layout', () => {
    const types = chain('/free-workspace');
    expect(types[types.length - 1]).toBe(TryV2);
    expect(types).toContain(PublicLayoutV2);
  });
});
