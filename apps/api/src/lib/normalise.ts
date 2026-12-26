import { normaliseName } from "@hub/matching";
export { normaliseName };

/** What a venue is found by: its name, and its name in English when it has both. */
export const venueKey = (name: unknown, english: unknown) => normaliseName([name, english].filter(Boolean).join(" ")) || null;
