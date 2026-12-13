import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import express from "express";
import db from "./db.js";

const scryptAsync = promisify(scrypt);
const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

const app = express();
app.use(express.json({ limit: "200kb" }));
app.use(express.static(join(__dirname, "..", "public")));

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = await scryptAsync(password, salt, 64);
  return `${salt}:${derived.toString("hex")}`;
}

async function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const derived = await scryptAsync(password, salt, 64);
  const hashBuf = Buffer.from(hash, "hex");
  if (hashBuf.length !== derived.length) return false;
  return timingSafeEqual(hashBuf, derived);
}

function publicUser(row) {
  return { id: row.id, username: row.username, email: row.email };
}

function requireUser(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) throw httpError(401, "Sign in to continue.");
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.email
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > datetime('now')`
    )
    .get(token);
  if (!row) throw httpError(401, "Your session expired. Sign in again.");
  req.token = token;
  return row;
}

function optionalUser(req) {
  try {
    return requireUser(req);
  } catch (error) {
    if (error.status === 401) return null;
    throw error;
  }
}

function createSession(userId) {
  const token = randomBytes(32).toString("hex");
  db.prepare(
    `INSERT INTO sessions (token, user_id, expires_at)
     VALUES (?, ?, datetime('now', '+7 days'))`
  ).run(token, userId);
  return token;
}

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readCredentials(body, { requirePassword = true } = {}) {
  const username = String(body.username || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!USERNAME_RE.test(username)) {
    throw httpError(400, "Username must be 3–20 letters, numbers, or underscores.");
  }
  if (!EMAIL_RE.test(email)) {
    throw httpError(400, "Enter a valid email address.");
  }
  if (requirePassword && password.length < 8) {
    throw httpError(400, "Password must be at least 8 characters.");
  }
  if (password.length > 200) {
    throw httpError(400, "Password is too long.");
  }
  return { username, email, password };
}

function readPost(body) {
  const title = String(body.title || "").trim();
  const content = String(body.body || "").trim();
  if (title.length < 3 || title.length > 140) {
    throw httpError(400, "Title must be between 3 and 140 characters.");
  }
  if (content.length < 1 || content.length > 20000) {
    throw httpError(400, "Post body must be between 1 and 20,000 characters.");
  }
  return { title, body: content };
}

function readComment(body) {
  const content = String(body.body || "").trim();
  if (content.length < 1 || content.length > 2000) {
    throw httpError(400, "Comment must be between 1 and 2,000 characters.");
  }
  return content;
}

const postSelect = `
  SELECT p.id, p.title, p.body, p.created_at, p.updated_at,
         u.id AS author_id, u.username AS author,
         (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comment_count
  FROM posts p
  JOIN users u ON u.id = p.user_id
`;

app.post(
  "/api/auth/register",
  asyncHandler(async (req, res) => {
    const { username, email, password } = readCredentials(req.body || {});
    const taken = db
      .prepare("SELECT username, email FROM users WHERE username = ? COLLATE NOCASE OR email = ?")
      .get(username, email);
    if (taken) {
      const field = taken.email.toLowerCase() === email ? "email" : "username";
      throw httpError(409, `That ${field} is already registered.`);
    }
    const passwordHash = await hashPassword(password);
    const result = db
      .prepare("INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)")
      .run(username, email, passwordHash);
    const user = db.prepare("SELECT id, username, email FROM users WHERE id = ?").get(result.lastInsertRowid);
    const token = createSession(user.id);
    res.status(201).json({ token, user: publicUser(user) });
  })
);

app.post(
  "/api/auth/login",
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (!email || !password) throw httpError(400, "Email and password are required.");
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      throw httpError(401, "Email or password is incorrect.");
    }
    const token = createSession(user.id);
    res.json({ token, user: publicUser(user) });
  })
);

app.get(
  "/api/auth/me",
  asyncHandler(async (req, res) => {
    const user = requireUser(req);
    res.json({ user: publicUser(user) });
  })
);

app.delete(
  "/api/auth/session",
  asyncHandler(async (req, res) => {
    const user = optionalUser(req);
    if (user && req.token) {
      db.prepare("DELETE FROM sessions WHERE token = ?").run(req.token);
    }
    res.json({ ok: true });
  })
);

app.get(
  "/api/posts",
  asyncHandler(async (_req, res) => {
    const posts = db.prepare(`${postSelect} ORDER BY p.created_at DESC`).all();
    res.json({ posts });
  })
);

app.get(
  "/api/posts/:id",
  asyncHandler(async (req, res) => {
    const post = db.prepare(`${postSelect} WHERE p.id = ?`).get(req.params.id);
    if (!post) throw httpError(404, "Post not found.");
    const comments = db
      .prepare(
        `SELECT c.id, c.body, c.created_at, c.user_id AS author_id, u.username AS author
         FROM comments c
         JOIN users u ON u.id = c.user_id
         WHERE c.post_id = ?
         ORDER BY c.created_at ASC`
      )
      .all(post.id);
    res.json({ post, comments });
  })
);

app.post(
  "/api/posts",
  asyncHandler(async (req, res) => {
    const user = requireUser(req);
    const post = readPost(req.body || {});
    const result = db
      .prepare("INSERT INTO posts (user_id, title, body) VALUES (?, ?, ?)")
      .run(user.id, post.title, post.body);
    const created = db.prepare(`${postSelect} WHERE p.id = ?`).get(result.lastInsertRowid);
    res.status(201).json({ post: created });
  })
);

app.put(
  "/api/posts/:id",
  asyncHandler(async (req, res) => {
    const user = requireUser(req);
    const existing = db.prepare("SELECT * FROM posts WHERE id = ?").get(req.params.id);
    if (!existing) throw httpError(404, "Post not found.");
    if (existing.user_id !== user.id) throw httpError(403, "You can only edit your own posts.");
    const post = readPost(req.body || {});
    db.prepare(
      "UPDATE posts SET title = ?, body = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(post.title, post.body, existing.id);
    const updated = db.prepare(`${postSelect} WHERE p.id = ?`).get(existing.id);
    res.json({ post: updated });
  })
);

app.delete(
  "/api/posts/:id",
  asyncHandler(async (req, res) => {
    const user = requireUser(req);
    const existing = db.prepare("SELECT * FROM posts WHERE id = ?").get(req.params.id);
    if (!existing) throw httpError(404, "Post not found.");
    if (existing.user_id !== user.id) throw httpError(403, "You can only delete your own posts.");
    db.prepare("DELETE FROM posts WHERE id = ?").run(existing.id);
    res.json({ ok: true });
  })
);

app.post(
  "/api/posts/:id/comments",
  asyncHandler(async (req, res) => {
    const user = requireUser(req);
    const post = db.prepare("SELECT id FROM posts WHERE id = ?").get(req.params.id);
    if (!post) throw httpError(404, "Post not found.");
    const body = readComment(req.body || {});
    const result = db
      .prepare("INSERT INTO comments (post_id, user_id, body) VALUES (?, ?, ?)")
      .run(post.id, user.id, body);
    const comment = db
      .prepare(
        `SELECT c.id, c.body, c.created_at, c.user_id AS author_id, u.username AS author
         FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?`
      )
      .get(result.lastInsertRowid);
    res.status(201).json({ comment });
  })
);

app.delete(
  "/api/comments/:id",
  asyncHandler(async (req, res) => {
    const user = requireUser(req);
    const comment = db
      .prepare(
        `SELECT c.id, c.user_id, p.user_id AS post_author_id
         FROM comments c JOIN posts p ON p.id = c.post_id
         WHERE c.id = ?`
      )
      .get(req.params.id);
    if (!comment) throw httpError(404, "Comment not found.");
    if (comment.user_id !== user.id && comment.post_author_id !== user.id) {
      throw httpError(403, "You can only delete your own comments.");
    }
    db.prepare("DELETE FROM comments WHERE id = ?").run(comment.id);
    res.json({ ok: true });
  })
);

app.use((error, _req, res, _next) => {
  const status = error.status || 500;
  if (status >= 500) console.error(error);
  res.status(status).json({
    error: status >= 500 ? "Something went wrong. Try again." : error.message,
  });
});

app.listen(PORT, () => {
  console.log(`Northline running at http://localhost:${PORT}`);
});
