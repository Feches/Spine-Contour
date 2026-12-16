const http = require('node:http');

// 'cpu', or a GPU's PCI identity as backend/processors.py names it. The same pattern is in
// renderer/data/processing.js, which cannot require this file.
const PROCESSOR_ID = /^(?:cpu|gpu:[0-9a-f]{4,8}:[0-9a-f]{4,8}(?::(?:[2-9]|[1-9][0-9]))?)$/;

function normalizePerformance(value) {
  const mode = value?.mode ?? 'standard';
  const cpuThreads = value?.cpuThreads ?? 2;
  const cropLocalizer = value?.cropLocalizer === undefined ? true : value.cropLocalizer;
  const toolbarRemoval = value?.toolbarRemoval === undefined ? false : value.toolbarRemoval;
  // Saved preview accelerator selections migrate to the supported CPU runtime.
  const savedProcessor = value?.processor === undefined ? 'cpu' : value.processor;
  const processor = typeof savedProcessor === 'string' && /^cuda:GPU-[0-9a-fA-F-]+$/.test(savedProcessor)
    ? 'cpu' : savedProcessor;
  if (!['standard', 'low-memory'].includes(mode) || !Number.isInteger(cpuThreads) || cpuThreads < 1 || cpuThreads > 4
    || typeof cropLocalizer !== 'boolean'
    || typeof toolbarRemoval !== 'boolean'
    || typeof processor !== 'string' || !PROCESSOR_ID.test(processor)) {
    throw new Error('Invalid processing settings.');
  }
  // Saved crop-method and view-selection preferences are retired: every film is
  // routed by the region detector. They are dropped, not validated.
  return { mode, cpuThreads, cropLocalizer, toolbarRemoval, processor };
}

// The backend's GET /processors body, reduced to what Settings shows. Anything malformed is
// dropped, and the CPU is always offered first.
function normalizeProcessors(body) {
  const listed = Array.isArray(body?.processors) ? body.processors : [];
  const gpus = listed.filter((item) => item?.kind === 'gpu' && typeof item.id === 'string' && item.id !== 'cpu'
    && PROCESSOR_ID.test(item.id) && typeof item.name === 'string' && item.name.trim());
  return [{ id: 'cpu', kind: 'cpu', name: 'CPU' },
    ...gpus.map((item) => ({ id: item.id, kind: 'gpu', name: item.name.trim() }))];
}

// Node's default fetch header deadline is unsuitable for long local inference.
// The streaming route sends a heartbeat every two seconds. There is no total
// job deadline; an idle/dead connection still fails, and cancellation closes it.
async function postForm(url, form, { signal, onProgress, idleMs = 60000 } = {}) {
  const encoded = new Request(url, { method: 'POST', body: form });
  const bytes = Buffer.from(await encoded.arrayBuffer());
  if (signal?.aborted) throw new Error('Processing cancelled.');
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', cancel);
      error ? reject(error) : resolve(result);
    };
    const request = http.request(url, {
      method: 'POST', headers: { 'content-type': encoded.headers.get('content-type'), 'content-length': bytes.length },
    }, async (response) => {
      response.setEncoding('utf8');
      let buffer = '';
      try {
        const streaming = response.headers['content-type']?.includes('application/x-ndjson');
        for await (const chunk of response) {
          buffer += chunk;
          if (!streaming) continue;
          let newline;
          while ((newline = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, newline);
            buffer = buffer.slice(newline + 1);
            if (!line.trim()) continue;
            const event = JSON.parse(line);
            if (event.type === 'result') { finish(null, event.result); return; }
            if (event.type === 'error') throw new Error(event.message || 'Processing failed.');
            if (event.type === 'progress' || event.type === 'heartbeat') onProgress?.(event);
          }
        }
        if (streaming) throw new Error('Processing connection ended before a result was received.');
        const result = JSON.parse(buffer);
        if (response.statusCode < 200 || response.statusCode >= 300) {
          throw new Error(typeof result.detail === 'string' ? result.detail : `Processing failed (${response.statusCode}).`);
        }
        finish(null, result);
      } catch (error) { finish(error); }
    });
    const cancel = () => request.destroy(new Error('Processing cancelled.'));
    signal?.addEventListener('abort', cancel, { once: true });
    request.setTimeout(idleMs, () => request.destroy(new Error('The processing worker stopped responding.')));
    request.on('error', (error) => finish(error));
    request.end(bytes);
  });
}

// A minute, so a slow machine is not cut off (final review FW-3). The call goes through node:http, not the global fetch:
// Electron 44's fetch costs about 14 ms a call in the main process, and an import measures hundreds of films. Every
// rejection keeps the wording fetch gave it, so the editor's toasts and a re-run's stored processingError do not change.
const MEASURE_TIMEOUT_MS = 60000;

function measureGeometry({ baseUrl, geometry, timeoutMs = MEASURE_TIMEOUT_MS }) {
  const body = Buffer.from(JSON.stringify(geometry), 'utf8');
  const signal = AbortSignal.timeout(timeoutMs);
  return new Promise((resolve, reject) => {
    let settled = false;
    let request;
    let responded = false;
    const onAbort = () => request?.destroy();
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      error ? reject(error) : resolve(value);
    };
    const parse = (text) => { try { return { value: JSON.parse(text) }; } catch (error) { return { error }; } };
    request = http.request(`${baseUrl}/measure`, {
      method: 'POST',
      agent: false,
      headers: { 'content-type': 'application/json', 'content-length': body.length },
    }, (response) => {
      responded = true;
      const ok = response.statusCode >= 200 && response.statusCode < 300;
      const chunks = [];
      let bodyError = null;
      let ended = false;
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', (error) => { bodyError = error; });
      response.on('end', () => { ended = true; });
      response.on('close', () => {
        try {
          const failed = bodyError || !ended || !response.complete;
          if (ok) {
            if (signal.aborted && failed) return finish(signal.reason);
            if (failed) return finish(new TypeError('terminated'));
            const parsed = parse(new TextDecoder('utf-8').decode(Buffer.concat(chunks)));
            return parsed.error ? finish(parsed.error) : finish(null, parsed.value);
          }
          const parsed = failed ? { error: true } : parse(new TextDecoder('utf-8').decode(Buffer.concat(chunks)));
          const detail = parsed.error ? {} : parsed.value;
          finish(new Error(detail.detail || `Measurement update failed with status ${response.statusCode}.`));
        } catch (error) {
          finish(error);
        }
      });
    });
    // Once a response has started, its own 'error'/'close' path settles the call (fetch: 'terminated' or the status sentence).
    request.on('error', () => responded || finish(signal.aborted ? signal.reason : new TypeError('fetch failed')));
    signal.addEventListener('abort', onAbort, { once: true });
    request.end(body);
  });
}

module.exports = { postForm, normalizePerformance, normalizeProcessors, measureGeometry, MEASURE_TIMEOUT_MS };
