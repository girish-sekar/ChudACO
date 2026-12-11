const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");
const { NextRequest, NextResponse } = require("next/server");

function loadHelper(file) {
  const source = fs.readFileSync(path.resolve(__dirname, file), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports });
  return exports;
}

function setup(route = "shikari") {
  const state = { auth: { discordId: "admin" }, query: null, decryptFails: false, sheetFails: false, sheetCalls: 0 };
  const login = (retailer, enabled = true) => ({
    retailer, enabled, loginEmail: `${retailer.toLowerCase()}@retailer.test`,
    encryptedLoginPassword: "retail-secret:tag", loginPasswordIv: "iv",
  });
  const account = {
    id: "account-1", botProfileName: 'testuser - "Primary", card',
    shippingName: "Test User", shippingPhone: "0123456789",
    shippingAddr: "123 Test St\nUnit 2", shippingCity: "Boston", shippingState: "Massachusetts", shippingZip: "02108",
    billingSameAsShipping: true, billingName: "Other Name", billingAddr: "Other Street",
    billingCity: "Other City", billingState: "California", billingZip: "90210",
    cardOnFile: { last4: "1111", expMonth: 7, expYear: 2030 }, retailerCards: [], retailerProfiles: [],
    retailer: "Target", loginEmail: "legacy@retailer.test",
    encryptedLoginPassword: "legacy-secret:tag", loginPasswordIv: "iv",
    email: "mailbox@example.test", imapHost: "imap.example.test", imapPort: 993,
    encryptedPassword: 'mail,"secret:tag', encryptionIv: "iv",
    retailerLogins: [login("Target"), login("Costco"), login("Target", false)],
  };
  state.accounts = [account, { ...account }, { ...account, retailerLogins: [login("Target", false)] }];
  const sheetRow = Array(29).fill("");
  Object.assign(sheetRow, { 5: "4111111111111111", 6: "07", 7: "30", 8: "0335", 28: JSON.stringify({ acoAccountId: "account-1", retailer: "Target" }) });
  state.sheetRows = [sheetRow];
  const dependencies = {
    "@chudaco/db": {
      prisma: { acoAccount: { findMany: async (query) => { state.query = query; return state.accounts; } } },
      getImapEncryptionKeyFromEnv: () => "key",
      decrypt: (ciphertext) => { if (state.decryptFails) throw new Error("bad key"); return ciphertext; },
    },
    "next/server": { NextRequest, NextResponse },
    googleapis: { google: {
      auth: { GoogleAuth: class {} },
      sheets: () => ({ spreadsheets: { values: { get: async () => {
        state.sheetCalls += 1;
        if (state.sheetFails) throw new Error("Sheets unavailable");
        return { data: { values: state.sheetRows } };
      } } } }),
    } },
    "@/lib/payment-info": { getGoogleSheetsConfig: () => ({ spreadsheetId: "sheet", sheetName: "cards", keyPath: "key" }) },
    "@/lib/sheet-card": loadHelper("sheet-card.ts"),
    "@/lib/export-email": loadHelper("export-email.ts"),
    "@/lib/stellar-export": loadHelper("stellar-export.ts"),
    "@/lib/target-raffle": loadHelper("target-raffle.ts"),
    "@/lib/retailer-login": { retailerLoginSelect: {} },
    "@/lib/account-pulls": { finishPullExport: async (_request, _admin, _type, included, response) => {
      state.included = included;
      state.exportMethod = _request.method;
      return response;
    } },
    "@/lib/aco-library": { withRetailerProfile: (account, retailer) => ({
      ...account,
      ...account.retailerProfiles.find((entry) => entry.retailer.toLowerCase() === retailer.toLowerCase())?.profile,
    }) },
    zod: require("zod"),
    "@/lib/api-auth": { getAuthenticatedContext: async () => state.auth, getAdminDiscordIds: () => new Set(["admin"]) },
    "@/lib/admin-export": { accountIdFilter: (request) => {
      const ids = request.nextUrl.searchParams.get("accountIds");
      return ids ? { id: { in: ids.split(",") } } : {};
    } },
  };
  const source = fs.readFileSync(path.resolve(__dirname, route === "target-raffle"
    ? "../app/api/admin/target-raffle/route.ts" : `../app/api/admin/export/${route}/route.ts`), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports, crypto: require("node:crypto"), require: (name) => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  } });
  return { state, get: (query = "") => exports.GET(new NextRequest(`http://localhost/api/admin/export/${route}${query}`)),
    post: (query = "", body) => exports.POST(new NextRequest(`http://localhost/api/admin/export/${route}${query}`, {
      method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    })) };
}

test("raffle profiles use a distinct supplied email per selected account without changing source data", async () => {
  const { state, post } = setup();
  const first = { ...state.accounts[0], targetRaffleEnabled: true };
  const second = { ...first, id: "account-2", botProfileName: "Second profile" };
  state.accounts = [first, second];
  const secondCard = [...state.sheetRows[0]];
  secondCard[28] = JSON.stringify({ acoAccountId: "account-2", retailer: "Target" });
  state.sheetRows.push(secondCard);
  first.retailerProfiles = [{ retailer: "Target", profile: {
    shippingName: "Raffle Winner", shippingAddr: "456 Winner St", shippingCity: "Seattle", shippingState: "WA", shippingZip: "98101",
    billingSameAsShipping: false, billingName: "Billing Person", billingAddr: "789 Billing St",
    billingCity: "Portland", billingState: "OR", billingZip: "97201",
  } }];
  const response = await post("?mode=profiles&raffle=true&retailers=Costco", { profiles: [
    { accountId: first.id, email: "winner-one@target.test" },
    { accountId: second.id, email: "winner-two@target.test" },
  ] });
  assert.equal(response.status, 200);
  const csv = await response.text();
  assert.match(csv, /Raffle,Winner,winner-one@target.test/);
  assert.match(csv, /Test,User,winner-two@target.test/);
  assert.match(csv, /4111111111111111,07,2030,0335,456 Winner St,,Seattle,WA,98101,US,Billing,Person,789 Billing St,,Portland,OR,97201,US/);
  assert.doesNotMatch(csv, /costco@|target@retailer/);
  assert.match(response.headers.get("content-disposition"), /shikari-target-raffle-profiles.csv/);
  assert.equal(state.query.where.id.in.join(","), "account-1,account-2");
  assert.equal(state.query.where.AND[0].targetRaffleEnabled, true);
  assert.equal(state.query.where.AND[0].OR[0].retailerLogins.some.enabled, true);
  assert.equal(state.query.where.OR[0].retailer.equals, "Target");
  assert.ok(state.included.every((entry) => entry.retailer === "Target"));
  assert.equal(first.retailerLogins[0].loginEmail, "target@retailer.test");
  assert.equal(first.email, "mailbox@example.test");
});

test("raffle exports reject invalid, duplicate, empty, missing, or revoked selections before loading cards", async () => {
  const { state, get, post } = setup();
  const query = "?mode=profiles&raffle=true";
  assert.equal((await get(query)).status, 400);
  assert.equal((await post("?raffle=true", { profiles: [] })).status, 400);
  for (const body of [undefined, {}, { profiles: [] }, { profiles: [{ accountId: "account-1", email: "invalid" }] },
    { profiles: [{ accountId: "account-1", email: "one@test.com" }, { accountId: "account-1", email: "two@test.com" }] }]) {
    assert.equal((await post(query, body)).status, 400);
  }
  const body = { profiles: [{ accountId: "account-1", email: "winner@target.test" }] };
  state.accounts = [{ ...state.accounts[0], targetRaffleEnabled: false }];
  assert.equal((await post(query, body)).status, 400);
  state.accounts = [];
  assert.equal((await post(query, body)).status, 400);
  assert.equal(state.sheetCalls, 0);
  assert.equal(state.included, undefined);
});

test("raffle exports fail rather than downloading a partial file when a selected card is incomplete", async () => {
  const { state, post } = setup();
  const valid = { ...state.accounts[0], targetRaffleEnabled: true };
  state.accounts = [valid, { ...valid, id: "missing-card", botProfileName: "Missing card", cardOnFile: null }];
  const response = await post("?mode=profiles&raffle=true", {
    profiles: [{ accountId: "account-1", email: "winner@target.test" }, { accountId: "missing-card", email: "second@target.test" }],
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /CVV/);
  assert.equal(state.included, undefined);
});

test("raffle profile listing is admin-only and queries only opted-in enabled Target accounts", async () => {
  const { state, get } = setup("target-raffle");
  state.auth = null;
  assert.equal((await get()).status, 401);
  state.auth = { discordId: "not-admin" };
  assert.equal((await get()).status, 403);
  assert.equal(state.query, null);
  state.auth = { discordId: "admin" };
  const response = await get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(state.query.where.targetRaffleEnabled, true);
  const [modern, legacy] = state.query.where.OR;
  assert.equal(modern.retailerLogins.some.retailer.equals, "Target");
  assert.equal(modern.retailerLogins.some.enabled, true);
  assert.equal(legacy.retailer.equals, "Target");
  assert.equal(Object.keys(legacy.retailerLogins.none).length, 0);
  assert.equal(state.query.select.user.select.username, true);
  assert.equal(state.query.select.encryptedPassword, undefined);
  assert.equal(state.query.select.cardOnFile, undefined);
});

test("accounts default to Target, deduplicate enabled logins, and apply account selection", async () => {
  const { state, get } = setup();
  const response = await get("?accountIds=selected");
  assert.equal(await response.text(), "target@retailer.test:retail-secret");
  assert.equal(state.query.where.id.in[0], "selected");
  assert.equal(state.query.where.OR[0].retailer.equals, "Target");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(response.headers.get("content-disposition"), /shikari-accounts.txt/);
  assert.equal(state.sheetCalls, 0);
  assert.equal(state.included.length, 2);
});

test("IMAP uses the required header, mailbox credentials, CSV escaping, and one row per shared mailbox", async () => {
  const { get } = setup();
  const response = await get("?mode=imap");
  assert.equal(await response.text(), 'imap_server,port,username,password\r\nimap.example.test,993,mailbox@example.test,"mail,""secret"');
  assert.match(response.headers.get("content-type"), /text\/csv/);
  assert.match(response.headers.get("content-disposition"), /shikari-imap.csv/);
});

test("retailer selection is case insensitive and supports legacy accounts", async () => {
  const { state, get } = setup();
  assert.equal(await (await get("?retailers=costco")).text(), "costco@retailer.test:retail-secret");
  state.accounts = [{ ...state.accounts[0], retailerLogins: [] }];
  assert.equal(await (await get()).text(), "legacy@retailer.test:legacy-secret");
});

test("disabled logins and incomplete credentials are excluded", async () => {
  const { state, get } = setup();
  state.accounts = [state.accounts[2], { ...state.accounts[0], encryptedPassword: null, retailerLogins: [] , loginEmail: null }];
  assert.equal(await (await get()).text(), "");
  assert.equal(await (await get("?mode=imap")).text(), "imap_server,port,username,password");
  assert.equal(state.included.length, 0);
});

test("unauthenticated and non-admin requests never query credentials", async () => {
  const { state, get } = setup();
  state.auth = null;
  assert.equal((await get()).status, 401);
  state.auth = { discordId: "not-admin" };
  assert.equal((await get()).status, 403);
  assert.equal(state.query, null);
});

test("invalid queries, unrepresentable TXT credentials, and decryption failures return errors", async () => {
  const { state, get } = setup();
  assert.equal((await get("?mode=other")).status, 400);
  assert.equal((await get("?retailers=,,")).status, 400);
  state.accounts[0].retailerLogins[0].loginEmail = "invalid\nusername";
  assert.equal((await get()).status, 400);
  state.decryptFails = true;
  assert.equal((await get()).status, 500);
});

const profileHeader = "profile_name,first_name,last_name,email,phone_num,cc_number,cc_exp_month,cc_exp_year,cc_cvv,shipping_street,shipping_street_2,shipping_city,shipping_state,shipping_zip_code,shipping_country,billing_first_name,billing_last_name,billing_street,billing_street_2,billing_city,billing_state,billing_zip_code,billing_country";

test("profiles match the sample columns, escape CSV, preserve leading zeros, and use shipping for same billing", async () => {
  const { state, get } = setup();
  const response = await get("?mode=profiles&accountIds=account-1");
  assert.equal(response.status, 200);
  assert.equal(await response.text(), profileHeader + '\r\n"testuser - ""Primary"", card",Test,User,target@retailer.test,0123456789,4111111111111111,07,2030,0335,123 Test St,Unit 2,Boston,MA,02108,US,Test,User,123 Test St,Unit 2,Boston,MA,02108,US');
  assert.equal(state.query.where.id.in[0], "account-1");
  assert.match(response.headers.get("content-disposition"), /shikari-profiles.csv/);
  assert.match(response.headers.get("content-type"), /text\/csv/);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("profiles select retailer-scoped cards and linked profiles for each enabled selected retailer", async () => {
  const { state, get } = setup();
  const account = state.accounts[0];
  account.retailerCards = [{ retailer: "Costco", last4: "4444", expMonth: 9, expYear: 2029 }];
  account.retailerProfiles = [{ retailer: "Costco", profile: {
    shippingName: "Retailer Person", shippingAddr: "456 Retailer St", shippingCity: "Seattle", shippingState: "Washington", shippingZip: "98101",
    billingSameAsShipping: false, billingName: "Billing Person", billingAddr: "789 Billing St\nSuite 3", billingCity: "Portland", billingState: "Oregon", billingZip: "97201",
  } }];
  const row = [...state.sheetRows[0]];
  Object.assign(row, { 5: "5555555555554444", 6: "09", 7: "2029", 8: "012", 28: JSON.stringify({ acoAccountId: "account-1", retailer: "Costco" }) });
  state.sheetRows.unshift(row);
  state.accounts = [account];
  const response = await get("?mode=profiles&retailers=target,costco");
  assert.equal(response.status, 200);
  const lines = (await response.text()).split("\r\n");
  assert.equal(lines.length, 3);
  assert.match(lines[1], /target@retailer.test,0123456789,4111111111111111,07,2030,0335/);
  assert.match(lines[2], /Retailer,Person,costco@retailer.test,0123456789,5555555555554444,09,2029,012,456 Retailer St,,Seattle,WA,98101,US,Billing,Person,789 Billing St,Suite 3,Portland,OR,97201,US$/);
});

test("profiles exclude disabled logins, support legacy accounts, and reject missing full card details", async () => {
  const { state, get } = setup();
  state.accounts = [state.accounts[2]];
  assert.equal(await (await get("?mode=profiles")).text(), profileHeader);
  state.accounts = [{ ...state.accounts[0], retailerLogins: [] }];
  assert.match(await (await get("?mode=profiles")).text(), /legacy@retailer.test/);
  state.sheetRows = [];
  const missingResponse = await get("?mode=profiles");
  assert.equal(missingResponse.status, 400);
  const missingPayload = await missingResponse.json();
  assert.match(missingPayload.error, /Target.*card number, CVV/);
  assert.match(missingPayload.error, /No matching payment-sheet row/);
  state.sheetFails = true;
  assert.equal((await get("?mode=profiles")).status, 500);
});

test("profile card formatting tolerates whitespace and reports invalid fields without revealing card data", async () => {
  const { state, get } = setup();
  Object.assign(state.sheetRows[0], { 6: " 07 ", 7: " 30 ", 8: " 0335 " });
  assert.equal((await get("?mode=profiles")).status, 200);
  state.sheetRows[0][8] = "35";
  const response = await get("?mode=profiles");
  assert.equal(response.status, 400);
  const { error } = await response.json();
  assert.match(error, /Target.*invalid CVV/);
  assert.ok(!error.includes(state.sheetRows[0][5]));
});

test("an incomplete profile does not block valid profiles and returns a visible skip warning", async () => {
  const { state, get } = setup();
  const validAccount = state.accounts[0];
  state.accounts = [{ ...validAccount, id: "missing-card", botProfileName: "testuser - Missing", cardOnFile: null }, validAccount];
  const response = await get("?mode=profiles");
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.equal(text.split("\r\n").length, 2);
  assert.ok(!text.includes("testuser - Missing"));
  assert.equal(response.headers.get("X-Export-Skipped-Count"), "1");
  const warning = decodeURIComponent(response.headers.get("X-Export-Warning"));
  assert.match(warning, /Skipped 1 incomplete profile/);
  assert.match(warning, /testuser - Missing/);
  assert.ok(!warning.includes(state.sheetRows[0][5]));
  assert.equal(state.included.length, 1);
  assert.equal(state.included[0].id, "account-1");
});

test("account TXT pulls exclude skipped and disabled rows and retain shared IMAP ownership", async () => {
  const { state, post } = setup("accounts-txt");
  const account = state.accounts[0];
  state.accounts = [account, { ...account, id: "account-2" }, { ...account, id: "skipped", encryptedPassword: null }];
  await post("?category=valor&retailers=Target&mode=imap");
  assert.equal(state.included.length, 2);
  assert.equal(state.included[0].id, "account-1");
  assert.equal(state.included[1].id, "account-2");
  assert.equal(state.exportMethod, "POST");
  state.accounts = [state.accounts[0], { ...state.accounts[0], id: "disabled", retailerLogins: state.accounts[0].retailerLogins.map((entry) => ({ ...entry, enabled: false })) }];
  await post("?category=hayha&retailers=Target");
  assert.equal(state.included.length, 1);
});

test("JSON exports record only the selected retailer and accepted accounts", async () => {
  for (const route of ["target-json", "pokemon-center-json", "valor-json"]) {
    const { state, post } = setup(route);
    const retailer = route === "pokemon-center-json" ? "Costco" : "Target";
    state.accounts = [state.accounts[0], state.accounts[2]];
    for (const account of state.accounts) account.retailerCards = [{ ...account.cardOnFile, retailer }];
    state.sheetRows[0][28] = JSON.stringify({ acoAccountId: "account-1", retailer });
    const response = await post(`?retailers=${retailer}`);
    assert.equal(response.status, 200, route);
    assert.equal(state.included.length, 1, route);
    assert.ok(state.included.every((entry) => entry.retailer === retailer), route);
  }
});

test("Hayha profiles export filtered Menards accounts with their retailer-specific details", async () => {
  const { state, post } = setup("target-json");
  const account = state.accounts[0];
  const menards = { retailer: "Menards", loginEmail: "menards@retailer.test", enabled: true };
  account.retailerLogins = [account.retailerLogins[0], menards];
  account.retailerProfiles = [{ retailer: "Menards", profile: { shippingName: "Menards Customer" } }];
  account.retailerCards = [{ ...account.cardOnFile, retailer: "Menards" }];
  state.accounts = [account, { ...account, id: "disabled", retailerLogins: [{ ...menards, enabled: false }] }];
  state.sheetRows[0][28] = JSON.stringify({ acoAccountId: account.id, retailer: "Menards" });

  const response = await post("?retailers=menards&accountIds=account-1");
  const profiles = await response.json();
  assert.equal(response.status, 200);
  assert.equal(state.query.where.id.in.join(","), "account-1");
  assert.equal(state.query.where.OR[0].retailer.equals, "menards");
  assert.equal(state.query.where.OR[1].retailerLogins.some.retailer.equals, "menards");
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].shipping.firstName, "Menards");
  assert.equal(profiles[0].shipping.email, "menards@retailer.test");
  assert.equal(profiles[0].cardInfo.cardNumber, "4111111111111111");
  assert.equal(state.included.length, 1);
  assert.equal(state.included[0].id, "account-1");
  assert.equal(state.included[0].retailer, "menards");
});

test("Hayha profiles include Menards by default while retaining other retailer filters", async () => {
  const { state, post } = setup("target-json");
  const account = state.accounts[0];
  account.retailerLogins = [{ retailer: "Menards", loginEmail: "menards@retailer.test", enabled: true }];
  state.accounts = [account];
  const response = await post();
  assert.equal((await response.json()).length, 1);
  assert.deepEqual(Array.from(state.query.where.OR.slice(0, 3), (entry) => entry.retailer.equals), ["Target", "Bandai", "Menards"]);
  assert.equal(state.included[0].retailer, "Menards");

  const unrelated = await post("?retailers=Costco");
  assert.deepEqual(await unrelated.json(), []);
});

test("Hayha profiles export US Mint with its retailer-specific details", async () => {
  const { state, post } = setup("target-json");
  const account = state.accounts[0];
  const login = { retailer: "US Mint", loginEmail: "mint@retailer.test", enabled: true };
  account.retailerLogins = [account.retailerLogins[0], login];
  account.retailerProfiles = [{ retailer: "US Mint", profile: { shippingName: "Mint Customer" } }];
  account.retailerCards = [{ ...account.cardOnFile, retailer: "US Mint" }];
  state.accounts = [account, { ...account, id: "disabled", retailerLogins: [{ ...login, enabled: false }] }];
  state.sheetRows[0][28] = JSON.stringify({ acoAccountId: account.id, retailer: "US Mint" });

  const response = await post("?retailers=us%20mint&accountIds=account-1");
  const profiles = await response.json();
  assert.equal(response.status, 200);
  assert.equal(state.query.where.id.in.join(","), "account-1");
  assert.equal(state.query.where.OR[0].retailer.equals, "us mint");
  assert.equal(state.query.where.OR[1].retailerLogins.some.retailer.equals, "us mint");
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].shipping.firstName, "Mint");
  assert.equal(profiles[0].shipping.email, "mint@retailer.test");
  assert.equal(profiles[0].cardInfo.cardNumber, "4111111111111111");
  assert.equal(state.included.length, 1);
  assert.equal(state.included[0].id, "account-1");
  assert.equal(state.included[0].retailer, "us mint");
});

test("Hayha profiles include US Mint when no retailer filter is selected", async () => {
  const { state, post } = setup("target-json");
  const account = state.accounts[0];
  account.retailerLogins = [{ retailer: "US Mint", loginEmail: "mint@retailer.test", enabled: true }];
  state.accounts = [account];

  const response = await post();
  assert.equal((await response.json()).length, 1);
  assert.ok(state.query.where.OR.some((entry) => entry.retailer?.equals === "US Mint"));
  assert.equal(state.included[0].retailer, "US Mint");
});

test("failed Pokemon Center profile exports never record a pull", async () => {
  const { state, post } = setup("pokemon-center-json");
  state.sheetRows = [];
  const response = await post("?retailers=Costco");
  assert.equal(response.status, 409);
  assert.equal(state.included, undefined);
});