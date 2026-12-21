import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const modulePath = process.env.EVA_PLAYWRIGHT_TEST_MODULE;
const base = process.env.EVA_ACTIVATION_TEST_URL;
const identity = "00000000-0000-0000-0000-000000000011";
const company = "00000000-0000-0000-0000-000000000012";
const role = "00000000-0000-0000-0000-000000000013";
const employee = {
  id: identity, email: "empleado@example.test", email_confirmed_at: "2026-12-01T00:00:00Z",
  aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {},
};
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

test("Chrome aislado activa desde el enlace y reintenta sin volver a cambiar la clave", { skip: !modulePath || !base }, async () => {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const { chromium } = await import(pathToFileURL(modulePath));
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const calls = [];
  let active = false;
  let acceptAttempts = 0;
  const jwt = [encode({ alg: "HS256", typ: "JWT" }), encode({
    sub: identity, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600,
  }), "synthetic"].join(".");
  const session = { access_token: jwt, token_type: "bearer", refresh_token: "synthetic", expires_in: 3600, user: employee };
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === base) return route.continue();
      const reply = (json, status = 200) => route.fulfill({ status, json });
      if (url.pathname === "/auth/v1/verify") {
        calls.push("verify");
        const args = request.postDataJSON();
        return args.token_hash === "valid-fixture" && args.type === "invite"
          ? reply(session) : reply({ msg: "expired" }, 403);
      }
      if (url.pathname === "/auth/v1/user") {
        if (request.method() === "PUT") calls.push("password");
        return reply(employee);
      }
      if (url.pathname.endsWith("/my_company_invitations")) {
        return reply(active ? [] : [{ company_id: company, company_name: "Empresa aislada" }]);
      }
      if (url.pathname.endsWith("/accept_company_invitation")) {
        calls.push("activate");
        assert.deepEqual(request.postDataJSON(), { target_company: company });
        active = true;
        return ++acceptAttempts === 1 ? reply({ message: "network fixture" }, 503) : reply(null);
      }
      if (url.pathname.endsWith("/companies")) return reply(active ? [{ id: company, name: "Empresa aislada", netsuite_account: null }] : []);
      if (url.pathname.endsWith("/company_roles")) return reply([{ id: role, name: "Facturación", access_level: "employee" }]);
      if (url.pathname.endsWith("/company_members")) {
        return reply(url.searchParams.get("select")?.startsWith("company_id")
          ? [{ company_id: company, company_roles: { access_level: "employee" } }]
          : { user_id: identity, role_id: role, active: true, operational_roles: [], additional_role_ids: [], additional_locations: [] });
      }
      if (url.pathname.startsWith("/rest/v1/")) return reply([]);
      return route.abort();
    });
    const page = await context.newPage();
    await page.goto(base + "/employee/setup#token_hash=invalid-fixture&type=invite");
    await page.getByRole("alert").getByText(/enlace ya no es válido/).waitFor();
    assert.equal(await page.getByLabel("Confirmar contraseña").count(), 0);
    await page.goto(base + "/employee/setup?fixture=valid#token_hash=valid-fixture&type=invite");
    await page.getByLabel("Confirmar contraseña").waitFor();
    assert.equal(new URL(page.url()).hash, "");
    await page.getByLabel("Contraseña", { exact: true }).fill("contraseña de prueba 2026");
    await page.getByLabel("Confirmar contraseña").fill("contraseña de prueba 2026");
    await page.getByRole("button", { name: "Activar mi cuenta" }).click();
    await page.getByRole("alert").getByText(/No se pudo completar/).waitFor();
    await page.getByRole("button", { name: "Activar mi cuenta" }).click();
    await page.getByRole("status").getByText(/Tu cuenta está activa/).waitFor();
    await page.getByRole("link", { name: "Abrir mi panel" }).click();
    await page.waitForURL(base + "/business");
    await page.getByRole("button", { name: "Facturación", exact: true }).waitFor();
    assert.deepEqual(calls.filter((name) => name !== "verify"), ["password", "activate", "activate"]);
  } finally {
    await browser.close();
  }
});

test("Chrome aislado valida recuperación sin aceptar una sesión accidental", {skip:!modulePath||!base},async()=>{
  assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
  const {chromium}=await import(pathToFileURL(modulePath));
  const browser=await chromium.launch({channel:"chrome",headless:true});
  try{
    const page=await browser.newPage({viewport:{width:320,height:600},isMobile:true,serviceWorkers:"block"});
    page.setDefaultTimeout(15000);
    let writes=0;
    await page.route("**/*",r=>{
      const url=new URL(r.request().url());
      if(url.origin===base)return r.continue();
      if(url.pathname==="/auth/v1/user"){
        if(r.request().method()==="PUT")writes++;
        return r.fulfill({json:employee});
      }
      if(url.pathname==="/auth/v1/logout")return r.fulfill({status:204});
      return r.abort();
    });
    await page.goto(base+"/password#error=invalid");
    await page.getByText(/Enlace inválido/).waitFor();
    const jwt=[encode({alg:"HS256",typ:"JWT"}),encode({sub:identity,role:"authenticated",exp:Math.floor(Date.now()/1000)+3600}),encode("synthetic")].join(".");
    await page.goto(base+"/employee/setup#type=recovery&access_token="+jwt+"&refresh_token=synthetic");
    await page.locator("[name=password]").fill("synthetic-one");
    await page.locator("[name=confirmation]").fill("synthetic-two");
    await page.getByText("Guardar contraseña").click();
    await page.getByText("Las contraseñas no coinciden.").waitFor();
    assert.equal(writes,0);
    assert.equal(page.url(),base+"/password");
    await page.locator("[name=confirmation]").fill("synthetic-one");
    await page.getByText("Guardar contraseña").click();
    await page.getByText(/Contraseña actualizada/).waitFor();
    assert.equal(writes,1);
    await page.reload();
    await page.getByText(/Enlace inválido/).waitFor();
  }finally{await browser.close()}
});
