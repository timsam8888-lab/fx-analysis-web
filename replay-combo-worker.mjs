import { analyzeCombos } from './replay-combo-engine.mjs?v=2';

self.onmessage = ({ data }) => {
  try {
    for (const [symbol, rows] of Object.entries(data.products)) {
      self.postMessage({ result: analyzeCombos({ ...data.options, symbol, rows }) });
    }
    self.postMessage({ done: true });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
