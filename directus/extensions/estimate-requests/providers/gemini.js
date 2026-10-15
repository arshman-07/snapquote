/**
 * The Gemini provider: development runtime (BACKEND.md "Estimation model &
 * price grounding"), Gemini Flash on the free tier plus Tavily search.
 *
 * Per tier it makes two structured-output calls with server-side price
 * lookup in between (see pricing.js for why there is no tool-calling loop):
 *
 *   1. proposal: items, quantities, search queries, assumptions, and labour
 *      or photo notes when asked. Photos are attached as inline images.
 *   2. pricing: the search snippets for uncached items in, one price each out.
 *
 * Everything Gemini-specific (endpoint, request shape, response parsing,
 * token accounting) stays in this file and gemini-prompts.js.
 *
 * REST API, verified 2026-10-14 against:
 *   https://ai.google.dev/api/generate-content           (generateContent, usageMetadata, finishReason)
 *   https://ai.google.dev/gemini-api/docs/generate-content/structured-output (schema keywords)
 *   https://ai.google.dev/gemini-api/docs/models         (model ids)
 *   https://ai.google.dev/gemini-api/docs/pricing        (free tier availability)
 * POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
 * with the key in the `x-goog-api-key` header (never the URL, so it can't
 * end up in a logged error), and `generationConfig.responseMimeType:
 * "application/json"` + `responseJsonSchema` for structured output. (The
 * structured-output page now also shows a newer `generationConfig.
 * responseFormat.text: { mimeType, schema }` form; the official SDKs still
 * send the two fields used here.)
 *
 * ⚠️ The free tier lets Google use prompts to improve its products. Dev runs
 * test jobs only; launch moves to a paid tier (docs/BACKEND.md).
 */

import {
  PRICING_SCHEMA,
  PRICING_SYSTEM_PROMPT,
  PROPOSAL_SYSTEM_PROMPT,
  buildPricingPrompt,
  buildProposalPrompt,
  proposalSchema,
} from './gemini-prompts.js';

// Used when ESTIMATE_MODEL is empty. Current stable Flash, on the free tier.
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

// A proposal with photos and thinking can take a while; past this, give up
// and let the tier fail rather than hold the claim indefinitely.
const TIMEOUT_MS = 90000;

// Gemini error bodies are { error: { code, message, status } }; the message
// is logged (trimmed), it never contains the key.
const ERROR_DETAIL_MAX = 300;

export function createGeminiProvider({ apiKey, model, pricer }) {
  async function estimateTier({ tier, inputs, geometry, photos, wantLabour }) {
    const usage = { tokensIn: 0, tokensOut: 0, searches: 0 };
    const withPhotoNotes = photos.length > 0;

    try {
      const proposal = await generateJson({
        apiKey,
        model,
        systemPrompt: PROPOSAL_SYSTEM_PROMPT,
        userPrompt: buildProposalPrompt({ tier, inputs, geometry, photoCount: photos.length, wantLabour }),
        images: photos,
        schema: proposalSchema({ withPhotoNotes, wantLabour }),
        usage,
      });
      assertProposalShape(proposal);

      const { items, searches } = await pricer.priceItems(proposal.items, {
        zip: inputs.zip,
        extractPrices: (candidates) => extractPrices(candidates, usage),
      });
      usage.searches += searches;

      return {
        package: {
          title: proposal.title,
          tagline: proposal.tagline,
          assumptions: proposal.assumptions,
          items,
        },
        labour: wantLabour ? (proposal.labour ?? null) : null,
        photoNotes: withPhotoNotes ? (proposal.photoNotes ?? null) : null,
        usage,
      };
    } catch (error) {
      // Tokens already spent still belong in the cost log (see providers/index.js).
      error.usage = usage;
      throw error;
    }
  }

  async function extractPrices(candidates, usage) {
    const answer = await generateJson({
      apiKey,
      model,
      systemPrompt: PRICING_SYSTEM_PROMPT,
      userPrompt: buildPricingPrompt(candidates),
      images: [],
      schema: PRICING_SCHEMA,
      usage,
    });
    return answer.prices;
  }

  return { name: 'gemini', model, estimateTier };
}

/**
 * One generateContent call with structured JSON output. Adds the call's
 * token counts to `usage` and resolves to the parsed JSON. Throws on HTTP
 * errors, blocked prompts, truncated or non-JSON output.
 */
async function generateJson({ apiKey, model, systemPrompt, userPrompt, images, schema, usage }) {
  const response = await fetch(API_BASE + encodeURIComponent(model) + ':generateContent', {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }, ...images.map(toImagePart)] }],
      // No temperature override: Google recommends the default for Gemini 3.
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error('Gemini HTTP ' + response.status + ': ' + (await errorDetail(response)));
  }

  const body = await response.json();
  addUsage(usage, body.usageMetadata);

  const candidate = body.candidates?.[0];
  if (!candidate) {
    throw new Error('Gemini returned no candidate (blockReason: ' + (body.promptFeedback?.blockReason ?? 'none') + ')');
  }
  // Anything but STOP (MAX_TOKENS, SAFETY, …) means the JSON may be cut off
  // or missing, so it isn't trusted even if it happens to parse.
  if (candidate.finishReason !== 'STOP') {
    throw new Error('Gemini stopped early: finishReason ' + candidate.finishReason);
  }

  // Thought summaries (thought: true) aren't part of the answer.
  const parts = candidate.content?.parts ?? [];
  const text = parts
    .filter((part) => typeof part.text === 'string' && !part.thought)
    .map((part) => part.text)
    .join('');

  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Gemini returned text that is not valid JSON');
  }
}

function toImagePart(photo) {
  return { inlineData: { mimeType: photo.mimeType, data: photo.data } };
}

// Thinking tokens are billed as output, so they count towards tokensOut.
function addUsage(usage, metadata) {
  if (!metadata) return;
  usage.tokensIn += metadata.promptTokenCount ?? 0;
  usage.tokensOut += (metadata.candidatesTokenCount ?? 0) + (metadata.thoughtsTokenCount ?? 0);
}

async function errorDetail(response) {
  try {
    const body = await response.json();
    return String(body?.error?.message ?? 'no message').slice(0, ERROR_DETAIL_MAX);
  } catch {
    return 'unreadable error body';
  }
}

// Just enough shape for pricing to work with; result.js does the full
// validation once prices are attached.
function assertProposalShape(proposal) {
  const items = proposal?.items;
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Gemini proposal has no items');
  }
  for (const item of items) {
    if (typeof item?.name !== 'string' || typeof item?.quantityUnit !== 'string') {
      throw new Error('Gemini proposal has an item without a name or unit');
    }
  }
}
