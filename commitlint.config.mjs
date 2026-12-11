/**
 * Conventional Commits.
 *
 * The history is a changelog: a message should say what changed and why, so a
 * release note can be assembled from it without rereading every diff. Scopes
 * name the workspace or the cross-cutting concern a change belongs to; a
 * change that spans the whole repository carries no scope.
 */
export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    "scope-enum": [
      2,
      "always",
      [
        "web",
        "worker",
        "domain",
        "services",
        "database",
        "offline",
        "security",
        "i18n",
        "observability",
        "storage",
        "tooling",
        "ci",
        "docker",
        "docs",
        "deps",
        "release",
      ],
    ],
    "body-max-line-length": [1, "always", 100],
    "subject-case": [2, "never", ["pascal-case", "upper-case"]],
  },
};
