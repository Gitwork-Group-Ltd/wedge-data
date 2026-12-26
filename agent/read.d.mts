export interface Page { title: string | null; text: string }
export type Ask = (prompt: string, schema: object) => Promise<any>;
export function findTables(text: string): unknown[];
export function readPage(item: Page, ask: Ask, maxChars?: number): Promise<Record<string, unknown>[]>;
export function usefulLinks(links: { url: string; text: string }[], want?: string[] | null): { url: string; text: string }[];
export function readDetails(item: Page, ask: Ask, want: string[]): Promise<Record<string, unknown>[]>;
export function plainFacts(text: string, want: string[]): Record<string, unknown>[];
export function readCard(text: string, about?: { venue?: string | null; usual_unit?: string | null } | null): Record<string, unknown>[];
export function meaningOf(label: string, values: (number | null)[]): "par" | "stroke_index" | "length" | null;
export function teeName(label: string, alone: boolean): string | null;
export function addsUp(text: string): boolean;
export function cardPictures(links: { url: string; text: string }[]): { url: string; text: string }[];
export function wholeWeek(said: string): boolean;
export function yearIn(line: string, year: number | string): boolean;
export function holesIn(line: string, holes: number): boolean;
export function designerIn(line: string, said?: string | null): { value: string; quote: string } | null;
export function readOwnCard(item: Page & { about?: { venue?: string | null; usual_unit?: string | null } | null }): Record<string, unknown>[] | null;
