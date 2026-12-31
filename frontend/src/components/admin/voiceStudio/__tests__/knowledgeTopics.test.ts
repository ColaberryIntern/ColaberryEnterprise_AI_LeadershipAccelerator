import { groupByTopic, topicOf } from '../knowledgeTopics';

describe('knowledge topics', () => {
  it('files the real Mavis drafts where a caller would look (2026-12-31 import)', () => {
    const cases: Array<[string, string, string]> = [
      ['Business Name', 'The business name is Mavis.', 'Booking & contact'],
      ['Business Hours', 'Store hours may vary.', 'Hours & locations'],
      ['Locations', 'Mavis has over 2,100 locations across 36 states.', 'Hours & locations'],
      ['Oil Change Price', 'You can save $20 on any oil change.', 'Prices & specials'],
      ['Military Discount', '10% discount for active duty military.', 'Prices & specials'],
      ['Price Match Guarantee', 'Mavis will match any verifiable price.', 'Policies & payment'],
      ['Financing Options', 'Promotional financing on purchases of $199 or more.', 'Policies & payment'],
      ['Appointment Scheduling', 'Schedule online or walk in.', 'Booking & contact'],
      ['Tire Installation', 'Mavis offers same-day tire installation at most locations.', 'Services'],
      ['Fleet Maintenance Services', 'Mavis offers fleet maintenance services.', 'Services'],
      ['Oil Change Frequency', 'Change your oil every 3,000 to 5,000 miles.', 'Car-care tips'],
      ['Tire Warranty Details', 'Covers defects in materials.', 'Policies & payment'],
      ['Brakes', 'Brake pads from $149 per axle.', 'Prices & specials'], // a dollar figure in the answer
    ];
    for (const [title, content, topic] of cases) expect(`${title}: ${topicOf(title, content)}`).toBe(`${title}: ${topic}`);
  });

  it('groups in a fixed topic order, leaves out empty topics and keeps item order', () => {
    const g = groupByTopic([
      { title: 'Hours', content: 'Mon to Fri 8 to 6.' }, { title: 'Oil change price', content: 'Save $20.' },
      { title: 'Diagnostics', content: 'We read check-engine codes.' }, { title: 'Brake special', content: 'Save $40.' },
    ]);
    expect(g.map((x) => [x.topic, x.items.map((i) => i.title)])).toEqual([
      ['Prices & specials', ['Oil change price', 'Brake special']], ['Hours & locations', ['Hours']], ['Services', ['Diagnostics']],
    ]);
    expect(groupByTopic([])).toEqual([]);
  });
});
