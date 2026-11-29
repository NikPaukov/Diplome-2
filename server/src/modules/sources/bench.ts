// NFR-4 measurement: retrieval over 1250 chunks × 384 dimensions (formula 3.1), with the real embedding model.
// Run: npx tsx src/modules/sources/bench.ts   (starts a throw-away in-memory MongoDB; the model loads from server/.data/models)
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Types } from 'mongoose';
import { Chunk } from '../../models/chunk';
import { getSettings } from '../../models/settings';
import { embedder } from './embed';
import { dot, retrieve } from './service';

const CHUNKS = 1250;
const RUNS = 20;
const mongo = await MongoMemoryServer.create();
await mongoose.connect(mongo.getUri());

const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
async function time(fn: () => unknown, runs = RUNS) {
  const ms: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    await fn();
    ms.push(performance.now() - t);
  }
  return `median ${median(ms).toFixed(2)} ms, max ${Math.max(...ms).toFixed(2)} ms`;
}

let t = performance.now();
await embedder.embed(['warm-up'], 'query');
console.log(`model load (from cache) + first call: ${(performance.now() - t).toFixed(0)} ms`);

const sample = 'Рекурсія — це спосіб визначення функції через саму себе. Recursion needs a base case. '.repeat(12).slice(0, 1000);
t = performance.now();
await embedder.embed(Array(16).fill(sample), 'passage');
console.log(`passage embedding, batch of 16 × 1000 chars: ${((performance.now() - t) / 16).toFixed(1)} ms per chunk`);

// Random unit vectors cost the same to score as real ones; only the count and dimension matter here.
const course = new Types.ObjectId();
const source = new Types.ObjectId();
const unit = () => {
  const v = Array.from({ length: 384 }, () => Math.random() - 0.5);
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};
await Chunk.insertMany(Array.from({ length: CHUNKS }, (_, order) => ({ course, source, order, text: sample, embedding: unit() })));
await getSettings();

const query = 'Як базовий випадок зупиняє рекурсію?';
const [q] = await embedder.embed([query], 'query');
const chunks = await Chunk.find({ course }, { source: 1, text: 1, embedding: 1 }).lean();
console.log(`chunks: ${chunks.length} × ${chunks[0].embedding!.length} dims`);
console.log(`query embedding:            ${await time(() => embedder.embed([query], 'query'))}`);
console.log(`load chunks from MongoDB:   ${await time(() => Chunk.find({ course }, { source: 1, text: 1, embedding: 1 }).lean())}`);
console.log(`similarity + top-K (memory): ${await time(() => chunks.map((c) => dot(q, c.embedding!)).sort((a, b) => b - a).slice(0, 5))}`);
console.log(`retrieve() end to end:      ${await time(() => retrieve(String(course), query))}`);

await mongoose.disconnect();
await mongo.stop();
