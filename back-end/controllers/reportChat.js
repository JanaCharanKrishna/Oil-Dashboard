// controllers/reportChat.js
import { GoogleGenAI } from "@google/genai";
import "dotenv/config";


const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

export async function reportChatHandler(req, res) {
  try {
    const { message, context } = req.body;

    if (!message) {
      return res.status(400).json({ error: "Message is required" });
    }

    // Build a SYSTEM-style prompt with well context
    const prompt = `
You are an oil & gas wellsite analytics assistant.

Context:
${context || "No additional context provided"}

User question:
${message}

Give a clear, operator-friendly answer.
    `;

    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
    });

    res.json({
      reply: response.text,
      model: "gemini-3-flash-preview",
    });

  } catch (err) {
    res.status(500).json({
      error: "AI chat failed",
      detail: err.message,
    });
  }
}
