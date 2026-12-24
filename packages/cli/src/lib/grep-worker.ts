type Hit = { line: number; content: string };
type SearchResult = { hits: Hit[]; count: number };

// Self-contained so the same code runs from source and from a single Bun bundle.
// Neither the pattern nor file contents are interpolated into the worker source.
function searchWorker() {
  const self = globalThis as unknown as {
    onmessage: (event: { data: { pattern?: string; content: string; limit: number } }) => void;
    postMessage: (result: SearchResult | { error: string }) => void;
  };
  let regex: RegExp;
  self.onmessage = ({ data }) => {
    try {
      if (typeof data.pattern === "string") {
        regex = new RegExp(data.pattern);
        self.postMessage({ hits: [], count: 0 });
        return;
      }
      const hits: Hit[] = [];
      let count = 0;
      let line = 0;
      for (const text of data.content.split(/\r?\n/)) {
        line++;
        if (!regex.test(text)) continue;
        count++;
        if (hits.length < data.limit) {
          const content = text.length > 400 ? text.slice(0, 400) + "… (truncated)" : text;
          hits.push({ line, content });
        }
      }
      self.postMessage({ hits, count });
    } catch {
      self.postMessage({ error: "Invalid grep regex or search failed" });
    }
  };
}

export async function withGrepWorker<T>(
  pattern: string,
  signal: AbortSignal | undefined,
  search: (scan: (content: string, limit: number) => Promise<SearchResult>, stop: AbortSignal) => Promise<T>,
) {
  signal?.throwIfAborted();
  if (pattern.length > 512) throw new Error("Grep regex exceeds 512 characters");
  const url = URL.createObjectURL(new Blob(["(", searchWorker.toString(), ")()"], { type: "text/javascript" }));
  const worker = new Worker(url);
  const deadline = AbortSignal.timeout(10_000);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  async function request(data: object): Promise<SearchResult> {
    stop.throwIfAborted();
    const { promise, resolve, reject } = Promise.withResolvers<SearchResult>();
    const cancel = () => reject(stop.reason);
    const timer = setTimeout(() => reject(new Error("Grep regex timed out")), 1_000);
    try {
      stop.addEventListener("abort", cancel, { once: true });
      worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
      worker.onerror = () => reject(new Error("Grep worker failed"));
      worker.postMessage(data);
      return await promise;
    } finally {
      clearTimeout(timer);
      stop.removeEventListener("abort", cancel);
    }
  }
  try {
    await request({ pattern });
    return await search((content, limit) => request({ content, limit }), stop);
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
}
