const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");

function setup() {
  const state = { slots: [], cursor: 0, requests: [], downloads: [], failure: null };
  const accounts = ["Alice", "Bob"].map((username, index) => ({
    id: `account-${index}`, userId: `user-${index}`, label: `${username} home`,
    botProfileName: `${username} - ACO #1`, user: { username },
  }));
  const dependencies = {
    react: { useState: (initial) => {
      const index = state.cursor++;
      if (!(index in state.slots)) state.slots[index] = initial;
      return [state.slots[index], (value) => {
        state.slots[index] = typeof value === "function" ? value(state.slots[index]) : value;
      }];
    } },
    "react/jsx-runtime": require("react/jsx-runtime"),
    swr: { default: () => ({ data: { data: accounts }, mutate: async () => {} }) },
    "@/lib/dashboard": { fetchJson() {} },
  };
  const source = fs.readFileSync(path.resolve(__dirname, "../app/dashboard/admin/target-raffle-export.tsx"), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, crypto: require("node:crypto"),
    require: (name) => { assert.ok(name in dependencies, `Unexpected dependency: ${name}`); return dependencies[name]; },
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    document: {
      body: { appendChild() {} },
      createElement: () => ({ click() { state.downloads.push(this.download); }, remove() {} }),
    },
    fetch: async (url, options) => {
      state.requests.push({ url, ...options, body: JSON.parse(options.body) });
      return { ok: !state.failure, json: async () => ({ error: state.failure }), blob: async () => ({}) };
    },
  });
  let tree;
  const render = () => { state.cursor = 0; tree = exports.TargetRaffleExport(); };
  const all = (predicate) => {
    const matches = [];
    function visit(node) {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node || typeof node !== "object" || !node.props) return;
      if (predicate(node)) matches.push(node);
      visit(node.props.children);
    }
    visit(tree);
    return matches;
  };
  const find = (predicate) => { const result = all(predicate)[0]; assert.ok(result, "Expected element was not rendered"); return result; };
  const change = (node, target) => { node.props.onChange({ target }); render(); };
  const submit = async () => {
    find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    render();
  };
  render();
  return { state, all, find, change, submit };
}

test("admin filters by user, retains selections across filters, and exports one supplied email per profile", async () => {
  const { state, all, find, change, submit } = setup();
  assert.equal(find((node) => node.props.type === "submit").props.disabled, true);
  change(find((node) => node.type === "select"), { value: "user-0" });
  assert.equal(all((node) => node.props.type === "checkbox").length, 1);
  change(find((node) => node.props.type === "checkbox"), { checked: true });
  change(find((node) => node.props.type === "email"), { value: "alice-winner@target.test" });
  change(find((node) => node.type === "select"), { value: "user-1" });
  change(find((node) => node.props.type === "checkbox"), { checked: true });
  change(all((node) => node.props.type === "email")[1], { value: "bob-winner@target.test" });
  change(find((node) => node.props.type === "search"), { value: "no match" });
  assert.equal(all((node) => node.props.type === "checkbox").length, 0);
  assert.equal(all((node) => node.props.type === "email").length, 2);
  await submit();
  assert.equal(state.requests.length, 1);
  const request = state.requests[0];
  assert.equal(request.url, "/api/admin/export/shikari?mode=profiles&raffle=true");
  assert.equal(request.method, "POST");
  assert.match(request.headers["X-Export-Action"], /^[a-f0-9-]{36}$/);
  assert.deepEqual(request.body.profiles, [
    { accountId: "account-0", email: "alice-winner@target.test" },
    { accountId: "account-1", email: "bob-winner@target.test" },
  ]);
  assert.deepEqual(state.downloads, ["shikari-target-raffle-profiles.csv"]);
});

test("admin displays export errors without downloading or losing entered emails", async () => {
  const { state, find, change, submit } = setup();
  change(find((node) => node.props.type === "checkbox"), { checked: true });
  change(find((node) => node.props.type === "email"), { value: "winner@target.test" });
  state.failure = "This profile is no longer enabled for Target raffles.";
  await submit();
  assert.equal(find((node) => node.props.role === "alert").props.children, state.failure);
  assert.equal(find((node) => node.props.type === "email").props.value, "winner@target.test");
  assert.equal(state.downloads.length, 0);
});
