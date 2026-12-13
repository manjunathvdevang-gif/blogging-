# Northline

A blogging platform where people register, publish posts, and comment on each other’s writing.

## Features

- User registration, login, and session authentication
- Create, edit, and delete your own posts
- Comment on posts, and delete comments you wrote (post authors can remove comments on their posts)
- REST API with a SQLite database

## Run

```bash
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000).

The database file is created at `data/blog.db` the first time the server starts. Node.js 22 or newer is required (`node:sqlite`).

## API

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | | Create an account |
| POST | `/api/auth/login` | | Sign in |
| GET | `/api/auth/me` | yes | Current user |
| DELETE | `/api/auth/session` | yes | Sign out |
| GET | `/api/posts` | | List posts |
| GET | `/api/posts/:id` | | Post and comments |
| POST | `/api/posts` | yes | Create a post |
| PUT | `/api/posts/:id` | yes | Edit your post |
| DELETE | `/api/posts/:id` | yes | Delete your post |
| POST | `/api/posts/:id/comments` | yes | Add a comment |
| DELETE | `/api/comments/:id` | yes | Delete a comment |

Send the session token as `Authorization: Bearer <token>`.
