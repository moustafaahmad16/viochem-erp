import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Shows Vio's answer: paragraphs, "-" bullet lists, **bold** and [links](/customers/12). Built as
 * React elements, never as HTML, and only links to pages of the app are made clickable.
 */
export function VioText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push(<p key={blocks.length}>{inline(para.join(" "))}</p>);
    if (list.length)
      blocks.push(
        <ul key={blocks.length} className="list-disc space-y-1 ps-5">
          {list.map((l, i) => (
            <li key={i}>{inline(l)}</li>
          ))}
        </ul>,
      );
    para = [];
    list = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const bullet = /^([-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (bullet) {
      if (para.length) flush();
      list.push(bullet[2]);
    } else {
      if (list.length) flush();
      para.push(line.replace(/^#+\s*/, ""));
    }
  }
  flush();
  return <div className="space-y-2 text-sm leading-relaxed">{blocks}</div>;
}

const INTERNAL = /^\/[a-z0-9-]+(\/[a-z0-9-]+)*(\?[^\s]*)?$/i;

export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      out.push(
        INTERNAL.test(m[2]) ? (
          <Link key={out.length} href={m[2]} className="font-medium text-brand-700 underline decoration-brand-100 underline-offset-2 hover:text-brand-900">
            {m[1]}
          </Link>
        ) : (
          m[1]
        ),
      );
    } else {
      out.push(<strong key={out.length}>{m[3]}</strong>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
