"use client";

import type { ButtonHTMLAttributes } from "react";
import { Check, X } from "lucide-react";
import { useViewOnly } from "./access";

/**
 * The small icon buttons at the end of a line in a document's table: a tick to save the line and an
 * x to remove it. The words stay as the button's name, for the tooltip and screen readers.
 */
const iconButton = "inline-flex size-7 items-center justify-center rounded-md disabled:opacity-50";

export function SaveIconButton({ label, className = "", ...props }: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  // A button that saves has no place on a page the role may only look at.
  if (useViewOnly() && props.type !== "button") return null;
  return (
    <button title={label} aria-label={label} className={`${iconButton} text-brand-700 hover:bg-brand-50 ${className}`} {...props}>
      <Check aria-hidden className="size-4" strokeWidth={2.5} />
    </button>
  );
}

export function RemoveIconButton({ label, className = "", ...props }: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  if (useViewOnly() && props.type !== "button") return null;
  return (
    <button title={label} aria-label={label} className={`${iconButton} text-slate-400 hover:bg-red-50 hover:text-red-600 ${className}`} {...props}>
      <X aria-hidden className="size-4" strokeWidth={2.5} />
    </button>
  );
}
