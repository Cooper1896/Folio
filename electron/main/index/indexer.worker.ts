import { parentPort } from 'node:worker_threads';
import { IndexerEngine } from './indexerEngine';
import type { WorkerEventMessage, WorkerRpcRequest, WorkerRpcResponse } from './rpc';

if (!parentPort) {
  throw new Error('indexer.worker must be launched as a worker_threads Worker');
}

const port = parentPort;
const engine = new IndexerEngine();

engine.setProgressListener((payload) => {
  const ev: WorkerEventMessage = { event: 'progress', payload };
  port.postMessage(ev);
});

port.on('message', async (msg: WorkerRpcRequest) => {
  if (!msg || typeof msg.id !== 'number' || typeof msg.method !== 'string') return;
  try {
    const data = await engine.dispatch(msg.method, msg.params);
    const res: WorkerRpcResponse = { id: msg.id, ok: true, data };
    port.postMessage(res);
  } catch (e) {
    const res: WorkerRpcResponse = {
      id: msg.id,
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
    port.postMessage(res);
  }
});
