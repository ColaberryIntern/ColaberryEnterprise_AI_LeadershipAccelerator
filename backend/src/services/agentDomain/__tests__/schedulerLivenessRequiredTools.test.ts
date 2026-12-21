/**
 * The grant contract refuses a tool its capability does not list in required_tools
 * (tool_not_required_by_capability). PR 4938 shipped Ellis's task 2 and 3 tools without listing them,
 * so the grant console refused both on 2026-12-21 (CC-20261221-wbaz). This pins every Ellis tool
 * built for platform.scheduler_liveness_watch as required by it, so the grant can be accepted.
 */
import fs from 'fs';
import path from 'path';
import { domainAgentToolNames } from '../domainAgentTools';

const CAPABILITY = 'platform.scheduler_liveness_watch';
const BUILT_FOR_IT = ['read_timer_registry_entry', 'read_timer_run_history', 'read_run_failure'];

function requiredTools(): string[] {
  const file = path.join(__dirname, '..', 'capabilities', 'platform.json');
  const caps = JSON.parse(fs.readFileSync(file, 'utf8')).capabilities as Array<{ capability_id: string; required_tools?: string[] }>;
  const cap = caps.find((c) => c.capability_id === CAPABILITY);
  if (!cap) throw new Error(`${CAPABILITY} is missing from platform.json`);
  return cap.required_tools ?? [];
}

describe(`${CAPABILITY} required_tools`, () => {
  it.each(BUILT_FOR_IT)('lists %s, so its grant to Ellis can be accepted', (tool) => {
    expect(requiredTools()).toContain(tool);
  });

  it.each(BUILT_FOR_IT)('%s is a registered PlatformDomainAgent tool', (tool) => {
    expect(domainAgentToolNames('PlatformDomainAgent')).toContain(tool);
  });

  it('lists each tool once', () => {
    const tools = requiredTools();
    expect(new Set(tools).size).toBe(tools.length);
  });
});
