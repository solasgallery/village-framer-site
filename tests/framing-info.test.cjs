/* /api/framing-info route tests (warm-lead page, 2026-11-28). All fetch calls intercepted in a VM; no network access. */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const ts = require("typescript");
const tx = (p) =>
  ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", p), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
const code = tx("src/app/api/framing-info/route.ts");
const rlCode = tx("src/lib/rateLimit.ts");
const siteCode = tx("src/lib/site.ts");
const good = {
  name: "Test",
  email: "TEST@example.invalid",
  phone: "(254) 555-0101",
  details: { piece: "A jersey", size: "30 x 40", injected: "nope" },
  message: "Signed <b>",
  website: "",
};
let ip = 0;
async function run(body, options = {}) {
  const calls = [];
  const exports = {};
  const load = (src, name) => {
    const m = { exports: {} };
    vm.runInNewContext(src, { module: m, exports: m.exports, Map, Date, Headers, require: () => ({}) }, { filename: name });
    return m.exports;
  };
  const context = {
    exports,
    Buffer,
    AbortSignal,
    console: { error() {} },
    process: { env: { BREVO_API_KEY: "mock-only", VERCEL_ENV: "production", BREVO_LIST_ID: "999", ...options.env } },
    require(id) {
      if (id === "@/lib/rateLimit") return load(rlCode, "rateLimit.js");
      if (id === "@/lib/site") return load(siteCode, "site.js");
      assert.equal(id, "next/server");
      return { NextResponse: { json: (data, init) => Response.json(data, init) } };
    },
    fetch: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      const status = (options.statuses || [201, 201])[calls.length - 1] || 201;
      return { ok: status >= 200 && status < 300, status, text: async () => "" };
    },
  };
  vm.runInNewContext(code, context, { filename: "framing-info-route.js" });
  const request = new Request("http://localhost/api/framing-info", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `10.9.0.${++ip}` },
    body: JSON.stringify(body),
  });
  const response = await context.exports.POST(request);
  return { status: response.status, data: await response.json(), calls };
}

test("production: list 38 with tag, then every field to cherie@", async () => {
  const r = await run({ ...good, listId: 5 });
  assert.equal(r.status, 200);
  assert.equal(r.data.list, "added");
  assert.equal(r.calls[0].url, "https://api.brevo.com/v3/contacts");
  assert.deepEqual(r.calls[0].body.listIds, [38]);
  assert.equal(r.calls[0].body.attributes.SOURCE_PAGE, "framing / landing");
  assert.equal(r.calls[0].body.attributes.SMS, "+12545550101");
  assert.equal(r.calls[0].body.attributes.FIRSTNAME, "Test");
  assert.ok(!("LASTNAME" in r.calls[0].body.attributes));
  const mail = r.calls[1].body;
  assert.equal(r.calls[1].url, "https://api.brevo.com/v3/smtp/email");
  assert.deepEqual(mail.to.map((t) => t.email), ["cherie@solasgallery.com"]);
  assert.match(mail.subject, /^New framing inquiry: Test \(framing \/ landing\)$/);
  for (const s of ["First name", "Mobile", "(254) 555-0101", "test@example.invalid", "What are you framing?", "A jersey", "Roughly how big is it?", "30 x 40", "Anything you&#39;d like us to know?", "Signed &lt;b&gt;", "framing / landing", "saladovillageframer.com/framing-info", "added to Brevo list 38"])
    assert.ok(mail.htmlContent.includes(s), s);
  assert.ok(!mail.htmlContent.includes("nope"));
});

test("preview: no list add, [PREVIEW TEST] email to cherie@", async () => {
  const r = await run(good, { env: { VERCEL_ENV: "preview" } });
  assert.equal(r.status, 200);
  assert.equal(r.calls.length, 1);
  assert.match(r.calls[0].body.subject, /^\[PREVIEW TEST\] /);
  assert.equal(r.calls[0].body.to[0].email, "cherie@solasgallery.com");
});

test("list add fails: still 200, email says to add by hand", async () => {
  const r = await run(good, { statuses: [500, 201] });
  assert.equal(r.status, 200);
  assert.equal(r.data.list, "failed");
  assert.match(r.calls[1].body.htmlContent, /NOT saved to Brevo list 38/);
});

test("notification fails: 502", async () => {
  const r = await run(good, { statuses: [201, 500] });
  assert.equal(r.status, 502);
});

for (const [name, patch] of [
  ["first name", { name: "" }],
  ["mobile", { phone: "" }],
  ["email", { email: "" }],
]) {
  test(`required: ${name}`, async () => {
    const r = await run({ ...good, ...patch });
    assert.equal(r.status, 400);
    assert.equal(r.calls.length, 0);
  });
}

test("/framing-info form is method=post with the native-submit fallback", () => {
  const src = fs.readFileSync(path.join(__dirname, "../src/components/FramingInfoForm.tsx"), "utf8");
  const forms = src.match(/<form\b[^>]*>/g) || [];
  assert.equal(forms.length, 1);
  assert.match(forms[0], /method="post"/);
  assert.match(forms[0], /action="\/api\/form-fallback"/);
});
