import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

const modelId = process.env.RERANKER_MODEL || "Xenova/ms-marco-MiniLM-L-6-v2";

async function loadModel(modelCache) {
    const { AutoModelForSequenceClassification, AutoTokenizer, env } = await import(pathToFileURL(workerData.runtimePath).href);
    env.allowLocalModels = false;
    env.useBrowserCache = false;
    if (process.env.VERCEL || process.env.NODE_ENV === "production") {
        env.cacheDir = "/tmp/.transformers_cache";
    }
    if (modelCache) {
        env.remoteHost = modelCache;
        env.remotePathTemplate = "{model}/";
    }
    const tokenizer = await AutoTokenizer.from_pretrained(modelId);
    const model = await AutoModelForSequenceClassification.from_pretrained(modelId, { quantized: true });
    return { tokenizer, model };
}

let modelPromise;
parentPort.on("message", async request => {
    try {
        const instance = await (modelPromise ??= loadModel(request.modelCache).catch(error => {
            console.warn("Cross-encoder model initialization failed:", error);
            return null;
        }));
        if (!instance) {
            parentPort.postMessage(null);
            return;
        }
        const { tokenizer, model } = instance;
        if (request.kind === "warm") {
            parentPort.postMessage([]);
            return;
        }

        const { query, passages, deadline } = request;
        if (Date.now() >= deadline) {
            parentPort.postMessage(null);
            return;
        }
        const inputs = await tokenizer(Array(passages.length).fill(query), {
            text_pair: passages,
            padding: true,
            truncation: true,
            max_length: 384,
        });
        if (Date.now() >= deadline) {
            parentPort.postMessage(null);
            return;
        }
        const { logits } = await model(inputs);
        parentPort.postMessage(Array.from(logits.data));
    } catch (error) {
        console.warn("Cross-encoder inference failed:", error);
        parentPort.postMessage(null);
    }
});
