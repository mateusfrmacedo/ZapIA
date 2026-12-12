// O processo separado mantém a janela responsiva durante a conversão.
import('../src/index.js').catch(error => {
  process.parentPort.postMessage({ type: 'status', status: 'error', detail: error.message });
  process.exit(1);
});
