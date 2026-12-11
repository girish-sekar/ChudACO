const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");
const database = require("@chudaco/db");
const { NextRequest, NextResponse } = require("next/server");

function load(file, dependencies = {}, globals = {}) {
  const source = fs.readFileSync(path.resolve(__dirname, file), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } });
  const exports = {};
  vm.runInNewContext(outputText, { exports, ...globals, require: (name) => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  } });
  return exports;
}

const cryptoDb = { ...database, getImapEncryptionKeyFromEnv: () => Buffer.alloc(32, 1) };
const cryptoHelpers = load("crypto.ts", { "@chudaco/db": cryptoDb });
const loginHelpers = load("retailer-login.ts", {
  "@chudaco/db": cryptoDb, zod: require("zod"), "@/lib/crypto": cryptoHelpers,
});
const stellar = load("stellar-export.ts");
const amazonInput = {
  retailer: "Amazon", loginEmail: "amazon@example.test", loginPassword: 'fake;password"value',
  authenticatorKey: "TEST KEY ONLY", accountType: "business", cvv: "007",
};
const storedLogin = (input = {}) => ({ id: "login-1", ...loginHelpers.prepareRetailerLogin({ ...amazonInput, ...input }) });

function setup() {
  const state = { auth: { userId: "user-1", discordId: "admin" }, accounts: [], writes: 0, pulls: [] };
  const save = (data, old = {}) => {
    state.writes += 1;
    const account = {
      id: "account-1", userId: "user-1", accountNumber: 1, botProfileName: "Test - ACO #1",
      status: "active", imapPort: 993, imapSecurity: "SSL/TLS", ...old, ...data,
    };
    if (data.retailerLogins?.create) {
      account.retailerLogins = data.retailerLogins.create.map((login, index) => ({ id: `login-${index + 1}`, ...login }));
    }
    state.accounts = [account];
    return account;
  };
  const prisma = {
    user: { update: async () => ({ username: "Test", nextAcoAccountNumber: 2 }) },
    acoAccount: {
      create: async ({ data }) => save(data),
      update: async ({ data }) => save(data, state.accounts[0]),
      findFirst: async () => state.accounts[0] ?? null,
      findMany: async (query) => { state.query = query; return state.accounts; },
    },
    acoRetailerLogin: {
      findMany: async () => state.accounts[0].retailerLogins,
      deleteMany: async () => {},
      createMany: async ({ data }) => { state.accounts[0].retailerLogins = data.map((login, index) => ({ id: `login-${index + 1}`, ...login })); },
    },
  };
  prisma.$transaction = async (callback) => callback(prisma);
  const dependencies = {
    "@chudaco/db": { ...cryptoDb, prisma },
    "next/server": { NextRequest, NextResponse },
    zod: require("zod"),
    "@/lib/crypto": cryptoHelpers,
    "@/lib/retailer-login": loginHelpers,
    "@/lib/stellar-export": stellar,
    "@/lib/api-auth": { getAuthenticatedContext: async () => state.auth, getAdminDiscordIds: () => new Set(["admin"]) },
    "@/lib/admin-export": load("admin-export.ts", {
      "@chudaco/db": { prisma },
      "@/lib/premium": { isPremium: async () => false },
    }),
    "@/lib/account-pulls": { finishPullExport: async (request, _admin, type, included, response) => {
      state.pulls.push({ type, included, method: request.method });
      response.headers.set("Cache-Control", "no-store");
      return response;
    } },
    "@/lib/aco-library": { linkClassicAccountToLibrary: async () => null },
    "@/lib/google-sheets-relay": { upsertGoogleSheetShippingFields: async () => {} },
    "@/lib/pokemon-center-capacity": {
      countPokemonCenterProfiles: async () => 0,
      getPokemonCenterCapacity: () => ({ managedProfileLimit: 200 }),
      isPokemonCenterRetailer: () => false,
    },
  };
  const globals = { process: { env: {} }, console: { error: (...args) => { state.errorLog = args; } } };
  const create = load("../app/api/aco-accounts/route.ts", dependencies);
  const update = load("../app/api/aco-accounts/[id]/route.ts", dependencies);
  const exportRoute = load("../app/api/admin/export/accounts-txt/route.ts", dependencies, globals);
  const payload = (logins) => ({
    label: "Amazon account", retailer: logins[0].retailer, loginEmail: logins[0].loginEmail,
    retailerLogins: logins, status: "active",
  });
  const request = (body) => new Request("http://localhost/api/aco-accounts", {
    method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
  });
  return {
    state, env: globals.process.env,
    create: (logins, fields = {}) => create.POST(request({ ...payload(logins), ...fields })),
    list: () => create.GET(),
    update: (logins, fields = {}) => update.PATCH(request({ ...payload(logins), ...fields }), { params: { id: "account-1" } }),
    export: (query = "?category=stellar&retailers=Amazon") => exportRoute.POST(new NextRequest(
      `http://localhost/api/admin/export/accounts-txt${query}`, { method: "POST" },
    )),
  };
}

test("Target raffle opt-in defaults off, persists through edits, and clears when Target is removed", async () => {
  const { create, list, update, state } = setup();
  const target = [{ retailer: "Target", loginEmail: "target@example.test", enabled: true }];
  assert.equal((await create(target)).status, 201);
  assert.equal(state.accounts[0].targetRaffleEnabled, false);
  assert.equal((await update(target, { targetRaffleEnabled: true })).status, 200);
  assert.equal(state.accounts[0].targetRaffleEnabled, true);
  assert.equal((await (await list()).json()).data[0].targetRaffleEnabled, true);
  assert.equal((await update(target)).status, 200);
  assert.equal(state.accounts[0].targetRaffleEnabled, true);
  assert.equal((await update(target, { targetRaffleEnabled: false })).status, 200);
  assert.equal(state.accounts[0].targetRaffleEnabled, false);
  assert.equal((await update(target, { targetRaffleEnabled: true })).status, 200);
  const costco = [{ retailer: "Costco", loginEmail: "costco@example.test", enabled: true }];
  assert.equal((await update(costco)).status, 200);
  assert.equal(state.accounts[0].targetRaffleEnabled, false);
  assert.equal((await update(costco, { targetRaffleEnabled: true })).status, 400);
  assert.equal((await create(costco, { targetRaffleEnabled: true })).status, 400);
  assert.equal((await create(target, { targetRaffleEnabled: "true" })).status, 400);
});

test("Amazon is in supported retailer fallbacks", () => {
  assert.ok(load("dashboard.ts").DEFAULT_RETAILERS.includes("Amazon"));
  const { resolveCheckoutRetailer } = load("checkout-retailer.ts");
  assert.equal(resolveCheckoutRetailer("Amazon US", "Target"), "Amazon");
});

test("Amazon requires password and authenticator key; other retailers retain optional passwords", () => {
  assert.throws(() => loginHelpers.prepareRetailerLogin({ retailer: "Amazon", loginEmail: "test@example.test" }), /password/);
  assert.throws(() => loginHelpers.prepareRetailerLogin({ ...amazonInput, authenticatorKey: "" }), /authenticator key/);
  assert.equal(loginHelpers.prepareRetailerLogin({ retailer: "Mattel", loginEmail: "test@example.test" }).encryptedLoginPassword, null);
  for (const invalid of [{ accountType: "other" }, { cvv: "12" }, { cvv: "abc" }, { region: " " }]) {
    assert.equal(loginHelpers.retailerLoginSchema.safeParse({ ...amazonInput, ...invalid }).success, false);
  }
});

test("secrets encrypt, sanitize, preserve on blank edits, and allow explicit CVV removal", () => {
  const stored = storedLogin({ region: "USA" });
  for (const [encrypted, iv, plaintext] of [
    ["encryptedLoginPassword", "loginPasswordIv", amazonInput.loginPassword],
    ["encryptedAuthenticatorKey", "authenticatorKeyIv", amazonInput.authenticatorKey],
    ["encryptedCvv", "cvvIv", "007"],
  ]) {
    assert.notEqual(stored[encrypted], plaintext);
    assert.equal(loginHelpers.decryptRetailerSecret(stored[encrypted], stored[iv]), plaintext);
  }
  const display = loginHelpers.sanitizeRetailerLogin(stored);
  assert.equal(display.authenticatorKeySet, true);
  assert.equal(display.cvvSet, true);
  assert.equal(display.loginPasswordSet, true);
  assert.equal("encryptedAuthenticatorKey" in display, false);
  assert.equal("encryptedCvv" in display, false);
  const kept = loginHelpers.prepareRetailerLogin({
    retailer: "Amazon", loginEmail: "updated@example.test", loginPassword: "", authenticatorKey: "", cvv: "",
  }, stored);
  assert.equal(kept.encryptedAuthenticatorKey, stored.encryptedAuthenticatorKey);
  assert.equal(kept.encryptedLoginPassword, stored.encryptedLoginPassword);
  assert.equal(kept.encryptedCvv, stored.encryptedCvv);
  assert.equal(kept.accountType, "business");
  const cleared = loginHelpers.prepareRetailerLogin({ retailer: "Amazon", loginEmail: stored.loginEmail, cvv: null }, stored);
  assert.equal(cleared.encryptedCvv, null);
  assert.equal(cleared.cvvIv, null);
});

test("create, list, and update APIs persist Amazon details without exposing secrets", async () => {
  const harness = setup();
  const created = await harness.create([amazonInput]);
  assert.equal(created.status, 201);
  const body = await created.json();
  assert.equal(body.data.retailerLogins[0].region, "USA");
  assert.equal(body.data.retailerLogins[0].accountType, "business");
  assert.equal(body.data.retailerLogins[0].authenticatorKeySet, true);
  assert.equal(body.data.retailerLogins[0].cvvSet, true);
  const listed = await (await harness.list()).text();
  for (const secret of [amazonInput.loginPassword, amazonInput.authenticatorKey, harness.state.accounts[0].retailerLogins[0].encryptedCvv]) {
    assert.ok(!listed.includes(secret));
  }
  const before = { ...harness.state.accounts[0].retailerLogins[0] };
  const updated = await harness.update([{ id: before.id, retailer: "Amazon", loginEmail: "changed@example.test", region: "Canada", accountType: "personal", cvv: null }]);
  assert.equal(updated.status, 200);
  const after = harness.state.accounts[0].retailerLogins[0];
  assert.equal(after.encryptedAuthenticatorKey, before.encryptedAuthenticatorKey);
  assert.equal(after.encryptedLoginPassword, before.encryptedLoginPassword);
  assert.equal(after.region, "Canada");
  assert.equal(after.accountType, "personal");
  assert.equal(after.encryptedCvv, null);
});

test("invalid or unauthorized creates never write accounts; new Amazon rows cannot borrow existing keys", async () => {
  const harness = setup();
  assert.equal((await harness.create([{ ...amazonInput, authenticatorKey: "" }])).status, 400);
  assert.equal((await harness.create([{ ...amazonInput, cvv: "bad" }])).status, 400);
  assert.equal(harness.state.writes, 0);
  await harness.create([amazonInput]);
  const old = harness.state.accounts[0].retailerLogins[0];
  const response = await harness.update([
    { id: old.id, retailer: "Amazon", loginEmail: old.loginEmail },
    { retailer: "Amazon", loginEmail: "different@example.test" },
  ]);
  assert.equal(response.status, 400);
  assert.equal(harness.state.writes, 1);
  harness.state.auth = null;
  assert.equal((await harness.create([amazonInput])).status, 401);
  assert.equal((await harness.export()).status, 401);
  harness.state.auth = { discordId: "not-admin" };
  assert.equal((await harness.export()).status, 403);
});

test("Stellar Amazon CSV matches all eight columns, preserves secrets and leading zeros, and needs no IMAP", async () => {
  const harness = setup();
  await harness.create([amazonInput, { ...amazonInput, loginEmail: "personal@example.test", accountType: "personal", cvv: undefined }]);
  const response = await harness.export("?category=stellar&retailers=aMaZoN&accountIds=account-1");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/csv/);
  assert.match(response.headers.get("content-disposition"), /stellar-amazon-accounts.csv/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await response.text(),
    'email;password;region;authenticatorKey;accountType;cvv;loginIp;loginMethod\r\n' +
    'amazon@example.test;"fake;password""value";USA;TEST KEY ONLY;business;007;;request\r\n' +
    'personal@example.test;"fake;password""value";USA;TEST KEY ONLY;personal;;;request\r\n');
  assert.equal(harness.state.query.where.id.in[0], "account-1");
  assert.equal(harness.state.pulls[0].included.length, 2);
  assert.equal(harness.state.pulls[0].method, "POST");
  harness.env.AMAZON_STELLAR_LOGIN_IP = "proxy.example.test:8080";
  assert.ok((await (await harness.export()).text()).includes(";proxy.example.test:8080;request"));
});

test("Amazon export honors mixed retailer selections and disabled logins", async () => {
  const harness = setup();
  await harness.create([
    { retailer: "Target", loginEmail: "target@example.test" },
    amazonInput,
    { ...amazonInput, loginEmail: "disabled@example.test", enabled: false },
  ]);
  const response = await harness.export("?category=stellar&retailers=Amazon,Costco&mode=amazon");
  const text = await response.text();
  assert.ok(text.includes("amazon@example.test"));
  assert.ok(!text.includes("target@example.test"));
  assert.ok(!text.includes("disabled@example.test"));
  assert.equal(harness.state.pulls[0].included.length, 1);
  const other = await harness.export("?category=stellar&retailers=Costco&mode=amazon");
  assert.equal((await other.text()).split("\r\n").length, 2);
  const normal = await harness.export("?category=stellar&retailers=Amazon,Costco&mode=default");
  assert.equal(await normal.text(), "");
});

test("Amazon exports fail explicitly for incomplete or undecryptable credentials without recording a pull", async () => {
  for (const missing of ["encryptedLoginPassword", "encryptedAuthenticatorKey", "authenticatorKeyIv", "region"]) {
    const harness = setup();
    harness.state.accounts = [{ id: "account-1", retailer: "Amazon", retailerLogins: [{ ...storedLogin(), [missing]: null }] }];
    const response = await harness.export();
    assert.equal(response.status, 422, missing);
    assert.match((await response.json()).error, /Unable to export Amazon/);
    assert.equal(harness.state.pulls.length, 0);
  }
  const harness = setup();
  harness.state.accounts = [{ id: "account-1", retailer: "Amazon", retailerLogins: [{ ...storedLogin(), encryptedAuthenticatorKey: "bad:tag" }] }];
  assert.equal((await harness.export()).status, 422);
  assert.equal(harness.state.pulls.length, 0);
  assert.equal((await harness.export("?category=hayha&mode=amazon")).status, 400);
});

test("Stellar download plans preserve existing TXT files and use one to three parts as needed", () => {
  const modes = (retailers) => Array.from(stellar.stellarAccountExportFiles(retailers), (file) => file.mode);
  assert.deepEqual(modes(["Amazon"]), ["amazon"]);
  assert.deepEqual(modes(["Costco"]), ["default", "imap"]);
  assert.deepEqual(modes(["Pokemon Center"]), ["default"]);
  assert.deepEqual(modes(["Amazon", "Costco", "Pokemon Center"]), ["amazon", "default", "imap"]);
  assert.deepEqual(modes([]), ["amazon", "default"]);
  assert.equal(stellar.amazonAccountCsv([["a", "line1\nline2", "USA", 'a"b', "personal", "", "", "request"]]),
    'email;password;region;authenticatorKey;accountType;cvv;loginIp;loginMethod\r\na;"line1\nline2";USA;"a""b";personal;;;request\r\n');
});

test("Amazon fields default to USA and Personal, hide secrets, and support clearing optional CVV", () => {
  const { AmazonLoginFields } = load("../components/amazon-login-fields.tsx", { "react/jsx-runtime": require("react/jsx-runtime") });
  const changes = [];
  const elements = [];
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node?.props) return;
    elements.push(node);
    visit(node.props.children);
  };
  visit(AmazonLoginFields({ login: { ...amazonInput, region: undefined, accountType: undefined }, onChange: (value) => changes.push(value) }));
  assert.equal(elements.find((node) => node.type === "input" && node.props.value === "USA").props.required, true);
  assert.equal(elements.find((node) => node.type === "select").props.value, "personal");
  const authenticator = elements.find((node) => node.type === "input" && node.props.maxLength === 500);
  assert.equal(authenticator.props.type, "password");
  assert.equal(authenticator.props.required, true);
  const cvv = elements.find((node) => node.type === "input" && node.props.maxLength === 4);
  const cvvLabel = elements.find((node) => node.type === "label" && [node.props.children].flat().includes(cvv));
  assert.equal(cvvLabel.props.children[0].props.children.join(""), "CVV");
  assert.equal(cvv.props.required, undefined);
  assert.equal(cvv.props.inputMode, "numeric");
  elements.length = 0;
  visit(AmazonLoginFields({ login: { ...amazonInput, authenticatorKeySet: true, cvvSet: true }, onChange: (value) => changes.push(value) }));
  const savedCvv = elements.find((node) => node.type === "input" && node.props.maxLength === 4);
  const savedCvvLabel = elements.find((node) => node.type === "label" && [node.props.children].flat().includes(savedCvv));
  assert.equal(savedCvvLabel.props.children[0].props.children.join(""), "CVV (blank keeps current)");
  assert.equal(elements.find((node) => node.props.maxLength === 500).props.required, false);
  elements.find((node) => node.props.type === "checkbox").props.onChange({ target: { checked: true } });
  assert.equal(changes[0].cvv, null);
  assert.equal(AmazonLoginFields({ login: { retailer: "Target" }, onChange() {} }), null);
});

test("Admin Stellar button downloads Amazon CSV and Costco companions with shared action and account filters", async () => {
  const slots = [];
  let cursor = 0;
  const requests = [];
  const downloads = [];
  const rows = ["Amazon", "Costco"].map((retailer, index) => ({
    userId: `user-${index}`, username: `User ${index}`,
    retailer, acoAccountId: `account-${index}`, acoBotProfileName: `Profile ${index}`, acoLabel: retailer,
  }));
  const { default: AdminDashboard } = load("../app/dashboard/admin/ui.tsx", {
    react: {
      useMemo: (callback) => callback(),
      useState: (initial) => {
        const index = cursor++;
        if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
        return [slots[index], (value) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
      },
    },
    "react/jsx-runtime": require("react/jsx-runtime"),
    "lucide-react": require("lucide-react"),
    swr: { default: (url) => url.startsWith("/api/admin/export?format=json")
      ? { data: { data: url.includes("premiumOnly=true") ? rows.slice(0, 1) : rows } } : {} },
    "@/lib/stellar-export": stellar,
    "@/lib/dashboard": { fetchJson() {} },
    "./target-raffle-export": { TargetRaffleExport: () => null },
  }, {
    crypto: require("node:crypto"), URLSearchParams,
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    document: {
      body: { appendChild() {} },
      createElement: () => ({ click() { downloads.push(this.download); }, remove() {} }),
    },
    fetch: async (url, options) => {
      requests.push({ url: new URL(url, "http://localhost"), ...options });
      return { ok: true, blob: async () => new Blob(["test\r\n"]), headers: new Headers() };
    },
  });
  let elements;
  const render = () => {
    cursor = 0;
    elements = [];
    const visit = (node) => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node?.props) return;
      elements.push(node);
      visit(node.props.children);
    };
    visit(AdminDashboard());
  };
  const clickRetailer = (name) => {
    elements.find((node) => node.type === "button" && node.props.children === name).props.onClick();
    render();
  };
  const exportFiles = async () => {
    elements.find((node) => node.props["aria-label"] === "Export Stellar accounts as TXT or Amazon CSV").props.onClick();
    await new Promise(setImmediate);
    render();
  };
  render();
  clickRetailer("Amazon");
  elements.find((node) => node.type === "input" && node.props.type === "checkbox" && !node.props["aria-label"]).props.onChange();
  render();
  await exportFiles();
  assert.deepEqual(downloads, ["stellar-amazon-accounts.csv"]);
  assert.equal(requests[0].url.searchParams.get("mode"), "amazon");
  assert.equal(requests[0].url.searchParams.get("retailers"), "Amazon");
  const selectedAccount = requests[0].url.searchParams.get("accountIds");
  assert.ok(selectedAccount);
  assert.equal(requests[0].headers["X-Export-Parts"], "1");
  requests.length = 0;
  downloads.length = 0;
  clickRetailer("Costco");
  await exportFiles();
  assert.deepEqual(downloads, ["stellar-amazon-accounts.csv", "stellar-accounts.txt", "stellar-costco-imap.txt"]);
  assert.equal(new Set(requests.map((request) => request.headers["X-Export-Action"])).size, 1);
  assert.ok(requests.every((request) => request.method === "POST" && request.headers["X-Export-Parts"] === "3" &&
    request.url.searchParams.get("accountIds") === selectedAccount && request.url.searchParams.get("retailers") === "Amazon,Costco"));

  elements.find((node) => node.props["aria-label"] === "Premium users with eligible linked IMAP only")
    .props.onChange({ target: { checked: true } });
  render();
  assert.equal(elements.some((node) => node.type === "button" && node.props.children === "Costco"), false);
  clickRetailer("Amazon");
  requests.length = 0;
  downloads.length = 0;
  const exportLabels = [
    "Export Hayha accounts as TXT", "Export Hayha profile as JSON",
    "Export Stellar accounts as TXT or Amazon CSV", "Export Stellar profile as JSON",
    "Export Valor accounts as TXT", "Export Valor IMAP as TXT", "Export Valor profile as JSON",
    "Export Shikari accounts as TXT", "Export Shikari IMAP as CSV", "Export Shikari profiles as CSV",
  ];
  for (const label of exportLabels) {
    elements.find((node) => node.props["aria-label"] === label).props.onClick();
    await new Promise(setImmediate);
    render();
  }
  elements.find((node) => node.type === "button" && node.props.children?.[1] === "Split for Shikari / Valor").props.onClick();
  await new Promise(setImmediate);
  render();
  assert.equal(requests.length, 11);
  assert.ok(requests.every((request) => request.url.searchParams.get("premiumOnly") === "true"));
  assert.ok(requests.every((request) => request.url.searchParams.get("retailers") === "Amazon"));
  assert.ok(requests.every((request) => !request.url.searchParams.has("accountIds")));
  assert.equal(requests.at(-1).url.pathname, "/api/admin/export/split");
});
