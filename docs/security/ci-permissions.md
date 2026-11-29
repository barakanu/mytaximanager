# CI permissions and supply chain

## Workflow permissions

Every workflow under `.github/workflows/` sets top-level `permissions:
contents: read`. Jobs that need more name only what they need:

| Workflow       | Extra job permissions                              | Why                                         |
| -------------- | -------------------------------------------------- | ------------------------------------------- |
| `ci.yml`       | none                                               | Checkout, test, build — no push             |
| `images.yml`   | none                                               | Image build, Trivy, backup drill — no push  |
| `security.yml` | none                                               | gitleaks, Semgrep, audit, dependency review |
| `release.yml`  | per-job write for packages, attestations, releases | Only on version tags                        |

Checkout always uses `persist-credentials: false` so install scripts cannot
read a push token from `.git/config`.

## Images and SBOM

- Base images pinned by tag and digest.
- Release: Trivy (CRITICAL/HIGH, ignore-unfixed) + CycloneDX SBOM + attest.
- `images.yml`: Trivy on the migrate and backup images before the backup
  drill runs — on a change to what the images are built from, and weekly.

## Human settings (not in git)

CodeQL runs as GitHub code scanning's default setup: a repository setting, not
a workflow file, so it needs no permission here. Code scanning, secret scanning
with push protection, Dependabot alerts and private vulnerability reporting are
GitHub settings — listed in `a-faire-par-un-humain.md`.
