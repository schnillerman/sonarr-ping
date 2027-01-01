# Sonarr image with the search tap fix

Phones can show a blank page after tapping "Search for ..." in the header search. This folder holds the fix and what is
needed to ship it on top of the official linuxserver image. Only the web UI differs from that image.

- `search-tap.patch`: all fixes of the web UI (the search tap fix, the width of the search icon box on Add New and
  the `color-scheme` declaration of the theme), made against the upstream release v4.0.20.3014.
- `Dockerfile`: `lscr.io/linuxserver/sonarr` of the same release with `/app/sonarr/bin/UI` replaced.
- [`../workflows/blip-image.yml`](../workflows/blip-image.yml): daily and on demand. It takes the latest linuxserver
  release, applies the patch to the matching upstream tag, builds the UI and the amd64 image, runs a smoke test and
  publishes `ghcr.io/schnillerman/sonarr-ping` with the linuxserver tag and `latest`.

An existing tag is not rebuilt, except on a push to `ci/blip-image` or a manual run with "force". Every run that passes
the smoke test publishes, including these.

If the run fails at "Apply the patch", upstream changed the search component: renew the patch against the new tag, or
drop the fork image if upstream has fixed the problem. No new image is published until then, so the old one stays
behind the official releases.

The scheduled and manual runs need the workflow on the default branch (`develop`).
