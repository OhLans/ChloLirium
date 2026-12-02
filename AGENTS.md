# Working in this fork

This repository is part of the SillyTavern Extensions project. Read [the ownership map](docs/architecture.md) before choosing a location for a change. These rules apply to every contributor and coding agent.

`main` is the default branch and the only update channel. Publish tested changes there. A push to `main` is immediately available to installed copies; there is no promotion step or required release tag.

1. Find the existing owner first. Add a drawer view and its scoped styles to its feature. Put a shared visual rule under `public/design/`. Put optional operator commands in `tools/`. Put file access in server storage, and HTTP behavior in endpoints. A neutral contract shared between runtimes belongs in `public/shared/`. Do not start a parallel UI, theme, services or helpers tree.
2. A migrated feature owns one view. Give the app shell a stable host, mount the feature once, and bind keyboard and pointer actions to the same domain operation. Do not copy hidden legacy controls or relocate a second set of controls on each open. Use the user's theme values and reduced motion settings.
3. Preserve saved data, macro/slash names, public events, module URLs and supported extension behavior. Check dynamic consumers (settings keys, selectors, templates, slash registration, imports, file formats), not just direct imports. Remove obsolete internals after a behavior check. A necessary compatibility alias delegates to the sole implementation and is listed in the map.
4. Work on one observable problem at a time. Reproduce it, fix it, test it. Measure lag with the same fixture and browser before and after. Run tests against a temporary data root. Do not commit profile data, caches, provider keys, local timing logs or generated screenshots.
5. For a move, update all importers, the ownership map and relevant boundary tests in the same change. A new top-level folder or an exception to a dependency rule needs its purpose and owning module recorded there. Do not solve a file-placement disagreement by keeping two implementations.

Validation: `npm run lint`; `npm --prefix tests run test:unit -- --runInBand`; the affected Playwright workflows at desktop and phone width. [Performance fixture](tests/performance/README.md) · [First-pass measurements](docs/stabilization.md) · [Current stabilization tracker](docs/stabilization-tracker.md).
