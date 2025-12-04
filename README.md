# GitHub Project MCP Server

Model Context Protocol server for GitHub Projects (v2). It exposes tools an AI agent can call to list/search project items, get details (including status/fields), move items between lanes (status), update title/description, and comment.

## Requirements
- Node.js 18+ (uses ES modules)
- GitHub PAT with scopes: `project`, `project:write`, `read:org`, and `repo` (for issue updates/comments)

## Setup
1) Copy `.env.example` to `.env` and set:
```
GITHUB_TOKEN=ghp_xxx
GITHUB_OWNER=my-org-or-user
GITHUB_PROJECT_NUMBER=12  # number from the project URL
```
2) Install deps and build:
```
npm install
npm run build
npm start
```
For dev with live TypeScript: `npm run dev`.

## Docker
```
docker build -t github-project-mcp .
docker run --rm -it --env-file .env github-project-mcp
```

## MCP Tools
- `list_items` — list/search items (`query`, `first`, `after`; per-call overrides: `owner`, `projectNumber`, `token`)
- `get_item` — fetch a project item by `itemId`
- `list_statuses` — show status options for the project
- `set_status` — move item to a status/lane (`itemId`, `status`)
- `update_item` — update title/body for Issue or DraftIssue content
- `comment_item` — add a comment to Issue/PR content

All tools accept per-call overrides for `owner`, `projectNumber`, and `token`, falling back to `.env`.

## Notes
- `GITHUB_PROJECT_NUMBER` is the visible project number in the URL (e.g., `/projects/12`).
- Status updates target the `Status` single-select field on the project.
- Updating title/body is supported for DraftIssue and Issue content; commenting is supported for Issue and PR content.
