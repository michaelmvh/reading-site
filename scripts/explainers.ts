import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse, type DefaultTreeAdapterMap } from "parse5";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

/** Finished pages by address: "some-paper" is served at explainers/some-paper/. */
export type Explainers = ReadonlyMap<string, string>;

const MAX_BYTES = 2 * 1024 * 1024;
const FORBIDDEN = new Set(["base", "embed", "form", "frame", "frameset", "iframe", "link", "object", "portal"]);
const LOADS = new Set(["action", "background", "data", "formaction", "poster", "src", "srcset"]);

// The pages are written by a model that has read a stranger's PDF, and they share the reader's
// origin. The policy stops them from loading or sending anything. It has to come first in <head>.
const HEAD = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">`;

function elements(node: Node): Element[] {
  const found: Element[] = "tagName" in node ? [node] : [];
  if ("childNodes" in node) for (const child of node.childNodes) found.push(...elements(child));
  return found;
}

/** Checks one page and returns it as it will be served. */
export function finishExplainer(name: string, html: string): string {
  const fail = (reason: string): never => { throw new Error(`Explainer ${name}: ${reason}`); };
  if (!/^\s*<!doctype html>/i.test(html)) fail("must start with <!doctype html>");
  const all = elements(parse(html, { sourceCodeLocationInfo: true }));
  for (const element of all) {
    if (FORBIDDEN.has(element.tagName)) fail(`<${element.tagName}> is not allowed`);
    for (const { name: attribute, value } of element.attrs) {
      if (element.tagName === "meta" && attribute === "http-equiv") fail("http-equiv is not allowed");
      if (LOADS.has(attribute) && !/^data:image\//i.test(value)) fail(`${attribute} must be an embedded image`);
      if (attribute === "href" && !/^(#|https?:\/\/)/i.test(value)) fail(`unsupported link ${value}`);
    }
  }
  const title = all.find((element) => element.tagName === "title" && element.namespaceURI.endsWith("/xhtml"));
  if (!title?.childNodes.some((child) => "value" in child && child.value.trim())) fail("needs a title");
  const start = all.find((element) => element.tagName === "head")?.sourceCodeLocation?.startTag?.endOffset;
  if (start === undefined) return fail("needs a <head>");
  return html.slice(0, start) + HEAD + html.slice(start);
}

const text = (node: Node): string => "value" in node ? node.value : "childNodes" in node ? node.childNodes.map(text).join("") : "";

/** What the list of explainers says about a page: its title, and the line above its heading if there is one. */
export function describeExplainer(html: string): { title: string; source: string } {
  const all = elements(parse(html));
  const line = (element: Element | undefined): string => element ? text(element).replace(/\s+/g, " ").trim() : "";
  return {
    title: line(all.find((element) => element.tagName === "title")).replace(/^Explained:\s*/i, ""),
    source: line(all.find((element) => element.attrs.some(({ name, value }) => name === "class" && value.split(/\s+/).includes("eyebrow")))),
  };
}

/** Reads a folder of <address>.html files. A missing folder means there are none. */
export async function loadExplainers(root: string): Promise<Explainers> {
  const pages = new Map<string, string>();
  let names: string[];
  try { names = await readdir(root); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return pages;
    throw error;
  }
  for (const name of names.sort()) {
    const address = name.match(/^([a-z0-9]+(?:-[a-z0-9]+)*)\.html$/)?.[1];
    if (!address || address.length > 100) throw new Error(`Unexpected file in explainers/: ${name}`);
    const file = path.join(root, name);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.nlink > 1) throw new Error(`Explainer ${name}: must be a regular file`);
    if (stat.size > MAX_BYTES) throw new Error(`Explainer ${name}: larger than 2 MiB`);
    pages.set(address, finishExplainer(name, await readFile(file, "utf8")));
  }
  return pages;
}
