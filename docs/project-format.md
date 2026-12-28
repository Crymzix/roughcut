# Project format

A project is a folder with `project.wcpr` (JSON), `Media/`, `Cache/`, `Backups/` and `view.json`. This build uses the upstream format without a change. [data-model.md](data-model.md) is the reference.

Imported media is copied into `Media/`. The originals stay untouched, but a large import needs the same amount of free disk space again.

The dashboard reads `project.wcpr` and `Cache/thumbnails` of recent projects to show the ratio, the media count and a poster. It never writes to them.

The footage analysis is not in the project. It is in `library/library.db` in the app data folder ([media-intelligence.md](media-intelligence.md)). A project that you move to another computer needs a new analysis there.
