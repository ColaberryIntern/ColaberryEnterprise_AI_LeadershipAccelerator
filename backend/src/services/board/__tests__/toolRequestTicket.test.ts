import { scopeLine, statusWords, toolTicketHtml, toolTicketTitle, TOOL_FORM_FIELDS } from '../toolRequestTicket';

/** CC-20261201-4x3a T003: a tool request's ticket body at any status, built from its form (pure). */
const R = { id: 't-1', title: 'CRM read tool', domain_key: 'sales', status: 'submitted', requested_by_identity: 'v@x.com' };
const D = { tool_name: 'crm_<read>', purpose: 'Read the CRM', task_unblocked: 'L3', manual_today: 'By hand', acts_on_output: 'Rep',
  judged_threshold: '90%', tried_in_product: 'used_by_hand', missing_from_product: '', needed_by: '2026-12-10' };

describe('toolTicketHtml', () => {
  it('opens with the scope line, lists every form field (blank shown as blank), escapes, and ends with the request id', () => {
    const html = toolTicketHtml(R, D, 'Vee Intern', ['rule one']);
    expect(html.startsWith('<div><strong>This ticket is ONLY for the tool request')).toBe(true);
    for (const [, label] of TOOL_FORM_FIELDS) expect(html).toContain(`${label}:`);
    expect(html).toContain('crm_&lt;read&gt;'); expect(html).not.toContain('crm_<read>');
    expect(html).toContain('<em>(blank)</em>');
    expect(html).toContain('<li>rule one</li>');
    expect(html.endsWith('Tool request id: t-1</div>')).toBe(true);
    expect(html).toContain('Vee Intern asked for this tool. It is waiting on a decision from Ali or Kes.');
  });
  it('carries the thread so far, escaped; an empty thread says so', () => {
    const html = toolTicketHtml(R, D, 'V', [], [{ author: 'ali@colaberry.com', body: 'Which <CRM>?', at: '2026-12-02T10:00:00Z' }]);
    expect(html).toContain('<strong>ali@colaberry.com</strong> (2026-12-02): Which &lt;CRM&gt;?');
    expect(toolTicketHtml(R, D, 'V', [])).toContain('<li>No messages yet.</li>');
  });
  it('a request without a form still opens a ticket, and says so', () => {
    const html = toolTicketHtml(R, null, '', []);
    expect(html).toContain('carries no form details yet');
    expect(html).toContain('v@x.com asked for this tool');
    expect(toolTicketTitle(R, null)).toBe('Tool request: CRM read tool (sales)');
  });
  it('the same input renders the same body (deterministic)', () => {
    expect(toolTicketHtml(R, D, 'V', ['r'])).toBe(toolTicketHtml(R, D, 'V', ['r']));
  });
});

describe('scopeLine / statusWords / title', () => {
  it('scope line names the one request and sends everything else to its own request', () => {
    expect(scopeLine('the tool request "x"')).toBe('This ticket is ONLY for the tool request "x". Anything else, even a related idea or another capability, gets its own request.');
  });
  it('status in words; an unknown status passes through', () => {
    expect(statusWords('approved')).toBe('approved'); expect(statusWords('withdrawn')).toBe('withdrawn');
  });
  it('title is bounded to 250', () => {
    expect(toolTicketTitle(R, { ...D, tool_name: 'y'.repeat(400) })).toHaveLength(250);
  });
});
