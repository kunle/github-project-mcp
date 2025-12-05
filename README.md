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

### Stdio Mode (default, for local clients)
```
docker build -t github-project-mcp .
docker run --name github-project-mcp -d --rm -it --env-file .env github-project-mcp
```

### HTTP Mode (for remote MCP clients)
```
docker build -t github-project-mcp .
docker run --name github-project-mcp -d --rm -p 3000:3000 --env-file .env -e MCP_TRANSPORT=http github-project-mcp
```

The server will listen on `http://0.0.0.0:3000/mcp`. Configure your MCP client to connect to this endpoint.

**Environment Variables for HTTP Mode:**
- `MCP_TRANSPORT=http` - Enable HTTP transport (default: `stdio`)
- `PORT=3000` - Port to listen on (default: `3000`)
- `HOST=0.0.0.0` - Host to bind to (default: `0.0.0.0`)
- `ALLOWED_HOSTS=localhost,example.com` - Comma-separated list of allowed hostnames for DNS rebinding protection

## MCP Tools
- `list_items` — list/search items (`query`, `first`, `after`; per-call overrides: `owner`, `projectNumber`, `token`)
- `get_item` — fetch a project item by `itemId`
- `list_statuses` — show status options for the project
- `set_status` — move item to a status/lane (`itemId`, `status`)
- `update_item` — update title/body for Issue or DraftIssue content
- `comment_item` — add a comment to Issue/PR content

All tools accept per-call overrides for `owner`, `projectNumber`, and `token`, falling back to `.env`.

## Connecting MCP Clients

### Local Clients (stdio mode)
For local clients like Cursor, configure the MCP server to run with stdio transport:
```json
{
  "mcpServers": {
    "github-project": {
      "command": "docker",
      "args": ["exec", "-i", "container-name", "node", "dist/index.js"]
    }
  }
}
```

### Remote Clients (HTTP mode)
For remote MCP clients, use HTTP transport:
1. Start the server in HTTP mode: `MCP_TRANSPORT=http docker run ...`
2. Configure your client to connect to: `http://your-server:3000/mcp`
3. The client should send requests with the `x-mcp-session-id` header for session management

## Notes
- `GITHUB_PROJECT_NUMBER` is the visible project number in the URL (e.g., `/projects/12`).
- Status updates target the `Status` single-select field on the project.
- Updating title/body is supported for DraftIssue and Issue content; commenting is supported for Issue and PR content.
- The server supports both stdio (default) and HTTP transport modes via the `MCP_TRANSPORT` environment variable.
