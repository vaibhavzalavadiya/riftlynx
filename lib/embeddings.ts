import { openRouterAttribution } from "./brand";

/**
 * Embeddings helper for OpenAI text-embedding-3-small (1536 dimensions).
 * Supports standard OpenAI API or OpenRouter API as fallback.
 */

const OPENAI_EMBEDDING_URL = "https://api.openai.com/v1/embeddings";
const OPENROUTER_EMBEDDING_URL = "https://openrouter.ai/api/v1/embeddings";

export async function generateEmbedding(text: string): Promise<number[]> {
  const openaiKey = process.env.OPENAI_API_KEY;
  const openrouterKey = process.env.OPENROUTER_API_KEY;

  if (!openaiKey && !openrouterKey) {
    throw new Error(
      "Missing OPENAI_API_KEY (or OPENROUTER_API_KEY) in .env.local for generating embeddings."
    );
  }

  const cleanText = text.replace(/\n+/g, " ").trim();

  // Try OpenAI first if key is present
  if (openaiKey) {
    try {
      const res = await fetch(OPENAI_EMBEDDING_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: "text-embedding-3-small",
          input: cleanText,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const embedding = data?.data?.[0]?.embedding;
        if (Array.isArray(embedding)) {
          return embedding;
        }
      } else {
        const errText = await res.text();
        console.warn(`OpenAI embedding failed (${res.status}): ${errText}`);
      }
    } catch (err) {
      console.warn("Error calling OpenAI embeddings:", err);
    }
  }

  // Fallback to OpenRouter if OpenAI didn't succeed or key wasn't provided
  if (openrouterKey) {
    const res = await fetch(OPENROUTER_EMBEDDING_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${openrouterKey}`,
        ...openRouterAttribution(),
      },
      body: JSON.stringify({
        model: "openai/text-embedding-3-small",
        input: cleanText,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Embedding API error (${res.status}): ${errText}`);
    }

    const data = await res.json();
    const embedding = data?.data?.[0]?.embedding;
    if (Array.isArray(embedding)) {
      return embedding;
    }
  }

  throw new Error("Failed to generate embedding from available providers.");
}

/**
 * Batch generate embeddings for an array of texts.
 */
export async function generateEmbeddingsBatch(texts: string[]): Promise<number[][]> {
  const results: number[][] = [];
  for (const text of texts) {
    const emb = await generateEmbedding(text);
    results.push(emb);
  }
  return results;
}
