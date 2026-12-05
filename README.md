# Tasks

A small, installable to-do app (works on iPhone and desktop) that stores
everything as plain Markdown files in your own GitHub repository. No server,
no subscription.

- Nested projects, sections, P1–P4 priorities (colour the checkbox), labels,
  dates, and a Markdown description per task.
- Inbox, Today, Upcoming, All tasks, Do ASAP, Priority 1 and Waiting views.
  **Other filters** (click to open) holds Priority 2-4, Do soon, Do sometimes
  and No urgency; **Labels** holds one view per label. A task added from a
  filter view gets that filter.
- Separate **spaces** (e.g. Home and Work), each pointing at its own repository
  or folder. Switch at the top of the sidebar.
- Quick add understands `p1`–`p4`, `u1`–`u5`, `@label`, `#Project`, `today`,
  `tomorrow`, weekday names, `next week` and `2026-12-24`.
- Works offline for reading (last synced copy); changes need a connection.

## How your data is stored

```
home/                     <- one space (a folder, or a whole repo)
  Inbox/tasks.md
  Personal/tasks.md       <- project "Personal"
  Personal/Home/tasks.md  <- sub-project "Personal / Home"
```

A `tasks.md` file:

```markdown
# Personal

Optional project description.

- [ ] Renew passport !p1 !u2 @admin due:2026-12-01
  The description is indented under the task.
  It can hold any Markdown.
  - [ ] A subtask
    - [ ] Subtasks can nest
- [x] Something already done

## Someday

Optional section description.

- [ ] Learn to make sourdough
```

- A task is a top-level `- [ ]` (open) or `- [x]` (done) line.
- `!p1`–`!p3` set priority (no tag means P4), `@word` is a label,
  `due:YYYY-MM-DD` is a date.
- `!u1`–`!u4` set urgency: 1 Do ASAP, 2 Do soon, 3 Do sometimes, 4 Waiting
  (waiting on someone or something; nothing to do yet). No tag (or `!u5`)
  means no urgency. Older labels `@do_ASAP`, `@do_soon`, `@do_sometimes`
  and `@waiting` are read as urgency and rewritten as `!u` tags the next
  time that file is saved.
- A task has at most one priority, one urgency and one of each label. If a
  line repeats one (say `!u1 !u1`, or `!p2 !p1`), the highest is kept and
  the line is written back cleanly the next time that file is saved.
- `created:YYYY-MM-DD` and `modified:YYYY-MM-DD` are added automatically
  when a task is added or changed (completing, editing, moving to another
  section or project; not reordering). Tasks from before this feature have
  no `created:` date until one is set by hand. Shown read-only in the task
  view.
- Indented lines under a task are its description, except indented
  `- [ ]` / `- [x]` lines, which are subtasks (two more spaces per level,
  after the description). A description line that would look like a
  subtask is saved with a leading `\`.
- `## Heading` starts a section. Other lines are left alone.
- Text under `# Title` (before the first task or section) is the project
  description; text under `## Heading` (before its first task) is the
  section description. Both are edited from the project and section menus.
  A description line that would look like a task or heading is saved with a
  leading `\` so it stays text.
- Projects are folders: create, rename or move folders by hand and the app
  follows. Rename/move/delete in the app is one Git commit, so history keeps
  everything.

You can edit these files in GitHub's web editor, on a computer, or in any
Markdown app. If the same file was changed somewhere else since the app
last loaded it, the app fetches the latest version and reapplies your change
on top, so nothing is silently overwritten.

## Task details

Clicking a task opens its details. The top line shows where it lives
(project / section, or its parent task); click any part to go there. Click
the name or description to edit them in place, then Save or Cancel (Enter
saves, Escape cancels). Sub-tasks sit underneath, with a button to show or
hide completed ones. Project, date, priority, urgency and labels are in a
side panel: click one to change it. On phones the task is one card with
project, date and priority as rows and the rest as buttons underneath;
tapping the name or description opens an Edit task sheet. Created and
modified dates are shown at the bottom.

## Reordering

In a project, long-press a task on the phone (or press and drag with a
mouse) and drag it up or down, or into another section. Drag it right to
make it a subtask of the task above, or left to take it out; its own
subtasks move with it.

On a computer you can also drag a task (from any list) onto the sidebar:
onto a project to move it there (to the top, with its subtasks; hovering a
collapsed project's arrow opens it), or onto Do ASAP, Priority 1, Waiting
or one of the other filters to set that on the task. Each drop has Undo in its message. The order is the
order of the lines in tasks.md.

## Sub-projects

A project with sub-projects lists them at the end of its view, after its
tasks and sections, as links with their open-task count and the same red #
and Do ASAP marks as the sidebar (counting their own sub-projects too).

**Sort sub-projects…** in a parent project's ⋯ menu sorts its direct
sub-projects once: alphabetically; by importance (most open P1 tasks, then
P2, P3, then Do ASAP); or by urgency (most open Do ASAP, then Do soon, Do
sometimes, then P1). Counts include deeper sub-projects and sub-tasks;
remaining ties go by name. The result is saved in `project-order.md`, and
the message has Undo.

**Sort projects…**, from the ⋯ next to the Projects heading, does the same
for the top-level projects. Inbox and Bin stay where they are.

## Project order

Drag a project in the sidebar (long-press on the phone) onto the top or
bottom edge of another project to put it before or after, or onto its
middle to put it inside; sub-projects and tasks move along. Inbox and Bin
stay put. Dragging projects needs a connection.

On a computer, hovering a project in the sidebar shows ⋯ in place of its
task count; right-clicking the project opens the same menu. It holds the
actions on the project as an item in the list, without leaving the view you
are in: add a project above or below it, add a sub-project, rename, move,
duplicate (a copy with its sections, tasks and sub-projects, placed right
after it), sort sub-projects and delete. Descriptions, sections, staleness
and Bin completed tasks are in the ⋯ menu inside the project.

A project's # (or arrow, for a project with sub-projects) turns red when
the project has an open P1 task. A stopwatch next to it means at least one
open Do ASAP task. Sub-tasks count. A collapsed project also reflects its
sub-projects.

The order is kept in `project-order.md` at the top of the space, as a
nested list of project names (indented = sub-project). Projects not listed
come after the listed ones, by name. The file is optional.

## Assistant briefs

An assistant (or any tool with access to the repository) can leave a brief
for you: a Markdown file in `Briefs/`, one per brief, named by date and time
to the second, then the assistant:

```
Briefs/2026-12-02-080012-pip.md
```
```
---
assistant: Pip
time: 2026-12-02T08:00:12+01:00
---

Good morning! ...any Markdown...
```

**Assistant brief** (above Today; shown once a space has a brief) opens the
newest one, with who wrote it and when, and earlier ones below. It is bold
with a count when a brief arrived since you last opened it on this device.
Archive moves a brief to `Briefs/Archived/` (separate from the task Bin).
`Briefs` is a reserved name, not a project.

The text is free. The app adds links:
- `[[Project]]`, `[[Project/Sub-project]]`, `[[Project/Section]]` and
  `[[task title]]` open what they name; `[[target|label]]` shows the label.
- `(Project Name)` or just `(Name)` links a project with that name, and an
  open task's title written word for word links to that task.
- P1/Priority 1/Urgent, P2, P3, Do ASAP, Do soon, Do sometimes, Waiting
  (capital W) and No urgency link to their filters, in their colours.

## Project staleness

The clock next to Show completed (in a project) tracks whether the project
needs a review: grey when off, green when tracking, red with a count of days
once the project is stale. Click it, or use the ⋯ menu inside the project, to turn
**Track project staleness** on or off and to **Mark project as reviewed**.
Sub-projects are tracked separately. When first turned on, the review date
is set to the date of the project's first commit.

The project's `tasks.md` front matter holds it:

```
---
track_staleness: yes
reviewed: 2026-12-02
---
```

A project goes stale after 21 days without review, 14 if it has an open P1
task, 7 if it has an open Do ASAP task (the strictest applies). Change these
per space in Settings (or from the Stale projects ⋯ menu); they are saved in
`settings.md` at the top of the space:

```
- stale_after_days: 21
- stale_after_days_p1: 14
- stale_after_days_u1: 7
```

**Stale projects** in the sidebar lists the projects past their date, most
overdue first, with the number of days. It only shows when at least one
project is stale.

## Search

**Search** (top of the sidebar, or `/` on a keyboard) finds tasks and
subtasks in the current space whose title, description or labels contain
every word you type. Open tasks come first; results show project, section
and parent task.

## Bin

Deleting never removes anything straight away: it moves it to a `Bin`
folder at the top of the space (the name `Bin` is reserved).

- `Bin/tasks.md` holds deleted tasks. Each `## Project/Path > Section`
  heading says where its tasks came from, and each task has
  `deleted:YYYY-MM-DD`.
- A deleted project folder moves to `Bin/<Project/Path>/` as it was; its
  `tasks.md` front matter gets `deleted: YYYY-MM-DD` and `from: <path>`.
- Deleting a section moves its tasks to the Bin under `Project > Section`.
- The Bin view (bottom of the sidebar) has Restore on each item, and
  **Empty Bin** in its ⋯ menu. The ⋯ menu inside each project has
  **Bin completed tasks**.

## AI agents

Agents that edit the data repo start their commit messages with
`[agent:<name>]`; the app's own commits start with `[app]`.

- **Recent agent changes** (⋯ menu) lists agent commits with an Undo button.
  Undo reverses only that commit's task changes on top of the current files,
  as one `[app] Undo agent change <sha>: ...` commit. If a task the agent
  touched was changed again since, the undo is refused and nothing is
  written. Undoable: task adds, edits, completions, moves and deletes;
  task reorders; section adds, renames, reorders and deletes; descriptions; project
  creates, renames, moves and deletes (to the Bin), including sub-folders.
- If the data repo has a GitHub Actions workflow with "format" in its name
  and its latest run failed, the sidebar shows "Format check failed" linking
  to it. This needs the token to have **Actions: Read-only** permission;
  without it the warning simply never shows.

## Working offline

Adding, editing, completing, moving and deleting tasks, sections and new
projects all work without a connection. Changes are saved on the device
(they survive closing the app) and sent to GitHub when you are back online,
merged with anything changed elsewhere meanwhile. The sync button shows how
many changes are waiting. Renaming, moving or deleting a whole project needs
a connection. If a task was renamed on another device while you edited it
offline, that offline edit can't be matched and is skipped.

## Setup (about 10 minutes, once)

1. **Data repository.** On GitHub create a **private** repository, e.g.
   `tasks-home`. Create a second one, e.g. `tasks-work`, if you want work
   fully separate (recommended: a future work assistant can then be given
   access to work tasks only). Tick "Add a README" so the repo isn't empty.
2. **Token.** GitHub → Settings → Developer settings → Personal access tokens
   → *Fine-grained tokens* → Generate. Repository access: *Only select
   repositories* (pick your task repos). Permissions → Repository →
   **Contents: Read and write**. Set the expiry you're comfortable with.
3. **Host the app.** Put this folder in a repository with GitHub Pages
   enabled (Settings → Pages → Deploy from branch → `main` / root). The app
   code holds no data or secrets, so this repo can be public (Pages on a
   private repo needs a paid GitHub plan). Any static host works too.
4. **Connect.** Open the app → Settings → *Add GitHub space*. Fill owner,
   repository, folder (leave empty to use the repo root, or `home`/`work`
   if you keep both spaces in one repo) and the token. Press *Test
   connection*, then Save. Remove the Demo space when you're happy.
5. **iPhone.** Open the app's URL in Safari → Share → *Add to Home Screen*.
   Enter the settings once on the phone too (they're stored per device).

## Code

- `core/` — file format, quick-add parser, GitHub client and all task logic.
  No browser-only code except `local.js`, so it can be reused by other tools
  (for example a future assistant integration for the work space).
- `app.js`, `index.html`, `styles.css` — the interface. No build step.
- `npm test` — runs the format, workspace and fake-GitHub tests (Node 18+).
- `sw.js` serves the app from its cache, so it opens without waiting on the
  network. **Change `VERSION` in `sw.js` with every release**: that is how
  installed copies notice the update; they fetch it in the background and
  reload once onto it.
