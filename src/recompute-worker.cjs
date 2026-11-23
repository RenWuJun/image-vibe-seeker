const { parentPort, workerData } = require("node:worker_threads");
const vectors = new Float32Array(workerData.vectors);
const norms = new Float64Array(workerData.norms);
const stopped = new Int32Array(workerData.stopped);
const { dimension, count } = workerData;

// Exact cosine distances, with the same float32 inputs, double accumulation,
// zero-vector rule and clamping as database.cjs. No N-by-N distance matrix.
parentPort.on("message", (targets) => {
  try {
    const results = [];
    for (const target of targets) {
      const indices = [],
        distances = [];
      const offset = target * dimension;
      for (let candidate = 0; candidate < count; candidate++) {
        if ((candidate & 255) === 0 && Atomics.load(stopped, 0))
          throw new Error("Cancelled");
        if (candidate === target) continue;
        let dot = 0;
        const other = candidate * dimension;
        for (let d = 0; d < dimension; d++)
          dot += vectors[offset + d] * vectors[other + d];
        const dist =
          norms[target] && norms[candidate]
            ? Math.max(
                0,
                Math.min(
                  2,
                  1 - dot / Math.sqrt(norms[target] * norms[candidate]),
                ),
              )
            : 1;
        // Keep just ten neighbors. Candidate order is ID order, preserving
        // SQLite's tie order without sorting every image in the library.
        let position = distances.length;
        while (position > 0 && dist < distances[position - 1]) position--;
        if (position >= 10) continue;
        distances.splice(position, 0, dist);
        indices.splice(position, 0, candidate);
        if (indices.length > 10) {
          indices.pop();
          distances.pop();
        }
      }
      results.push({ target, indices, distances });
    }
    parentPort.postMessage({ results });
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
});
