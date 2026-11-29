/**
 * The seven weekdays, Monday first as the fleet reads its week, each with its
 * column in the form and its index in `WeekKinds` (Sunday is 0).
 */
export const WEEKDAYS = [
  { field: "monday", index: 1 },
  { field: "tuesday", index: 2 },
  { field: "wednesday", index: 3 },
  { field: "thursday", index: 4 },
  { field: "friday", index: 5 },
  { field: "saturday", index: 6 },
  { field: "sunday", index: 0 },
] as const;
