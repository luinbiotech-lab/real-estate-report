import type { AutoFillLog, Property } from '../types';

/** Contact and image fields are never logged (the panel never fills them; this is a guard). */
const NEVER_LOG = new Set(['managerName', 'managerPhone', 'managerEmail', 'mainImage', 'additionalImages', 'mapImage', 'locationAnalysisImage', 'autoFillLog']);

const isMeaningful = (value: unknown) => value !== undefined && value !== null && value !== '';

/** Record the values the public-data panel put into the form. A person's later edits are not recorded here. */
export function recordAutoFill(property: Property, patch: Partial<Property>, now: string): Property {
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (NEVER_LOG.has(key) || !isMeaningful(value) || typeof value === 'object') continue;
    values[key] = value;
  }
  const next = { ...property, ...patch };
  if (!Object.keys(values).length) return next;
  const previous = property.autoFillLog;
  next.autoFillLog = {
    source: 'public_discovery',
    values: { ...(previous?.values ?? {}), ...values },
    firstAt: previous?.firstAt || now,
    lastAt: now,
  } satisfies AutoFillLog;
  return next;
}

const same = (a: unknown, b: unknown) => {
  if (typeof a === 'number' || typeof b === 'number') return Number(a ?? 0) === Number(b ?? 0);
  return String(a ?? '').trim() === String(b ?? '').trim();
};

/** Fields whose saved value differs from what the panel supplied, i.e. a person changed or cleared it. */
export function humanEditedFields(property: Pick<Property, 'autoFillLog'> & Record<string, unknown>): { autoFilled: number; humanEdited: string[] } {
  const values = property.autoFillLog?.values ?? {};
  const humanEdited = Object.entries(values).filter(([key, value]) => !same(property[key], value)).map(([key]) => key);
  return { autoFilled: Object.keys(values).length, humanEdited };
}
