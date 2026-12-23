# CoNote 📝

> Real-time collaborative notes workspace featuring block-based editing, multi-user live cursors, nested documents, and deterministic conflict handling.

[![CoNote CI](https://github.com/ahmad-masroor/CoNote/actions/workflows/ci.yml/badge.svg)](https://github.com/ahmad-masroor/CoNote/actions/workflows/ci.yml)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![License: UNLICENSED](https://img.shields.io/badge/license-UNLICENSED-blue.svg)](#)

---

## Overview

**CoNote** is an open-source, web-based workspace designed for teams to organize knowledge, write notes, and collaborate synchronously and asynchronously. Built with a clean, dependency-light architecture, it combines a flexible block-based document model with a robust real-time communication protocol.

### Core Features
- **Workspaces & Hierarchical Pages**: Switch between joined workspaces, manage member roles, and organize pages into a tree with page icons and cover images.
- **Canonical Block Editor**: Rich ProseMirror editing, structured blocks, attachments, embeds, equations, tables, columns, page links, and database views.
- **Synchronous Collaboration**: Live block updates, comment threads, mentions, notifications, presence, and version history.
- **Block Conflict Handling**: Stale edits are rejected. The editor keeps the draft so the author can accept the saved version or explicitly reapply their changes.
- **Accounts**: Email and password, with optional Google sign-in, emailed sign-up codes, and password reset ([setup](./docs/deployment/DEPLOYMENT.md#4-google-sign-in-and-emailed-codes)).
- **Workspace Permissions**: Owner, Admin, Member, and Guest roles with server-side access checks and public share links.
- **Databases**: Typed properties, table/board/calendar/gallery/list/chart views, filters, sorting, row pages, and CSV import/export.
- **Imports & Exports**: ChatGPT, Claude, and Gemini conversation import, Markdown import, and Markdown/JSON export.
- **Discovery & Settings**: Workspace search, command actions, profile/workspace settings, themes, favorites, recents, and trash recovery.
- **Responsive Web Client**: React views with keyboard-accessible dialogs, menus, comments, and member controls.

The current implemented surface and the remaining Phase 5–7 work are tracked in [`docs/features/PHASE_5_7_STATUS.md`](./docs/features/PHASE_5_7_STATUS.md). Some planned release work—including page templates, offline support, activity history, and the release accessibility/security audit—remains incomplete.

---

## Technology Stack

| Layer | Technologies | Rationale |
| :--- | :--- | :--- |
| **Frontend** | React, TypeScript, CSS, Vite | Web client with shared API types and fast local development. |
| **Backend** | Node.js (v20+), TypeScript, Express.js | Strongly typed, modular service layer with rapid execution and broad ecosystem support. |
| **Realtime** | Socket.IO (v4) | Bi-directional, event-driven WebSocket communication with automatic fallback and room management. |
| **Database** | MongoDB (Mongoose/Native driver) | Document-oriented data store matching hierarchical document structures and block collections. |
| **Validation** | Zod | End-to-end type safety for REST inputs, block schemas, and real-time socket events. |
| **Testing & CI** | Vitest, Supertest, GitHub Actions | Fast unit and integration testing pipeline with strict type-checking on pull requests. |

---

## Repository Structure

```text
conote/
├── apps/
│   ├── api/            # Backend REST API and Socket.IO service (Node.js/TypeScript/Express)
│   └── web/            # Frontend web client (React, TypeScript, Vite)
├── packages/
│   └── contracts/      # Shared TypeScript types, Zod schemas, and data contracts
├── docs/               # System documentation, specifications, and architecture plans
│   ├── contracts/      # Block model, real-time protocol, and API contracts
│   ├── planning/       # Roadmap, Sprint 0 goals, ADRs, and frontend backlog
│   └── security/       # Security policies, authentication design, and sanitization
├── scripts/            # Development helper scripts (e.g., zero-dependency web server)
├── .github/workflows/  # Continuous integration workflows
├── .env.example        # Environment variable configuration template
├── tsconfig.base.json  # Shared TypeScript configuration
├── package.json        # Root npm workspaces configuration
└── CONTRIBUTING.md     # Team collaboration and Git workflow guide
```

Detailed architectural directory breakdown is available in [`docs/REPOSITORY_STRUCTURE.md`](./docs/REPOSITORY_STRUCTURE.md).

---

## Quick Start & Local Development

### Prerequisites
- [Node.js](https://nodejs.org/) 22 (matches CI)
- [npm](https://www.npmjs.com/) `>= 10.0.0`
- [MongoDB](https://www.mongodb.com/) `>= 7.0.0` for local development

### 1. Clone
```bash
git clone https://github.com/ahmad-masroor/CoNote.git
cd CoNote
```

### 2. Environment Configuration
Copy the template configuration file:
```bash
cp .env.example .env
```
*(On Windows PowerShell: `Copy-Item .env.example .env`)*

Set `MONGO_URI` to a local development database. Generate two distinct secrets for `JWT_SECRET` and `REFRESH_TOKEN_SECRET` with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. The example secrets will not start the API.

### 3. Install & Build
```bash
npm ci
npm run build
```

### 4. Running the Development Services

#### Start the Backend API (Port 5000)
```bash
npm run dev:api
```
Health endpoint will be accessible at: `http://localhost:5000/health`

#### Start the Frontend Client (Port 3000)
In a separate terminal:
```bash
npm run dev:web
```
Open `http://localhost:3000` in your browser. See the [collaboration demo](./apps/web/README.md#collaboration-demo) for a two-account smoke check.

---

## Verification & Testing

Run automated checks across all workspaces:

```bash
# Typecheck all TypeScript workspaces
npm run typecheck

# Run test suite
npm run test

# Build packages and API
npm run build
```

---

## Documentation Index

- **Product & Architecture**
  - [Product Specification (`docs/PRODUCT_SPEC.md`)](./docs/PRODUCT_SPEC.md)
  - [System Architecture (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)
  - [Data Model & MongoDB Schema (`docs/DATA_MODEL.md`)](./docs/DATA_MODEL.md)
  - [Repository Structure (`docs/REPOSITORY_STRUCTURE.md`)](./docs/REPOSITORY_STRUCTURE.md)
- **Technical Contracts**
  - [Block Model & Conflict Resolution (`docs/contracts/BLOCK_MODEL.md`)](./docs/contracts/BLOCK_MODEL.md)
  - [Realtime Protocol & Socket Events (`docs/contracts/REALTIME_PROTOCOL.md`)](./docs/contracts/REALTIME_PROTOCOL.md)
  - [REST API Contract (`docs/contracts/API_CONTRACT.md`)](./docs/contracts/API_CONTRACT.md)
  - [OpenAPI 3.0 Starter (`docs/contracts/openapi.yaml`)](./docs/contracts/openapi.yaml)
- **Security & Policies**
  - [Security Architecture & Guidelines (`docs/security/SECURITY.md`)](./docs/security/SECURITY.md)
- **Planning & Decisions**
  - [Project Roadmap (`docs/planning/ROADMAP.md`)](./docs/planning/ROADMAP.md)
  - [Sprint 0 Foundation (`docs/planning/SPRINT_0.md`)](./docs/planning/SPRINT_0.md)
  - [Architecture Decision Records (`docs/planning/DECISIONS.md`)](./docs/planning/DECISIONS.md)
  - [Frontend Upgrade Backlog (`docs/planning/FRONTEND_UPGRADE_BACKLOG.md`)](./docs/planning/FRONTEND_UPGRADE_BACKLOG.md)

## Release screenshot checklist

Before publishing a release, capture current screenshots for:

- [ ] Workspace overview and nested page navigation
- [ ] Rich editor with comments and version history
- [ ] Database table and at least one alternate view
- [ ] Share dialog and public read-only page
- [ ] Notifications and trash recovery
- [ ] Settings, members, and dark theme
- [ ] Phone-width navigation and editor layout

---

## Contributing

Please review [CONTRIBUTING.md](./CONTRIBUTING.md) for branch naming standards, commit conventions, and pull request guidelines.
