// W24-C phase 1 sample data, replaced by the API in phase 2.

/** POST /leads/:id/assign response: the owner the rules picked (or the current one), the rule that matched, and whether anything changed. */
export type LeadAssignResult = { ownerId: string | null; ruleName?: string; changed: boolean };

/** Phase 1 stand-in for the rules engine: the first candidate who is not the current owner, "matched" by a rule a Kano lead team would plausibly have. */
export function sampleAssignment(candidateOwnerIds: string[], currentOwnerId: string | null): LeadAssignResult {
  const next = candidateOwnerIds.find((id) => id !== currentOwnerId);
  return next ? { ownerId: next, ruleName: 'Northern region, round robin', changed: true } : { ownerId: currentOwnerId, changed: false };
}
