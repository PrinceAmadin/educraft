"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { PptxEditor, type PptxEditorRef } from "@pptx-editor.dev/react";
import "@pptx-editor.dev/core/styles/editor.css";
import type { ReaderProps } from "./types";

export default function SlidesReader({ bytes, onControls, onFail }: ReaderProps) {
  const { resolvedTheme } = useTheme();
  const ref = React.useRef<PptxEditorRef>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = React.useState(false);

  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setNarrow(el.clientWidth < 640));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  return (
    <div ref={box} className="h-full min-h-0">
      <PptxEditor
        ref={ref}
        document={bytes}
        mode="view"
        toolbar={false}
        openFailure={false}
        contextMenu={false}
        colorMode={resolvedTheme === "dark" ? "dark" : "light"}
        slideRail={{ orientation: narrow ? "horizontal" : "vertical", toggle: false, preset: false }}
        notesPane={{ showFormatButtons: false }}
        onChange={(editor) => {
          const s = editor.snapshot();
          if (s.status === "error" || s.openFailure) return onFail();
          if (s.slides.length) onControls({ place: `Slide ${s.currentSlide + 1} of ${s.slides.length}` });
        }}
      />
    </div>
  );
}
