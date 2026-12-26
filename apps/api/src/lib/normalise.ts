import { normaliseName } from "@hub/matching";
export { normaliseName };

/** What a venue is found by: its name, and its name in English when it has both. */
export const venueKey = (name: unknown, english: unknown) => (name ? normaliseName(`${String(name)} ${english ? String(english) : ""}`) : null);
