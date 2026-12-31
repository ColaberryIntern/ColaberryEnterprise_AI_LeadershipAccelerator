import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ComposerSetup, { type ComposerSetupProps, type SetupValues } from '../composer/ComposerSetup';

// The quick-create loads the brands a campaign can belong to. b-1 is assignable; b-2 is not.
const mockFetchAssignableBrands = jest.fn();
jest.mock('../../../../services/campaignBrandApi', () => ({
  fetchAssignableBrands: () => mockFetchAssignableBrands(),
}));

/**
 * One brand on this page, and a way to make a campaign.
 *
 * TWO BRANDS USED TO BE SHOWN AT ONCE. The marketing shell holds the brand in a bar above every
 * page and says "Everything below is this brand only". The composer never read it - it kept its
 * own `setup.brand_id` - so the bar could read Colaberry Enterprise while Setup read Colaberry
 * Training, and the post was created under the second. Ali, 2026-10-07, looking at exactly that:
 * "Still have redundnacy with the brands".
 *
 * THE CAMPAIGN PICKER COULD NOT BE FILLED. The create API admitted only email lifecycle types,
 * so every campaign it could make was one this picker filters out: "now I have no way to create
 * Landing page campaign".
 */

let container: HTMLDivElement;
let root: Root;
let onChange: jest.Mock;
let onCreateCampaign: jest.Mock;

// Only the two fields this component reads. Cast rather than filled out: a full `Brand` carries
// a dozen fields none of which this test is about.
const BRANDS = [
  { id: 'b-1', name: 'Colaberry Training' },
  { id: 'b-2', name: 'Colaberry Enterprise' },
] as unknown as ComposerSetupProps['brands'];

const VALUES: SetupValues = {
  brand_id: 'b-1', campaign_id: '', title: '', landing_page_id: null, destination_url: '',
  canonical_body: '', content_type: 'text', is_paid: false, has_offer: false, poll: null,
};

async function mount(over: Partial<ComposerSetupProps> = {}) {
  await act(async () => {
    root.render(
      <ComposerSetup
        values={VALUES}
        brands={BRANDS}
        campaigns={[]}
        locked={false}
        busy={false}
        onChange={onChange}
        onSubmit={() => undefined}
        {...over}
      />,
    );
  });
}

function q(sel: string) { return container.querySelector<HTMLElement>(sel); }
function testid(id: string) { return container.querySelector<HTMLElement>(`[data-testid="${id}"]`); }
function brandSelect() { return container.querySelector<HTMLSelectElement>('#composer-brand'); }
function text() { return container.textContent ?? ''; }

function type(el: HTMLElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  onChange = jest.fn();
  onCreateCampaign = jest.fn();
  mockFetchAssignableBrands.mockResolvedValue([
    { id: 'b-1', slug: 'colaberry-training', name: 'Colaberry Training' },
    { id: 'b-3', slug: 'colaberry-enterprise', name: 'Colaberry Enterprise' },
  ]);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

describe('the brand is shown once, not asked for twice', () => {
  it('offers no second picker when the bar above already fixed the brand', async () => {
    await mount({ brandFixedBy: 'scope', brandName: 'Colaberry Training' });
    expect(brandSelect()).toBeNull();
    expect(testid('composer-brand-fixed')!.textContent).toContain('Colaberry Training');
  });

  it('says WHERE the brand came from, so the bar is discoverable', async () => {
    await mount({ brandFixedBy: 'scope', brandName: 'Colaberry Training' });
    expect(text()).toContain('brand bar');
  });

  it('shows a draft\'s own brand as fixed, and says why', async () => {
    // Retargeting an existing post because someone moved a bar would move its tracked links.
    await mount({ brandFixedBy: 'draft', brandName: 'Colaberry Enterprise', locked: true });
    expect(brandSelect()).toBeNull();
    expect(testid('composer-brand-fixed')!.textContent).toContain('Colaberry Enterprise');
    expect(text()).toContain('Fixed when this draft was created');
  });

  it('asks for a brand only when nothing has decided one', async () => {
    // The bar is on "All brands", and a post still needs exactly one.
    await mount({ brandFixedBy: null });
    expect(brandSelect()).not.toBeNull();
    expect(text()).toContain('Choosing here sets the bar too');
  });

  it('renders a name even when the brand list has not arrived', async () => {
    await mount({ brandFixedBy: 'scope', brandName: null });
    expect(testid('composer-brand-fixed')!.textContent).toContain('Not set');
  });
});

describe('a campaign can be created without leaving the post', () => {
  it('offers the door the picker never had', async () => {
    await mount({ onCreateCampaign });
    expect(testid('open-campaign-creator')).not.toBeNull();
  });

  it('does not offer it before a brand exists, because a campaign belongs to one', async () => {
    await mount({ onCreateCampaign, values: { ...VALUES, brand_id: '' } });
    expect(testid('open-campaign-creator')).toBeNull();
  });

  it('does not offer it on a locked draft, where the campaign can no longer change', async () => {
    await mount({ onCreateCampaign, locked: true });
    expect(testid('open-campaign-creator')).toBeNull();
  });

  it('is absent entirely when creation is unavailable', async () => {
    await mount();
    expect(testid('open-campaign-creator')).toBeNull();
  });

  it('refuses a name too short to be a name', async () => {
    await mount({ onCreateCampaign });
    await act(async () => { testid('open-campaign-creator')!.click(); });
    await act(async () => { type(testid('new-campaign-name')!, 'ab'); });
    expect((testid('create-campaign') as HTMLButtonElement).disabled).toBe(true);
  });

  it('hands over the trimmed name', async () => {
    await mount({ onCreateCampaign });
    await act(async () => { testid('open-campaign-creator')!.click(); });
    await act(async () => { type(testid('new-campaign-name')!, '  October $0 class  '); });
    await act(async () => { testid('create-campaign')!.click(); });
    // The post's brand (b-1) is assignable, so it is pre-selected and handed over with the name.
    expect(onCreateCampaign).toHaveBeenCalledWith('October $0 class', 'b-1');
  });

  it('cannot submit without a brand, and says so inline', async () => {
    // b-2 is the post's brand but is not assignable, so nothing is pre-selected.
    await mount({ onCreateCampaign, values: { ...VALUES, brand_id: 'b-2' } });
    await act(async () => { testid('open-campaign-creator')!.click(); });
    await act(async () => { type(testid('new-campaign-name')!, 'October $0 class'); });
    expect((testid('new-campaign-brand') as HTMLSelectElement).value).toBe('');
    expect((testid('create-campaign') as HTMLButtonElement).disabled).toBe(true);
    expect(testid('new-campaign-brand-msg')!.textContent).toContain('Choose the brand');
    await act(async () => { testid('create-campaign')!.click(); });
    expect(onCreateCampaign).not.toHaveBeenCalled();
  });

  it('submits once a brand is chosen', async () => {
    await mount({ onCreateCampaign, values: { ...VALUES, brand_id: 'b-2' } });
    await act(async () => { testid('open-campaign-creator')!.click(); });
    await act(async () => { type(testid('new-campaign-name')!, 'Q1 CIO roundtable'); });
    const select = testid('new-campaign-brand') as HTMLSelectElement;
    await act(async () => {
      select.value = 'b-3';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect((testid('create-campaign') as HTMLButtonElement).disabled).toBe(false);
    expect(testid('new-campaign-brand-msg')).toBeNull();
    await act(async () => { testid('create-campaign')!.click(); });
    expect(onCreateCampaign).toHaveBeenCalledWith('Q1 CIO roundtable', 'b-3');
  });

  it('cannot create when the brand list fails to load', async () => {
    mockFetchAssignableBrands.mockRejectedValue(new Error('offline'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await mount({ onCreateCampaign });
    await act(async () => { testid('open-campaign-creator')!.click(); });
    await act(async () => { type(testid('new-campaign-name')!, 'October $0 class'); });
    expect((testid('create-campaign') as HTMLButtonElement).disabled).toBe(true);
    expect(testid('new-campaign-brand-msg')!.textContent).toContain('could not be loaded');
  });

  it('promises the slug, because a campaign without one cannot be attributed', async () => {
    await mount({ onCreateCampaign });
    await act(async () => { testid('open-campaign-creator')!.click(); });
    expect(q('[data-testid="campaign-creator"]')!.textContent).toContain('slug');
  });

  it('closes again on cancel, leaving nothing created', async () => {
    await mount({ onCreateCampaign });
    await act(async () => { testid('open-campaign-creator')!.click(); });
    await act(async () => { container.querySelectorAll('button')
      .forEach((b) => { if (b.textContent === 'Cancel') b.click(); }); });
    expect(testid('campaign-creator')).toBeNull();
    expect(onCreateCampaign).not.toHaveBeenCalled();
  });
});
