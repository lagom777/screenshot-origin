import { describe, expect, test } from "vitest";
import { parse, write } from "../dist/format.js";
import { urlOf } from "../dist/git.js";
import { isProduction, prepare } from "../dist/index.js";
import { cleanPattern, pathOf, patternOf } from "../dist/pages.js";
import { ROOT } from "./fixture.js";

describe("page patterns", () => {
  test.each([
    ["/", "/"],
    ["/orders", "/orders"],
    ["/orders/", "/orders"],
    ["/orders/991", "/orders/:id"],
    ["/orders/991/edit", "/orders/:id/edit"],
    ["/orders/INV-2024-001", "/orders/:id"],
    ["/users/3f2504e0-4f89-11d3-9a0c-0305e82c3301", "/users/:id"],
    ["/files/V1StGXR8_Z5jdHi6B-myT", "/files/:id"],
    ["/files/xKqLmPzRtYbNcVdWfGhJ", "/files/:id"],
    ["/files/abcdefghijklmnopqrstuvwxyzabc", "/files/:id"],
    ["/users/asha@example.com", "/users/:id"],
    ["/users/@asha", "/users/:id"],
    ["/search/asha%20verma", "/search/:id"],
    ["/search/a%7Cb", "/search/:id"],
    ["/calls/+4917612345", "/calls/:id"],
    ["/broken/%E0%A4%A", "/broken/:id"],
    ["/v2/reports", "/v2/reports"],
    ["/accountSettings/two-factor", "/accountSettings/two-factor"],
    ["/caf%C3%A9/men%C3%BC", "/café/menü"],
    ["/%E0%A4%B9%E0%A4%BF%E0%A4%A8%E0%A5%8D%E0%A4%A6%E0%A5%80", "/हिन्दी"],
    ["/index.html", "/index.html"],
  ])("%s is %s", (path, pattern) => {
    expect(patternOf(path, [])).toBe(pattern);
  });

  test("patterns of the app come first", () => {
    const pages = ["/customers/new", "/customers/:name", "/docs/*", "/teams/[team]/people/$person"];
    expect(patternOf("/customers/asha", pages)).toBe("/customers/:name");
    expect(patternOf("/customers/new", pages)).toBe("/customers/new");
    expect(patternOf("/customers/asha/orders", pages)).toBe("/customers/asha/orders");
    expect(patternOf("/docs/a/b/c", pages)).toBe("/docs/*");
    expect(patternOf("/teams/red/people/asha", pages)).toBe("/teams/[team]/people/$person");
    expect(patternOf("/orders/5", pages)).toBe("/orders/:id");
  });

  test("fixed parts from pages are kept, even with a digit", () => {
    expect(patternOf("/settings/2fa", ["/settings/2fa"])).toBe("/settings/2fa");
    expect(patternOf("/storage/s3", ["/storage/s3"])).toBe("/storage/s3");
    expect(patternOf("/auth/oauth2/callback", ["/auth/oauth2/callback"])).toBe("/auth/oauth2/callback");
    expect(patternOf("/settings/2fa/991", ["/settings/2fa/:id"])).toBe("/settings/2fa/:id");
    // Without `pages`, and through `setPage` (`cleanPattern`), a part with a digit is still hidden.
    expect(patternOf("/settings/2fa", [])).toBe("/settings/:id");
    expect(cleanPattern("/settings/2fa")).toBe("/settings/:id");
    expect(cleanPattern("/orders/991")).toBe("/orders/:id");
  });

  test("a real address that is given as a pattern is cleaned", () => {
    expect(cleanPattern("/orders/991?q=asha")).toBe("/orders/:id");
    expect(cleanPattern("/orders/:orderId#top")).toBe("/orders/:orderId");
    expect(cleanPattern("orders/:orderId")).toBe("/orders/:orderId");
    expect(cleanPattern("/a|b/{my id}")).toBe("/:id/{my_id}");
  });

  test("addresses after a #", () => {
    expect(patternOf(pathOf({ pathname: "/", hash: "#/orders/991?q=asha" }), [])).toBe("/#/orders/:id");
    expect(patternOf(pathOf({ pathname: "/app/", hash: "#!/orders/991" }), [])).toBe("/app/#/orders/:id");
    expect(patternOf(pathOf({ pathname: "/orders/", hash: "#top" }), [])).toBe("/orders");
    expect(patternOf(pathOf({ pathname: "/", hash: "#/customers/asha" }), ["/#/customers/:name"])).toBe("/#/customers/:name");
  });
});

describe("format", () => {
  const origin = { commit: "a1b2c3d4e5", changed: false, page: "/orders/:id", width: 1440, height: 900 };

  test("what is written is read", () => {
    expect(write("a1b2c3d4e5", "/orders/:id", 1440, 900)).toBe("1|a1b2c3d4e5|/orders/:id|1440x900");
    expect(parse("1|a1b2c3d4e5|/orders/:id|1440x900")).toEqual(origin);
    expect(parse(write("a1b2c3d4e5+", "/orders/:id", 1440, 900))).toEqual({ ...origin, changed: true });
    expect(parse(write("", "/", 1, 2))).toEqual({ commit: null, changed: false, page: "/", width: 1, height: 2 });
  });

  test("a long page is cut", () => {
    const page = (parse(write("a1b2c3d4e5", `/${"é".repeat(80)}`, 1, 1)) as typeof origin).page;
    expect(page).toMatch(/^\/é+…$/);
    expect(new TextEncoder().encode(page).length).toBeLessThanOrEqual(56);
  });

  test("a newer format is recognised", () => {
    expect(parse("2|a1b2c3d4e5|/orders|more|1440x900")).toBe("newer");
  });

  test.each(["", "https://example.com", "1|x|/a|1x1", "1|a1b2c3d4e5|orders|1x1", "1|a1b2c3d4e5|/a|1x", "1|a1b2c3d4e5|/\u001b[31mred|1x1", "1|a1b2c3d4e5|/a\u202eb|1x1", "1|--help|/a|1x1", "WIFI:S:guest;;"])("%j is not ours", (text) => {
    expect(parse(text)).toBeUndefined();
  });
});

describe("production", () => {
  test.each<[string, Record<string, string>, boolean]>([
    ["production", {}, true],
    ["prod-eu", {}, true],
    ["staging", {}, false],
    ["", {}, false],
    ["production", { VERCEL_ENV: "preview" }, false],
    ["staging", { VERCEL_ENV: "production" }, true],
    ["production", { NETLIFY: "true", CONTEXT: "deploy-preview" }, false],
    ["production", { NETLIFY: "true", CONTEXT: "production" }, true],
    ["production", { CONTEXT: "deploy-preview" }, true],
    ["production", { RENDER: "true", IS_PULL_REQUEST: "true" }, false],
    ["production", { RENDER: "true", IS_PULL_REQUEST: "false" }, true],
    ["production", { CF_PAGES: "1", CF_PAGES_BRANCH: "topic" }, true],
  ])("mode %j with %j: %s", (mode, env, expected) => {
    expect(isProduction(mode, env)).toBe(expected);
  });
});

test.each([
  ["git@github.com:acme/shop.git", "https://github.com/acme/shop/tree/abc1234"],
  ["https://github.com/acme/shop", "https://github.com/acme/shop/tree/abc1234"],
  ["https://asha:secret@github.com/acme/shop.git", "https://github.com/acme/shop/tree/abc1234"],
  ["ssh://git@github.com:22/acme/shop.git", "https://github.com/acme/shop/tree/abc1234"],
  ["git@gitlab.com:acme/web/shop.git", "https://gitlab.com/acme/web/shop/-/tree/abc1234"],
  ["https://bitbucket.org/acme/shop.git", "https://bitbucket.org/acme/shop/src/abc1234"],
  ["https://git.example.com/shop.git", null],
  ["C:/repos/shop", null],
  ["/srv/shop.git", null],
])("link for %s", (remote, url) => {
  expect(urlOf(remote, "abc1234")).toBe(url);
});

test.each([
  [{ show: "never" }, /"show" has to be/],
  [{ corner: "middle" }, /"corner" has to be/],
  [{ corner: [] }, /"corner" has to be/],
  [{ pages: ["orders"] }, /start with a slash/],
  [{ commit: "main" }, /"commit" has to be/],
])("wrong option %j", async (options, message) => {
  await expect(prepare(options as never, { root: ROOT, production: true })).rejects.toThrow(message);
});

test("the commit option takes the 64 characters of a repo with SHA-256", async () => {
  expect((await prepare({ commit: "a1b2c3d4".repeat(8) }, { root: ROOT, production: false })).commit).toBe("a1b2c3d4a1");
});

test("the settings cannot end the script tag", async () => {
  const { script } = await prepare({ commit: "a1b2c3d", pages: ["/</script><script>alert(1)"] }, { root: ROOT, production: false });
  expect(script).not.toContain("</script");
});
