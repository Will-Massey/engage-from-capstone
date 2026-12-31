import { roundRobinTake, takeUnheldDue } from '../touchpointDueSelection.js';

describe('touchpoint due selection', () => {
  it('gives other firms a turn even when one firm has a large backlog', () => {
    const busyFirm = Array.from({ length: 40 }, (_, i) => `busy-${i}`);
    const fortis = ['fortis-1', 'fortis-2'];
    const picked = roundRobinTake([busyFirm, fortis], 10);
    expect(picked).toContain('fortis-1');
    expect(picked).toContain('fortis-2');
    expect(picked.filter((id) => id.startsWith('busy-')).length).toBe(8);
  });

  it('skips held touchpoints for one firm without dropping another firm due items', () => {
    const busyHeld = new Set(Array.from({ length: 30 }, (_, i) => `busy-${i}`));
    const busyDue = takeUnheldDue(
      Array.from({ length: 30 }, (_, i) => ({ id: `busy-${i}` })),
      busyHeld,
      25
    );
    const fortisDue = takeUnheldDue(
      [{ id: 'fortis-1' }, { id: 'fortis-2' }],
      new Set<string>(),
      25
    );
    expect(busyDue).toEqual([]);
    expect(fortisDue.map((item) => item.id)).toEqual(['fortis-1', 'fortis-2']);
    const picked = roundRobinTake(
      [busyDue.map((item) => item.id), fortisDue.map((item) => item.id)],
      10
    );
    expect(picked).toEqual(['fortis-1', 'fortis-2']);
  });
});
