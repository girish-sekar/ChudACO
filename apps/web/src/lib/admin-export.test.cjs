const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");
const { NextRequest } = require("next/server");

function setup(accounts = [], premium = []) {
  const state = { queries: [], lookups: [] };
  const dependencies = {
    "@chudaco/db": { prisma: { acoAccount: { findMany: async (query) => {
      state.queries.push(query);
      return accounts;
    } } } },
    "@/lib/premium": { isPremium: async (discordId) => {
      state.lookups.push(discordId);
      return premium.includes(discordId);
    } },
  };
  const filename = path.join(__dirname, "admin-export.ts");
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, { exports, require: (name) => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  } });
  return { state, filter: (query = "") => exports.accountIdFilter(new NextRequest(`http://localhost/api/admin/export${query}`)) };
}

test("normal exports preserve account selection without Premium lookups", async () => {
  const { state, filter } = setup();
  assert.equal(JSON.stringify(await filter()), "{}");
  assert.equal(JSON.stringify(await filter("?accountIds=one,two,one")), '{"id":{"in":["one","two"]}}');
  assert.equal(state.queries.length, 0);
  assert.equal(state.lookups.length, 0);
});

test("Premium exports require a linked non-excluded IMAP and check each owner once", async () => {
  const { state, filter } = setup([
    { id: "one", user: { discordId: "premium" } },
    { id: "two", user: { discordId: "premium" } },
    { id: "three", user: { discordId: "regular" } },
  ], ["premium"]);
  const result = await filter("?premiumOnly=true&accountIds=one,two,three");
  assert.deepEqual(Array.from(result.id.in), ["one", "two"]);
  assert.deepEqual(state.lookups, ["premium", "regular"]);
  const where = state.queries[0].where;
  assert.deepEqual(Array.from(where.id.in), ["one", "two", "three"]);
  assert.equal(where.imapConfig.is.AND[0].email.not, "");
  assert.equal(where.imapConfig.is.AND[1].email.not, "little.chud@icloud.com");
  assert.equal(where.imapConfig.is.AND[1].email.mode, "insensitive");
});

test("no eligible accounts or no Premium owners never falls back to all accounts", async () => {
  assert.equal(JSON.stringify(await setup().filter("?premiumOnly=true")), '{"id":{"in":[]}}');
  const { filter } = setup([{ id: "one", user: { discordId: "regular" } }]);
  assert.equal(JSON.stringify(await filter("?premiumOnly=true")), '{"id":{"in":[]}}');
});