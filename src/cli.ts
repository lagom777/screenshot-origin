#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { detailsOf } from "./git.js";
import { isProduction, prepare, SetupError, type Options } from "./prepare.js";
import { text, type Result } from "./report.js";

const HELP = `Usage:
  screenshot-origin read <picture...>     say which commit and page a screenshot shows
  screenshot-origin script -o <file>      write the script that draws the code, for apps without Vite
  screenshot-origin page -o <file>        write the web page that reads pictures

Options for read:
  -d, --dir <folder>     the Git repo of the app. Default: the current folder
  -f, --format <name>    text (default) or json
  A picture named "-" is read from standard input, so a pipe works:
  curl -s <url> | screenshot-origin read -

Options for script:
      --show <when>      preview (default): empty in a production build.
                         always, or key: hidden until the key is pressed
      --key <keys>       only with --show key. Default: Alt+Shift+O
      --corner <corner>  bottom-right (default), bottom-left, top-right or top-left.
                         Can be given several times
      --page <pattern>   such as "/customers/:name". Can be given several times
      --commit <commit>  when Git does not know it
      --mode <name>      default: NODE_ENV. "production" makes an empty script

  -o, --out <file>       where to write. Default: the terminal
  -h, --help             show this help
  -v, --version          show the version

Exit codes for read:
  0  every picture has a code
  1  at least one picture has none
  2  a picture could not be opened, or an option is wrong

Pictures stay on this computer.`;

/** The picture a pipe brings, for `read -`. Read once, however often "-" is named. */
let piped: Promise<Buffer> | undefined;
function fromStandardInput(): Promise<Buffer> {
  piped ??= (async () => {
    if (process.stdin.isTTY) throw new Error("standard input is a terminal, so there is no picture to read. Pipe one in, as in: curl -s <url> | screenshot-origin read -");
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    const image = Buffer.concat(chunks);
    if (image.length === 0) throw new Error("standard input was empty. Pipe a picture in, as in: curl -s <url> | screenshot-origin read -");
    return image;
  })();
  return piped;
}

async function readAll(files: string[], dir: string, format: string): Promise<number> {
  if (files.length === 0) throw new SetupError("Give at least one picture");
  if (format !== "text" && format !== "json") throw new SetupError(`Unknown format: ${format}`);
  // Loading the picture library takes a moment, and only this command needs it.
  const { inspect } = await import("./read.js");
  const results: Result[] = [];
  let failed = false;
  // Report per-file errors on stderr so text results are preserved and JSON stdout stays parseable.
  const reportError = (message: string): void => {
    failed = true;
    console.error(`screenshot-origin: ${message}`);
  };
  for (const file of files) {
    let image: Buffer;
    try {
      image = file === "-" ? await fromStandardInput() : await readFile(file);
    } catch (error) {
      reportError(`Could not open ${file}: ${(error as Error).message}`);
      continue;
    }
    let found: Awaited<ReturnType<typeof inspect>>;
    try {
      found = await inspect(image);
    } catch (error) {
      reportError(`${file} is not a picture that can be read: ${(error as Error).message}`);
      continue;
    }
    results.push({ file, ...found, git: found.origin?.commit ? await detailsOf(dir, found.origin.commit) : null });
  }
  if (format === "json") console.log(JSON.stringify(results, null, 2));
  else if (results.length > 0) console.log(results.map((result) => (files.length > 1 ? `${result.file}\n\n` : "") + text(result)).join("\n\n\n"));
  // A failed file has precedence over an otherwise readable image that contains no code.
  return failed ? 2 : results.every(({ origin }) => origin) ? 0 : 1;
}

async function deliver(content: string, out: string | undefined): Promise<void> {
  if (out === undefined) process.stdout.write(content);
  else await writeFile(out, content);
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      dir: { type: "string", short: "d", default: process.cwd() },
      format: { type: "string", short: "f", default: "text" },
      show: { type: "string" },
      key: { type: "string" },
      corner: { type: "string", multiple: true },
      page: { type: "string", multiple: true },
      commit: { type: "string" },
      mode: { type: "string", default: process.env.NODE_ENV ?? "" },
      out: { type: "string", short: "o" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.version) {
    const manifest = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    console.log((JSON.parse(manifest) as { version: string }).version);
    return 0;
  }
  const [command, ...rest] = positionals;
  if (values.help || command === undefined) {
    console.log(HELP);
    return values.help ? 0 : 2;
  }
  if (command === "read") return readAll(rest, values.dir, values.format);
  if (rest.length > 0) throw new SetupError(`"${command}" takes no "${rest[0]}"`);
  if (command === "page") {
    await deliver(await readFile(new URL("./reader.html", import.meta.url), "utf8"), values.out);
    return 0;
  }
  if (command === "script") {
    const { show, key, corner, page: pages, commit } = values;
    const given = Object.fromEntries(Object.entries({ show, key, corner, pages, commit }).filter(([, value]) => value !== undefined)) as Options;
    const made = await prepare(given, { root: values.dir, production: isProduction(values.mode) });
    if (made.warning) console.error(made.warning);
    await deliver(made.script ?? "", values.out);
    if (made.script === null) console.error("Production build: the script is empty.");
    else {
      // A host that knows its previews gives the same answer for every mode.
      const hostKnows = !isProduction("production");
      if (values.mode === "" && !hostKnows && (show ?? "preview") === "preview") {
        console.error('No mode is given, so this script shows the code. For a production build, add "--mode production". For any other, "--mode preview" hides this message.');
      }
      if (!made.commit) console.error('The commit is not known. Set "--commit" to show it.');
    }
    return 0;
  }
  throw new SetupError(`Unknown command: ${command}`);
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const expected = error instanceof SetupError || String((error as { code?: string }).code).startsWith("ERR_PARSE_ARGS");
    console.error(`screenshot-origin: ${expected ? (error as Error).message : ((error as Error).stack ?? String(error))}`);
    process.exitCode = 2;
  },
);
