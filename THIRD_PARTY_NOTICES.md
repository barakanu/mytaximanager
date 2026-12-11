# Third-party notices

MyTaxiManager's own code is under the [MIT License](LICENSE). That licence does
not replace the licences of what it is built from and distributed with. This
file says where those are, and names the components whose terms ask for more
than keeping a copyright line.

## Where the full texts are

- **In the repository.** No third-party source is vendored. Dependencies are
  installed from the npm registry at the versions `pnpm-lock.yaml` pins; the
  one third-party file committed here is the Inter licence,
  `apps/web/public/licenses/inter-OFL.txt`.
  The product mark (`apps/web/src/app/icon.svg`, and its renders
  `apps/web/public/apple-icon.png` and `apps/web/public/icons/*`) is this
  project's own drawing, under the same [MIT License](LICENSE) as the code.
- **In an install.** `pnpm licenses list -r --prod` prints every production
  dependency with the licence it declares, and
  `pnpm third-party:licenses` writes their licence texts as one file.
- **In the images.** The web, worker and migrate images carry that file as
  `/usr/share/licenses/mytaximanager/THIRD_PARTY_LICENSES.txt`, written when
  the image is built, beside `LICENSE` and this file. The migrate image also
  keeps the Prisma CLI's packages whole under `/app/node_modules`, each with
  its own licence file. The backup image carries `LICENSE` and this file. In
  any of the four, `apk list --installed` prints each Alpine package with its
  licence.

Nearly all production dependencies are under MIT, ISC, BSD or Apache-2.0. The
ones below are not, or are distributed in a form worth saying aloud.

## Components with terms of their own

| Component                                                                                           | Licence                                 | How it is used                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Inter](https://github.com/rsms/inter), through `@fontsource-variable/inter`                        | SIL Open Font License 1.1               | The fallback typeface, served unmodified from the application. Its licence is served beside it at `/licenses/inter-OFL.txt`. Copyright 2016 The Inter Project Authors.                                                                                        |
| [libvips and the libraries built with it](https://github.com/lovell/sharp-libvips), through `sharp` | LGPL-3.0-or-later, and others it lists  | A prebuilt shared library that `sharp` loads at run time for Next.js image handling, in the web image only. [Below](#gpl-and-lgpl-components-in-the-images).                                                                                                  |
| [web-push](https://github.com/web-push-libs/web-push)                                               | MPL-2.0                                 | Sends notifications. Unmodified; its source is the published package.                                                                                                                                                                                         |
| [caniuse-lite](https://github.com/browserslist/caniuse-lite)                                        | CC-BY-4.0                               | Browser support data from [caniuse.com](https://caniuse.com), read by the build tools. In an install; not in the images.                                                                                                                                      |
| [Node.js](https://nodejs.org)                                                                       | MIT, and the licences of what it embeds | The runtime of the web, worker and migrate images, from the official `node` image. Its [`LICENSE`](https://github.com/nodejs/node/blob/main/LICENSE) covers the components it embeds.                                                                         |
| [Alpine Linux](https://alpinelinux.org) packages                                                    | Each its own                            | The base of all four images. OpenSSL is under Apache-2.0; musl, rclone and tini under MIT; age under BSD-3-Clause; the PostgreSQL client under the PostgreSQL License. The packages under the GPL are listed [below](#gpl-and-lgpl-components-in-the-images). |

## GPL and LGPL components in the images

The four images are the only binaries this project distributes that hold
components under the GPL or the LGPL. Every one of them is a package of its
distribution, installed as published and unmodified: this project patches none
of them and builds none of them from source. The table is what each image's own
package records declare, read from images built from this `Dockerfile`. It
describes what is shipped; it is not a statement that any licence's conditions
are met.

| Component (package)                                                                        | Licence, as the package declares it                                 | Images                       |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ---------------------------- |
| BusyBox (`busybox`, `busybox-binsh`, `ssl_client`)                                         | GPL-2.0-only                                                        | web, worker, migrate, backup |
| apk-tools (`apk-tools`, `libapk`)                                                          | GPL-2.0-only                                                        | web, worker, migrate, backup |
| Alpine base files and tools (`alpine-baselayout`, `alpine-baselayout-data`, `scanelf`)     | GPL-2.0-only                                                        | web, worker, migrate, backup |
| `musl-utils`                                                                               | MIT AND BSD-2-Clause AND GPL-2.0-or-later                           | web, worker, migrate, backup |
| GCC runtime libraries (`libgcc`, `libstdc++`, `libatomic`), which Node.js links to         | GPL-2.0-or-later AND LGPL-2.1-or-later                              | web, worker, migrate         |
| GNU Readline (`readline`), a dependency of the PostgreSQL client                           | GPL-3.0-or-later                                                    | backup                       |
| `lz4-libs` and `zstd-libs`, dependencies of the PostgreSQL client                          | BSD-2-Clause AND GPL-2.0-or-later; BSD-3-Clause OR GPL-2.0-or-later | backup                       |
| libvips and the libraries built with it (`@img/sharp-libvips-linuxmusl-*`, an npm package) | LGPL-3.0-or-later, and the licences its `README.md` lists           | web                          |

Where their sources are:

- **The Alpine packages.** The web, worker and migrate images are built on the
  official `node` image for Alpine 3.24, the backup image on Alpine 3.25; the
  `Dockerfile` pins both by digest. Alpine builds each package from its
  [aports](https://gitlab.alpinelinux.org/alpine/aports) tree — the
  [`3.24-stable`](https://gitlab.alpinelinux.org/alpine/aports/-/tree/3.24-stable)
  branch for the first three images,
  [`3.25-stable`](https://gitlab.alpinelinux.org/alpine/aports/-/tree/3.25-stable)
  for the backup image — where the package's `APKBUILD` names the upstream
  source archive with its checksum and holds every patch applied. An image
  records the exact aports commit each of its packages was built from: in
  `/lib/apk/db/installed`, the `c:` line of the package's entry, beside its
  version (`V:`), its licence (`L:`) and the aports directory it comes from
  (`o:`). For an image at hand:

  ```sh
  docker run --rm --entrypoint cat <image> /lib/apk/db/installed
  ```

  The package's directory at that commit of aports is what it was built from.
  The `Dockerfile` raises a few base packages to a fixed release
  (`apk add 'busybox>=…'`), so the versions in an image are those of the day it
  was built: the record in the image is the reference, not this file.

- **libvips.** The `sharp` project builds the prebuilt package from
  [lovell/sharp-libvips](https://github.com/lovell/sharp-libvips), at the tag
  of the version `pnpm-lock.yaml` pins. In the web image the package sits under
  `/app/node_modules`: its `versions.json` names the version of each library
  built into it, and its `README.md` their licences. The library is a file of
  its own (`lib/libvips-cpp.so.*`), loaded at run time, which another build of
  libvips can replace.

## Names and trademarks

Third-party names appear in this repository — motorcycle makes and models in
examples and tests, mobile-money operators, WhatsApp, GitHub, and the software
listed above — only to say what the software works with or is built from.
They are the trademarks of their respective owners. This project is not
affiliated with, sponsored by or endorsed by any of them.

## Images this project runs but does not distribute

`docker-compose.yml` and `docker-compose.dev.yml` pull the official
[PostgreSQL](https://www.postgresql.org) image (PostgreSQL License) and
[RustFS](https://github.com/rustfs/rustfs) (Apache-2.0). They are fetched from
their publishers, not redistributed by this project.

## Reporting an omission

If something here is missing or wrong, open an
[issue](https://github.com/barakanu/mytaximanager/issues/new/choose);
[`SUPPORT.md`](SUPPORT.md) says how to write privately instead.
