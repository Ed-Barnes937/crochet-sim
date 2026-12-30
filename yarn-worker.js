// Threads and tightens the yarn away from the page, so the page stays quick.
import { threadFabric, assemble } from './assemble.js';

onmessage = ({ data: { kind, fabric, model, yarns } }) => {
  // Only the finished strand is shown, so nothing on the page changes size.
  const result = kind === 'thread' ? threadFabric(fabric, (done) => postMessage({ done })) : assemble(model, yarns);
  postMessage({ done: 1, result });
};
