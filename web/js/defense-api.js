// One ordered channel for snapshots and commands. No optimistic gameplay changes.
window.DefenseApi = (() => {
  let latest = null;
  let tail = Promise.resolve();
  let listener = () => {};
  function enqueue(operation) {
    const result = tail.then(operation);
    tail = result.catch(() => {});
    return result;
  }
  async function request(method, body) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(`/api/defense${method === 'POST' ? '/commands' : ''}`, {
        method, credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) {
        let detail = `Server unavailable (${response.status})`;
        try { detail = (await response.json()).detail || detail; } catch { /* Non-JSON error. */ }
        throw new Error(detail);
      }
      latest = await response.json();
      listener(latest);
      return latest;
    } catch (error) {
      // A timed-out command may have committed. Refresh before the next action; never replay it.
      latest = null;
      throw error;
    } finally { clearTimeout(timeout); }
  }
  return {
    onState(callback) { listener = callback; },
    load() { return enqueue(() => request('GET')); },
    command(action, values = {}) {
      return enqueue(async () => {
        if (!latest) await request('GET');
        return request('POST', { ...values, action, runId: latest.runId, revision: latest.revision });
      });
    },
  };
})();
