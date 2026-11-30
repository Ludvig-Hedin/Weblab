// Markup Studio writes into a site's JSX: the Add panel's blocks, a pasted
// code embed, a YouTube or Vimeo video, an image from Assets, a component
// instance. Every block is plain, static JSX; styles that make a block
// visible are written as the same single-property Tailwind one-offs the
// Style panel writes, so each one is editable from the panel afterwards.
// Model: Claude Opus 5.5.
import { createHash } from "node:crypto";
import { utilityFor } from "./utility.mjs";

const VOID = new Set([
  "area",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

// HTML attribute names whose React spelling differs.
const ATTRIBUTE_NAMES = new Map([
  ["accept-charset", "acceptCharset"],
  ["allowfullscreen", "allowFullScreen"],
  ["autocomplete", "autoComplete"],
  ["autofocus", "autoFocus"],
  ["autoplay", "autoPlay"],
  ["class", "className"],
  ["colspan", "colSpan"],
  ["contenteditable", "contentEditable"],
  ["crossorigin", "crossOrigin"],
  ["enctype", "encType"],
  ["enterkeyhint", "enterKeyHint"],
  ["fetchpriority", "fetchPriority"],
  ["for", "htmlFor"],
  ["frameborder", "frameBorder"],
  ["http-equiv", "httpEquiv"],
  ["inputmode", "inputMode"],
  ["maxlength", "maxLength"],
  ["minlength", "minLength"],
  ["novalidate", "noValidate"],
  ["playsinline", "playsInline"],
  ["readonly", "readOnly"],
  ["referrerpolicy", "referrerPolicy"],
  ["rowspan", "rowSpan"],
  ["spellcheck", "spellCheck"],
  ["srcset", "srcSet"],
  ["tabindex", "tabIndex"],
]);

export function jsxAttributeName(name) {
  const lower = name.toLowerCase();
  return ATTRIBUTE_NAMES.get(lower) ?? lower;
}

// Attributes Studio may write: content attributes only. Event handlers,
// raw HTML, class lists and styles have their own guarded paths.
const writable = /^(?:[a-z][a-zA-Z]*|(?:aria|data)-[a-z][a-z0-9-]*)$/;
const refusedAttributes = new Set([
  "className",
  "dangerouslySetInnerHTML",
  "key",
  "ref",
  "style",
]);
export function assertWritableAttribute(name) {
  if (
    !writable.test(name) ||
    refusedAttributes.has(name) ||
    name.startsWith("on")
  ) {
    throw new Error(`Studio cannot write the ${name} attribute.`);
  }
}

/** A JSX attribute value: a plain string, or `{"…"}` when quotes need it. */
export function attributeValue(value) {
  return value.includes('"') || value.includes("\\") || value.includes("\n")
    ? `{${JSON.stringify(value)}}`
    : `"${value}"`;
}

const textSpecial = /[{}<>]/;
function jsxText(text) {
  return textSpecial.test(text) ? `{${JSON.stringify(text)}}` : text;
}

const tagStart = /^<([a-zA-Z][a-zA-Z0-9-]*)/;
const attribute =
  /^\s*([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/;
const closeTag = /^<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>/;
const tagEnd = /^\s*(\/?)>/;
const comment = /^<!--[\s\S]*?-->/;
const entities = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
  ["&nbsp;", " "],
]);
const entity = /&(?:amp|lt|gt|quot|#39|nbsp);/g;
const decode = (text) => text.replace(entity, (match) => entities.get(match));

const incomplete = () => new Error("The block's markup is not complete.");

/** One opening tag at the start of `rest`: the node and what follows it. */
function openingTag(rest) {
  const start = tagStart.exec(rest);
  if (!start) {
    throw incomplete();
  }
  const node = { attrs: [], children: [], tag: start[1].toLowerCase() };
  let tail = rest.slice(start[0].length);
  for (;;) {
    const end = tagEnd.exec(tail);
    if (end) {
      const opens = !(end[1] || VOID.has(node.tag));
      return { node, opens, rest: tail.slice(end[0].length) };
    }
    const attr = attribute.exec(tail);
    if (!attr) {
      throw new Error("The block's markup has an unreadable attribute.");
    }
    const bare = attr[0].includes("=") ? "" : null;
    node.attrs.push({
      name: attr[1],
      value: attr[2] ?? attr[3] ?? attr[4] ?? bare,
    });
    tail = tail.slice(attr[0].length);
  }
}

/** The next piece of markup: a comment, a closing tag, a tag or text. */
function step(rest, stack) {
  const top = stack.at(-1);
  if (rest.startsWith("<!--")) {
    const match = comment.exec(rest);
    if (!match) {
      throw incomplete();
    }
    return rest.slice(match[0].length);
  }
  if (rest.startsWith("</")) {
    const match = closeTag.exec(rest);
    if (!match || match[1].toLowerCase() !== top.tag) {
      throw new Error("The block's markup is not balanced.");
    }
    stack.pop();
    return rest.slice(match[0].length);
  }
  if (rest.startsWith("<")) {
    const { node, opens, rest: tail } = openingTag(rest);
    top.children.push(node);
    if (opens) {
      stack.push(node);
    }
    return tail;
  }
  const next = rest.indexOf("<");
  const text = next === -1 ? rest : rest.slice(0, next);
  top.children.push({ tag: "#text", text: decode(text) });
  return rest.slice(text.length);
}

/**
 * Parse the small, well-formed HTML of the element presets into a tree.
 * Anything it does not recognise is refused rather than guessed at.
 */
export function parseHtml(html) {
  const root = { children: [], tag: "#root" };
  const stack = [root];
  let rest = html;
  while (rest.length) {
    rest = step(rest, stack);
  }
  if (stack.length !== 1) {
    throw new Error("The block's markup is not balanced.");
  }
  return root.children.filter((n) => !(n.tag === "#text" && !n.text.trim()));
}

const declaration = /^\s*([a-zA-Z-]+)\s*:\s*(.+?)\s*$/;
const box = new Map([
  ["margin", ["margin-top", "margin-right", "margin-bottom", "margin-left"]],
  [
    "padding",
    ["padding-top", "padding-right", "padding-bottom", "padding-left"],
  ],
]);
const spaces = /\s+/;

/**
 * One inline `style` attribute as single-property declarations. Margin and
 * padding shorthands become their sides, so a later side edit in the Style
 * panel replaces exactly one utility instead of stacking against a shorthand.
 */
export function styleDeclarations(style) {
  const out = [];
  for (const part of style.split(";")) {
    if (!part.trim()) {
      continue;
    }
    const match = declaration.exec(part);
    if (!match) {
      throw new Error("The block's inline style is unreadable.");
    }
    const [, property, value] = match;
    const sides = box.get(property.toLowerCase());
    if (sides) {
      const v = value.split(spaces);
      const [top, right = top, bottom = top, left = right] = v;
      out.push(
        [sides[0], top],
        [sides[1], right],
        [sides[2], bottom],
        [sides[3], left]
      );
    } else {
      out.push([property.toLowerCase(), value]);
    }
  }
  return out;
}

const displayKeyword = /^[a-z][a-z-]*$/;

/**
 * A block's one-off utilities. `display` is written as a one-off too
 * (`[display:flex]`), not as the named utility: a named utility such as
 * `flex` reads as a shared class in the Style panel ("All with this class"),
 * and a block's layout belongs to the block alone.
 */
export function utilities(declarations) {
  return declarations.map(([property, value]) =>
    property === "display" && displayKeyword.test(value.trim())
      ? `[display:${value.trim()}]`
      : utilityFor(property, value)
  );
}

const camel = /-([a-z])/g;
function styleObject(declarations) {
  const body = declarations
    .map(
      ([property, value]) =>
        `${property.replace(camel, (_, c) => c.toUpperCase())}: ${JSON.stringify(value)}`
    )
    .join(", ");
  return `{{ ${body} }}`;
}

/**
 * The opening tag's attributes in JSX. With Tailwind, inline styles turn into
 * one-off utilities on `className`; without it they stay a style object.
 */
function jsxAttributes(node, tailwind) {
  const out = [];
  const classes = [];
  let style = [];
  for (const { name, value } of node.attrs) {
    const lower = name.toLowerCase();
    if (lower.startsWith("on")) {
      throw new Error("Blocks cannot carry event handlers.");
    }
    if (lower === "style") {
      style = styleDeclarations(value ?? "");
      continue;
    }
    if (lower === "class") {
      classes.push(...(value ?? "").split(spaces).filter(Boolean));
      continue;
    }
    const jsxName = jsxAttributeName(lower);
    out.push(value === null ? jsxName : `${jsxName}=${attributeValue(value)}`);
  }
  if (style.length && tailwind) {
    classes.push(...utilities(style));
  }
  const head = [];
  if (classes.length) {
    head.push(`className=${attributeValue(classes.join(" "))}`);
  }
  if (style.length && !tailwind) {
    head.push(`style=${styleObject(style)}`);
  }
  return [...head, ...out];
}

function printNode(node, tailwind, indent) {
  if (node.tag === "#text") {
    return [`${indent}${jsxText(node.text.trim())}`];
  }
  const attrs = jsxAttributes(node, tailwind);
  const open = attrs.length
    ? `<${node.tag} ${attrs.join(" ")}`
    : `<${node.tag}`;
  const children = node.children.filter(
    (child) => !(child.tag === "#text" && !child.text.trim())
  );
  if (!children.length) {
    return [`${indent}${open} />`];
  }
  if (children.length === 1 && children[0].tag === "#text") {
    return [
      `${indent}${open}>${jsxText(children[0].text.trim())}</${node.tag}>`,
    ];
  }
  return [
    `${indent}${open}>`,
    ...children.flatMap((child) => printNode(child, tailwind, `${indent}  `)),
    `${indent}</${node.tag}>`,
  ];
}

/** One preset's HTML as the lines of a JSX element, indented from zero. */
export function htmlToJsx(html, tailwind) {
  const nodes = parseHtml(html);
  if (nodes.length !== 1 || nodes[0].tag === "#text") {
    throw new Error("A block has exactly one root element.");
  }
  return printNode(nodes[0], tailwind, "");
}

const classes = (tailwind, declarations) =>
  tailwind ? ` className="${utilities(declarations).join(" ")}"` : "";

/**
 * Webflow's Form Block, as real markup: name, email and message fields with
 * labels, a submit button, and the success and error messages Webflow
 * designers style. The messages stay hidden until a form handler shows them.
 */
export function formBlock(tailwind) {
  const stack = [
    ["display", "flex"],
    ["flex-direction", "column"],
    ["gap", "12px"],
    ["max-width", "480px"],
  ];
  const field = [
    ["display", "flex"],
    ["flex-direction", "column"],
    ["gap", "6px"],
  ];
  const input = [
    ["padding-top", "10px"],
    ["padding-right", "12px"],
    ["padding-bottom", "10px"],
    ["padding-left", "12px"],
    ["border", "1px solid #d4d4d4"],
    ["border-radius", "6px"],
  ];
  const button = [
    ["align-self", "flex-start"],
    ["padding-top", "12px"],
    ["padding-right", "20px"],
    ["padding-bottom", "12px"],
    ["padding-left", "20px"],
    ["border-radius", "6px"],
    ["background-color", "#1c1a17"],
    ["color", "#ffffff"],
  ];
  const hidden = [["display", "none"]];
  return [
    `<form name="contact" aria-label="Contact form"${classes(tailwind, stack)}>`,
    `  <div${classes(tailwind, field)}>`,
    '    <label htmlFor="contact-name">Name</label>',
    `    <input id="contact-name" name="name" type="text" autoComplete="name" required${classes(tailwind, input)} />`,
    "  </div>",
    `  <div${classes(tailwind, field)}>`,
    '    <label htmlFor="contact-email">Email</label>',
    `    <input id="contact-email" name="email" type="email" autoComplete="email" required${classes(tailwind, input)} />`,
    "  </div>",
    `  <div${classes(tailwind, field)}>`,
    '    <label htmlFor="contact-message">Message</label>',
    `    <textarea id="contact-message" name="message" rows={4}${classes(tailwind, input)} />`,
    "  </div>",
    `  <button type="submit"${classes(tailwind, button)}>Submit</button>`,
    `  <div role="status" data-form-success=""${classes(tailwind, hidden)}>Thank you! Your message has been sent.</div>`,
    `  <div role="alert" data-form-error=""${classes(tailwind, hidden)}>Something went wrong. Please try again.</div>`,
    "</form>",
  ];
}

const scriptTag = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const scriptSrc = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const safeScriptSrc = /^(?:https:\/\/|\/)[\w\-./%@:?=&#~+,]*$/;

/** The pasted code split into its HTML and its scripts. */
export function splitEmbed(code) {
  const scripts = [];
  const html = code.replace(scriptTag, (_, attrs, body) => {
    const src = scriptSrc.exec(attrs);
    scripts.push(
      src ? { src: src[1] ?? src[2] ?? src[3] } : { body: body.trim() }
    );
    return "";
  });
  return { html: html.trim(), scripts: scripts.filter((s) => s.src || s.body) };
}

/**
 * A code embed: the pasted HTML rendered as written. A browser does not run
 * a `<script>` that arrives as HTML, so each script becomes a Next.js
 * `<Script>` (`next/script`), which loads it after the page is interactive,
 * the way an embed's provider expects.
 */
export function embedBlock(code) {
  if (!code.trim()) {
    throw new Error("Paste the code to embed first.");
  }
  const { html, scripts } = splitEmbed(code);
  const htmlLine = `<div dangerouslySetInnerHTML={{ __html: ${JSON.stringify(html)} }} />`;
  if (!scripts.length) {
    return [htmlLine.replace("<div ", '<div data-weblab-embed="" ')];
  }
  const lines = ['<div data-weblab-embed="">'];
  if (html) {
    lines.push(`  ${htmlLine}`);
  }
  for (const script of scripts) {
    if (script.src) {
      if (!safeScriptSrc.test(script.src)) {
        throw new Error(
          "A script in the embed has an address Studio cannot write."
        );
      }
      lines.push(
        `  <Script src=${attributeValue(script.src)} strategy="afterInteractive" />`
      );
    } else {
      const id = `embed-${createHash("sha256").update(script.body).digest("hex").slice(0, 10)}`;
      lines.push(
        `  <Script id="${id}" strategy="afterInteractive">{${JSON.stringify(script.body)}}</Script>`
      );
    }
  }
  lines.push("</div>");
  return lines;
}

/** Whether a block needs `import Script from "next/script"`. */
export function needsScript(block) {
  return block.kind === "embed" && splitEmbed(block.code).scripts.length > 0;
}

const youTubeId = /^[\w-]{11}$/;
const vimeoId = /^\d{6,12}$/;
const youTubeHosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);
const vimeoHosts = new Set(["vimeo.com", "www.vimeo.com", "player.vimeo.com"]);
const pathPart = /[^/]+/g;

const youTubePaths = new Set(["embed", "shorts", "live"]);
const embeddedId = (parts) =>
  youTubePaths.has(parts[0]) ? parts[1] : undefined;
const youTube = (id) =>
  youTubeId.test(id ?? "")
    ? {
        id,
        provider: "youtube",
        src: `https://www.youtube-nocookie.com/embed/${id}`,
      }
    : null;

/** A YouTube or Vimeo address as its embed player, or null. */
export function videoSource(address) {
  let url;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return null;
  }
  const parts = url.pathname.match(pathPart) ?? [];
  if (url.hostname === "youtu.be") {
    return youTube(parts[0]);
  }
  if (youTubeHosts.has(url.hostname)) {
    return youTube(
      parts[0] === "watch" ? url.searchParams.get("v") : embeddedId(parts)
    );
  }
  if (vimeoHosts.has(url.hostname)) {
    const id = parts.find((part) => vimeoId.test(part));
    return id
      ? { id, provider: "vimeo", src: `https://player.vimeo.com/video/${id}` }
      : null;
  }
  return null;
}

/** A responsive 16:9 player for a YouTube or Vimeo address. */
export function videoBlock(address, tailwind) {
  const video = videoSource(address);
  if (!video) {
    throw new Error("Paste a YouTube or Vimeo link.");
  }
  // No positioning: the wrapper keeps the 16:9 box, and the player fills it.
  const frame = [
    ["width", "100%"],
    ["aspect-ratio", "16 / 9"],
  ];
  const player = [
    ["display", "block"],
    ["width", "100%"],
    ["height", "100%"],
    ["border", "0"],
  ];
  const title = video.provider === "youtube" ? "YouTube video" : "Vimeo video";
  const allow =
    video.provider === "youtube"
      ? "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
      : "autoplay; fullscreen; picture-in-picture";
  return [
    `<div data-weblab-video="${video.provider}"${classes(tailwind, frame)}>`,
    `  <iframe src="${video.src}" title="${title}" allow="${allow}" allowFullScreen loading="lazy" referrerPolicy="strict-origin-when-cross-origin"${classes(tailwind, player)} />`,
    "</div>",
  ];
}

const safeSource = /^(?:\/[\w\-./%@]*|https:\/\/[\w\-./%@:?=&#~+,]+)$/;
/** An image from the site's Assets, with the alt text the user gave it. */
export function imageBlock(src, alt, tailwind) {
  if (!safeSource.test(src)) {
    throw new Error("Choose an image from Assets.");
  }
  const look = [
    ["max-width", "100%"],
    ["height", "auto"],
  ];
  return [
    `<img src=${attributeValue(src)} alt=${attributeValue(alt)}${classes(tailwind, look)} />`,
  ];
}

const componentName = /^[A-Z][A-Za-z0-9]*$/;
export function assertComponentName(name) {
  if (!componentName.test(name) || name.length > 64) {
    throw new Error(
      "Name a component with a capital letter and letters or numbers only."
    );
  }
}

/** A block request as the lines of JSX it writes. */
export function blockLines(block, tailwind) {
  switch (block.kind) {
    case "html":
      return htmlToJsx(block.html, tailwind);
    case "form":
      return formBlock(tailwind);
    case "embed":
      return embedBlock(block.code);
    case "video":
      return videoBlock(block.url, tailwind);
    case "image":
      return imageBlock(block.src, block.alt, tailwind);
    case "component":
      assertComponentName(block.name);
      return [`<${block.name} />`];
    default:
      throw new Error("Studio does not know this block.");
  }
}
