# Work tasks MCP server (for your OpenAI dot)

A small server that lets an OpenAI dot (or ChatGPT) read and change the tasks
in **tasks-work only**. It runs free on Cloudflare Workers and reuses the
app's `core/` code, so tasks it writes look exactly like the ones the app writes.

What the dot can do: list projects, list/search tasks (by project, label,
priority, due date), add, edit, move, complete and delete tasks, add projects
and sections, and clear completed tasks. Reminders are the dot's own feature:
ask it, for example, "every weekday at 9, tell me what's due today".

Every change is a Git commit in tasks-work, so anything can be undone.

## How it's protected

- The GitHub token lives only in Cloudflare, and it can only touch tasks-work.
- ChatGPT has to sign in with OAuth. The sign-in page asks for **your
  passphrase**; without it nobody gets in. Changing the passphrase signs
  every connection out.

## Setup (about 15 minutes, once)

You need a ChatGPT plan that has dots, and the ability to add a custom MCP
server in ChatGPT (see "ChatGPT plan" below).

**1. GitHub token for work only.** GitHub → Settings → Developer settings →
Personal access tokens → *Fine-grained tokens* → *Generate new token*.
Name `work-tasks-mcp`, Repository access → *Only select repositories* →
`tasks-work`, Permissions → Repository → **Contents: Read and write**.
Generate and copy it. (Don't reuse the app's token; that one also opens tasks-home.)

**2. Pick a passphrase.** At least 12 characters, e.g. four random words.
Keep it in your password manager.

**3. Cloudflare.** Sign up free at dash.cloudflare.com. Then:
1. *Workers & Pages* → *Create* → *Import a repository* (Connect GitHub if asked,
   and allow it to see `tasks-app`).
2. Pick `alexschimel/tasks-app`. Project name: `work-tasks-mcp`.
   Open *Advanced settings* → Root directory: `mcp`. Leave the deploy
   command as `npx wrangler deploy`. Click *Deploy*.
3. When it's done, open the Worker → *Settings* → *Variables and Secrets* → *Add*:
   - Type *Secret*, name `GITHUB_TOKEN`, value = the token from step 1.
   - Type *Secret*, name `PASSPHRASE`, value = your passphrase.
   Click *Deploy* to save.
4. Copy the Worker's address (looks like
   `https://work-tasks-mcp.<your-name>.workers.dev`) and open it in a
   browser. It should say "Work tasks MCP server is running".

**4. Add it to ChatGPT (web, not the phone app).**
1. chatgpt.com → *Plugins* in the sidebar → *Add* → *Create custom MCP server*.
2. Name `Work tasks`. Connection: the address from step 3 **plus `/mcp`**.
   Authentication: *OAuth*. Tick *I understand and want to continue*.
   *Create as a plugin*.
3. A page asks for your passphrase. Type it and press *Allow*.
4. In the ChatGPT phone app, open your dot's profile → *Customize* →
   *Plugins* and check *Work tasks* is listed and on.

Try: "What's on my work list today?" or "Add 'Send Acme the quote' to
Clients/Acme, p1, due Friday".

Pushes to `main` that touch this repo redeploy the Worker automatically.

## ChatGPT plan

OpenAI's help page says custom MCP servers with full (write) access are for
ChatGPT Business and Enterprise/Edu, and that Pro accounts get read/fetch only.
In a Business workspace only admins and owners can add a custom MCP server;
in Enterprise/Edu an admin can give you permission. If your work account is
managed by your company, you may need IT to add it.

## Settings

| Name | Where | Default |
| --- | --- | --- |
| `GITHUB_OWNER`, `GITHUB_REPO`, `GITHUB_BRANCH`, `GITHUB_ROOT` | `wrangler.toml` | `alexschimel`, `tasks-work`, `main`, repo root |
| `GITHUB_TOKEN` | Cloudflare secret | (required) |
| `PASSPHRASE` | Cloudflare secret | (required, 12+ characters) |

## Limits

- Cloudflare's free plan allows 50 GitHub calls per request; the server
  re-reads only files that changed, so this is fine for a few dozen projects.
- Task ids look like `Clients/Acme#0-1a2b3`. They are position plus a title
  hash, so if a task is renamed elsewhere the dot is asked to list again
  instead of editing the wrong task.

## Development

`npm test` (repo root) runs the full OAuth sign-in and every tool against a
fake GitHub. To try it in a real Worker runtime: put `GITHUB_TOKEN=...` and
`PASSPHRASE=...` in `mcp/.dev.vars`, then `npx wrangler dev` in `mcp/`.
