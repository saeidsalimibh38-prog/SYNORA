const REPOSITORY = "saeidsalimibh38-prog/SYNORA";
const WORKSPACE_BRANCH = "synora-workspace";
const INDEX_PATH = "experiments/PROJECT_INDEX.md";

function workspaceError(code, status) {
  const error = new Error(code);
  error.code = code;
  if (status) error.status = status;
  return error;
}

function safeSlug(value) {
  const slug = String(value || "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(slug) ? slug : null;
}

function decodeContent(data) {
  if (!data || data.encoding !== "base64" || typeof data.content !== "string") {
    throw workspaceError("WORKSPACE_CONTENT_FORMAT_INVALID");
  }
  const bytes = Uint8Array.from(atob(data.content.replace(/\s/g, "")), char => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function parseIndex(markdown) {
  const rows = [];
  for (const line of String(markdown || "").split(/\r?\n/)) {
    const match = line.match(/^\|\s*([^|]+?)\s*\|\s*`(experiments\/([a-z0-9][a-z0-9-]{0,62})\/)`\s*\|\s*`?(available|in_progress|blocked|needs_verification|completed)`?\s*\|\s*([^|]*)\|$/i);
    if (!match) continue;
    rows.push({
      name: match[1].trim(),
      path: match[2],
      slug: match[3],
      status: match[4].toLowerCase(),
      notes: match[5].trim()
    });
  }
  return rows;
}

export function createWorkspaceGateway(env, fetchImpl = fetch) {
  async function request(path) {
    const token = env?.GITHUB_ACTIONS_TOKEN;
    if (typeof token !== "string" || !token.trim()) throw workspaceError("WORKSPACE_NOT_CONFIGURED");
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    const url = "https://api.github.com/repos/" + REPOSITORY + "/contents/" + encodedPath
      + "?ref=" + encodeURIComponent(WORKSPACE_BRANCH);
    let response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: {
          accept: "application/vnd.github+json",
          authorization: "Bearer " + token.trim(),
          "user-agent": "SYNORA-Workspace-Reader",
          "x-github-api-version": "2022-11-28"
        },
        signal: AbortSignal.timeout(12000)
      });
    } catch {
      throw workspaceError("WORKSPACE_NETWORK_ERROR");
    }
    if (response.status === 404) throw workspaceError("WORKSPACE_RESOURCE_NOT_FOUND", 404);
    if (!response.ok) {
      throw workspaceError(response.status === 401 || response.status === 403
        ? "WORKSPACE_PERMISSION_DENIED" : "WORKSPACE_READ_FAILED", response.status);
    }
    return response.json();
  }

  async function readText(path) {
    const data = await request(path);
    if (Array.isArray(data)) throw workspaceError("WORKSPACE_EXPECTED_FILE");
    return decodeContent(data);
  }

  async function readIndex() {
    try {
      return parseIndex(await readText(INDEX_PATH));
    } catch (error) {
      if (error?.code) throw error;
      throw workspaceError("WORKSPACE_INDEX_INVALID");
    }
  }

  return Object.freeze({
    async listProjects() {
      const projects = await readIndex();
      return projects.map(project => ({
        name: project.name,
        slug: project.slug,
        path: project.path,
        status: project.status,
        notes: project.notes
      }));
    },

    async getProject(reference) {
      const needle = String(reference || "").trim().toLowerCase();
      if (!needle || needle.length > 100) throw workspaceError("WORKSPACE_PROJECT_REFERENCE_INVALID");
      const projects = await readIndex();
      const match = projects.find(project => project.slug === needle || project.name.toLowerCase() === needle);
      if (!match) throw workspaceError("WORKSPACE_PROJECT_NOT_FOUND", 404);
      const slug = safeSlug(match.slug);
      if (!slug) throw workspaceError("WORKSPACE_PROJECT_PATH_INVALID");
      const root = "experiments/" + slug;
      let manifest;
      try {
        manifest = JSON.parse(await readText(root + "/SYNORA_PROJECT.json"));
      } catch (error) {
        if (error?.code) throw error;
        throw workspaceError("WORKSPACE_MANIFEST_INVALID");
      }
      if (!manifest || manifest.project_id !== slug || manifest.path !== root + "/") {
        throw workspaceError("WORKSPACE_MANIFEST_MISMATCH");
      }
      let readme = null;
      try {
        readme = (await readText(root + "/README.md")).slice(0, 12000);
      } catch (error) {
        if (error?.code !== "WORKSPACE_RESOURCE_NOT_FOUND") throw error;
      }
      return Object.freeze({
        project_id: slug,
        name: String(manifest.name || match.name).slice(0, 120),
        status: String(manifest.status || match.status),
        summary: String(manifest.summary || "").slice(0, 2000),
        repository: REPOSITORY,
        branch: WORKSPACE_BRANCH,
        path: root + "/",
        entry_points: Array.isArray(manifest.entry_points) ? manifest.entry_points.filter(item => typeof item === "string" && item.startsWith(root + "/")).slice(0, 20) : [],
        test_record: manifest.test_record && typeof manifest.test_record === "object"
          ? { status: String(manifest.test_record.status || "unknown"), command: String(manifest.test_record.command || "").slice(0, 200), result: String(manifest.test_record.result || "").slice(0, 1000) }
          : null,
        artifacts: Array.isArray(manifest.artifacts) ? manifest.artifacts.slice(0, 20).map(item => ({
          path: typeof item?.path === "string" && item.path.startsWith(root + "/") ? item.path : null,
          verified: item?.verified === true
        })) : [],
        latest_commit: typeof manifest.latest_commit === "string" ? manifest.latest_commit : null,
        updated_at: typeof manifest.updated_at === "string" ? manifest.updated_at : null,
        readme
      });
    },

    async findProject(query) {
      const needle = String(query || "").trim().toLowerCase();
      if (!needle || needle.length > 100) return [];
      const projects = await readIndex();
      return projects.filter(project => project.slug.includes(needle) || project.name.toLowerCase().includes(needle))
        .slice(0, 10)
        .map(project => ({ name: project.name, slug: project.slug, path: project.path, status: project.status }));
    }
  });
}
