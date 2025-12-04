import dotenv from "dotenv";
import { z } from "zod";
import {
  addComment,
  getItem,
  getProjectMeta,
  listItems,
  ProjectContext,
  setStatus,
  updateTitleAndBody,
} from "./github.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { ServerRequest, ServerNotification } from "@modelcontextprotocol/sdk/types.js";

dotenv.config();

const server = new McpServer(
  {
    name: "github-project-mcp",
    version: "0.1.0",
  },
  {
    capabilities: {},
  }
);

const contextSchema = z.object({
  owner: z.string().optional(),
  projectNumber: z.coerce.number().optional(),
  token: z.string().optional(),
});

function resolveContext(input: z.infer<typeof contextSchema>): ProjectContext {
  const token = input.token ?? process.env.GITHUB_TOKEN;
  const owner = input.owner ?? process.env.GITHUB_OWNER;
  const projectNumber =
    input.projectNumber ?? (process.env.GITHUB_PROJECT_NUMBER
      ? Number(process.env.GITHUB_PROJECT_NUMBER)
      : undefined);

  if (!token) throw new Error("GitHub token is required (GITHUB_TOKEN or tool input)");
  if (!owner) throw new Error("GitHub owner/org is required (GITHUB_OWNER or tool input)");
  if (!projectNumber || Number.isNaN(projectNumber)) {
    throw new Error(
      "Project number is required (GITHUB_PROJECT_NUMBER or tool input, e.g., 12)"
    );
  }

  return { token, owner, projectNumber };
}

const listItemsSchema = z
  .object({
    query: z.string().optional(),
    first: z.number().min(1).max(100).optional(),
    after: z.string().optional(),
    owner: z.string().optional(),
    projectNumber: z.coerce.number().optional(),
    token: z.string().optional(),
  })
  .strict();

server.registerTool(
  "list_items",
  {
    description: "List project items with optional search query",
    inputSchema: listItemsSchema,
  },
  async (input: z.infer<typeof listItemsSchema>, _extra: RequestHandlerExtra<ServerRequest, ServerNotification>) => {
    const ctx = resolveContext(input);
    const result = await listItems(ctx, {
      query: input.query,
      first: input.first,
      after: input.after,
    });
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(result, null, 2),
        },
      ],
    };
  }
);

const getItemSchema = z
  .object({
    itemId: z.string(),
    owner: z.string().optional(),
    projectNumber: z.coerce.number().optional(),
    token: z.string().optional(),
  })
  .strict();

server.registerTool(
  "get_item",
  {
    description: "Get a project item by ID",
    inputSchema: getItemSchema,
  },
  async (input: z.infer<typeof getItemSchema>, _extra: RequestHandlerExtra<ServerRequest, ServerNotification>) => {
    const ctx = resolveContext(input);
    const item = await getItem(ctx, input.itemId);
    return {
      content: [{ type: "text", text: JSON.stringify(item, null, 2) }],
    };
  }
);

server.registerTool(
  "list_statuses",
  {
    description: "List status options on the project",
    inputSchema: contextSchema.strict(),
  },
  async (input: z.infer<typeof contextSchema>, _extra: RequestHandlerExtra<ServerRequest, ServerNotification>) => {
    const ctx = resolveContext(input);
    const meta = await getProjectMeta(ctx);
    const statusField = meta.fields.find(
      (f) => f.name.toLowerCase() === "status" && f.dataType === "SINGLE_SELECT"
    );
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              projectId: meta.projectId,
              projectTitle: meta.projectTitle,
              statuses: statusField?.options ?? [],
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

const setStatusSchema = z
  .object({
    itemId: z.string(),
    status: z.string(),
    owner: z.string().optional(),
    projectNumber: z.coerce.number().optional(),
    token: z.string().optional(),
  })
  .strict();

server.registerTool(
  "set_status",
  {
    description: "Move an item to a status/lane",
    inputSchema: setStatusSchema,
  },
  async (input: z.infer<typeof setStatusSchema>, _extra: RequestHandlerExtra<ServerRequest, ServerNotification>) => {
    const ctx = resolveContext(input);
    await setStatus(ctx, input.itemId, input.status);
    return {
      content: [
        { type: "text", text: `Status for ${input.itemId} set to ${input.status}` },
      ],
    };
  }
);

const updateItemSchema = z
  .object({
    itemId: z.string(),
    title: z.string().optional(),
    body: z.string().optional(),
    owner: z.string().optional(),
    projectNumber: z.coerce.number().optional(),
    token: z.string().optional(),
  })
  .strict()
  .refine((val) => !!val.title || !!val.body, {
    message: "title or body is required",
  });

server.registerTool(
  "update_item",
  {
    description: "Update title/description for Issue or DraftIssue content",
    inputSchema: updateItemSchema,
  },
  async (input: z.infer<typeof updateItemSchema>, _extra: RequestHandlerExtra<ServerRequest, ServerNotification>) => {
    const ctx = resolveContext(input);
    await updateTitleAndBody(ctx, input.itemId, {
      title: input.title,
      body: input.body,
    });
    return {
      content: [
        {
          type: "text",
          text: `Updated ${input.itemId} (${[input.title && "title", input.body && "body"]
            .filter(Boolean)
            .join(", ")})`,
        },
      ],
    };
  }
);

const commentItemSchema = z
  .object({
    itemId: z.string(),
    body: z.string(),
    owner: z.string().optional(),
    projectNumber: z.coerce.number().optional(),
    token: z.string().optional(),
  })
  .strict();

server.registerTool(
  "comment_item",
  {
    description: "Add a comment to an Issue or PullRequest tied to the project item",
    inputSchema: commentItemSchema,
  },
  async (input: z.infer<typeof commentItemSchema>, _extra: RequestHandlerExtra<ServerRequest, ServerNotification>) => {
    const ctx = resolveContext(input);
    const comment = await addComment(ctx, input.itemId, input.body);
    return {
      content: [
        { type: "text", text: `Comment added: ${comment.url ?? comment.id}` },
      ],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);

process.on("unhandledRejection", (err) => {
  console.error("[unhandledRejection]", err);
});
process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err);
});
