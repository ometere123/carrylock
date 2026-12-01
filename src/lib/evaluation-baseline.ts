import type { Fixture } from "./fixtures";
import type { Verdict } from "./types";

export function latestShiftVerdict(fixture: Fixture, includeLatestRegister = false): Verdict {
  const { action, register, shifts } = fixture.input;
  const latest = shifts.at(-1);
  const isDependency = (equipmentId: string, permitId: string | null) =>
    action.equipmentIds.includes(equipmentId) &&
    (permitId === null || action.permitIds.length === 0 || action.permitIds.includes(permitId));

  const statements = fixture.events.filter(
    (event) => event.shiftId === latest?.id && isDependency(event.equipmentId, event.permitId),
  );
  const registerActive = includeLatestRegister && register.some(
    (record) => record.shiftId === latest?.id && record.status === "ACTIVE" &&
      isDependency(record.equipmentId, record.permitId),
  );

  if (registerActive || statements.some((event) => event.status === "ACTIVE")) return "HOLD";
  if (statements.some((event) => event.status === "UNKNOWN")) return "REVIEW_REQUIRED";
  return "NO_CONFLICT_FOUND";
}
