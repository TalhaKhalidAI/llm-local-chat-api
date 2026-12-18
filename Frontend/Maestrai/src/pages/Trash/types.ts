export type TrashTab = 'conversations' | 'projects';

export interface TrashItemRow {
  id: string;
  title: string;
  project: string;
  deleted: string;
  kind: TrashTab;
}
