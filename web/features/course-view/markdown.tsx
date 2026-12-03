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
  "break-words",
  "[&>*+*]:mt-4",
  "[&_h1]:text-[1.75rem] [&_h1]:leading-[1.15] [&_h1]:tracking-[-0.02em] sm:[&_h1]:text-[2.125rem]",
  "[&_h2]:mt-8 [&_h2]:text-[1.375rem] [&_h2]:leading-tight [&_h3]:mt-6 [&_h3]:text-[1.125rem] [&_h4]:mt-5",
  "[&_ul]:list-disc [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:pl-6 [&_li]:mt-1.5 [&_li]:pl-1",
  "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2",
  // Citation markers: small mono superscript links.
  "[&_sup]:leading-none [&_sup_a]:px-0.5 [&_sup_a]:font-mono [&_sup_a]:text-[0.8125rem] [&_sup_a]:font-medium [&_sup_a]:no-underline",
  "[&_blockquote]:border-l-[3px] [&_blockquote]:border-default-300 [&_blockquote]:pl-4 [&_blockquote]:text-default-500",
  "[&_hr]:border-divider",
  "[&_code]:rounded-[4px] [&_code]:bg-code-inline [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.88em] [&_code]:font-medium",
  // Code blocks are dark in both themes; they scroll inside their own box.
  "[&_pre]:overflow-x-auto [&_pre]:rounded-[10px] [&_pre]:bg-code [&_pre]:px-6 [&_pre]:py-5 [&_pre]:font-mono [&_pre]:text-[0.9375rem] [&_pre]:leading-[1.6] [&_pre]:text-code-fg",
  "[&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:font-normal [&_pre_code]:text-[1em] [&_pre_code]:text-inherit",
  // Tables keep their width and scroll horizontally inside their own bordered box.
  "[&_table]:block [&_table]:w-max [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:rounded-medium [&_table]:border [&_table]:border-divider [&_table]:border-collapse [&_table]:text-[0.9375rem] [&_table]:leading-normal",
  "[&_td]:min-w-[8rem] [&_th]:min-w-[8rem] [&_td]:border-t [&_td]:border-divider [&_td]:px-3 [&_td]:py-2 [&_td]:align-top",
  "[&_th]:bg-content2 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold",
  "[&_td+td]:border-l [&_th+th]:border-l [&_th]:border-divider",
].join(" ");

/** The lecture's reading column: 17 px, 1.65, at most 66 characters wide. */
export const READING = "max-w-prose text-[1.0625rem] leading-[1.65]";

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
