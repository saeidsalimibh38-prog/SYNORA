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


/**
 * Registry consumed by createHubKernel. It exposes only agents that are
 * configured for this runtime; transport handlers remain outside this layer.
 */
export function createHubAgentRegistry(env, { manus = {} } = {}) {
  const provider = listProviders(env).find(item => item.id === "manus");
  const agent = createManusAgent({ env, ...manus });
  return Object.freeze({
    async get(agentId) {
      if (agentId !== "manus" || provider?.available !== true) return null;
      return agent;
    },
    list() {
      return [{
        id: "manus",
        mode: "agent",
        available: provider?.available === true,
        configured: provider?.configured === true,
        capabilities: [...agent.capabilities]
      }];
    }
  });
}
