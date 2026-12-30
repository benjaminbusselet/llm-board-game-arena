// Access to models: "provider:model" becomes a client that can answer a conversation.
// Nothing here depends on the rules of the game.
import { getProvider } from './providers.js';

export const MAX_ATTEMPTS = 3; // Attempts given to the model to return a valid answer.
export const TEMPERATURE = 0.2;
const TIMEOUT_MS = 60_000;
const BACKOFF_SECONDS = [5, 15, 45]; // Wait before each new attempt after a temporary outage.

export function createClient(spec) {
    const [providerName, ...modelParts] = spec.split(':');
    const model = modelParts.join(':'); // Free OpenRouter models end with ":free".
    if (!model) throw new Error(`Format attendu : fournisseur:modèle (reçu : ${spec})`);
    const provider = getProvider(providerName);

    return {
        id: spec,
        // Returns { content, usage, waits, limits, latencyMs, waitMs }. Throws if the provider is still down after the retries.
        // latencyMs is the response time of the model, without the waits imposed by the provider (waitMs).
        async ask(messages) {
            const start = performance.now();
            const reply = await chat(provider, model, messages);
            const waitMs = reply.waits.reduce((sum, wait) => sum + wait.seconds * 1000, 0);
            return { ...reply, waitMs, latencyMs: Math.round(performance.now() - start) - waitMs };
        },
        // Short call before a fight: no use starting if the model does not answer.
        async check() {
            await chat(provider, model, [{ role: 'user', content: 'Réponds uniquement par {"ok":true}' }], 1);
        },
    };
}

// Headers with which a provider announces its limits (Groq, Cohere). Google, NVIDIA and OpenRouter return none.
const LIMIT_HEADER = /ratelimit-limit|call-limit$/i;

// `waits` adds up the waits imposed by the provider: they are part of the constraints measured.
async function chat(provider, model, messages, retries = 3, attempt = 0, waits = []) {
    const response = await fetch(`${provider.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${provider.apiKey}`,
            ...provider.headers,
        },
        body: JSON.stringify({ model, messages, temperature: TEMPERATURE }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(error => {
        // Timeout or network cut: treated as a temporary outage while attempts remain.
        if (retries === 0) throw error;
        return { status: 0, headers: new Headers(), reason: error.message };
    });

    // Per-minute quota exceeded or temporary outage (5xx, timeout): wait, then try again.
    const transient = response.status === 429 || response.status >= 500 || response.status === 0;
    if (transient && retries > 0) {
        const backoff = BACKOFF_SECONDS[attempt] ?? BACKOFF_SECONDS.at(-1);
        const waitSeconds = Number(response.headers.get('retry-after')) || (response.status === 429 ? 20 : backoff);
        console.warn(`${response.status || response.reason} sur ${model}, nouvel essai dans ${waitSeconds} s`);
        await new Promise(resolve => setTimeout(resolve, waitSeconds * 1000));
        waits.push({ status: response.status || 'timeout', seconds: waitSeconds });
        return chat(provider, model, messages, retries - 1, attempt + 1, waits);
    }
    if (!response.ok) {
        throw new Error(`HTTP ${response.status} : ${(await response.text()).slice(0, 300)}`);
    }
    const data = await response.json();
    const limits = Object.fromEntries([...response.headers].filter(([name]) => LIMIT_HEADER.test(name)));
    return { content: data.choices?.[0]?.message?.content, usage: data.usage, waits, limits };
}
