/** What an open reader lets the viewer's toolbar do. A reader reports only what it supports. */
export interface ReaderControls {
  /** "Page 3 of 40", "Slide 2 of 18". */
  place?: string;
  /** Percent, when the reader has a scale. */
  zoom?: number;
  zoomIn?: () => void;
  zoomOut?: () => void;
  fitWidth?: () => void;
  search?: () => void;
}

export interface ReaderProps {
  bytes: Uint8Array;
  name: string;
  onControls: (controls: ReaderControls) => void;
  /** Something the reader should know about this file, such as comments it can't show. */
  onNotice: (text: string | null) => void;
  /** The file could not be shown; the viewer offers the download instead. */
  onFail: () => void;
}
