export interface Page { title: string | null; text: string }
export type Ask = (prompt: string, schema: object) => Promise<any>;
export function findTables(text: string): unknown[];
export function readPage(item: Page, ask: Ask, maxChars?: number): Promise<Record<string, unknown>[]>;
export function usefulLinks(links: { url: string; text: string }[], want?: string[] | null): { url: string; text: string }[];
export function readDetails(item: Page, ask: Ask, want: string[]): Promise<Record<string, unknown>[]>;
export function plainFacts(text: string, want: string[]): Record<string, unknown>[];
