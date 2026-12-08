"use client";

import * as React from "react";
import { clearAllFormDrafts } from "@/hooks/useFormDraft";

/** An order went through: the forms kept in this browser are done with. */
export function ClearFormDrafts() {
  React.useEffect(() => {
    clearAllFormDrafts();
  }, []);
  return null;
}
