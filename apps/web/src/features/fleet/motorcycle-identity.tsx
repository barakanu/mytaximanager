interface Identified {
  readonly make: string;
  readonly model: string | null;
  readonly plate: string | null;
}

/** Make and model, as one string: what the motorcycle is. */
export function makeAndModel(motorcycle: Identified): string {
  return [motorcycle.make, motorcycle.model].filter(Boolean).join(" ");
}

/**
 * The registration, under the motorcycle's title — which already says its
 * fleet number on its plate and its make and model beside it.
 *
 * The registration is what the police, the insurer and the garage call the
 * motorcycle by; a screen that left it to the edit form had the manager
 * opening a form to read a fact.
 */
export function Identity({ motorcycle }: { motorcycle: Identified }) {
  if (!motorcycle.plate) return null;
  return (
    <span className="tabular-nums" data-testid="plate">
      {motorcycle.plate}
    </span>
  );
}
