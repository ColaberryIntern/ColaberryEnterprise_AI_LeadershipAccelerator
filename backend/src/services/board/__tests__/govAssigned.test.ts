import { ASSIGNED_ROLES, assignedOf } from '../govAssigned';

/** SW5.5 (CC-20261205-sch1): membership is not assignment; only a working role puts a gov contract on someone's own list. */
describe('assignedOf', () => {
  it('keeps a project only for a working role; a reviewer, mentor, client or observer membership does not count', () => {
    const rows = [{ delivery_project_id: 'p1', delivery_role: 'associate_builder' }, { delivery_project_id: 'p2', delivery_role: 'qa_reviewer' },
      { delivery_project_id: 'p3', delivery_role: 'mentor' }, { delivery_project_id: 'p4', delivery_role: 'delivery_lead' }, { delivery_project_id: 'p2', delivery_role: 'observer' }];
    expect(assignedOf(['p1', 'p2', 'p3', 'p4', 'p5'], rows)).toEqual(['p1', 'p4']);
  });
  it('empty in, empty out; a project not asked about is never added', () => {
    expect(assignedOf([], [{ delivery_project_id: 'p1', delivery_role: 'builder' }])).toEqual([]);
    expect(assignedOf(['p9'], [{ delivery_project_id: 'p1', delivery_role: 'builder' }])).toEqual([]);
  });
  it('the working roles are exactly owner, lead, architect, builder and associate builder', () => {
    expect([...ASSIGNED_ROLES].sort()).toEqual(['architect', 'associate_builder', 'builder', 'delivery_lead', 'delivery_owner']);
  });
});
