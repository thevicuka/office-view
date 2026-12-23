# three.js for Avenue Rush

`three-r188b.min.js` is three.js r188 (MIT, see `LICENSE` in this folder), trimmed to the classes in `three-entry.js` and minified:

```sh
npm pack three@0.188.0 && tar xzf three-0.188.0.tgz && mkdir -p node_modules && mv package node_modules/three
bun build three-entry.js --minify --format=esm --target=browser --outfile=three-r188b.min.js
```

The file name carries the version: the server sends files under `race/vendor/` with a one-year cache,
so a new build must get a new name (and the import in `public/race/race.js` changes with it).
