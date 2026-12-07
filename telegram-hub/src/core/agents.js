import { createManusTask } from "../manus.js";
import { createManusAgent } from "./manus-agent.js";
import { generateText, listProviders } from "../providers.js";

const ADAPTERS = Object.freeze({
  manus: Object.freeze({ id: "manus", mode: "agent", capabilities: ["project.build", "code.execute", "files.create", "media.generate", "task.track"] }),
  gemini: Object.freeze({ id: "gemini", mode: "text", capabilities: ["text.generate", "document.analyze"] }),
  openrouter: Object.freeze({ id: "openrouter", mode: "text", capabilities: ["text.generate", "document.analyze"] }),
  groq: Object.freeze({ id: "groq", mode: "text", capabilities: ["text.generate", "document.analyze"] })
});

/** Shared adapter boundary over existing provider implementations. No duplicate task or retry system. */
export function createAgentGateway(env) {
  const configured = new Map(listProviders(env).map(item => [item.id, item]));
  return Object.freeze({
    list() {
      return [...configured.values()].map(item => ({
        id: item.id, label: item.label, mode: item.mode,
        capabilities: [...(ADAPTERS[item.id]?.capabilities || item.capabilities || [])],
        available: item.available === true, configured: item.configured === true
      }));
    },
    async generateText(providerId, prompt, history = [], modelOverride = null) {
      const adapter = ADAPTERS[providerId], status = configured.get(providerId);
      if (!adapter || adapter.mode !== "text") {
        const error = new Error("AGENT_TEXT_ADAPTER_UNAVAILABLE"); error.code = "AGENT_TEXT_ADAPTER_UNAVAILABLE"; throw error;
      }
      if (!status?.available) {
        const error = new Error("AGENT_NOT_AVAILABLE"); error.code = "AGENT_NOT_AVAILABLE"; throw error;
      }
      return generateText(env, providerId, prompt, history, modelOverride);
    },
    async createTask(providerId, input) {
      const adapter = ADAPTERS[providerId], status = configured.get(providerId);
      if (!adapter || adapter.mode !== "agent") {
        const error = new Error("AGENT_TASK_ADAPTER_UNAVAILABLE"); error.code = "AGENT_TASK_ADAPTER_UNAVAILABLE"; throw error;
      }
      if (!status?.available) {
        const error = new Error("AGENT_NOT_AVAILABLE"); error.code = "AGENT_NOT_AVAILABLE"; throw error;
      }
      if (providerId === "manus") return createManusTask(env, input);
      const error = new Error("AGENT_TASK_ADAPTER_NOT_IMPLEMENTED"); error.code = "AGENT_TASK_ADAPTER_NOT_IMPLEMENTED"; throw error;
    }
  });
}

/** Synchronous text-provider adapter implementing the same Hub agent contract as Manus. */
export function createTextProviderAgent(providerId, { generate = generateText, env = null } = {}) {
  const adapter = ADAPTERS[providerId];
  if (!adapter || adapter.mode !== "text") throw new TypeError("TEXT_AGENT_PROVIDER_UNSUPPORTED");
  if (typeof generate !== "function") throw new TypeError("TEXT_AGENT_GENERATOR_INVALID");
  return Object.freeze({
    id: providerId,
    capabilities: adapter.capabilities,
    async start({ request } = {}) {
      const prompt = String(request?.text || "").trim();
      if (!prompt) {
        const error = new Error("TEXT_AGENT_REQUEST_TEXT_REQUIRED");
        error.code = "TEXT_AGENT_REQUEST_TEXT_REQUIRED";
        throw error;
      }
      const result = await generate(env, providerId, prompt, []);
      const text = String(result?.text || "").trim();
      if (!text) {
        const error = new Error(providerId.toUpperCase() + "_EMPTY_RESPONSE");
        error.code = providerId.toUpperCase() + "_EMPTY_RESPONSE";
        throw error;
      }
      return {
        status: "completed",
        output: {
          text,
          summary: String(result?.model || providerId).slice(0, 2000),
          artifacts: []
        }
      };
    }
  });
}

/**
 * Registry consumed by createHubKernel. It exposes every configured executor:
 * Manus for asynchronous project/media work and text agents for direct replies.
 */
export function createHubAgentRegistry(env, { manus = {}, generate = generateText } = {}) {
  const providers = new Map(listProviders(env).map(item => [item.id, item]));
  const manusAgent = createManusAgent({ env, ...manus });
  const textAgents = new Map();
  for (const id of ["gemini", "groq", "openrouter"]) {
    if (providers.get(id)?.available === true) {
      textAgents.set(id, createTextProviderAgent(id, { generate, env }));
    }
  }
  return Object.freeze({
    async get(agentId) {
      if (agentId === "manus") return providers.get("manus")?.available === true ? manusAgent : null;
      return textAgents.get(agentId) || null;
    },
    list() {
      const entries = [];
      if (providers.get("manus")?.available === true) {
        entries.push({
          id: "manus", mode: "agent", available: true,
          configured: providers.get("manus")?.configured === true,
          capabilities: [...manusAgent.capabilities]
        });
      }
      for (const [id, agent] of textAgents) {
        entries.push({
          id, mode: "text", available: true,
          configured: providers.get(id)?.configured === true,
          capabilities: [...agent.capabilities]
        });
      }
      return entries;
    }
  });
}
