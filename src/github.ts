import { graphql } from "@octokit/graphql";

export type ProjectContext = {
  token: string;
  owner: string;
  projectNumber: number;
};

export type ProjectFieldOption = { id: string; name: string };

export type ProjectMeta = {
  projectId: string;
  projectTitle: string;
  ownerType: "organization" | "user";
  fields: Array<{
    id: string;
    name: string;
    dataType: string;
    options?: ProjectFieldOption[];
  }>;
};

export type ProjectItem = {
  id: string;
  type: string | null;
  title: string | null;
  contentUrl?: string | null;
  attachments?: string[];
  status?: { name: string | null; optionId?: string | null };
  fieldValues: Array<{
    fieldName: string;
    type: string;
    value: unknown;
  }>;
  content?: unknown;
};

type GraphQLClient = ReturnType<typeof graphql.defaults>;

const projectCache = new Map<string, ProjectMeta>();

const createClient = (token: string): GraphQLClient =>
  graphql.defaults({
    headers: { authorization: `token ${token}` },
  });

const PROJECT_FIELDS = `
  id
  title
  fields(first: 50) {
    nodes {
      ... on ProjectV2Field {
        id
        name
        dataType
      }
      ... on ProjectV2SingleSelectField {
        id
        name
        dataType
        options {
          id
          name
        }
      }
      ... on ProjectV2IterationField {
        id
        name
        dataType
      }
    }
  }
`;

const USER_PROJECT_QUERY = `
  query ResolveUserProject($owner: String!, $number: Int!) {
    user(login: $owner) {
      projectV2(number: $number) {
        ${PROJECT_FIELDS}
      }
    }
  }
`;

const ORG_PROJECT_QUERY = `
  query ResolveOrgProject($owner: String!, $number: Int!) {
    organization(login: $owner) {
      projectV2(number: $number) {
        ${PROJECT_FIELDS}
      }
    }
  }
`;

export async function getProjectMeta(ctx: ProjectContext): Promise<ProjectMeta> {
  const cacheKey = `${ctx.owner}#${ctx.projectNumber}`;
  const cached = projectCache.get(cacheKey);
  if (cached) return cached;

  const client = createClient(ctx.token);
  type ProjectData = { id: string; title: string; fields: { nodes: any[] } };
  let project: ProjectData | null = null;
  let ownerType: "organization" | "user" = "user";

  // Try user query first (more common for individual users)
  try {
    const userData = await client<{ user: { projectV2: ProjectData | null } }>(
      USER_PROJECT_QUERY,
      { owner: ctx.owner, number: ctx.projectNumber }
    );
    if (userData.user?.projectV2) {
      project = userData.user.projectV2;
      ownerType = "user";
    }
  } catch (error: any) {
    // If user query fails with "Could not resolve", try organization query
    const errorMsg = error?.errors?.[0]?.message || error?.message || "";
    if (!errorMsg.includes("Could not resolve")) {
      // If it's an access/permission error, throw it
      if (errorMsg.includes("Resource not accessible") || errorMsg.includes("not accessible")) {
        throw new Error(
          `Access denied. Your GitHub token needs these scopes: 'project', 'project:write', and 'read:org'. ` +
          `Even for user projects, you need 'read:org' scope. ` +
          `Error: ${errorMsg}`
        );
      }
      throw error;
    }
  }

  // If user query didn't find it, try organization query
  if (!project) {
    try {
      const orgData = await client<{ organization: { projectV2: ProjectData | null } }>(
        ORG_PROJECT_QUERY,
        { owner: ctx.owner, number: ctx.projectNumber }
      );
      if (orgData.organization?.projectV2) {
        project = orgData.organization.projectV2;
        ownerType = "organization";
      }
    } catch (error: any) {
      const errors = error?.errors || [];
      const errorMessages = errors.map((e: any) => e?.message || String(e)).filter(Boolean);
      const allErrors = errorMessages.length > 0 ? errorMessages.join("; ") : (error?.message || String(error));

      if (allErrors.includes("Resource not accessible") || allErrors.includes("not accessible")) {
        throw new Error(
          `Access denied. Your GitHub token needs these scopes: 'project', 'project:write', and 'read:org'. ` +
          `Error: ${allErrors}`
        );
      }

      if (allErrors.includes("Could not resolve")) {
        throw new Error(
          `Could not find project. Verify:\n` +
          `- Owner '${ctx.owner}' is correct (username or org name)\n` +
          `- Project number ${ctx.projectNumber} is correct\n` +
          `- Token has required scopes: 'project', 'project:write', 'read:org'`
        );
      }

      throw new Error(`Failed to fetch project: ${allErrors}`);
    }
  }

  if (!project) {
    throw new Error(
      `Project not found. Check owner (${ctx.owner}) and number (${ctx.projectNumber}).`
    );
  }

  const meta: ProjectMeta = {
    projectId: project.id,
    projectTitle: project.title,
    ownerType,
    fields:
      project.fields?.nodes?.map((f: any) => ({
        id: f.id,
        name: f.name,
        dataType: f.dataType,
        options: f.options,
      })) ?? [],
  };

  projectCache.set(cacheKey, meta);
  return meta;
}

const ITEM_FRAGMENT = `
  fragment ProjectItemFields on ProjectV2Item {
    id
    type
    content {
      __typename
      ... on Issue {
        id
        title
        body
        url
        number
        state
        repository { nameWithOwner }
        assignees(first: 10) { nodes { login } }
        labels(first: 10) { nodes { name } }
      }
      ... on PullRequest {
        id
        title
        body
        url
        number
        state
        repository { nameWithOwner }
      }
      ... on DraftIssue {
        id
        title
        body
      }
    }
    fieldValues(first: 25) {
      nodes {
        ... on ProjectV2ItemFieldSingleSelectValue {
          id
          name
          optionId
        }
        ... on ProjectV2ItemFieldTextValue {
          id
          text
        }
        ... on ProjectV2ItemFieldNumberValue {
          id
          number
        }
        ... on ProjectV2ItemFieldDateValue {
          id
          date
        }
        ... on ProjectV2ItemFieldIterationValue {
          id
          title
          startDate
          duration
        }
      }
    }
  }
`;

const LIST_ITEMS_QUERY = `
  query ListItems($projectId: ID!, $first: Int!, $after: String, $searchQuery: String) {
    node(id: $projectId) {
      ... on ProjectV2 {
        items(first: $first, after: $after, query: $searchQuery) {
          nodes {
            ...ProjectItemFields
          }
          pageInfo {
            hasNextPage
            endCursor
          }
        }
      }
    }
  }
  ${ITEM_FRAGMENT}
`;

const GET_ITEM_QUERY = `
  query GetItem($itemId: ID!) {
    node(id: $itemId) {
      ... on ProjectV2Item {
        ...ProjectItemFields
        project {
          id
          title
          number
        }
      }
    }
  }
  ${ITEM_FRAGMENT}
`;

const UPDATE_SINGLE_SELECT_MUTATION = `
  mutation UpdateStatus($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
    updateProjectV2ItemFieldValue(input: {
      projectId: $projectId,
      itemId: $itemId,
      fieldId: $fieldId,
      value: { singleSelectOptionId: $optionId }
    }) {
      projectV2Item { id }
    }
  }
`;

const UPDATE_DRAFT_MUTATION = `
  mutation UpdateDraft($draftIssueId: ID!, $title: String, $body: String) {
    updateProjectV2DraftIssue(input: {
      draftIssueId: $draftIssueId,
      title: $title,
      body: $body
    }) {
      draftIssue { id }
    }
  }
`;

const UPDATE_ISSUE_MUTATION = `
  mutation UpdateIssue($id: ID!, $title: String, $body: String) {
    updateIssue(input: { id: $id, title: $title, body: $body }) {
      issue { id }
    }
  }
`;

const ADD_COMMENT_MUTATION = `
  mutation AddComment($subjectId: ID!, $body: String!) {
    addComment(input: { subjectId: $subjectId, body: $body }) {
      commentEdge { node { id url } }
    }
  }
`;

export async function listItems(
  ctx: ProjectContext,
  options: { query?: string; first?: number; after?: string }
) {
  const meta = await getProjectMeta(ctx);
  const client = createClient(ctx.token);
  const first = options.first ?? 20;
  const data = await client<{
    node: {
      items: {
        nodes: any[];
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      };
    } | null;
  }>(LIST_ITEMS_QUERY, {
    projectId: meta.projectId,
    first,
    after: options.after,
    searchQuery: options.query,
  });

  const items = data.node?.items?.nodes ?? [];
  const mapped = items.map(mapItem(meta));
  return {
    items: mapped,
    pageInfo: data.node?.items?.pageInfo ?? { hasNextPage: false, endCursor: null },
  };
}

export async function getItem(ctx: ProjectContext, itemId: string): Promise<ProjectItem> {
  const meta = await getProjectMeta(ctx);
  const client = createClient(ctx.token);
  const data = await client<{
    node: any;
  }>(GET_ITEM_QUERY, { itemId });

  if (!data.node) throw new Error(`Project item not found for id ${itemId}`);
  return mapItem(meta)(data.node);
}

export async function setStatus(
  ctx: ProjectContext,
  itemId: string,
  statusName: string
) {
  const meta = await getProjectMeta(ctx);
  const statusField = meta.fields.find(
    (f) => f.name.toLowerCase() === "status" && f.dataType === "SINGLE_SELECT"
  );
  if (!statusField?.options?.length) {
    throw new Error("Status field not found on project");
  }

  const option = statusField.options.find(
    (o) => o.name.toLowerCase() === statusName.toLowerCase()
  );
  if (!option) {
    throw new Error(
      `Status option '${statusName}' not found. Available: ${statusField.options
        .map((o) => o.name)
        .join(", ")}`
    );
  }

  const client = createClient(ctx.token);
  await client(UPDATE_SINGLE_SELECT_MUTATION, {
    projectId: meta.projectId,
    itemId,
    fieldId: statusField.id,
    optionId: option.id,
  });
}

export async function updateTitleAndBody(
  ctx: ProjectContext,
  itemId: string,
  updates: { title?: string; body?: string }
) {
  const item = await getItem(ctx, itemId);
  const content: any = item.content;
  if (!content) {
    throw new Error("Item has no underlying content to update");
  }
  const client = createClient(ctx.token);
  if (content.__typename === "DraftIssue") {
    await client(UPDATE_DRAFT_MUTATION, {
      draftIssueId: content.id,
      title: updates.title,
      body: updates.body,
    });
  } else if (content.__typename === "Issue") {
    await client(UPDATE_ISSUE_MUTATION, {
      id: content.id,
      title: updates.title,
      body: updates.body,
    });
  } else {
    throw new Error(
      `Updating title/body is supported for DraftIssue or Issue. Found ${content.__typename}.`
    );
  }
}

export async function addComment(ctx: ProjectContext, itemId: string, body: string) {
  const item = await getItem(ctx, itemId);
  const content: any = item.content;
  if (!content?.id) {
    throw new Error("Item has no commentable content");
  }
  if (content.__typename !== "Issue" && content.__typename !== "PullRequest") {
    throw new Error(
      `Comments supported for Issue or PullRequest content. Found ${content.__typename}.`
    );
  }
  const client = createClient(ctx.token);
  const result = await client<{
    addComment: { commentEdge: { node: { id: string; url: string } } };
  }>(ADD_COMMENT_MUTATION, {
    subjectId: content.id,
    body,
  });
  return result.addComment.commentEdge.node;
}

function mapItem(meta: ProjectMeta) {
  return (node: any): ProjectItem => {
    const statusField = meta.fields.find(
      (f) => f.name.toLowerCase() === "status" && f.dataType === "SINGLE_SELECT"
    );

    let status: ProjectItem["status"];
    const fieldValues =
      node.fieldValues?.nodes?.map((fv: any) => {
        // Check if this is the status field by matching optionId with status field options
        if (
          statusField &&
          fv.optionId &&
          statusField.options?.some((opt) => opt.id === fv.optionId)
        ) {
          status = { name: fv.name, optionId: fv.optionId };
          return {
            fieldName: statusField.name,
            type: "single_select",
            value: fv.name,
          };
        }
        
        // For other field types, use a generic name based on the value type
        let fieldName = "unknown";
        if (fv.text !== undefined) {
          return { fieldName: "text_field", type: "text", value: fv.text };
        }
        if (fv.number !== undefined) {
          return { fieldName: "number_field", type: "number", value: fv.number };
        }
        if (fv.date !== undefined) {
          return { fieldName: "date_field", type: "date", value: fv.date };
        }
        if (fv.optionId !== undefined) {
          return { fieldName: "select_field", type: "single_select", value: fv.name };
        }
        if (fv.title !== undefined) {
          return {
            fieldName: "iteration_field",
            type: "iteration",
            value: { title: fv.title, startDate: fv.startDate, duration: fv.duration },
          };
        }
        return { fieldName: "unknown", type: "unknown", value: fv };
      }) ?? [];

    const content = node.content;
    const title =
      content?.title ??
      node.title ??
      (content?.__typename === "DraftIssue" ? content.title : null);

    const attachments =
      typeof content?.body === "string"
        ? Array.from(
            new Set(
              [...content.body.matchAll(/https?:\/\/\S+/g)].map((m) =>
                m[0].replace(/[)\],.]*$/, "")
              )
            )
          )
        : undefined;

    return {
      id: node.id,
      type: node.type ?? content?.__typename ?? null,
      title: title ?? null,
      contentUrl: content?.url ?? null,
      attachments,
      status,
      fieldValues,
      content,
    };
  };
}
