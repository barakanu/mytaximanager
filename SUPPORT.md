# Support

MyTaxiManager is maintained by one person, in the open, without a support
contract. This is where to ask, and what to expect.

## Where to ask

- **A bug, or a question about running it**: open an
  [issue](https://github.com/barakanu/mytaximanager/issues/new/choose). Say
  which version or commit you run (the footer of every screen shows it) and how
  to reproduce what you see.
- **An idea**: open a feature request from the same page. Describe the
  situation that is hard today rather than the solution.
- **A vulnerability**: never in a public issue. Use the private report
  described in [`SECURITY.md`](SECURITY.md).
- **Anything that should stay private** — a conduct concern, a licensing
  question you would rather not ask in public: the same
  [private report form](https://github.com/barakanu/mytaximanager/security/advisories/new),
  which only the maintainer reads. Say in the title what it is about.

Issues are read in English or French. Replies come as time allows.

## What is supported

- The `main` branch and the latest tagged release, as
  [`SECURITY.md`](SECURITY.md) says. A fix lands on `main` and in the next tag;
  there is no long-term branch.
- The stack this repository ships and tests: the four images of the
  `Dockerfile`, PostgreSQL 18 and an S3-compatible object store, behind a TLS
  proxy ([`docs/operations.md`](docs/operations.md)).

## What is not

- Running, hosting or migrating your deployment for you, and recovering a
  database this project never had access to.
- Other databases, older PostgreSQL majors, and platforms the images are not
  built for.
- Forks and modified builds, beyond a question about the code they started
  from.
- Accounting, tax or legal advice. The software records what it is told; what
  the books mean in your country is yours to establish.

The software comes with no warranty, as the [licence](LICENSE) says.
