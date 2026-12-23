/**
 * Ink writing assistant: one chat call to the YCRC-hosted model.
 * The ycrc-llm module (loaded by scripts/run-ink.sh) provides
 * OPENAI_BASE_URL / OPENAI_API_KEY — nothing is hard-coded here, so the
 * endpoint can move without touching this file.
 */

const ACTIONS: Record<string, string> = {
  continue:
    'You continue a scientific manuscript paragraph exactly where it stops. ' +
    'Write only the continuation (2-4 sentences) in the same voice, tense and ' +
    'terminology. No preamble, no quotes, no headings, no citation keys you ' +
    'were not given.',
  rewrite:
    'Rewrite the paragraph below more clearly for a journal manuscript. Keep ' +
    'every factual claim, number and [@cite] marker exactly. Return only the ' +
    'rewritten paragraph.',
  shorten:
    'Shorten the paragraph below by about a third without losing key claims ' +
    'or [@cite] markers. Return only the shortened paragraph.',
};

export interface AskResult {
  ok: boolean;
  text?: string;
  errors?: string;
}

export async function askModel(action: string, text: string): Promise<AskResult> {
  const sys = ACTIONS[action];
  if (!sys) return { ok: false, errors: `unknown action: ${action} (continue|rewrite|shorten)` };
  const base = (process.env.OPENAI_BASE_URL ?? '').replace(/\/+$/, '');
  const key = process.env.OPENAI_API_KEY ?? '';
  if (!base || !key)
    return {
      ok: false,
      errors: 'assistant off — start Ink via start.sh (it loads the ycrc-llm module)',
    };
  if (!text.trim()) return { ok: false, errors: 'nothing to work on — the paragraph is empty' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90_000);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: 'ycrc-local',
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: text.slice(0, 6000) },
        ],
      }),
      signal: ctrl.signal,
    });
    if (!res.ok)
      return { ok: false, errors: `model HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const out = j.choices?.[0]?.message?.content?.trim();
    return out ? { ok: true, text: out } : { ok: false, errors: 'empty model reply' };
  } catch (e) {
    return {
      ok: false,
      errors: e instanceof Error && e.name === 'AbortError' ? 'model timed out (90 s)' : `model call failed: ${String(e)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
