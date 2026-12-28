# WebLLM (vendored)

- Package: `@mlc-ai/web-llm` version 0.2.89 (npm), file `lib/index.js`, Apache-2.0 (see LICENSE).
- Unchanged except that the last line (`//# sourceMappingURL=index.js.map`) was removed,
  because the source map is not vendored.
- Loaded only by `src/brain/host.js`, and only after the owner presses the download button
  (or on a later visit, when a downloaded model is already stored on the device).
- At download time it fetches model files from `huggingface.co` (which redirects to its
  file servers) and the model's WebGPU program from `raw.githubusercontent.com`.

To update: `npm install --no-save @mlc-ai/web-llm@<version>` in a scratch folder, copy
`lib/index.js` and `LICENSE` here, then re-check the model ids in `src/brain/local.js`
against `prebuiltAppConfig.model_list` of the new version.

## What it downloads at run time

Nothing until the owner presses Download. Then, for the chosen model only:

- the model's WebGPU program (.wasm) from raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs,
  at one fixed commit and checked against a SHA-256 hash before it runs. The commit and the
  hashes are in `src/brain/host.js` (PINNED);
- the model's settings, tokenizer and weights from huggingface.co/mlc-ai/<model>. These are
  data, not code. They are not pinned to a commit yet (see the TODO in `src/brain/host.js`).

When this library is updated, check that the six model ids in `src/brain/local.js` still exist
and redo the hashes: `pinnedConfig()` in host.js throws if the library names different files.
