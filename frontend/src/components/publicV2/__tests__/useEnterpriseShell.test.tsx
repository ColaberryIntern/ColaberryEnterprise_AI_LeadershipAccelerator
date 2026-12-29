import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import useEnterpriseShell, { ENT6_CLASS } from '../useEnterpriseShell';

function Shell() { useEnterpriseShell(); return <p>public</p>; }

/** Mount Shell into a fresh root; returns an unmount function. */
function render(_el: React.ReactElement) {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => { root.render(<Shell />); });
  return { unmount: () => act(() => { root.unmount(); }) };
}

describe('useEnterpriseShell', () => {
  afterEach(() => document.documentElement.classList.remove(ENT6_CLASS));

  it('adds ent6 to <html> while the public layout is mounted and removes it after', () => {
    const view = render(<Shell />);
    expect(document.documentElement.classList.contains(ENT6_CLASS)).toBe(true);
    view.unmount();
    expect(document.documentElement.classList.contains(ENT6_CLASS)).toBe(false);
  });

  it('is idempotent: mounting twice leaves one class, and it is gone after both unmount', () => {
    const a = render(<Shell />);
    const b = render(<Shell />);
    expect(document.documentElement.className.split(/\s+/).filter((c) => c === ENT6_CLASS)).toHaveLength(1);
    b.unmount();
    expect(document.documentElement.classList.contains(ENT6_CLASS)).toBe(true);
    a.unmount();
    expect(document.documentElement.classList.contains(ENT6_CLASS)).toBe(false);
  });

  it('never touches the admin theme attribute', () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    const v = render(<Shell />);
    v.unmount();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    document.documentElement.removeAttribute('data-theme');
  });
});
