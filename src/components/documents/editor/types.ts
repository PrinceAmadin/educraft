export interface EditorHandle {
  /** The document as it is now, ready to upload; null when it can't be saved. */
  save(): Promise<Uint8Array | null>;
  /** Step back / forward through the editor's own history (founder, 18 Dec: every editable format). */
  undo(): void;
  redo(): void;
  /** Whether undo and redo have anything to apply now. */
  history(): { canUndo: boolean; canRedo: boolean };
}

export interface EditorPaneProps {
  bytes: Uint8Array;
  /** The pane puts its save here (next/dynamic does not pass React refs through). */
  handle: { current: EditorHandle | null };
  /** The document's name, for the editor's own title bar. */
  title: string;
  /** File > Save and Ctrl+S inside the editor: keep a draft. */
  onSaveRequest: () => void;
  /** The document changed since it opened. */
  onDirty: () => void;
  /** The file holds something the free editor can't show (comments, tracked changes): open it read-only. */
  onReadOnly: (reason: string) => void;
  onFail: () => void;
  readOnly: boolean;
}
