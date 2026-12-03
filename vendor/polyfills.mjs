// Small polyfills so pdf.js also runs on older iPhones (Safari before 17.4 lacks Promise.withResolvers).
// Imported by the page and, via worker.mjs, by the pdf.js web worker (a worker has its own globals).
if (!Promise.withResolvers) {
  Promise.withResolvers = function withResolvers() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
}
if (!Array.prototype.at) {
  Object.defineProperty(Array.prototype, 'at', {
    value(n) { n = Math.trunc(n) || 0; if (n < 0) n += this.length; return this[n]; },
    writable: true, configurable: true,
  });
}
if (typeof Uint8Array !== 'undefined' && !Uint8Array.prototype.at) {
  Object.defineProperty(Uint8Array.prototype, 'at', {
    value(n) { n = Math.trunc(n) || 0; if (n < 0) n += this.length; return this[n]; },
    writable: true, configurable: true,
  });
}
