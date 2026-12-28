// Module worker that runs the model off the main thread. local.js starts it through a one-line
// blob: module that imports this file, so that it inherits the page's Content-Security-Policy
// (see SECURITY in local.js). index.html must therefore allow blob: in worker-src.
// It only forwards messages to host.js; see that file for the protocol.

import { createHost } from './host.js';

const handle = createHost(message => self.postMessage(message));
self.onmessage = event => { handle(event.data); };

// Tell local.js the worker is alive and whether WebGPU exists in here (some browsers offer
// WebGPU on the page but not inside workers).
self.postMessage({ ev: 'boot', gpu: typeof navigator !== 'undefined' && !!navigator.gpu });
