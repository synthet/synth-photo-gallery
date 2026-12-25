<img src="assets/icon-256.png" width="96" height="96" alt="Synth Photo Gallery icon">

# Synth Photo Gallery

An AI-powered desktop image gallery built with Electron, React, and Vite.

### Documentation
For detailed technical info, architecture, and feature plans, see the **[Documentation Index](./docs/README.md)**, **[Shipped feature catalog](./docs/features/implemented/INDEX.md)**, and **[docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md)** (includes `npm run doctor`).

**Sibling backend** ([synth-photo-engine](https://github.com/synthet/synth-photo-engine)): infra hubs such as [docs/DEVELOPMENT.md](https://github.com/synthet/synth-photo-engine/blob/master/docs/DEVELOPMENT.md), [docs/DIAGNOSTICS.md](https://github.com/synthet/synth-photo-engine/blob/master/docs/DIAGNOSTICS.md), and `python scripts/doctor.py` for config/DB/pgvector checks.

This application provides a high-performance interface for browsing and filtering libraries processed by **[Synth Photo Engine](https://github.com/synthet/synth-photo-engine)**.

## Features

- 🖼️ **High-Performance Gallery**: Smooth scrolling and instant previews.
- 📂 **Folder Tree**: Intuitive navigation of your image library.
- 🔍 **Advanced Filtering**: Filter by quality scores (MUSIQ, LIQE), keywords, and more.
- 📸 **RAW Support**: Integrated NEF/RAW viewing capability.
- 🗄️ **Database**: Connects to PostgreSQL locally and/or SQL via the **synth-photo-engine** API (`database.engine` in `config.json`).

## Prerequisites

- **Node.js**: (v18 or higher recommended)
- **Database**: Production uses PostgreSQL and/or backend API SQL mode (see `docs/architecture/02-database-design.md`).
- **Project layout**: For automatic API port discovery, keep **synth-photo-engine** and **synth-photo-gallery** as sibling directories (an engine folder still named `image-scoring-pipeline` is found too). Override via `config.json` (`api.url` or `api.port`) if your layout differs.
- **Environment overrides:** Copy `environment.example.json` to `environment.json` (gitignored) for machine-specific paths, ports, and URLs; `environment.json` overrides overlapping keys in `config.json`.
- **Migration note:** Legacy Firebird keys (for example `database.host`, `database.path`, and `firebird.path`) are historical compatibility artifacts and are no longer first-class config fields; use `database.engine` (`postgres` or `api`) plus `database.postgres.*` / `database.api.*` instead.

## Getting Started

1.  **Clone the repository** (if you haven't already):
    ```bash
    git clone git@github.com:synthet/synth-photo-gallery.git synth-photo-gallery
    cd synth-photo-gallery
    ```

2.  **Install dependencies**:
    ```bash
    npm install
    ```

3.  **Run the application**:

    Debug mode (Vite hot reload, DevTools on port 9222, console output):
    ```bash
    ./run-debug.bat
    ```
    *Or via npm:*
    ```bash
    npm run dev
    ```

    Production mode runs the last build, with no dev server or console. Point a desktop shortcut at `run-prod.vbs`, which builds first if there is no build yet. Run `npm run build:app` after pulling, or the app keeps running the old build:
    ```bash
    npm run build:app
    npm start
    ```

## Development

- `npm run dev`: Launch the app in development mode with HMR.
- `npm run build`: Build the production application for Windows.
- `npm run lint`: Run ESLint to check for code quality issues.
