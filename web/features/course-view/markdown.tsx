import DOMPurify from "dompurify";
import { Marked, type TokenizerAndRendererExtension } from "marked";
import { useMemo } from "react";

// Lecture and task text comes from a model that read web pages: it is untrusted. Raw HTML in it is shown as text,
// images become their alt text, and the HTML that marked builds is still passed through DOMPurify with a tag
// allow-list; links keep only http(s) / mailto / in-page targets and open with rel="noopener noreferrer".

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

const ALLOWED_TAGS = [
  ..."h1 h2 h3 h4 h5 h6 p br hr strong em del code pre blockquote".split(" "),
  ..."ul ol li table thead tbody tr th td a sup".split(" "),
];

if (typeof window !== "undefined") {
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName !== "A") return;
    const href = node.getAttribute("href") ?? "";

    if (href.startsWith("#")) return;
    let protocol = "";

    try {
      protocol = new URL(href).protocol;
    } catch {
      // relative or malformed: dropped below
    }
    if (!["http:", "https:", "mailto:"].includes(protocol))
      node.removeAttribute("href");
    node.setAttribute("rel", "noopener noreferrer");
    node.setAttribute("target", "_blank");
  });
}

/** `[n]` markers of a lecture: rendered as links to its reference list. */
export type Citations = {
  prefix: string;
  titles: Map<number, string | undefined>;
};

function citationExtension({
  prefix,
  titles,
}: Citations): TokenizerAndRendererExtension {
  return {
    name: "citation",
    level: "inline",
    start: (src) => {
      const i = src.indexOf("[");

      return i < 0 ? undefined : i;
    },
    tokenizer(src) {
      // Not a link or `[1][x]`; "[1]:" mid-sentence is a citation (definitions are block tokens).
      const m = /^\[(\d{1,3})\](?![([])/.exec(src);

      if (m && titles.has(Number(m[1])))
        return { type: "citation", raw: m[0], n: Number(m[1]) };
    },
    renderer: ({ n }) => {
      const title = titles.get(n);

      return `<sup><a href="#${prefix}-${n}"${title ? ` title="${escapeHtml(title)}"` : ""}>[${n}]</a></sup>`;
    },
  };
}

export function renderMarkdown(text: string, citations?: Citations): string {
  const marked = new Marked({
    gfm: true,
    renderer: {
      html: ({ text: raw }) => escapeHtml(raw),
      image: ({ text: alt }) => escapeHtml(alt),
    },
    extensions: citations ? [citationExtension(citations)] : [],
  });

  return DOMPurify.sanitize(marked.parse(text, { async: false }), {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ["href", "title", "start", "align", "rel", "target"],
  });
}

const STYLE = [
  "break-words leading-relaxed",
  "[&>*+*]:mt-3",
  "[&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mt-6 [&_h2]:text-xl [&_h2]:font-semibold",
  "[&_h3]:mt-4 [&_h3]:text-lg [&_h3]:font-semibold [&_h4]:font-semibold",
  "[&_ul]:list-disc [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:pl-6 [&_li]:mt-1",
  "[&_a]:text-primary [&_a]:underline",
  "[&_sup_a]:no-underline",
  "[&_blockquote]:border-l-4 [&_blockquote]:border-default-300 [&_blockquote]:pl-3 [&_blockquote]:text-default-600",
  "[&_code]:rounded-small [&_code]:bg-default-100 [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em]",
  "[&_pre]:overflow-x-auto [&_pre]:rounded-medium [&_pre]:bg-default-100 [&_pre]:p-3",
  "[&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_table]:block [&_table]:overflow-x-auto [&_table]:border-collapse",
  "[&_td]:border [&_td]:border-default-200 [&_td]:px-2 [&_td]:py-1",
  "[&_th]:border [&_th]:border-default-200 [&_th]:bg-default-100 [&_th]:px-2 [&_th]:py-1",
].join(" ");

/** Renders untrusted markdown safely (see the note at the top of this file). Client-side only. */
export default function Markdown({
  text,
  citations,
  className = "",
}: {
  text: string;
  citations?: Citations;
  className?: string;
}) {
  const html = useMemo(
    () => (DOMPurify.isSupported ? renderMarkdown(text, citations) : ""),
    [text, citations],
  );

  // `html` is sanitised by renderMarkdown.
  return (
    <div
      dangerouslySetInnerHTML={{ __html: html }}
      className={`${STYLE} ${className}`}
    />
  );
}
