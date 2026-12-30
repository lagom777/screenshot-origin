import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { generate } from "lean-qr";
import sharp from "sharp";
import { expect, test } from "vitest";
import { write } from "../dist/format.js";
import type { Result } from "../dist/report.js";
import { run, temporaryFolder } from "./fixture.js";

async function pictures() {
  const dir = temporaryFolder();
  const good = path.join(dir, "good.png");
  const missing = path.join(dir, "missing.png");
  const invalid = path.join(dir, "not-a-picture.png");
  const none = path.join(dir, "none.png");

  // Generate a real origin code locally; these CLI regressions need no browser or Git remote.
  const code = generate(write("", "/orders/:id", 1440, 900));
  const size = code.size + 8;
  const cells = Array.from({ length: size * size }, (_, i) => code.get((i % size) - 4, Math.floor(i / size) - 4)
    ? `<rect x="${i % size}" y="${Math.floor(i / size)}" width="1" height="1"/>` : "");
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size * 4}" height="${size * 4}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/>${cells.join("")}</svg>`);
  await sharp(svg).png().toFile(good);
  await writeFile(invalid, "this is not a picture\n");
  await sharp({ create: { width: 40, height: 40, channels: 3, background: "#fff" } }).png().toFile(none);
  return { dir, good, missing, invalid, none };
}

test("read: successful pictures are reported even when other files fail", async () => {
  const { dir, good, missing, invalid } = await pictures();
  const result = await run(["read", missing, good, invalid, "--dir", dir]);
  expect(result.code).toBe(2);
  expect(result.stdout).toContain(good);
  expect(result.stdout).toContain("Page     /orders/:id");
  expect(result.stderr).toContain(`Could not open ${missing}`);
  expect(result.stderr).toContain(`${invalid} is not a picture that can be read`);
});

test("read: JSON output keeps its array shape and file order on partial failure", async () => {
  const { dir, good, missing, invalid, none } = await pictures();
  const result = await run(["read", good, missing, none, invalid, "--format", "json", "--dir", dir]);
  expect(result.code).toBe(2); // A failed read takes priority over finding no code in another image.
  const decoded = JSON.parse(result.stdout) as Result[];
  expect(decoded.map(({ file }) => file)).toEqual([good, none]);
  expect(decoded[0]?.origin).toMatchObject({ page: "/orders/:id", width: 1440, height: 900 });
  expect(decoded[1]?.origin).toBeNull();
  expect(result.stderr).toContain(`Could not open ${missing}`);
  expect(result.stderr).toContain(`${invalid} is not a picture that can be read`);
});

test("read: all failures still yield valid JSON without inventing results", async () => {
  const { dir, missing, invalid } = await pictures();
  const result = await run(["read", missing, invalid, "--format", "json", "--dir", dir]);
  expect(result.code).toBe(2);
  expect(JSON.parse(result.stdout)).toEqual([]);
  expect(result.stderr).toContain(`Could not open ${missing}`);
  expect(result.stderr).toContain(`${invalid} is not a picture that can be read`);
  // Text mode keeps its original empty stdout when no files could be read.
  const plain = await run(["read", missing, invalid, "--dir", dir]);
  expect(plain.code).toBe(2);
  expect(plain.stdout).toBe("");
});

test("read: exit status still distinguishes a code-free picture from a failed read", async () => {
  const { dir, good, none } = await pictures();
  const withCode = await run(["read", good, "--format", "json", "--dir", dir]);
  expect(withCode.code).toBe(0);
  expect(withCode.stderr).toBe("");
  const noCode = await run(["read", none, "--format", "json", "--dir", dir]);
  expect(noCode.code).toBe(1);
  expect(noCode.stderr).toBe("");
  expect((JSON.parse(noCode.stdout) as Result[])[0]?.origin).toBeNull();
});

test("read -: the picture comes from standard input", async () => {
  const { dir, good } = await pictures();
  const result = await run(["read", "-", "--format", "json", "--dir", dir], { input: await readFile(good) });
  expect(result.code).toBe(0);
  expect(result.stderr).toBe("");
  const decoded = JSON.parse(result.stdout) as Result[];
  expect(decoded[0]?.file).toBe("-");
  expect(decoded[0]?.origin).toMatchObject({ page: "/orders/:id", width: 1440, height: 900 });
});

test("read -: empty standard input says what to pipe in", async () => {
  const { dir } = await pictures();
  const result = await run(["read", "-", "--dir", dir], { input: Buffer.alloc(0) });
  expect(result.code).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("standard input was empty");
});
