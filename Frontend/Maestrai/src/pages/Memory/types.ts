export type MemoryCollection = 'chat_history' | 'web_cache' | 'image_index' | 'docs_rag';
export type MemoryScope = 'mine' | 'assigned' | 'everyone';

export interface MemoryEntryRow {
  id: string;
  session: string;
  text: string;
  source: string;
  added: string;
  collection: MemoryCollection;
}
