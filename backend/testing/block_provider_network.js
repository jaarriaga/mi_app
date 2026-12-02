// Los tests npm no pueden contactar PayPal/GestoPago accidentalmente.
// Los transports mock inyectados no usan este fetch. Solo HTTP de loopback para Express.
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw Error('EXTERNAL_NETWORK_BLOCKED_IN_TESTS');
  }
  return nativeFetch(input, options);
};
