/**
 * Self-host sign-in: one owner account set up on first run, no outside login
 * service. Only active when OPEN_STAY_SELF_HOST=1.
 *
 * First start: no owner yet, so the server prints a one-time setup code to the
 * container logs. The person who controls the server opens /setup, enters the
 * code, and chooses the owner email and password. After that, /login signs the
 * owner in with the same session cookie the rest of the app already checks.
 *
 * The owner record (email + scrypt hash) lives in OPEN_STAY_DATA_DIR
 * (default /data), a Docker volume, so no schema change is needed.
 */
import type { Express, Request, Response } from "express";
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { COOKIE_NAME, SESSION_MAX_AGE_MS } from "@shared/const";
import * as db from "./db";
import { getSessionCookieOptions } from "./_core/cookies";
import { sdk } from "./_core/sdk";

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export const OWNER_OPEN_ID = "local:owner";
const MIN_PASSWORD = 12;

export function selfHostEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.OPEN_STAY_SELF_HOST === "1";
}

type OwnerRecord = { email: string; salt: string; hash: string; createdAt: string };

function dataDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.OPEN_STAY_DATA_DIR?.trim() || "/data";
}

function ownerPath(dir: string) {
  return join(dir, "owner.json");
}

export function readOwner(dir = dataDir()): OwnerRecord | null {
  const path = ownerPath(dir);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as OwnerRecord;
  } catch {
    return null;
  }
}

export async function hashPassword(password: string, salt = randomBytes(16)): Promise<{ salt: string; hash: string }> {
  const hash = await scrypt(password, salt, 64);
  return { salt: salt.toString("base64"), hash: hash.toString("base64") };
}

export async function passwordMatches(password: string, record: { salt: string; hash: string }): Promise<boolean> {
  const expected = Buffer.from(record.hash, "base64");
  const actual = await scrypt(password, Buffer.from(record.salt, "base64"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function validEmail(email: unknown): email is string {
  return typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** Five tries per minute per IP for setup and login. */
const attempts = new Map<string, number[]>();
function limited(key: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(key) ?? []).filter(t => now - t < 60_000);
  recent.push(now);
  attempts.set(key, recent);
  return recent.length > 5;
}

const esc = (v: string) =>
  v.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

function page(title: string, body: string, form: string) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Open Stay Pass</title></head>
<body style="margin:0;background:#0A1018;font-family:Arial,Helvetica,sans-serif;color:#0A1018">
<div style="max-width:420px;margin:48px auto;padding:0 16px">
<p style="color:#4DA6FF;font-size:11px;letter-spacing:4px;text-transform:uppercase">Open Stay Pass</p>
<div style="background:#F2F0E9;padding:28px">
<h1 style="margin:0;font-family:Georgia,serif;font-style:italic;font-weight:normal;font-size:28px">${esc(title)}</h1>
<p style="font-size:14px;line-height:21px">${body}</p>${form}
</div></div></body></html>`;
}

const input = (name: string, label: string, type = "text") =>
  `<label style="display:block;margin-top:12px;font-size:13px">${label}<input name="${name}" type="${type}" required style="display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:10px;border:1px solid #93A0AD;font-size:15px"></label>`;
const button = (label: string) =>
  `<button type="submit" style="margin-top:16px;background:#0A1018;color:#F2F0E9;border:0;padding:12px 20px;font-weight:bold;font-size:14px;cursor:pointer">${label}</button>`;

function send(res: Response, status: number, html: string) {
  res.status(status).set({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" }).send(html);
}

async function signIn(req: Request, res: Response, email: string) {
  await db.upsertUser({ openId: OWNER_OPEN_ID, name: email, email, loginMethod: "self-host", role: "admin", lastSignedIn: new Date() });
  const token = await sdk.createSessionToken(OWNER_OPEN_ID, { name: email, expiresInMs: SESSION_MAX_AGE_MS });
  res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(req), sameSite: "lax", maxAge: SESSION_MAX_AGE_MS });
  res.redirect(303, "/");
}

export function registerSelfHostAuthRoutes(app: Express, env: NodeJS.ProcessEnv = process.env) {
  if (!selfHostEnabled(env)) return;
  const dir = dataDir(env);
  mkdirSync(dir, { recursive: true });

  // One-time setup code, printed once per start while no owner exists.
  const setupCode = readOwner(dir) ? null : randomBytes(9).toString("base64url");
  if (setupCode) {
    console.log("\n[Open Stay Pass] First run. Open /setup on your domain and enter this code:");
    console.log(`[Open Stay Pass] Setup code: ${setupCode}\n`);
  }

  app.get("/setup", (_req, res) => {
    if (readOwner(dir)) return res.redirect(303, "/login");
    send(res, 200, page("Set up your account", "Enter the setup code from the server logs, then choose the owner email and password.",
      `<form method="post" action="/api/self-host/setup">${input("code", "Setup code")}${input("email", "Email", "email")}${input("password", `Password (${MIN_PASSWORD}+ characters)`, "password")}${button("Create owner")}</form>`));
  });

  app.post("/api/self-host/setup", async (req, res) => {
    if (readOwner(dir) || !setupCode) return res.redirect(303, "/login");
    if (limited(`setup:${req.ip}`)) return send(res, 429, page("Too many tries", "Wait a minute and try again.", ""));
    const { code, email, password } = req.body ?? {};
    if (typeof code !== "string" || !sameSecret(code.trim(), setupCode)) {
      return send(res, 400, page("Wrong setup code", "Check the code in the server logs and try again.", `<p><a href="/setup">Back</a></p>`));
    }
    if (!validEmail(email) || typeof password !== "string" || password.length < MIN_PASSWORD) {
      return send(res, 400, page("Check the form", `Use a valid email and a password of at least ${MIN_PASSWORD} characters.`, `<p><a href="/setup">Back</a></p>`));
    }
    const { salt, hash } = await hashPassword(password);
    const record: OwnerRecord = { email: email.toLowerCase(), salt, hash, createdAt: new Date().toISOString() };
    writeFileSync(ownerPath(dir), JSON.stringify(record), { mode: 0o600, flag: "wx" });
    await signIn(req, res, record.email);
  });

  app.get("/login", (_req, res) => {
    if (!readOwner(dir)) return res.redirect(303, "/setup");
    send(res, 200, page("Sign in", "Owner sign-in for this Open Stay Pass server.",
      `<form method="post" action="/api/self-host/login">${input("email", "Email", "email")}${input("password", "Password", "password")}${button("Sign in")}</form>`));
  });

  app.post("/api/self-host/login", async (req, res) => {
    const owner = readOwner(dir);
    if (!owner) return res.redirect(303, "/setup");
    if (limited(`login:${req.ip}`)) return send(res, 429, page("Too many tries", "Wait a minute and try again.", ""));
    const { email, password } = req.body ?? {};
    const ok =
      typeof email === "string" &&
      typeof password === "string" &&
      sameSecret(email.trim().toLowerCase(), owner.email) &&
      (await passwordMatches(password, owner));
    if (!ok) return send(res, 401, page("Sign in", "That email and password don't match.", `<p><a href="/login">Try again</a></p>`));
    await signIn(req, res, owner.email);
  });
}
