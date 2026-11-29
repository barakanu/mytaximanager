/**
 * Where `@/…` points, for dependency-cruiser's resolver.
 *
 * Named by `options.webpackConfig` in `.dependency-cruiser.mjs`, which reads
 * `resolve.alias` from it and nothing else: there is no webpack here. The
 * alias is the one `apps/web/tsconfig.json` declares as `paths`.
 */

export default {
  resolve: { alias: { "@": `${import.meta.dirname}/apps/web/src` } },
};
