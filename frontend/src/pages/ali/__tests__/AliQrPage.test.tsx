import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import AliQrPage, { QR_SRC } from '../AliQrPage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = () => act(() => { root.render(<AliQrPage />); });

describe('AliQrPage (/ali/qr)', () => {
  it('shows the name, the QR from the public endpoint and one line to scan', () => {
    mount();
    expect(host.querySelector('h1')?.textContent).toBe('Ali Muwwakkil');
    const img = host.querySelector('img');
    expect(img?.getAttribute('src')).toBe(QR_SRC);
    expect(QR_SRC).toBe('/api/ali/qr');
    expect(img?.getAttribute('alt')).toBe("QR code that opens Ali Muwwakkil's card");
    expect(host.textContent).toContain('Scan to get my card');
    expect(document.title).toBe('Ali Muwwakkil: scan for my card');
  });

  it('says so plainly when the QR cannot load', () => {
    mount();
    act(() => { host.querySelector('img')!.dispatchEvent(new Event('error')); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('The QR code did not load');
    expect(host.querySelector('img')).toBeNull();
  });

  it('restores the page title when it closes', () => {
    document.title = 'Before';
    mount();
    act(() => root.unmount());
    expect(document.title).toBe('Before');
    root = createRoot(host);
  });
});
