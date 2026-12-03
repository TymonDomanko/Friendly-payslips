// Static imports run in order, so the polyfills are in place before the pdf.js worker starts handling messages.
import './polyfills.mjs';
import './pdf.worker.min.mjs';
