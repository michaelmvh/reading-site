import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { buildSite } from "../scripts/build.ts";
import { loadData } from "../scripts/data.ts";
import { finishExplainer, loadExplainers } from "../scripts/explainers.ts";
import { renderExplainerIndex, Site } from "../scripts/render.ts";
import { validateSite } from "../scripts/validate-site.ts";
import { writeFixture } from "./fixtures.ts";

const page = (body = "", head = "<title>Explained: a paper</title>"): string =>
  `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`;

test("explainers are served at their own address and only their own list links to them", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "reader-explainers-"));
  try {
    const source = path.join(root, "explainers");
    await mkdir(source);
    await writeFile(path.join(source, "a-paper-2021.html"), page('<p class="eyebrow">Journal &amp; Co\n · <b>2021</b></p><a href="https://doi.org/10.1/x">Paper</a><a href="#top">Top</a><script>let shown = 1;</script>'));
    await writeFixture(path.join(root, "data"));
    const data = await loadData(path.join(root, "data"));
    const site = new Site("https://example.org/");
    const output = path.join(root, "site");
    const explainers = await loadExplainers(source);
    await buildSite(data, output, site, undefined, explainers);
    await validateSite(output, data, site, explainers);
    await assert.rejects(validateSite(output, data, site), /unexpected generated files/);
    const html = await readFile(path.join(output, "explainers/a-paper-2021/index.html"), "utf8");
    assert.match(html, /<head><meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
    assert.match(html, /content="noindex, nofollow"/);
    const list = await readFile(path.join(output, "explainers/index.html"), "utf8");
    assert.match(list, /<p class="metadata">Journal &amp; Co · 2021<\/p><h2><a href="\/explainers\/a-paper-2021\/">a paper<\/a>/);
    assert.match(list, /content="noindex, nofollow"/);
    for (const file of ["index.html", "feed.xml", "status.json", "404.html"]) {
      assert.ok(!(await readFile(path.join(output, file), "utf8")).includes("explainers"), file);
    }
  } finally { await rm(root, { recursive: true }); }
});

test("pages that load, embed or submit anything are refused", () => {
  const refused: [string, RegExp][] = [
    ["<p>No doctype</p>", /doctype/],
    [page("", ""), /title/],
    ["<!doctype html><title>No head</title>", /<head>/],
    [page('<script src="https://example.org/x.js"></script>'), /src/],
    [page('<img src="https://example.org/x.png">'), /src/],
    [page('<svg><image href="x.png"/></svg>'), /unsupported link/],
    [page('<a href="javascript:alert(1)">x</a>'), /unsupported link/],
    [page('<iframe srcdoc="x"></iframe>'), /<iframe>/],
    [page('<form action="https://example.org/"></form>'), /<form>/],
    [page("", '<title>x</title><link rel="stylesheet" href="https://example.org/x.css">'), /<link>/],
    [page("", '<title>x</title><meta http-equiv="refresh" content="0;url=https://example.org/">'), /http-equiv/],
  ];
  for (const [html, reason] of refused) assert.throws(() => finishExplainer("x.html", html), reason, html);
  assert.ok(finishExplainer("x.html", page('<img alt="" src="data:image/png;base64,AA==">')));
});

test("the list is in order of title, and works before there is anything on it", () => {
  const site = new Site("https://example.org/reader/");
  const list = renderExplainerIndex(site, new Map([["a", page("", "<title>Explained: Zebras &lt;b&gt;</title>")], ["b", page("", "<title>Ants</title>")]]));
  assert.deepEqual([...list.matchAll(/<a href="([^"]+)">([^<]+)</g)].map(([, link, title]) => [link, title]),
    [["/reader/explainers/b/", "Ants"], ["/reader/explainers/a/", "Zebras &lt;b&gt;"]]);
  assert.match(renderExplainerIndex(site, new Map()), /None yet/);
});

test("only plainly named files are accepted, and a missing folder is empty", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "reader-explainer-names-"));
  try {
    assert.equal((await loadExplainers(path.join(root, "none"))).size, 0);
    await writeFile(path.join(root, "Bad Name.html"), page());
    await assert.rejects(loadExplainers(root), /Unexpected file/);
  } finally { await rm(root, { recursive: true }); }
});
