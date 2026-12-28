# three.js, vendored

Copied from the `three` npm package, version 0.170.0 (MIT, see `LICENSE`):

- `build/three.module.min.js`
- `examples/jsm/...`: only the addon files the page uses.

One change was made to the addon files: their `from 'three'` import now points at
`../../../build/three.module.min.js`. The page is meant to work without an import map (an inline import map needs an
exception in the Content-Security-Policy, and the whole page would depend on it), so every import
should be a relative path.

To add another addon: copy it from `node_modules/three/examples/jsm/` into the same folder here, make
the same one-line change, and import it by relative path.
