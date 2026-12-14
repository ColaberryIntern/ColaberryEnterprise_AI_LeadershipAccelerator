/**
 * cronOverrideNames (CC-20261210-b9e0, BC 10598552130). The map pairs an override filed under the
 * scheduler's name with its registry row. These pin both sides to their sources, so a rename on
 * either side fails here instead of quietly un-pairing a timer.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  OVERRIDE_NAME_FOR_REGISTRY, namesForTimer, overrideNameFor, overridesByRegistryName, registryNameFor,
} from '../cronOverrideNames';

const SRC = path.join(__dirname, '..', '..');
const read = (f: string) => fs.readFileSync(path.join(SRC, f), 'utf8');
// The scheduler's names, read from SCHEDULE_REGISTRY's source rather than importing it (it pulls
// in every runner and the models).
const schedulerNames = new Set([...read('aiOpsScheduler.ts').matchAll(/agentName:\s*'([A-Za-z0-9_]+)'/g)].map((m) => m[1]));
const seedSource = read('agentRegistrySeed.ts');

describe('the map', () => {
  it('has the 19 pairs measured on production on 2026-12-11', () => {
    expect(Object.keys(OVERRIDE_NAME_FOR_REGISTRY)).toHaveLength(19);
  });

  it.each(Object.entries(OVERRIDE_NAME_FOR_REGISTRY))('%s -> %s: the override name is a real scheduler name', (_reg, ovr) => {
    expect(schedulerNames.has(ovr)).toBe(true);
  });

  it.each(Object.keys(OVERRIDE_NAME_FOR_REGISTRY))('%s is a real registry name (in agentRegistrySeed)', (reg) => {
    expect(seedSource).toContain(`'${reg}'`);
  });

  it('no registry name is itself a scheduler name, and no two registry names share an override', () => {
    for (const reg of Object.keys(OVERRIDE_NAME_FOR_REGISTRY)) expect(schedulerNames.has(reg)).toBe(false);
    const values = Object.values(OVERRIDE_NAME_FOR_REGISTRY);
    expect(new Set(values).size).toBe(values.length);
  });
});

describe('lookups', () => {
  it('maps both ways and leaves unmapped names alone', () => {
    expect(overrideNameFor('AdmissionsAssistantAgent')).toBe('AdmissionsAssistant');
    expect(registryNameFor('AdmissionsAssistant')).toBe('AdmissionsAssistantAgent');
    expect(overrideNameFor('WeeklyStrategicBriefing')).toBe('WeeklyStrategicBriefing');
    expect(registryNameFor('WeeklyStrategicBriefing')).toBe('WeeklyStrategicBriefing');
  });

  it('boundary: inherited object keys are not names', () => {
    expect(overrideNameFor('constructor')).toBe('constructor');
    expect(registryNameFor('toString')).toBe('toString');
  });

  it('namesForTimer gives the registry name first, from either name, without duplicates', () => {
    expect(namesForTimer('AdmissionsAssistantAgent')).toEqual(['AdmissionsAssistantAgent', 'AdmissionsAssistant']);
    expect(namesForTimer('AdmissionsAssistant')).toEqual(['AdmissionsAssistantAgent', 'AdmissionsAssistant']);
    expect(namesForTimer('WeeklyStrategicBriefing')).toEqual(['WeeklyStrategicBriefing']);
  });
});

describe('overridesByRegistryName (the Operations page pairing)', () => {
  const o = (agent_name: string, active_schedule: string | null, enabled = true) => ({ agent_name, active_schedule, enabled });

  it('keys a scheduler-named override by its registry name', () => {
    const m = overridesByRegistryName([o('AdmissionsAssistant', '4,14,24,34,44,54 * * * *'), o('WeeklyStrategicBriefing', '45 7 * * 1')]);
    expect(m.get('AdmissionsAssistantAgent')).toBe('4,14,24,34,44,54 * * * *');
    expect(m.get('WeeklyStrategicBriefing')).toBe('45 7 * * 1');
    expect(m.has('AdmissionsAssistant')).toBe(false);
  });

  it('skips switched-off and blank overrides, as the page always has', () => {
    const m = overridesByRegistryName([o('AdmissionsAssistant', '4 * * * *', false), o('X', null), o('Y', '')]);
    expect(m.size).toBe(0);
  });

  it('an exact-name row wins over a mapped one, in either order, so no pairing that showed before changes', () => {
    const rows = [o('AdmissionsAssistant', '4 * * * *'), o('AdmissionsAssistantAgent', '9 * * * *')];
    expect(overridesByRegistryName(rows).get('AdmissionsAssistantAgent')).toBe('9 * * * *');
    expect(overridesByRegistryName([...rows].reverse()).get('AdmissionsAssistantAgent')).toBe('9 * * * *');
  });

  it('idempotent: the same rows give the same map', () => {
    const rows = [o('OpenclawSupervisor', '*/2 * * * *'), o('MetaAgentLoop', '2 * * * *')];
    expect([...overridesByRegistryName(rows)]).toEqual([...overridesByRegistryName(rows)]);
  });
});
