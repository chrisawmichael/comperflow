import { Ollama } from 'ollama-client';

const ollama = new Ollama({
  apiKey: 'your-api-key',
  model: 'qwen2.5:72b'
});

async function processCompetitionData(data: string) {
  const response = await ollama.generate(data);
  console.log('Processed data:', response);
}

// Example usage
processCompetitionData('Sample competition data');
