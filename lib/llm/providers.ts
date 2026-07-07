import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import type { ModelRef, ProviderName } from "./config";

// Lazily-created provider instances (env is read once, on first use).
const cache = new Map<ProviderName, (model: string) => LanguageModel>();

function factory(provider: ProviderName): (model: string) => LanguageModel {
  const cached = cache.get(provider);
  if (cached) return cached;

  let fn: (model: string) => LanguageModel;
  switch (provider) {
    case "google": {
      const google = createGoogleGenerativeAI();
      fn = (m) => google(m);
      break;
    }
    case "groq": {
      const groq = createGroq();
      fn = (m) => groq(m);
      break;
    }
    case "openrouter": {
      const openrouter = createOpenAICompatible({
        name: "openrouter",
        baseURL: "https://openrouter.ai/api/v1",
        apiKey: process.env.OPENROUTER_API_KEY,
      });
      fn = (m) => openrouter(m);
      break;
    }
    case "github": {
      const github = createOpenAICompatible({
        name: "github",
        baseURL: "https://models.github.ai/inference",
        apiKey: process.env.GITHUB_TOKEN,
      });
      fn = (m) => github(m);
      break;
    }
    case "ollama": {
      const ollama = createOpenAICompatible({
        name: "ollama",
        baseURL: process.env.OLLAMA_BASE_URL ?? "http://localhost:11434/v1",
        apiKey: "ollama",
      });
      fn = (m) => ollama(m);
      break;
    }
  }
  cache.set(provider, fn);
  return fn;
}

export function modelFor(ref: ModelRef): LanguageModel {
  return factory(ref.provider)(ref.model);
}
