import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { afterAll } from "vitest";
import { prepare, type Options } from "../dist/index.js";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const COMMIT = "a1b2c3d4e5";

const created: string[] = [];
let browser: Promise<Browser> | undefined;

afterAll(async () => {
  await (await browser)?.close();
  for (const dir of created) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

export function temporaryFolder(): string {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "screenshot-origin-test-")));
  created.push(dir);
  return dir;
}

export function write(dir: string, files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

export const git = (dir: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "core.autocrlf=false", "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export function commit(dir: string, message: string): string {
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "--allow-empty", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}

export function repo(files: Record<string, string> = { "a.txt": "a" }): string {
  const dir = temporaryFolder();
  git(dir, "init", "--quiet", "-b", "main");
  write(dir, files);
  commit(dir, "First");
  return dir;
}

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

/** The real command. Variables of the CI server that runs these tests are left out. */
export function run(args: string[], { cwd = ROOT, env = {}, input }: { cwd?: string; env?: Record<string, string>; input?: Buffer } = {}): Promise<Run> {
  const { PATH, Path, SystemRoot, TEMP, HOME } = process.env;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, "dist/cli.js"), ...args], { cwd, env: { PATH, Path, SystemRoot, TEMP, HOME, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
    child.stdin.end(input);
  });
}

export async function open(options: BrowserContextOptions = {}): Promise<Page> {
  browser ??= chromium.launch();
  return (await (await browser).newContext({ viewport: { width: 1440, height: 900 }, ...options })).newPage();
}

export const scriptFor = async (options: Options = {}): Promise<string> => (await prepare({ commit: COMMIT, ...options }, { root: ROOT, production: false })).script!;

/** A page full of text and colour at any address, without a server. */
export async function busyPage(page: Page, { url = "http://app.test/orders/991?q=asha", dark = false, scrollBar = false, old = false } = {}): Promise<void> {
  const cell = (i: number, j: number): string => `<span style="width:90px;${(i * j) % 5 === 1 ? "background:#2563eb;color:#fff" : ""}">cell ${(i * j * 37) % 991}</span>`;
  const rows = Array.from({ length: 60 }, (_, i) => `<div style="display:flex;gap:8px;padding:6px;border-bottom:1px solid #8888">${Array.from({ length: 30 }, (_, j) => cell(i, j)).join("")}</div>`);
  // Without a doctype, browsers measure some things in an old way.
  const html = `${old ? "" : "<!doctype html>"}<body style="margin:0;overflow:${scrollBar ? "auto" : "hidden"};font:14px sans-serif;${dark ? "background:#111;color:#ddd" : ""}">${rows.join("")}</body>`;
  await page.route("http://app.test/**", (route) => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto(url);
}
