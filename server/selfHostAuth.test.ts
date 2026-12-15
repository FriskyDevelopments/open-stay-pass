import { describe, expect, it } from "vitest";
import type express from "express";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  hashPassword,
  passwordMatches,
  registerSelfHostAuthRoutes,
  sameSecret,
  selfHostEnabled,
  validEmail,
} from "./selfHostAuth";

describe("self-host owner sign-in helpers", () => {
  it("only turns on with OPEN_STAY_SELF_HOST=1", () => {
    expect(selfHostEnabled({})).toBe(false);
    expect(selfHostEnabled({ OPEN_STAY_SELF_HOST: "1" })).toBe(true);
  });

  it("hashes and checks passwords with scrypt", async () => {
    const record = await hashPassword("correct horse battery");
    expect(await passwordMatches("correct horse battery", record)).toBe(true);
    expect(await passwordMatches("wrong horse battery", record)).toBe(false);
  });

  it("compares secrets and checks emails", () => {
    expect(sameSecret("abc", "abc")).toBe(true);
    expect(sameSecret("abc", "abd")).toBe(false);
    expect(sameSecret("abc", "abcd")).toBe(false);
    expect(validEmail("owner@example.com")).toBe(true);
    expect(validEmail("not an email")).toBe(false);
  });
});

type Handler = (req: unknown, res: unknown) => unknown;

function fakeApp() {
  const routes = new Map<string, Handler>();
  const app = {
    get: (path: string, h: Handler) => routes.set(`GET ${path}`, h),
    post: (path: string, h: Handler) => routes.set(`POST ${path}`, h),
  };
  return { app: app as unknown as express.Express, routes };
}

function fakeRes() {
  const out: { status?: number; redirect?: string; body?: string } = {};
  const res = {
    status(code: number) { out.status = code; return res; },
    set() { return res; },
    send(body: string) { out.body = body; out.status ??= 200; return res; },
    redirect(code: number, to: string) { out.status = code; out.redirect = to; return res; },
    cookie() { return res; },
  };
  return { res, out };
}

describe("self-host routes", () => {
  it("are absent unless self-host is on", () => {
    const { app, routes } = fakeApp();
    registerSelfHostAuthRoutes(app, {});
    expect(routes.size).toBe(0);
  });

  it("refuse a wrong setup code and create no owner", async () => {
    const dir = mkdtempSync(join(tmpdir(), "osp-"));
    const { app, routes } = fakeApp();
    registerSelfHostAuthRoutes(app, { OPEN_STAY_SELF_HOST: "1", OPEN_STAY_DATA_DIR: dir });
    const setupPage = fakeRes();
    await routes.get("GET /setup")?.({}, setupPage.res);
    expect(setupPage.out.status).toBe(200);
    const attempt = fakeRes();
    await routes.get("POST /api/self-host/setup")?.(
      { ip: "1.2.3.4", body: { code: "nope", email: "o@example.com", password: "long-enough-password" } },
      attempt.res,
    );
    expect(attempt.out.status).toBe(400);
    expect(existsSync(join(dir, "owner.json"))).toBe(false);
    const login = fakeRes();
    await routes.get("GET /login")?.({}, login.res);
    expect(login.out.redirect).toBe("/setup");
  });
});
