const view = document.querySelector("#view");
const nav = document.querySelector("#nav");
const toastEl = document.querySelector("#toast");

const state = {
  user: null,
  ready: false,
};

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatDate(value) {
  const iso = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function initials(name) {
  return name.slice(0, 1).toUpperCase();
}

function hue(name) {
  let hash = 0;
  for (const char of name) hash = (hash * 33 + char.charCodeAt(0)) % 360;
  return hash;
}

function avatar(name) {
  return `<span class="avatar" style="background:hsl(${hue(name)} 46% 38%)">${escapeHtml(initials(name))}</span>`;
}

function excerpt(body) {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length > 180 ? `${flat.slice(0, 177)}…` : flat;
}

function prose(body) {
  return escapeHtml(body)
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${paragraph.replaceAll("\n", "<br>")}</p>`)
    .join("");
}

let toastTimer;
function toast(message) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 3200);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers["Content-Type"] = "application/json";
  const token = localStorage.getItem("token");
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(path, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    localStorage.removeItem("token");
    state.user = null;
    renderNav();
  }
  if (!response.ok) {
    const error = new Error(data.error || "Something went wrong.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function renderNav() {
  if (!state.user) {
    nav.innerHTML = `
      <a class="btn ghost" href="#/login">Sign in</a>
      <a class="btn" href="#/register">Create account</a>
    `;
    return;
  }
  nav.innerHTML = `
    <a class="btn" href="#/write">Write</a>
    <span class="nav-user">${avatar(state.user.username)} ${escapeHtml(state.user.username)}</span>
    <button class="btn ghost" id="logout" type="button">Sign out</button>
  `;
  nav.querySelector("#logout").addEventListener("click", async () => {
    await api("/api/auth/session", { method: "DELETE" }).catch(() => {});
    localStorage.removeItem("token");
    state.user = null;
    renderNav();
    location.hash = "#/";
    toast("Signed out.");
  });
}

function parseRoute() {
  const parts = (location.hash.replace(/^#/, "") || "/").split("/").filter(Boolean);
  if (parts.length === 0) return { name: "home" };
  if (parts[0] === "login") return { name: "login" };
  if (parts[0] === "register") return { name: "register" };
  if (parts[0] === "write") return { name: "write" };
  if (parts[0] === "posts" && parts[1] && parts[2] === "edit") return { name: "edit", id: parts[1] };
  if (parts[0] === "posts" && parts[1]) return { name: "post", id: parts[1] };
  return { name: "missing" };
}

function requireAuth(nextHash) {
  if (state.user) return true;
  location.hash = `#/login?next=${encodeURIComponent(nextHash)}`;
  return false;
}

async function render() {
  const route = parseRoute();
  if (route.name === "home") return renderHome();
  if (route.name === "login") return renderAuth("login");
  if (route.name === "register") return renderAuth("register");
  if (route.name === "write") return renderEditor();
  if (route.name === "edit") return renderEditor(route.id);
  if (route.name === "post") return renderPost(route.id);
  view.innerHTML = `<div class="empty"><strong>Page not found.</strong><p><a href="#/">Back to posts</a></p></div>`;
}

async function renderHome() {
  view.innerHTML = `
    <section class="hero">
      <p class="kicker">Blog platform</p>
      <h1>Write it. Then talk about it.</h1>
      <p class="lede">Northline is a small publishing desk: create an account, post a story, and keep the comments beside it.</p>
    </section>
    <p class="section-label">Latest posts</p>
    <div id="feed" class="post-list"><div class="empty">Loading posts…</div></div>
  `;
  try {
    const { posts } = await api("/api/posts");
    const feed = document.querySelector("#feed");
    if (!posts.length) {
      feed.innerHTML = `
        <div class="empty">
          <strong>No posts yet.</strong>
          <p>Be the first to publish something${state.user ? "" : ", after you create an account"}.</p>
          <p><a class="btn" href="${state.user ? "#/write" : "#/register"}">${state.user ? "Write a post" : "Create account"}</a></p>
        </div>`;
      return;
    }
    feed.innerHTML = posts
      .map(
        (post) => `
        <a class="post-card" href="#/posts/${post.id}">
          <div class="meta">
            <span>${formatDate(post.created_at)}</span>
            <span>${post.comment_count} ${post.comment_count === 1 ? "comment" : "comments"}</span>
          </div>
          <h2>${escapeHtml(post.title)}</h2>
          <p class="excerpt">${escapeHtml(excerpt(post.body))}</p>
          <div class="author-row">${avatar(post.author)} <span>${escapeHtml(post.author)}</span></div>
        </a>`
      )
      .join("");
  } catch (error) {
    document.querySelector("#feed").innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
  }
}

async function renderPost(id) {
  view.innerHTML = `<div class="empty">Loading post…</div>`;
  try {
    const { post, comments } = await api(`/api/posts/${id}`);
    const mine = state.user && state.user.id === post.author_id;
    const edited = post.updated_at !== post.created_at;
    view.innerHTML = `
      <article class="article">
        <div class="meta">
          <span>${formatDate(post.created_at)}</span>
          ${edited ? `<span class="edited">Edited ${formatDate(post.updated_at)}</span>` : ""}
        </div>
        <h1>${escapeHtml(post.title)}</h1>
        <div class="author-row">${avatar(post.author)} <span>${escapeHtml(post.author)}</span></div>
        <div class="prose" style="margin-top:22px">${prose(post.body)}</div>
        ${
          mine
            ? `<div class="actions">
                <a class="btn secondary" href="#/posts/${post.id}/edit">Edit</a>
                <button class="btn danger" id="delete-post" type="button">Delete</button>
              </div>`
            : ""
        }
      </article>
      <section class="comments">
        <h2>${comments.length} ${comments.length === 1 ? "comment" : "comments"}</h2>
        <div id="comment-list">
          ${
            comments.length
              ? comments.map((comment) => commentHtml(comment, post)).join("")
              : `<div class="empty">No comments yet. Start the thread.</div>`
          }
        </div>
        ${commentForm()}
      </section>
    `;
    if (mine) {
      document.querySelector("#delete-post").addEventListener("click", async () => {
        if (!confirm("Delete this post and its comments?")) return;
        await api(`/api/posts/${post.id}`, { method: "DELETE" });
        toast("Post deleted.");
        location.hash = "#/";
      });
    }
    bindComments(post.id);
  } catch (error) {
    view.innerHTML = `<div class="empty"><strong>${escapeHtml(error.message)}</strong><p><a href="#/">Back to posts</a></p></div>`;
  }
}

function commentHtml(comment, post) {
  const canDelete =
    state.user && (state.user.id === comment.author_id || state.user.id === post.author_id);
  return `
    <div class="comment" data-id="${comment.id}">
      ${avatar(comment.author)}
      <div>
        <div class="comment-head">
          <strong>${escapeHtml(comment.author)}</strong>
          <span class="meta">${formatDate(comment.created_at)}</span>
        </div>
        <p>${escapeHtml(comment.body)}</p>
        ${canDelete ? `<button class="btn ghost delete-comment" type="button">Delete</button>` : ""}
      </div>
    </div>`;
}

function commentForm() {
  if (!state.user) {
    return `<p class="switch">Sign in to join the conversation. <a href="#/login">Sign in</a></p>`;
  }
  return `
    <form class="composer" id="comment-form">
      <label for="comment-body">Add a comment</label>
      <textarea id="comment-body" name="body" maxlength="2000" required placeholder="What did you think?"></textarea>
      <div class="actions"><button class="btn" type="submit">Post comment</button></div>
    </form>`;
}

function bindComments(postId) {
  document.querySelectorAll(".delete-comment").forEach((button) => {
    button.addEventListener("click", async () => {
      const card = button.closest(".comment");
      await api(`/api/comments/${card.dataset.id}`, { method: "DELETE" });
      toast("Comment deleted.");
      renderPost(postId);
    });
  });
  const form = document.querySelector("#comment-form");
  if (!form) return;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = new FormData(form).get("body");
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      await api(`/api/posts/${postId}/comments`, {
        method: "POST",
        body: JSON.stringify({ body }),
      });
      toast("Comment posted.");
      renderPost(postId);
    } catch (error) {
      button.disabled = false;
      toast(error.message);
    }
  });
}

async function renderEditor(id) {
  if (!requireAuth(id ? `#/posts/${id}/edit` : "#/write")) return;
  let post = { title: "", body: "" };
  if (id) {
    view.innerHTML = `<div class="empty">Loading editor…</div>`;
    try {
      const data = await api(`/api/posts/${id}`);
      if (data.post.author_id !== state.user.id) {
        view.innerHTML = `<div class="empty"><strong>You can only edit your own posts.</strong></div>`;
        return;
      }
      post = data.post;
    } catch (error) {
      view.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
      return;
    }
  }
  view.innerHTML = `
    <section class="editor">
      <p class="kicker">${id ? "Edit" : "New post"}</p>
      <h1>${id ? "Revise the story" : "Start a new post"}</h1>
      <form id="post-form">
        <div id="form-error"></div>
        <label for="title">Title</label>
        <input id="title" name="title" maxlength="140" required value="${escapeHtml(post.title)}" />
        <label for="body">Body</label>
        <textarea id="body" name="body" maxlength="20000" required>${escapeHtml(post.body)}</textarea>
        <div class="actions">
          <button class="btn" type="submit">${id ? "Save changes" : "Publish"}</button>
          <a class="btn secondary" href="${id ? `#/posts/${id}` : "#/"}">Cancel</a>
        </div>
      </form>
    </section>
  `;
  document.querySelector("#post-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = {
      title: new FormData(form).get("title"),
      body: new FormData(form).get("body"),
    };
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const data = id
        ? await api(`/api/posts/${id}`, { method: "PUT", body: JSON.stringify(payload) })
        : await api("/api/posts", { method: "POST", body: JSON.stringify(payload) });
      toast(id ? "Post updated." : "Post published.");
      location.hash = `#/posts/${data.post.id}`;
    } catch (error) {
      button.disabled = false;
      document.querySelector("#form-error").innerHTML = `<p class="form-error">${escapeHtml(error.message)}</p>`;
    }
  });
}

function renderAuth(mode) {
  const login = mode === "login";
  const next = new URLSearchParams(location.hash.split("?")[1] || "").get("next") || "#/";
  view.innerHTML = `
    <div class="auth-wrap">
      <form class="auth-card" id="auth-form">
        <p class="kicker">${login ? "Welcome back" : "Join Northline"}</p>
        <h1>${login ? "Sign in" : "Create account"}</h1>
        <p class="sub">${login ? "Use the email you registered with." : "A username, an email, and a password is enough to start writing."}</p>
        <div id="form-error"></div>
        ${
          login
            ? ""
            : `<label for="username">Username</label>
               <input id="username" name="username" autocomplete="username" required minlength="3" maxlength="20" />`
        }
        <label for="email">Email</label>
        <input id="email" name="email" type="email" autocomplete="email" required />
        <label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="${login ? "current-password" : "new-password"}" required minlength="8" />
        <div class="actions"><button class="btn" type="submit">${login ? "Sign in" : "Create account"}</button></div>
        <p class="switch">${
          login
            ? `New here? <a href="#/register">Create an account</a>`
            : `Already writing? <a href="#/login">Sign in</a>`
        }</p>
      </form>
    </div>
  `;
  document.querySelector("#auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = Object.fromEntries(new FormData(form).entries());
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const data = await api(login ? "/api/auth/login" : "/api/auth/register", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      localStorage.setItem("token", data.token);
      state.user = data.user;
      renderNav();
      toast(login ? `Welcome back, ${data.user.username}.` : "Account created.");
      location.hash = next.startsWith("#/") ? next : "#/";
    } catch (error) {
      button.disabled = false;
      document.querySelector("#form-error").innerHTML = `<p class="form-error">${escapeHtml(error.message)}</p>`;
    }
  });
}

window.addEventListener("hashchange", render);

async function boot() {
  const token = localStorage.getItem("token");
  if (token) {
    try {
      const data = await api("/api/auth/me");
      state.user = data.user;
    } catch {
      localStorage.removeItem("token");
    }
  }
  state.ready = true;
  renderNav();
  if (!location.hash) location.hash = "#/";
  else render();
}

boot();
