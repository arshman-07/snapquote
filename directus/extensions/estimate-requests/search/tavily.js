/**
 * Web search via Tavily, the dev-time price grounding (BACKEND.md "Estimation
 * model & price grounding"). Gemini's own Google Search grounding needs
 * billing, so the server searches and hands the snippets to the model.
 *
 * API (verified against https://docs.tavily.com/documentation/api-reference/endpoint/search):
 * POST https://api.tavily.com/search, `Authorization: Bearer <key>`, JSON body
 * with `query`; the response has `results[]` of { title, url, content, score }.
 * A "basic" search costs 1 credit of the free tier's 1,000 a month.
 *
 * The key travels only in the Authorization header and is never logged.
 */

const TAVILY_URL = 'https://api.tavily.com/search';
const TIMEOUT_MS = 15000;
const MAX_RESULTS = 5;

// Snippets are trimmed before they reach the model: a price is a short
// phrase, and whole pages would multiply the pricing call's token count.
const SNIPPET_MAX = 600;

export function createTavilySearch({ apiKey }) {
  /**
   * One search. Resolves to [{ title, url, content }], possibly empty.
   * Throws on HTTP or network failure; the caller decides whether that's
   * fatal (it isn't: an unsearchable item falls back to an AI estimate).
   */
  return async function search(query) {
    const response = await fetch(TAVILY_URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        search_depth: 'basic',
        topic: 'general',
        country: 'united states',
        max_results: MAX_RESULTS,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    // 401 = bad key, 429 = rate limited, 432 = monthly credits used up.
    if (!response.ok) throw new Error('Tavily search failed with HTTP ' + response.status);

    const body = await response.json();
    const results = Array.isArray(body?.results) ? body.results : [];

    return results
      .filter((result) => typeof result?.url === 'string' && typeof result?.content === 'string')
      .map((result) => ({
        title: typeof result.title === 'string' ? result.title : '',
        url: result.url,
        content: result.content.slice(0, SNIPPET_MAX),
      }));
  };
}
