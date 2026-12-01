import { CONFIDENCE_LEVELS, EVENT_STATUSES, EVENT_TYPES, type Equipment, type Event, type ReviewInput, type VerifiedEvent } from './types';

const identifierCharacter = /[\p{L}\p{N}_-]/u;
const identifierSeparator = /[./]/;

function identifierContinues(source: string, index: number, direction: 1 | -1): boolean {
  const character = source[index] ?? '';
  return identifierCharacter.test(character) ||
    (identifierSeparator.test(character) && identifierCharacter.test(source[index + direction] ?? ''));
}

export function mentionsIdentifier(text: string, identifier: string): boolean {
  const source = text.toLowerCase();
  const needle = identifier.trim().toLowerCase();
  if (!needle) return false;

  for (let start = source.indexOf(needle); start !== -1; start = source.indexOf(needle, start + 1)) {
    if (!identifierContinues(source, start - 1, -1) &&
        !identifierContinues(source, start + needle.length, 1)) return true;
  }
  return false;
}

export function sameIdentifier(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

export function resolveEquipment(input: ReviewInput, observedId: string): Equipment | undefined {
  const exact = input.equipment.filter((asset) => sameIdentifier(asset.id, observedId));
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const candidates = input.equipment.filter((asset) =>
    asset.aliases.some((alias) => sameIdentifier(alias, observedId)),
  );
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function mentionsEquipment(input: ReviewInput, quote: string, equipment: Equipment): boolean {
  if (resolveEquipment(input, equipment.id) !== equipment) return false;
  if (mentionsIdentifier(quote, equipment.id)) return true;
  return equipment.aliases.some((alias) =>
    resolveEquipment(input, alias)?.id === equipment.id && mentionsIdentifier(quote, alias),
  );
}

export function locationOfShiftQuote(shiftId: string, notes: string, quote: string): VerifiedEvent['evidence'] | null {
  if (!quote.trim()) return null;
  const start = notes.indexOf(quote);
  if (start < 0) return null;
  return {
    source: 'shift',
    sourceId: shiftId,
    start,
    end: start + quote.length,
    line: notes.slice(0, start).split('\n').length,
  };
}

export function groundedShiftEvent(input: ReviewInput, event: Event): VerifiedEvent | null {
  const shift = input.shifts.find(({ id }) => id === event.shiftId);
  const equipment = resolveEquipment(input, event.equipmentId);
  if (!shift || !equipment ||
      !EVENT_TYPES.includes(event.type) ||
      !EVENT_STATUSES.includes(event.status) ||
      !CONFIDENCE_LEVELS.includes(event.confidence)) return null;

  const evidence = locationOfShiftQuote(shift.id, shift.notes, event.quote);
  if (!evidence) return null;

  const observedPermitId = event.permitId;
  const permitId = observedPermitId === null
    ? null
    : equipment.permitIds.find((permit) => sameIdentifier(permit, observedPermitId));
  if (observedPermitId !== null && (!permitId || !mentionsIdentifier(event.quote, permitId))) return null;

  const permitBindsEquipment = Boolean(event.type === 'PERMIT_RESTRICTION' && permitId &&
    input.equipment.filter((asset) =>
      asset.permitIds.some((permit) => sameIdentifier(permit, permitId)),
    ).length === 1);
  if (!mentionsEquipment(input, event.quote, equipment) && !permitBindsEquipment) return null;

  // A quote naming a configured permit cannot be shortened into an unscoped event.
  if (!permitId && equipment.permitIds.some((permit) => mentionsIdentifier(event.quote, permit))) return null;

  return { ...event, equipmentId: equipment.id, permitId: permitId ?? null, evidence };
}
