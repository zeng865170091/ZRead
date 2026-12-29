export interface Chapter { id: string; title: string; text?: string; url?: string }
export interface Book {
  id: string; title: string; author: string; kind: 'local' | 'online';
  sourceId?: string; url?: string; chapters: Chapter[];
  position: { chapterId: string; ratio: number };
}
export interface Source {
  id: string; name: string; group: string; origin: string; enabled: boolean;
  raw: Record<string, unknown>; problems: string[];
}
export interface SearchResult { sourceId: string; title: string; author: string; url: string }
export type Layout = 'workbench' | 'compact' | 'line'
export interface State {
  version: 1; books: Book[]; sources: Source[]; activeBookId: string;
  settings: { layout: Layout; theme: 'dark' | 'light'; fontSize: number; lineHeight: number };
}
export const initialState = (): State => ({
  version: 1, books: [], sources: [], activeBookId: '',
  settings: { layout: 'workbench', theme: 'dark', fontSize: 17, lineHeight: 1.8 }
})
