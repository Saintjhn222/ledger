const { createHash, randomBytes } = require("node:crypto");
const express = require("express");
const argon2 = require("argon2");
const cookieParser = require("cookie-parser");
const { rateLimit } = require("express-rate-limit");
const { ApiError, malformed } = require("./validation");

const hashOptions = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };
const publicUser = { id: true, email: true };
const denied = () => new ApiError(403, "FORBIDDEN", "Request denied.");
const unauthorized = () => new ApiError(401, "UNAUTHORIZED", "Authentication failed.");
const digest = (token) => createHash("sha256").update(token).digest("hex");
const localHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);

function settings({
  APP_ORIGIN = "http://127.0.0.1:3000",
  SESSION_COOKIE_NAME = "ledger_sid",
  SESSION_TTL_SECONDS = "28800",
  SESSION_COOKIE_SECURE = APP_ORIGIN === "http://127.0.0.1:3000" ? "false" : "true",
}) {
  const url = new URL(APP_ORIGIN);
  const secure = url.protocol === "https:";
  if (url.origin !== APP_ORIGIN || (!secure && (url.protocol !== "http:" || !localHosts.has(url.hostname))) ||
      SESSION_COOKIE_SECURE !== String(secure) || SESSION_TTL_SECONDS !== "28800" ||
      !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(SESSION_COOKIE_NAME)) {
    throw new Error("Invalid authentication configuration");
  }
  return {
    origin: url.origin, name: SESSION_COOKIE_NAME, ttl: Number(SESSION_TTL_SECONDS) * 1000,
    cookie: { httpOnly: true, sameSite: "lax", secure, path: "/" },
  };
}

function credentials(body) {
  if (!body || Object.keys(body).length !== 2 || typeof body.email !== "string" ||
      typeof body.password !== "string" || !body.password.isWellFormed()) malformed();
  const email = body.email.trim().toLowerCase();
  const length = [...body.password].length;
  if (length < 15 || length > 128 || email.length > 254 || email.startsWith(".") ||
      email.includes("..") || email.includes(".@") ||
      !/^[a-z0-9.!#$%&'*+/=?^_{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(email)) malformed();
  return { email, password: body.password };
}

function limiter() {
  return rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, legacyHeaders: false, standardHeaders: "draft-7",
    handler: (_req, _res, next) => next(new ApiError(429, "RATE_LIMITED", "Too many requests.")),
  });
}

// Use the persisted account kind, never a client-supplied kind, for ownership.
function requireCustomerAccount(account) {
  if (account?.kind !== "CUSTOMER") throw denied();
  return account;
}

function authRouter(prisma) {
  const router = express.Router();
  const { name, ttl, origin, cookie } = settings(process.env);
  const json = express.json({ limit: "16kb" });
  const cookies = cookieParser();
  let dummyHash;

  function guard(req, res, next) {
    res.set("Cache-Control", "no-store");
    if (!cookie.secure && (req.secure || !localHosts.has(req.hostname) ||
        !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip))) throw denied();
    if (req.method === "POST") {
      const supplied = req.get("Origin");
      if (req.get("X-Ledger-Request") !== "1" ||
          (supplied !== undefined && supplied !== origin)) throw denied();
      if ((req.get("Transfer-Encoding") || Number(req.get("Content-Length")) > 0) &&
          !req.is("application/json")) malformed();
    }
    next();
  }

  function tokenHash(req) {
    const token = req.cookies[name];
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw unauthorized();
    return digest(token);
  }

  router.post("/register", guard, limiter(), json, async (req, res) => {
    const { email, password } = credentials(req.body);
    const passwordHash = await argon2.hash(password, hashOptions);
    // Prisma create() supplies createdAt, which only the database may set.
    const [user] = await prisma.$queryRaw`
      INSERT INTO public.users (email, "passwordHash") VALUES (${email}, ${passwordHash})
      ON CONFLICT (email) DO NOTHING RETURNING id, email`;
    if (!user) throw new ApiError(409, "EMAIL_CONFLICT", "Email already registered.");
    res.status(201).json(user);
  });

  router.post("/login", guard, limiter(), json, async (req, res) => {
    const { email, password } = credentials(req.body);
    const user = await prisma.user.findUnique({
      where: { email }, select: { ...publicUser, passwordHash: true },
    });
    // Do the same expensive verification for an unknown email.
    dummyHash ??= argon2.hash(randomBytes(32), hashOptions);
    const fallback = await dummyHash;
    if (!await argon2.verify(user?.passwordHash ?? fallback, password) || !user) throw unauthorized();
    const token = randomBytes(32).toString("base64url");
    // Use the database clock for creation, authorization and revocation.
    await prisma.$executeRaw`
      INSERT INTO public.sessions ("userId", "tokenHash", "expiresAt")
      VALUES (${user.id}::uuid, ${digest(token)}, CURRENT_TIMESTAMP + ${ttl / 1000}::int * INTERVAL '1 second')`;
    res.cookie(name, token, { ...cookie, maxAge: ttl }).json({ id: user.id, email: user.email });
  });

  async function authenticate(req, res, next) {
    res.set("Cache-Control", "no-store");
    // A Prisma model lookup also selects sessions.id, outside the runtime grants.
    const [session] = await prisma.$queryRaw`
      SELECT "userId" FROM public.sessions
      WHERE "tokenHash" = ${tokenHash(req)} AND "revokedAt" IS NULL
        AND "expiresAt" > CURRENT_TIMESTAMP`;
    if (!session) throw unauthorized();
    req.userId = session.userId;
    next();
  }

  router.get("/me", guard, cookies, authenticate, async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.userId }, select: publicUser });
    if (!user) throw unauthorized();
    res.json(user);
  });

  router.post("/logout", guard, json, cookies, async (req, res) => {
    const count = await prisma.$executeRaw`
      UPDATE public.sessions SET "revokedAt" = CURRENT_TIMESTAMP
      WHERE "tokenHash" = ${tokenHash(req)} AND "revokedAt" IS NULL
        AND "expiresAt" > CURRENT_TIMESTAMP`;
    if (count !== 1) throw unauthorized();
    res.clearCookie(name, cookie).status(204).end();
  });
  return { router, protectedRoute: [cookies, authenticate, guard, json] };
}

module.exports = { authRouter, requireCustomerAccount };
