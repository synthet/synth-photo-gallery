---
type: "Backlog"
title: "Backlog"
description: "The canonical task queue is the GitHub Project board."
resource: "docs/project/BACKLOG.md"
tags: ["backlog", "gallery-docs", "project"]
timestamp: 2026-12-13T00:00:00Z
---

# Backlog

> The canonical task queue is the GitHub Project board.
>
> **→ https://github.com/users/synthet/projects/1**

This file is preserved as a pointer only. **Do not add tasks here** — open an issue
in this repo (or in [`synth-photo-engine`](https://github.com/synthet/synth-photo-engine)
for backend-only work) and let the Project automation pick it up.

## How to use the queue

1. Pick a card from the **`Ready`** column on the board.
2. Run `/task-claim <issue-number>` (or the manual `gh` commands in
   [`docs/project/00-backlog-workflow.md`](00-backlog-workflow.md))
   to assign yourself and move the card to **`Claimed`**.
3. Move the card to **`In Progress`** on your first commit.
4. In your PR description include `Closes #<n>`. Merging the PR will auto-move
   the card to **`Done`**.

## Filters and counts

The board has two single-select fields you can group/filter by:

- **`Status`** (built-in): Todo / In Progress / Done — used by GitHub automation.
- **`Stage`** (custom, primary): `Backlog → Ready → Claimed → In Progress → Blocked → Review → Done` — the operator queue.

Plus labels: `area:python | area:db | area:gradio | area:electron | area:docs`,
`priority:p0..p3`, `type:bug|feature|refactor|test|chore`, `cross-repo`.

## Cross-repo work

The Project board surfaces issues from both this repo and
[`synth-photo-engine`](https://github.com/synthet/synth-photo-engine).
Coordinated changes carry the `cross-repo` label on both sides.
