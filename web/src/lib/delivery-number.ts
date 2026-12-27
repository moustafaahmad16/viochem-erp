/**
 * A draft delivery note has no number of its own yet: the user types the serial from their paper
 * delivery note book when confirming it. Until then it holds a placeholder that is never shown.
 */
export const DRAFT_NOTE = "DRAFT-DN-";

export const isDraftNote = (number: string) => number.startsWith(DRAFT_NOTE);

/** The note's number, or "Draft delivery note" while it has none. */
export const noteNumber = (number: string, t: (s: string) => string) => (isDraftNote(number) ? t("Draft delivery note") : number);
