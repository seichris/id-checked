import type { UaePassProfile } from "./uaepass.ts";

// The complete list of personal details anyone can choose to show.
//
// "ID checked" is the only thing shown by default. Everything here is off until
// the person ticks it. A detail that isn't ticked is dropped as soon as the
// UAE PASS response has been read, so it never reaches the database.
//
// UAE PASS also sends the Emirates ID number, phone, email and gender. They are
// left out on purpose: publishing them invites fraud and tells a reviewer nothing.
export const OPTIONAL_FIELDS = {
  name: {
    label: "Name",
    choice: "My full name",
    example: "your full name in English",
    read: (p: UaePassProfile) => p.fullName,
  },
  residency: {
    label: "UAE status",
    choice: "Whether I'm a UAE citizen or resident, or a visitor",
    example: "citizen/resident, or visitor",
    read: (p: UaePassProfile) => p.residency,
  },
  nationality: {
    label: "Nationality",
    choice: "My nationality",
    example: "your country code, such as IND",
    read: (p: UaePassProfile) => p.nationality,
  },
} as const;

export type FieldName = keyof typeof OPTIONAL_FIELDS;
export type Shared = Partial<Record<FieldName, string>>;

export const FIELD_NAMES = Object.keys(OPTIONAL_FIELDS) as FieldName[];

export function parseFields(values: readonly string[]): FieldName[] {
  return FIELD_NAMES.filter((name) => values.includes(name));
}

/** Keeps the chosen details and nothing else. */
export function pickShared(profile: UaePassProfile, chosen: readonly FieldName[]): Shared {
  const shared: Shared = {};
  for (const name of chosen) {
    const value = OPTIONAL_FIELDS[name].read(profile);
    if (value) shared[name] = value;
  }
  return shared;
}

/** Drops details from what is already shared. Never adds any. */
export function keepShared(shared: Shared, chosen: readonly FieldName[]): Shared {
  return Object.fromEntries(Object.entries(shared).filter(([name]) => chosen.includes(name as FieldName)));
}
