import { GoogleGenAI } from "@google/genai";

const provider = process.env.AI_PROVIDER || "ollama";

// Gemini client (lazy use)
let gemini = null;
if (provider === "gemini") {
  gemini = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
  });
}

export async function runAI(prompt) {
  if (provider === "ollama") {
    return runOllama(prompt);
  }
  return runGemini(prompt);
}

async function runOllama(prompt) {
  const res = await fetch(`${process.env.OLLAMA_URL}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OLLAMA_MODEL || "llama3",
      prompt,
      stream: false,
    }),
  });

  const data = await res.json();
  return data.response;
}

async function runGemini(prompt) {
  const response = await gemini.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: prompt,
  });
  return response.text;
}
